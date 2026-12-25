import { BadRequestException } from "@nestjs/common";
import { randomBytes, randomUUID } from "node:crypto";
import type { EntityManager, QueryRunner, Repository, SelectQueryBuilder } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { EmailVerificationTokenRetentionService } from "../../src/auth/email-verification-token-retention.service.js";
import { EmailVerificationToken } from "../../src/auth/entities/email-verification-token.entity.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { RegisterDto } from "../../src/auth/dto/register.dto.js";
import * as databaseTime from "../../src/database/database-time.js";
import { createSha256Digest } from "../../src/utils/hash.utils.js";
import { password, useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { TransactionBarrier } from "./support/transaction-barrier.js";

describe("Verification-token retention with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();
  const service: EmailVerificationTokenRetentionService = new EmailVerificationTokenRetentionService();
  const now: Date = new Date("2026-12-06T12:00:00.123Z");
  const cutoff: Date = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  let fixture: SessionFixture;

  beforeEach(async () => {
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(now);
    fixture = await database.createSessionFixture();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function historical(overrides: Partial<EmailVerificationToken> = {}): EmailVerificationToken {
    const id: string = randomUUID();
    return Object.assign(new EmailVerificationToken(), {
      id,
      userId: fixture.user.id,
      emailCanonical: fixture.user.emailCanonical,
      tokenDigest: createSha256Digest(id),
      createdAt: new Date(cutoff.getTime() - 3_600_000),
      expiresAt: cutoff,
      consumedAt: null,
      ...overrides,
    });
  }
  async function cleanup(): Promise<number> {
    return database.dataSource.transaction((manager: EntityManager) => service.cleanup(manager));
  }

  it("retains live and recently invalid proof and returns zero when no rows qualify", async () => {
    const rows: EmailVerificationToken[] = [
      historical({ createdAt: new Date(now.getTime() - 60_000), expiresAt: new Date(now.getTime() + 3_600_000) }),
      historical({ createdAt: new Date(now.getTime() - 3_600_000), expiresAt: new Date(now.getTime() - 1) }),
      historical({
        createdAt: new Date(now.getTime() - 60_000),
        expiresAt: new Date(now.getTime() + 3_600_000),
        consumedAt: new Date(now.getTime() - 1),
      }),
    ];
    await database.dataSource.manager.insert(EmailVerificationToken, rows);
    await expect(cleanup()).resolves.toBe(0);
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(3);
  });

  it.each(["expiry", "consumption"] as const)(
    "includes exact equality at the seven-day %s boundary",
    async (reason) => {
      const rows: EmailVerificationToken[] = [-1, 0, 1].map((offset) => {
        const deadline: Date = new Date(cutoff.getTime() + offset);
        return reason === "expiry"
          ? historical({ expiresAt: deadline })
          : historical({
              consumedAt: deadline,
              expiresAt: new Date(cutoff.getTime() + 60_000),
            });
      });
      await database.dataSource.manager.insert(EmailVerificationToken, rows);
      await expect(cleanup()).resolves.toBe(2);
      expect(await database.dataSource.getRepository(EmailVerificationToken).existsBy({ id: rows[0].id })).toBe(false);
      expect(await database.dataSource.getRepository(EmailVerificationToken).existsBy({ id: rows[1].id })).toBe(false);
      expect(await database.dataSource.getRepository(EmailVerificationToken).existsBy({ id: rows[2].id })).toBe(true);
    },
  );

  it("uses consumption as the first invalidating event rather than waiting seven days after later expiry", async () => {
    const row: EmailVerificationToken = historical({
      consumedAt: cutoff,
      expiresAt: new Date(cutoff.getTime() + 3_600_000),
    });
    await database.dataSource.manager.insert(EmailVerificationToken, row);
    await expect(cleanup()).resolves.toBe(1);
    expect(await database.dataSource.getRepository(EmailVerificationToken).existsBy({ id: row.id })).toBe(false);
  });

  it("counts an old consumed-and-expired token only once", async () => {
    await database.dataSource.manager.insert(
      EmailVerificationToken,
      historical({ consumedAt: new Date(cutoff.getTime() - 1) }),
    );
    await expect(cleanup()).resolves.toBe(1);
    await expect(cleanup()).resolves.toBe(0);
  });

  it("deletes at most 100 rows per invocation and preserves identity, credentials and sessions", async () => {
    const originalHash: string = (await database.getPasswordCredential(fixture.user.id)).passwordHash;
    await database.dataSource.manager.insert(
      EmailVerificationToken,
      Array.from({ length: 101 }, () => historical()),
    );
    await expect(cleanup()).resolves.toBe(100);
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(1);
    await expect(cleanup()).resolves.toBe(1);
    await expect(cleanup()).resolves.toBe(0);
    expect(await database.dataSource.getRepository(User).count()).toBe(1);
    expect(await database.dataSource.getRepository(PasswordCredential).count()).toBe(1);
    expect(await database.dataSource.getRepository(Session).count()).toBe(1);
    expect((await database.getPasswordCredential(fixture.user.id)).passwordHash).toBe(originalHash);
    expect((await database.service.resolveSession(fixture.credential))?.caller.user.id).toBe(fixture.user.id);
  });

  it("cleans eligible rows across accounts without changing either user", async () => {
    const other: User = await database.createPendingUser(
      RegisterDto.fromUnknown({ email: "other@example.com", password }),
    );
    await database.dataSource.manager.insert(EmailVerificationToken, [
      historical(),
      historical({ userId: other.id, emailCanonical: other.emailCanonical }),
    ]);
    await expect(cleanup()).resolves.toBe(2);
    expect(await database.dataSource.getRepository(User).count()).toBe(2);
    expect(await database.dataSource.getRepository(PasswordCredential).count()).toBe(2);
  });

  it("skips locked rows and observes an updated deadline on the next invocation", async () => {
    const row: EmailVerificationToken = historical();
    await database.dataSource.manager.insert(EmailVerificationToken, row);
    const writer: QueryRunner = database.dataSource.createQueryRunner();
    await writer.connect();
    await writer.startTransaction();
    try {
      await writer.query("SELECT id FROM email_verification_token WHERE id = $1 FOR UPDATE", [row.id]);
      await expect(cleanup()).resolves.toBe(0);
      // Controlled fixture mutation tests lock/recheck safety; production verification tokens are not renewed.
      await writer.manager.update(EmailVerificationToken, row.id, { expiresAt: new Date(cutoff.getTime() + 1) });
      await writer.commitTransaction();
      await expect(cleanup()).resolves.toBe(0);
      expect(await database.dataSource.getRepository(EmailVerificationToken).existsBy({ id: row.id })).toBe(true);
    } finally {
      if (writer.isTransactionActive) {
        await writer.rollbackTransaction();
      }
      await writer.release();
    }
  });

  it("lets overlapping transactions claim disjoint batches", async () => {
    await database.dataSource.manager.insert(
      EmailVerificationToken,
      Array.from({ length: 101 }, () => historical()),
    );
    const barrier: TransactionBarrier = new TransactionBarrier();
    const first: Promise<PromiseSettledResult<number>[]> = Promise.allSettled([
      database.dataSource.transaction(async (manager: EntityManager): Promise<number> => {
        const count: number = await service.cleanup(manager);
        await barrier.pause();
        return count;
      }),
    ]);
    try {
      await barrier.waitForEntry();
      await expect(cleanup()).resolves.toBe(1);
    } finally {
      barrier.release();
      expect(await first).toEqual([{ status: "fulfilled", value: 100 }]);
    }
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(0);
  });

  it("rechecks eligibility in DELETE when a controlled same-transaction fixture mutation changes a candidate", async () => {
    const row: EmailVerificationToken = historical();
    await database.dataSource.manager.insert(EmailVerificationToken, row);
    await database.dataSource.transaction(async (manager: EntityManager): Promise<void> => {
      const repository: Repository<EmailVerificationToken> = manager.getRepository(EmailVerificationToken);
      const createQueryBuilder: Repository<EmailVerificationToken>["createQueryBuilder"] =
        repository.createQueryBuilder.bind(repository);
      const interception: MockInstance = vi.spyOn(repository, "createQueryBuilder").mockImplementationOnce((alias) => {
        const builder: SelectQueryBuilder<EmailVerificationToken> = createQueryBuilder(alias);
        const getMany: SelectQueryBuilder<EmailVerificationToken>["getMany"] = builder.getMany.bind(builder);
        vi.spyOn(builder, "getMany").mockImplementationOnce(async () => {
          const candidates: EmailVerificationToken[] = await getMany();
          await manager.update(EmailVerificationToken, row.id, { expiresAt: new Date(cutoff.getTime() + 1) });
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
    expect(await database.dataSource.getRepository(EmailVerificationToken).existsBy({ id: row.id })).toBe(true);
  });

  it("restores deleted proof when the caller rolls back", async () => {
    const row: EmailVerificationToken = historical();
    await database.dataSource.manager.insert(EmailVerificationToken, row);
    const failure: Error = new Error("synthetic failure before commit");
    await expect(
      database.dataSource.transaction(async (manager: EntityManager): Promise<void> => {
        expect(await service.cleanup(manager)).toBe(1);
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(await database.dataSource.getRepository(EmailVerificationToken).existsBy({ id: row.id })).toBe(true);
  });

  it("preserves complete rolling-hour issuance evidence, including recently consumed proof", async () => {
    // Token state is seeded directly to isolate retention/quota behavior from account activation.
    const rows: EmailVerificationToken[] = [10, 20, 30, 40, 50].map((minutes) =>
      historical({
        createdAt: new Date(now.getTime() - minutes * 60_000),
        consumedAt: new Date(now.getTime() - 1),
        expiresAt: new Date(now.getTime() + 60_000),
      }),
    );
    await database.dataSource.manager.insert(EmailVerificationToken, rows);
    await expect(cleanup()).resolves.toBe(0);
    await database.verification.request(fixture.user.id);
    expect(database.sendVerification).not.toHaveBeenCalled();
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(5);
  });

  it.each(["expired", "consumed"] as const)(
    "keeps recently %s proof invalid even though retention preserves its row",
    async (state) => {
      const token: string = randomBytes(32).toString("base64url");
      const row: EmailVerificationToken = historical({
        tokenDigest: createSha256Digest(token),
        createdAt: new Date(now.getTime() - 60_000),
        expiresAt: new Date(now.getTime() + (state === "expired" ? -1 : 60_000)),
        consumedAt: state === "consumed" ? new Date(now.getTime() - 1) : null,
      });
      await database.dataSource.manager.insert(EmailVerificationToken, row);
      await expect(cleanup()).resolves.toBe(0);
      await expect(database.service.verifyEmail(token)).rejects.toBeInstanceOf(BadRequestException);
      expect(await database.dataSource.getRepository(EmailVerificationToken).existsBy({ id: row.id })).toBe(true);
    },
  );
});
