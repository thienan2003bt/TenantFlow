import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { fileURLToPath } from "node:url";
import { EmailVerificationToken } from "../../src/auth/entities/email-verification-token.entity.js";
import { BadRequestException } from "@nestjs/common";
import { randomBytes, randomUUID } from "node:crypto";
import type { EntityManager, QueryRunner, Repository, SelectQueryBuilder } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { PasswordResetTokenRetentionService } from "../../src/auth/password-reset-token-retention.service.js";
import { PasswordResetToken } from "../../src/auth/entities/password-reset-token.entity.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { RegisterDto } from "../../src/auth/dto/register.dto.js";
import * as databaseTime from "../../src/database/database-time.js";
import { createSha256Digest } from "../../src/utils/hash.utils.js";
import { password, useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { TransactionBarrier } from "./support/transaction-barrier.js";

describe("Password-reset-token retention with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();
  const service: PasswordResetTokenRetentionService = new PasswordResetTokenRetentionService();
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

  function historical(overrides: Partial<PasswordResetToken> = {}): PasswordResetToken {
    const id: string = randomUUID();
    return Object.assign(new PasswordResetToken(), {
      id,
      userId: fixture.user.id,
      emailCanonical: fixture.user.emailCanonical,
      tokenDigest: createSha256Digest(id),
      createdAt: new Date(cutoff.getTime() - 3_600_000),
      expiresAt: cutoff,
      consumedAt: null,
      invalidatedAt: null,
      ...overrides,
    });
  }
  async function cleanup(): Promise<number> {
    return database.dataSource.transaction((manager: EntityManager) => service.cleanup(manager));
  }

  it("retains live and recently invalid proof and returns zero when no rows qualify", async () => {
    const rows: PasswordResetToken[] = [
      historical({ createdAt: new Date(now.getTime() - 60_000), expiresAt: new Date(now.getTime() + 3_600_000) }),
      historical({ createdAt: new Date(now.getTime() - 3_600_000), expiresAt: new Date(now.getTime() - 1) }),
      historical({
        createdAt: new Date(now.getTime() - 60_000),
        expiresAt: new Date(now.getTime() + 3_600_000),
        consumedAt: new Date(now.getTime() - 1),
      }),
    ];
    rows.push(
      historical({
        createdAt: new Date(now.getTime() - 60_000),
        expiresAt: new Date(now.getTime() + 60_000),
        invalidatedAt: new Date(now.getTime() - 1),
      }),
    );
    await database.dataSource.manager.insert(PasswordResetToken, rows);
    await expect(cleanup()).resolves.toBe(0);
    expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(4);
  });

  it.each(["expiry", "consumption", "invalidation"] as const)(
    "includes exact equality at the seven-day %s boundary",
    async (reason) => {
      const rows: PasswordResetToken[] = [-1, 0, 1].map((offset) => {
        const deadline: Date = new Date(cutoff.getTime() + offset);
        return reason === "expiry"
          ? historical({ expiresAt: deadline })
          : historical({
              ...(reason === "consumption" ? { consumedAt: deadline } : { invalidatedAt: deadline }),
              expiresAt: new Date(cutoff.getTime() + 60_000),
            });
      });
      await database.dataSource.manager.insert(PasswordResetToken, rows);
      await expect(cleanup()).resolves.toBe(2);
      expect(await database.dataSource.getRepository(PasswordResetToken).existsBy({ id: rows[0].id })).toBe(false);
      expect(await database.dataSource.getRepository(PasswordResetToken).existsBy({ id: rows[1].id })).toBe(false);
      expect(await database.dataSource.getRepository(PasswordResetToken).existsBy({ id: rows[2].id })).toBe(true);
    },
  );

  it("uses consumption as the first invalidating event rather than waiting seven days after later expiry", async () => {
    const row: PasswordResetToken = historical({
      consumedAt: cutoff,
      expiresAt: new Date(cutoff.getTime() + 3_600_000),
    });
    await database.dataSource.manager.insert(PasswordResetToken, row);
    await expect(cleanup()).resolves.toBe(1);
    expect(await database.dataSource.getRepository(PasswordResetToken).existsBy({ id: row.id })).toBe(false);
  });

  it("counts an old consumed-and-expired token only once", async () => {
    await database.dataSource.manager.insert(
      PasswordResetToken,
      historical({ consumedAt: new Date(cutoff.getTime() - 1) }),
    );
    await expect(cleanup()).resolves.toBe(1);
    await expect(cleanup()).resolves.toBe(0);
  });

  it("deletes at most 100 invalidated rows per invocation and preserves identity, credentials and sessions", async () => {
    const originalHash: string = (await database.getPasswordCredential(fixture.user.id)).passwordHash;
    await database.dataSource.manager.insert(
      PasswordResetToken,
      Array.from({ length: 101 }, () =>
        historical({ invalidatedAt: cutoff, expiresAt: new Date(cutoff.getTime() + 60_000) }),
      ),
    );
    await expect(cleanup()).resolves.toBe(100);
    expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(1);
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
    await database.dataSource.manager.insert(PasswordResetToken, [
      historical(),
      historical({ userId: other.id, emailCanonical: other.emailCanonical }),
    ]);
    await expect(cleanup()).resolves.toBe(2);
    expect(await database.dataSource.getRepository(User).count()).toBe(2);
    expect(await database.dataSource.getRepository(PasswordCredential).count()).toBe(2);
  });

  it("skips locked rows and observes an updated deadline on the next invocation", async () => {
    const row: PasswordResetToken = historical();
    await database.dataSource.manager.insert(PasswordResetToken, row);
    const writer: QueryRunner = database.dataSource.createQueryRunner();
    await writer.connect();
    await writer.startTransaction();
    try {
      await writer.query("SELECT id FROM password_reset_token WHERE id = $1 FOR UPDATE", [row.id]);
      await expect(cleanup()).resolves.toBe(0);
      // Controlled fixture mutation tests lock/recheck safety; production reset tokens are not renewed.
      await writer.manager.update(PasswordResetToken, row.id, { expiresAt: new Date(cutoff.getTime() + 1) });
      await writer.commitTransaction();
      await expect(cleanup()).resolves.toBe(0);
      expect(await database.dataSource.getRepository(PasswordResetToken).existsBy({ id: row.id })).toBe(true);
    } finally {
      if (writer.isTransactionActive) {
        await writer.rollbackTransaction();
      }
      await writer.release();
    }
  });

  it("lets overlapping transactions claim disjoint batches", async () => {
    await database.dataSource.manager.insert(
      PasswordResetToken,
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
    expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(0);
  });

  it("rechecks eligibility in DELETE when a controlled same-transaction fixture mutation changes a candidate", async () => {
    const row: PasswordResetToken = historical();
    await database.dataSource.manager.insert(PasswordResetToken, row);
    await database.dataSource.transaction(async (manager: EntityManager): Promise<void> => {
      const repository: Repository<PasswordResetToken> = manager.getRepository(PasswordResetToken);
      const createQueryBuilder: Repository<PasswordResetToken>["createQueryBuilder"] =
        repository.createQueryBuilder.bind(repository);
      const interception: MockInstance = vi.spyOn(repository, "createQueryBuilder").mockImplementationOnce((alias) => {
        const builder: SelectQueryBuilder<PasswordResetToken> = createQueryBuilder(alias);
        const getMany: SelectQueryBuilder<PasswordResetToken>["getMany"] = builder.getMany.bind(builder);
        vi.spyOn(builder, "getMany").mockImplementationOnce(async () => {
          const candidates: PasswordResetToken[] = await getMany();
          await manager.update(PasswordResetToken, row.id, { expiresAt: new Date(cutoff.getTime() + 1) });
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
    expect(await database.dataSource.getRepository(PasswordResetToken).existsBy({ id: row.id })).toBe(true);
  });

  it("restores deleted proof when the caller rolls back", async () => {
    const row: PasswordResetToken = historical();
    await database.dataSource.manager.insert(PasswordResetToken, row);
    const failure: Error = new Error("synthetic failure before commit");
    await expect(
      database.dataSource.transaction(async (manager: EntityManager): Promise<void> => {
        expect(await service.cleanup(manager)).toBe(1);
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(await database.dataSource.getRepository(PasswordResetToken).existsBy({ id: row.id })).toBe(true);
  });

  it("preserves complete rolling-hour issuance evidence, including recently consumed proof", async () => {
    // Token state is seeded directly to isolate retention/quota behavior from account activation.
    const rows: PasswordResetToken[] = [10, 20, 30, 40, 50].map((minutes, index) =>
      historical({
        createdAt: new Date(now.getTime() - minutes * 60_000),
        consumedAt: index % 2 === 0 ? new Date(now.getTime() - 1) : null,
        invalidatedAt: index % 2 === 1 ? new Date(now.getTime() - 1) : null,
        expiresAt: new Date(now.getTime() + 60_000),
      }),
    );
    await database.dataSource.manager.insert(PasswordResetToken, rows);
    await expect(cleanup()).resolves.toBe(0);
    await database.reset.request(fixture.user.email);
    expect(database.sendVerification).not.toHaveBeenCalled();
    expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(5);
  });

  it.each(["expired", "consumed", "invalidated"] as const)(
    "keeps recently %s proof invalid even though retention preserves its row",
    async (state) => {
      const token: string = randomBytes(32).toString("base64url");
      const row: PasswordResetToken = historical({
        tokenDigest: createSha256Digest(token),
        createdAt: new Date(now.getTime() - 60_000),
        expiresAt: new Date(now.getTime() + (state === "expired" ? -1 : 60_000)),
        consumedAt: state === "consumed" ? new Date(now.getTime() - 1) : null,
        invalidatedAt: state === "invalidated" ? new Date(now.getTime() - 1) : null,
      });
      await database.dataSource.manager.insert(PasswordResetToken, row);
      await expect(cleanup()).resolves.toBe(0);
      await expect(database.reset.confirm(token, "Allowed-Retention-7391!")).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(await database.dataSource.getRepository(PasswordResetToken).existsBy({ id: row.id })).toBe(true);
    },
  );

  it("uses invalidation before later expiry as the first invalidating event", async () => {
    const row: PasswordResetToken = historical({
      invalidatedAt: cutoff,
      expiresAt: new Date(cutoff.getTime() + 60_000),
    });
    await database.dataSource.manager.insert(PasswordResetToken, row);
    await expect(cleanup()).resolves.toBe(1);
    expect(await database.dataSource.getRepository(PasswordResetToken).existsBy({ id: row.id })).toBe(false);
  });

  it("uses expiry even when a sibling was invalidated much later", async () => {
    const row: PasswordResetToken = historical({ invalidatedAt: new Date(now.getTime() - 1) });
    await database.dataSource.manager.insert(PasswordResetToken, row);
    await expect(cleanup()).resolves.toBe(1);
  });

  it("preserves verification proof and complete account/session state", async () => {
    const verification: EmailVerificationToken = Object.assign(new EmailVerificationToken(), {
      id: randomUUID(),
      userId: fixture.user.id,
      emailCanonical: fixture.user.emailCanonical,
      tokenDigest: createSha256Digest(randomUUID()),
      createdAt: new Date(cutoff.getTime() - 60_000),
      expiresAt: cutoff,
      consumedAt: null,
    });
    await database.dataSource.manager.insert(EmailVerificationToken, verification);
    const beforeVerification: EmailVerificationToken = await database.dataSource
      .getRepository(EmailVerificationToken)
      .findOneByOrFail({ id: verification.id });
    const beforeCredential: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
    const beforeSession: Session = await database.dataSource
      .getRepository(Session)
      .findOneByOrFail({ id: fixture.session.id });
    await database.dataSource.manager.insert(PasswordResetToken, historical());
    await expect(cleanup()).resolves.toBe(1);
    expect(
      await database.dataSource.getRepository(EmailVerificationToken).findOneByOrFail({ id: verification.id }),
    ).toEqual(beforeVerification);
    expect(await database.getPasswordCredential(fixture.user.id)).toEqual(beforeCredential);
    expect(await database.dataSource.getRepository(Session).findOneByOrFail({ id: fixture.session.id })).toEqual(
      beforeSession,
    );
    expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).toEqual(
      fixture.user,
    );
  });

  it("runs the compiled maintenance command against only the harness database and really deletes old proof", async () => {
    // The child uses the real database clock, independently of this suite's controlled helper.
    const rows: { now: Date }[] = await database.dataSource.query<{ now: Date }[]>("SELECT clock_timestamp() AS now");
    const actualNow: Date = rows[0].now;
    const old: PasswordResetToken = historical({
      createdAt: new Date(actualNow.getTime() - 9 * 86_400_000),
      expiresAt: new Date(actualNow.getTime() - 8 * 86_400_000),
    });
    const live: PasswordResetToken = historical({
      createdAt: new Date(actualNow.getTime() - 60_000),
      expiresAt: new Date(actualNow.getTime() + 60_000),
    });
    await database.dataSource.manager.insert(PasswordResetToken, [old, live]);
    const result: SpawnSyncReturns<string> = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../../scripts/cleanup-password-reset-tokens.mjs", import.meta.url))],
      {
        cwd: fileURLToPath(new URL("../../", import.meta.url)),
        encoding: "utf8",
        windowsHide: true,
        timeout: 15_000,
        env: {
          ...process.env,
          DB_HOST: process.env.TENANTFLOW_TEST_DB_HOST,
          DB_PORT: process.env.TENANTFLOW_TEST_DB_PORT,
          DB_USERNAME: process.env.TENANTFLOW_TEST_DB_USERNAME,
          DB_PASSWORD: process.env.TENANTFLOW_TEST_DB_PASSWORD,
          DB_NAME: process.env.TENANTFLOW_TEST_DB_NAME,
        },
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe("Deleted 1 password reset token(s) beyond the seven-day retention period.\n");
    expect(await database.dataSource.getRepository(PasswordResetToken).existsBy({ id: old.id })).toBe(false);
    expect(await database.dataSource.getRepository(PasswordResetToken).existsBy({ id: live.id })).toBe(true);
  });
});
