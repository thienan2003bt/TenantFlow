import { createHash, randomUUID } from "node:crypto";
import type { QueryRunner, Repository, SelectQueryBuilder } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { Session } from "../../src/auth/entities/session.entity.js";
import { SessionService } from "../../src/auth/session.service.js";
import * as databaseTime from "../../src/database/database-time.js";
import { useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { TransactionBarrier } from "./support/transaction-barrier.js";

describe("Session retention with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();
  const service: SessionService = new SessionService();
  const now: Date = new Date("2026-12-05T12:00:00.123Z");
  const cutoff: Date = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  let fixture: SessionFixture;

  beforeEach(async () => {
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(now);
    fixture = await database.createSessionFixture();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function historicalSession(overrides: Partial<Session> = {}): Session {
    const id: string = randomUUID();
    return Object.assign(new Session(), {
      id,
      userId: fixture.user.id,
      credentialDigest: createHash("sha256").update(id).digest("hex"),
      createdAt: new Date(cutoff.getTime() - 12 * 60 * 60 * 1000),
      lastSeenAt: new Date(cutoff.getTime() - 60 * 1000),
      idleExpiresAt: cutoff,
      absoluteExpiresAt: new Date(cutoff.getTime() + 60 * 60 * 1000),
      revokedAt: null,
      ...overrides,
    });
  }

  async function cleanup(): Promise<number> {
    return database.dataSource.transaction((manager) => service.cleanup(manager));
  }

  it("retains a live session and returns zero when no rows qualify", async () => {
    await expect(cleanup()).resolves.toBe(0);
    expect(await database.dataSource.getRepository(Session).findOneByOrFail({ id: fixture.session.id })).toEqual(
      fixture.session,
    );
  });

  it.each(["idle", "absolute", "revoked"] as const)("checks the exact seven-day %s boundary", async (reason) => {
    const rows: Session[] = [-1, 0, 1].map((offset) => {
      const deadline: Date = new Date(cutoff.getTime() + offset);
      if (reason === "revoked") {
        return historicalSession({ idleExpiresAt: new Date(cutoff.getTime() + 1000), revokedAt: deadline });
      }
      return historicalSession({
        idleExpiresAt: deadline,
        ...(reason === "absolute" ? { absoluteExpiresAt: deadline } : {}),
      });
    });
    await database.dataSource.manager.insert(Session, rows);
    await expect(cleanup()).resolves.toBe(2);
    expect(await database.dataSource.getRepository(Session).existsBy({ id: rows[0].id })).toBe(false);
    expect(await database.dataSource.getRepository(Session).existsBy({ id: rows[1].id })).toBe(false);
    expect(await database.dataSource.getRepository(Session).existsBy({ id: rows[2].id })).toBe(true);
    expect(await database.dataSource.getRepository(Session).existsBy({ id: fixture.session.id })).toBe(true);
  });

  it("uses the earliest invalidation even when another event occurred more recently", async () => {
    const oldIdle: Session = historicalSession({ revokedAt: new Date(now.getTime() - 1000) });
    const oldRevocation: Session = historicalSession({
      idleExpiresAt: new Date(cutoff.getTime() + 1000),
      revokedAt: cutoff,
    });
    await database.dataSource.manager.insert(Session, [oldIdle, oldRevocation]);
    await expect(cleanup()).resolves.toBe(2);
    expect(await database.dataSource.getRepository(Session).count()).toBe(1);
  });

  it("deletes at most 100 rows per call and leaves users and credentials intact", async () => {
    const rows: Session[] = Array.from({ length: 101 }, () => historicalSession());
    await database.dataSource.manager.insert(Session, rows);
    await expect(cleanup()).resolves.toBe(100);
    expect(await database.dataSource.getRepository(Session).count()).toBe(2);
    await expect(cleanup()).resolves.toBe(1);
    await expect(cleanup()).resolves.toBe(0);
    expect(await database.getPasswordCredential(fixture.user.id)).toBeDefined();
    expect((await database.service.resolveSession(fixture.credential))?.caller.user.id).toBe(fixture.user.id);
  });

  it("skips a locked candidate and respects changed deadlines after its writer commits", async () => {
    const row: Session = historicalSession();
    await database.dataSource.manager.insert(Session, row);
    const writer: QueryRunner = database.dataSource.createQueryRunner();
    await writer.connect();
    await writer.startTransaction();
    try {
      await writer.query("SELECT id FROM sessions WHERE id = $1 FOR UPDATE", [row.id]);
      await expect(cleanup()).resolves.toBe(0);
      // Controlled fixture change: this does not authorize renewing an already expired session.
      await writer.manager.update(Session, row.id, { idleExpiresAt: new Date(cutoff.getTime() + 1) });
      await writer.commitTransaction();
      await expect(cleanup()).resolves.toBe(0);
      expect(await database.dataSource.getRepository(Session).existsBy({ id: row.id })).toBe(true);
    } finally {
      if (writer.isTransactionActive) {
        await writer.rollbackTransaction();
      }
      await writer.release();
    }
  });

  it("lets overlapping cleanup transactions take disjoint batches", async () => {
    await database.dataSource.manager.insert(
      Session,
      Array.from({ length: 101 }, () => historicalSession()),
    );
    const barrier: TransactionBarrier = new TransactionBarrier();
    const first: Promise<PromiseSettledResult<number>[]> = Promise.allSettled([
      database.dataSource.transaction(async (manager) => {
        const deleted: number = await service.cleanup(manager);
        await barrier.pause();
        return deleted;
      }),
    ]);
    try {
      await barrier.waitForEntry();
      await expect(cleanup()).resolves.toBe(1);
    } finally {
      barrier.release();
      expect(await first).toEqual([{ status: "fulfilled", value: 100 }]);
    }
    expect(await database.dataSource.getRepository(Session).count()).toBe(1);
  });

  it("rechecks eligibility in the delete even if its own transaction changes a candidate", async () => {
    const row: Session = historicalSession();
    await database.dataSource.manager.insert(Session, row);
    await database.dataSource.transaction(async (manager) => {
      const repository: Repository<Session> = manager.getRepository(Session);
      const createQueryBuilder: Repository<Session>["createQueryBuilder"] =
        repository.createQueryBuilder.bind(repository);
      const interception: MockInstance = vi.spyOn(repository, "createQueryBuilder").mockImplementationOnce((alias) => {
        const builder: SelectQueryBuilder<Session> = createQueryBuilder(alias);
        const getMany: SelectQueryBuilder<Session>["getMany"] = builder.getMany.bind(builder);
        vi.spyOn(builder, "getMany").mockImplementationOnce(async () => {
          const candidates: Session[] = await getMany();
          await manager.update(Session, row.id, { idleExpiresAt: new Date(cutoff.getTime() + 1) });
          return candidates;
        });
        return builder;
      });
      try {
        await expect(service.cleanup(manager)).resolves.toBe(0);
      } finally {
        interception.mockRestore();
      }
    });
    expect(await database.dataSource.getRepository(Session).existsBy({ id: row.id })).toBe(true);
  });

  it("restores deletions when the caller's transaction rolls back", async () => {
    const row: Session = historicalSession();
    await database.dataSource.manager.insert(Session, row);
    const failure: Error = new Error("synthetic failure before commit");
    await expect(
      database.dataSource.transaction(async (manager) => {
        expect(await service.cleanup(manager)).toBe(1);
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(await database.dataSource.getRepository(Session).existsBy({ id: row.id })).toBe(true);
  });

  it.each(["expired", "revoked"])("rejects a recently %s credential without running cleanup", async (state) => {
    if (state === "expired") {
      await database.dataSource.manager.update(Session, fixture.session.id, {
        createdAt: new Date(now.getTime() - 60 * 1000),
        lastSeenAt: new Date(now.getTime() - 1000),
        idleExpiresAt: now,
      });
    } else {
      await database.dataSource.manager.update(Session, fixture.session.id, { revokedAt: now });
    }
    await expect(database.service.resolveSession(fixture.credential)).resolves.toBeNull();
    expect(await database.dataSource.getRepository(Session).existsBy({ id: fixture.session.id })).toBe(true);
  });
});
