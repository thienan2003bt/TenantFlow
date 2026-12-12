import { UserStatus } from "@enums/user-status.enum.ts";
import { Logger } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomUUID } from "node:crypto";
import request from "supertest";
import type { EntityManager, QueryRunner } from "typeorm";
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { LoginDto } from "../../src/auth/dto/login.dto.js";
import { PASSWORD_RESET_REQUEST_MESSAGE } from "../../src/auth/dto/auth-response.dto.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { PasswordResetToken } from "../../src/auth/entities/password-reset-token.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { PasswordResetService } from "../../src/auth/password-reset.service.js";
import { createPasswordResetToken } from "../../src/auth/password-reset-token.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import * as databaseTime from "../../src/database/database-time.js";
import { MailDeliveryUnavailableError } from "../../src/errors/mail-delivery-unavailable.error.js";
import { ApiCode } from "../../src/http/api-response.js";
import type { MailMessage } from "../../src/mailer/mail-message.js";
import { createSha256Digest } from "../../src/utils/hash.utils.js";
import { input, password, useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { ControlledSessionService } from "./support/controlled-session.service.js";
import { createPasswordResetFixture, type PasswordResetFixture } from "./support/password-reset.js";
import { TransactionBarrier } from "./support/transaction-barrier.js";

describe("Password reset issuance with isolated PostgreSQL and doubled SMTP", () => {
  const database: AuthDatabase = useAuthDatabase();
  afterEach(async () => {
    await database.dispatcher.waitForIdle();
    vi.restoreAllMocks();
  });

  async function seed(user: User, createdAt: Date, retired: boolean = false): Promise<void> {
    await database.dataSource.getRepository(PasswordResetToken).insert({
      id: randomUUID(),
      userId: user.id,
      emailCanonical: user.emailCanonical,
      tokenDigest: createSha256Digest(createPasswordResetToken()),
      createdAt,
      expiresAt: new Date(createdAt.getTime() + 30 * 60_000),
      consumedAt: retired ? new Date(createdAt.getTime() + 1) : null,
      invalidatedAt: null,
    });
  }

  function proof(message: MailMessage): string {
    const match: RegExpMatchArray | null = message.text.match(/https?:\/\/[^\s]+/);
    if (match === null) {
      throw new Error("Reset mail fixture has no navigation link.");
    }
    const token: string | null = new URLSearchParams(new URL(match[0]).hash.slice(1)).get("token");
    if (token === null) {
      throw new Error("Reset mail fixture has no proof fragment.");
    }
    return token;
  }

  it("admits a public request, issues digest-only proof and completes reset plus notice over HTTP", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const app: NestExpressApplication = await database.createHttpApp();
    const replacement: string = "Allowed-Requested-Reset-7391!";
    try {
      const response: request.Response = await request(app.getHttpServer())
        .post("/auth/password-reset/request")
        .send({ email: "  ALICE.SMITH+REGISTER@example.com  " })
        .expect(202);
      expect(response.body).toEqual({ code: ApiCode.ACCEPTED, message: PASSWORD_RESET_REQUEST_MESSAGE, data: null });
      await database.dispatcher.waitForIdle();
      expect(database.sendVerification).toHaveBeenCalledOnce();
      const message: MailMessage = database.sendVerification.mock.calls[0][0];
      const token: string = proof(message);
      expect(message.to).toBe(fixture.user.email);
      const stored: PasswordResetToken = await database.dataSource
        .getRepository(PasswordResetToken)
        .createQueryBuilder("reset")
        .addSelect("reset.tokenDigest")
        .where("reset.userId = :userId", { userId: fixture.user.id })
        .getOneOrFail();
      expect(stored.tokenDigest).toBe(createSha256Digest(token));
      expect(stored.expiresAt.getTime() - stored.createdAt.getTime()).toBe(30 * 60_000);
      expect(response.text).not.toContain(token);
      await request(app.getHttpServer())
        .post("/auth/password-reset/confirm")
        .send({ token, password: replacement })
        .expect(200);
      await database.dispatcher.waitForIdle();
      expect(database.sendVerification.mock.calls[1][0].subject).toBe("Your TenantFlow password changed");
      expect(JSON.stringify(database.sendVerification.mock.calls[1][0])).not.toContain(token);
      await expect(database.service.resolveSession(fixture.credential)).resolves.toBeNull();
      await expect(database.service.login(LoginDto.fromUnknown({ email: input.email, password }))).rejects.toThrow();
      await expect(
        database.service.login(LoginDto.fromUnknown({ email: input.email, password: replacement })),
      ).resolves.toMatchObject({ user: { id: fixture.user.id } });
    } finally {
      await app.close();
    }
  });

  it("commits proof before SMTP and returns public acceptance while SMTP is still pending", async () => {
    const user: User = await database.createPendingUser();
    let release!: () => void;
    const held: Promise<void> = new Promise<void>((resolve) => {
      release = resolve;
    });
    database.sendVerification.mockImplementationOnce(async () => {
      expect(await database.dataSource.getRepository(PasswordResetToken).countBy({ userId: user.id })).toBe(1);
      await held;
    });
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      await request(app.getHttpServer()).post("/auth/password-reset/request").send({ email: input.email }).expect(202);
    } finally {
      release();
      await database.dispatcher.waitForIdle();
      await app.close();
    }
    expect(database.sendVerification).toHaveBeenCalledOnce();
  });

  it.each(["unknown", "inactive", "frozen", "deleted", "credential"])(
    "returns the same public acceptance for %s accounts",
    async (kind) => {
      if (kind !== "unknown") {
        const user: User = await database.createPendingUser();
        if (kind === "credential") {
          await database.dataSource.getRepository(PasswordCredential).delete({ userId: user.id });
        } else {
          const status: UserStatus =
            kind === "inactive" ? UserStatus.INACTIVE : kind === "frozen" ? UserStatus.FROZEN : UserStatus.DELETED;
          await database.dataSource
            .getRepository(User)
            .update(user.id, { status, deletedAt: kind === "deleted" ? user.createdAt : null });
        }
      }
      const app: NestExpressApplication = await database.createHttpApp();
      try {
        const response: request.Response = await request(app.getHttpServer())
          .post("/auth/password-reset/request")
          .send({ email: input.email })
          .expect(202);
        expect(response.body).toEqual({ code: ApiCode.ACCEPTED, message: PASSWORD_RESET_REQUEST_MESSAGE, data: null });
        await database.dispatcher.waitForIdle();
        expect(database.sendVerification).not.toHaveBeenCalled();
        expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(0);
      } finally {
        await app.close();
      }
    },
  );

  it("issues proof for active verified accounts without changing their state", async () => {
    const user: User = await database.createPendingUser();
    await database.dataSource
      .getRepository(User)
      .update(user.id, { status: UserStatus.ACTIVE, emailVerifiedAt: user.createdAt });
    const before: User = await database.dataSource.getRepository(User).findOneByOrFail({ id: user.id });
    await database.reset.request(input.email);
    expect(database.sendVerification).toHaveBeenCalledOnce();
    expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: user.id })).toEqual(before);
  });

  it.each([59_999, 60_000, 60_001])("enforces exact sixty-second cooldown at age %i ms", async (age) => {
    const user: User = await database.createPendingUser();
    const now: Date = await databaseTime.getDatabaseTimestamp(database.dataSource.manager);
    await seed(user, new Date(now.getTime() - age));
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(now);
    await database.reset.request(input.email);
    expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(age < 60_000 ? 1 : 2);
    expect(database.sendVerification).toHaveBeenCalledTimes(age < 60_000 ? 0 : 1);
  });

  it.each([-1, 0, 1])(
    "counts retired proof and releases the exact rolling-hour boundary at offset %i ms",
    async (offset) => {
      const user: User = await database.createPendingUser();
      const now: Date = await databaseTime.getDatabaseTimestamp(database.dataSource.manager);
      await seed(user, new Date(now.getTime() - 3_600_000 + offset), true);
      for (const minutes of [10, 20, 30, 40]) {
        await seed(user, new Date(now.getTime() - minutes * 60_000), true);
      }
      vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(now);
      await database.reset.request(input.email);
      expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(offset > 0 ? 5 : 6);
      expect(database.sendVerification).toHaveBeenCalledTimes(offset > 0 ? 0 : 1);
    },
  );

  it("does not issue again after a clock regression", async () => {
    const user: User = await database.createPendingUser();
    const now: Date = await databaseTime.getDatabaseTimestamp(database.dataSource.manager);
    await seed(user, new Date(now.getTime() + 1));
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(now);
    await database.reset.request(input.email);
    expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(1);
    expect(database.sendVerification).not.toHaveBeenCalled();
  });

  it("retains committed proof and quota after uncertain SMTP failure without automatic retry", async () => {
    await database.createPendingUser();
    const failure: MailDeliveryUnavailableError = new MailDeliveryUnavailableError();
    database.sendVerification.mockRejectedValueOnce(failure);
    await expect(database.reset.request(input.email)).rejects.toBe(failure);
    expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(1);
    await database.reset.request(input.email);
    expect(database.sendVerification).toHaveBeenCalledOnce();
    expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(1);
  });

  it("returns 202 and logs only a static warning after a background delivery failure", async () => {
    await database.createPendingUser();
    const warn: MockInstance = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    database.sendVerification.mockRejectedValueOnce(new Error("private SMTP details"));
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      await request(app.getHttpServer()).post("/auth/password-reset/request").send({ email: input.email }).expect(202);
      await database.dispatcher.waitForIdle();
      expect(warn).toHaveBeenCalledExactlyOnceWith("Background authentication work could not complete.");
      expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(1);
    } finally {
      await app.close();
    }
  });

  it("keeps reset success after notice delivery fails", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    database.sendVerification.mockRejectedValueOnce(new MailDeliveryUnavailableError());
    await expect(database.reset.confirm(fixture.token, "Allowed-Requested-Reset-7391!")).resolves.toBeUndefined();
    await database.dispatcher.waitForIdle();
    expect(
      (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: fixture.reset.id }))
        .consumedAt,
    ).not.toBeNull();
    await expect(database.service.resolveSession(fixture.credential)).resolves.toBeNull();
  });

  it("does not send or charge quota when issuance commit fails", async () => {
    await database.createPendingUser();
    const runner: QueryRunner = database.dataSource.createQueryRunner();
    const failure: Error = new Error("synthetic issuance commit failure");
    const commit: MockInstance = vi.spyOn(runner, "commitTransaction").mockRejectedValue(failure);
    const createRunner: MockInstance = vi.spyOn(database.dataSource, "createQueryRunner").mockReturnValue(runner);
    try {
      await expect(database.reset.request(input.email)).rejects.toBe(failure);
    } finally {
      createRunner.mockRestore();
      commit.mockRestore();
    }
    expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(0);
    expect(database.sendVerification).not.toHaveBeenCalled();
  });

  it("serializes overlapping issuances using the account lock", async () => {
    const user: User = await database.createPendingUser();
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    let outcomes: Promise<PromiseSettledResult<void>[]> | undefined;
    await blocker.connect();
    await blocker.startTransaction();
    try {
      await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [user.id]);
      outcomes = Promise.allSettled([database.reset.request(input.email), database.reset.request(input.email)]);
      await database.waitForBlockedResolution(2);
      await blocker.commitTransaction();
      expect((await outcomes).every((outcome) => outcome.status === "fulfilled")).toBe(true);
      expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(1);
      expect(database.sendVerification).toHaveBeenCalledOnce();
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await outcomes;
      await blocker.release();
    }
  });

  it("rechecks account eligibility after waiting for a concurrent writer", async () => {
    const user: User = await database.createPendingUser();
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    let outcome: Promise<PromiseSettledResult<void>[]> | undefined;
    await blocker.connect();
    await blocker.startTransaction();
    try {
      await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [user.id]);
      outcome = Promise.allSettled([database.reset.request(input.email)]);
      await database.waitForBlockedResolution();
      await blocker.query("UPDATE users SET status = 'frozen' WHERE id = $1", [user.id]);
      await blocker.commitTransaction();
      expect((await outcome)[0].status).toBe("fulfilled");
      expect(await database.dataSource.getRepository(PasswordResetToken).count()).toBe(0);
      expect(database.sendVerification).not.toHaveBeenCalled();
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await outcome;
      await blocker.release();
    }
  });

  it.each(["request", "confirmation"])("preserves reset policy when %s holds the account lock first", async (first) => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const barrier: TransactionBarrier = new TransactionBarrier();
    const originalClock: typeof databaseTime.getDatabaseTimestamp = databaseTime.getDatabaseTimestamp;
    let issuance: Promise<PromiseSettledResult<void>[]> | undefined;
    let confirmation: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      if (first === "request") {
        vi.spyOn(databaseTime, "getDatabaseTimestamp").mockImplementationOnce(
          async (manager: EntityManager): Promise<Date> => {
            const now: Date = await originalClock(manager);
            await barrier.pause();
            return now;
          },
        );
        issuance = Promise.allSettled([database.reset.request(input.email)]);
        await barrier.waitForEntry();
        confirmation = Promise.allSettled([database.reset.confirm(fixture.token, "Allowed-Requested-Reset-7391!")]);
      } else {
        const controlled: PasswordResetService = new PasswordResetService(
          database.dataSource,
          database.passwords,
          new PasswordBlocklistService(),
          new ControlledSessionService({ afterRevokeAll: () => barrier.pause() }),
          database.dispatcher,
          database.resetMail,
        );
        confirmation = Promise.allSettled([controlled.confirm(fixture.token, "Allowed-Requested-Reset-7391!")]);
        await barrier.waitForEntry();
        issuance = Promise.allSettled([database.reset.request(input.email)]);
      }
      await database.waitForBlockedResolution();
    } finally {
      barrier.release();
      await issuance;
      await confirmation;
    }
    expect((await issuance!)[0].status).toBe("fulfilled");
    expect((await confirmation!)[0].status).toBe("fulfilled");
    const issued: PasswordResetToken[] = await database.dataSource.getRepository(PasswordResetToken).find();
    expect(issued).toHaveLength(2);
    const sibling: PasswordResetToken | undefined = issued.find((token) => token.id !== fixture.reset.id);
    expect(sibling).toBeDefined();
    expect(sibling!.invalidatedAt !== null).toBe(first === "request");
  });
});
