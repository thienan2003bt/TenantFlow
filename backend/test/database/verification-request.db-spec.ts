import { UserStatus } from "@enums/user-status.enum.ts";
import { BadRequestException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { MoreThan, type EntityManager, type QueryRunner } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { AuthService } from "../../src/auth/auth.service.js";
import { RegisterDto } from "../../src/auth/dto/register.dto.js";
import { EmailVerificationService } from "../../src/auth/email-verification.service.js";
import { EmailVerificationToken } from "../../src/auth/entities/email-verification-token.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import type { MailMessage } from "../../src/mailer/mail-message.js";
import { verificationTokenFromMessage } from "../support/verification-message.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import * as databaseTime from "../../src/database/database-time.js";
import { MailDeliveryUnavailableError } from "../../src/errors/mail-delivery-unavailable.error.js";
import { PersistenceUnavailableError } from "../../src/errors/persistence-unavailable.error.js";
import { ApiCode } from "../../src/http/api-response.js";
import { createSha256Digest } from "../../src/utils/hash.utils.js";
import { password, useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { ControlledSessionService } from "./support/controlled-session.service.js";
import { createVerificationFixture, type VerificationFixture } from "./support/email-verification.js";
import { TransactionBarrier } from "./support/transaction-barrier.js";

describe("Verification issuance with isolated PostgreSQL (delivery doubled)", () => {
  const database: AuthDatabase = useAuthDatabase();
  let app: NestExpressApplication;
  let issuer: EmailVerificationService;
  beforeEach(async () => {
    app = await database.createHttpApp();
    issuer = app.get(EmailVerificationService);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await app?.close();
  });

  async function seed(user: User, dates: Date[]): Promise<void> {
    for (const createdAt of dates) {
      await database.dataSource.getRepository(EmailVerificationToken).insert({
        id: randomUUID(),
        userId: user.id,
        emailCanonical: user.emailCanonical,
        tokenDigest: createSha256Digest(randomBytes(32).toString("base64url")),
        createdAt,
        expiresAt: new Date(createdAt.getTime() + 3_600_000),
        consumedAt: null,
      });
    }
  }

  it("requests over authenticated HTTP, persists only a digest, suppresses immediate resend and confirms the mailed proof", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const response: request.Response = await request(app.getHttpServer())
      .post("/auth/email-verification/request")
      .set("Cookie", `tenantflow_session_dev=${fixture.credential}`)
      .send({})
      .expect(202)
      .expect("Cache-Control", "no-store");
    expect(response.body).toMatchObject({ code: ApiCode.ACCEPTED, data: null });
    expect(database.sendVerification).toHaveBeenCalledTimes(1);
    const message: MailMessage = database.sendVerification.mock.calls[0][0];
    const token: string = verificationTokenFromMessage(message);
    expect(message.to).toBe(fixture.user.email);
    expect(response.text).not.toContain(token);
    const stored: EmailVerificationToken = await database.dataSource
      .getRepository(EmailVerificationToken)
      .findOneByOrFail({ tokenDigest: createSha256Digest(token) });
    expect(stored.tokenDigest).toBeUndefined();
    expect(stored.expiresAt.getTime() - stored.createdAt.getTime()).toBe(3_600_000);
    expect(stored.consumedAt).toBeNull();
    await request(app.getHttpServer())
      .post("/auth/email-verification/request")
      .set("Cookie", `tenantflow_session_dev=${fixture.credential}`)
      .send({})
      .expect(202);
    expect(database.sendVerification).toHaveBeenCalledTimes(1);
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(1);
    await request(app.getHttpServer()).post("/auth/email-verification/confirm").send({ token }).expect(200);
    await expect(database.service.resolveSession(fixture.credential)).resolves.toBeNull();
    expect((await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).status).toBe(
      UserStatus.ACTIVE,
    );
  });

  it("uses the newest row for cooldown when older tokens exist", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const now: Date = await databaseTime.getDatabaseTimestamp(database.dataSource.manager);
    await seed(fixture.user, [new Date(now.getTime() - 600_000), new Date(now.getTime() - 1000)]);
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(now);
    await issuer.request(fixture.user.id);
    expect(database.sendVerification).not.toHaveBeenCalled();
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(2);
  });

  it.each([59_999, 60_000])("checks the resend boundary at %i milliseconds", async (age) => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const now: Date = await databaseTime.getDatabaseTimestamp(database.dataSource.manager);
    await seed(fixture.user, [new Date(now.getTime() - age)]);
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(now);
    await issuer.request(fixture.user.id);
    expect(database.sendVerification).toHaveBeenCalledTimes(age < 60_000 ? 0 : 1);
  });

  it.each([0, 1])("checks the rolling-hour window at offset %i milliseconds", async (offset) => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const now: Date = await databaseTime.getDatabaseTimestamp(database.dataSource.manager);
    await seed(
      fixture.user,
      [3_600_000 - offset, 3_000_000, 2_400_000, 1_800_000, 1_200_000].map((age) => new Date(now.getTime() - age)),
    );
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(now);
    await issuer.request(fixture.user.id);
    expect(database.sendVerification).toHaveBeenCalledTimes(offset === 0 ? 1 : 0);
    expect(
      await database.dataSource.getRepository(EmailVerificationToken).countBy({
        userId: fixture.user.id,
        createdAt: MoreThan(new Date(now.getTime() - 3_600_000)),
      }),
    ).toBe(5);
  });

  it("keeps account quotas independent", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const now: Date = await databaseTime.getDatabaseTimestamp(database.dataSource.manager);
    await seed(fixture.user, [now]);
    await database.createPendingUser(RegisterDto.fromUnknown({ email: "another@example.com", password }));
    const other: User = await database.dataSource
      .getRepository(User)
      .findOneByOrFail({ emailCanonical: "another@example.com" });
    await issuer.request(other.id);
    expect(database.sendVerification).toHaveBeenCalledWith(expect.objectContaining({ to: other.email }));
  });

  it.each([UserStatus.ACTIVE, UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED])(
    "issues no proof for an account currently %s",
    async (status) => {
      const fixture: SessionFixture = await database.createSessionFixture();
      await database.dataSource.getRepository(User).update(fixture.user.id, {
        status,
        emailVerifiedAt: status === UserStatus.ACTIVE ? fixture.user.createdAt : null,
        deletedAt: status === UserStatus.DELETED ? fixture.user.createdAt : null,
      });
      await issuer.request(fixture.user.id);
      expect(database.sendVerification).not.toHaveBeenCalled();
      expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(0);
    },
  );

  it("serializes two issuances queued on the same user lock", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();
    let outcomes: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [fixture.user.id]);
      outcomes = Promise.allSettled([issuer.request(fixture.user.id), issuer.request(fixture.user.id)]);
      await database.waitForBlockedResolution(2);
      await blocker.commitTransaction();
      expect((await outcomes).every((result) => result.status === "fulfilled")).toBe(true);
      expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(1);
      expect(database.sendVerification).toHaveBeenCalledTimes(1);
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await outcomes;
      await blocker.release();
    }
  });

  it("rechecks account eligibility after a real row-lock wait", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();
    let outcome: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [fixture.user.id]);
      outcome = Promise.allSettled([issuer.request(fixture.user.id)]);
      await database.waitForBlockedResolution();
      await blocker.query("UPDATE users SET status = 'frozen' WHERE id = $1", [fixture.user.id]);
      await blocker.commitTransaction();
      expect((await outcome)[0].status).toBe("fulfilled");
      expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(0);
      expect(database.sendVerification).not.toHaveBeenCalled();
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await outcome;
      await blocker.release();
    }
  });

  it("rolls issuance back on commit failure and sends nothing", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const runner: QueryRunner = database.dataSource.createQueryRunner();
    const failure: Error = Object.assign(new Error("synthetic commit failure"), { code: "ECONNRESET" });
    const commit: MockInstance = vi.spyOn(runner, "commitTransaction").mockRejectedValue(failure);
    const create: MockInstance = vi.spyOn(database.dataSource, "createQueryRunner").mockReturnValueOnce(runner);
    try {
      await expect(issuer.request(fixture.user.id)).rejects.toBeInstanceOf(PersistenceUnavailableError);
    } finally {
      create.mockRestore();
      commit.mockRestore();
    }
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(0);
    expect(database.sendVerification).not.toHaveBeenCalled();
  });

  it("retains the committed proof and cooldown after an uncertain SMTP failure", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    database.sendVerification.mockRejectedValueOnce(
      new MailDeliveryUnavailableError(new Error("private SMTP failure")),
    );
    const response: request.Response = await request(app.getHttpServer())
      .post("/auth/email-verification/request")
      .set("Cookie", `tenantflow_session_dev=${fixture.credential}`)
      .send({})
      .expect(503);
    expect(response.text).not.toContain("private");
    const token: string = verificationTokenFromMessage(database.sendVerification.mock.calls[0][0]);
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(1);
    await issuer.request(fixture.user.id);
    expect(database.sendVerification).toHaveBeenCalledTimes(1);
    await expect(database.service.verifyEmail(token)).resolves.toBeUndefined();
  });

  it("makes committed token state visible and releases the user lock before invoking SMTP", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    database.sendVerification.mockImplementationOnce(async (message) => {
      const token: string = verificationTokenFromMessage(message);
      await database.dataSource.transaction(async (manager: EntityManager): Promise<void> => {
        const user: User | null = await manager
          .getRepository(User)
          .findOne({ where: { id: fixture.user.id }, lock: { mode: "pessimistic_write" } });
        expect(user?.status).toBe(UserStatus.PENDING_VERIFICATION);
        expect(
          await manager.getRepository(EmailVerificationToken).countBy({ tokenDigest: createSha256Digest(token) }),
        ).toBe(1);
      });
    });
    await issuer.request(fixture.user.id);
    expect(database.sendVerification).toHaveBeenCalledTimes(1);
  });

  it("preserves older links until confirmation activates the account", async () => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    await issuer.request(fixture.user.id);
    const newToken: string = verificationTokenFromMessage(database.sendVerification.mock.calls[0][0]);
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(2);
    await database.service.verifyEmail(fixture.token);
    await expect(database.service.verifyEmail(newToken)).rejects.toBeInstanceOf(BadRequestException);
  });

  it("cannot issue after a concurrent confirmation commits activation", async () => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    const barrier: TransactionBarrier = new TransactionBarrier();
    const controlled: AuthService = new AuthService(
      new PasswordBlocklistService(),
      database.passwords,
      new ControlledSessionService({ afterRevokeAll: async () => barrier.pause() }),
      database.dataSource,
      database.verification,
    );
    const confirmation: Promise<PromiseSettledResult<void>[]> = Promise.allSettled([
      controlled.verifyEmail(fixture.token),
    ]);
    let issuing: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      await barrier.waitForEntry();
      issuing = Promise.allSettled([issuer.request(fixture.user.id)]);
      await database.waitForBlockedResolution();
    } finally {
      barrier.release();
      await confirmation;
      await issuing;
    }
    expect((await confirmation)[0].status).toBe("fulfilled");
    expect((await issuing)?.[0].status).toBe("fulfilled");
    expect(database.sendVerification).not.toHaveBeenCalled();
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(1);
  });
});
