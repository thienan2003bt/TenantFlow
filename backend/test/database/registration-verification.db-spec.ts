import { Logger } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { type EntityManager, type QueryRunner } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { UserStatus } from "@enums/user-status.enum.ts";
import { EmailVerificationService } from "../../src/auth/email-verification.service.js";
import { EmailVerificationToken } from "../../src/auth/entities/email-verification-token.entity.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { MailDeliveryUnavailableError } from "../../src/errors/mail-delivery-unavailable.error.js";
import { ApiCode } from "../../src/http/api-response.js";
import type { MailMessage } from "../../src/mailer/mail-message.js";
import { createSha256Digest } from "../../src/utils/hash.utils.js";
import * as databaseTime from "../../src/database/database-time.js";
import { verificationTokenFromMessage } from "../support/verification-message.js";
import { input, password, useAuthDatabase, type AuthDatabase } from "./support/auth-database.js";
import { TransactionBarrier } from "./support/transaction-barrier.js";

describe("Initial registration verification with isolated PostgreSQL (SMTP doubled)", () => {
  const database: AuthDatabase = useAuthDatabase();
  let app: NestExpressApplication;
  beforeEach(async () => {
    vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    app = await database.createHttpApp();
  });
  afterEach(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });

  function register(): request.Test {
    return request(app.getHttpServer()).post("/auth/register").send({ email: input.email, password });
  }
  async function login(): Promise<string> {
    const response: request.Response = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: input.email, password })
      .expect(200);
    const cookies: string[] = response.headers["set-cookie"] as unknown as string[];
    return cookies[0].split(";")[0];
  }
  async function assertPendingAccount(): Promise<User> {
    const user: User = await database.dataSource
      .getRepository(User)
      .findOneByOrFail({ emailCanonical: input.email.toLowerCase() });
    expect(user.status).toBe(UserStatus.PENDING_VERIFICATION);
    expect(user.emailVerifiedAt).toBeNull();
    const credential: PasswordCredential = await database.getPasswordCredential(user.id);
    expect(await database.passwords.verify(password, credential.passwordHash)).toBe(true);
    return user;
  }
  function assertAccepted(response: request.Response): void {
    expect(response.status).toBe(202);
    expect(response.body).toEqual({ code: ApiCode.ACCEPTED, message: "Registration request accepted.", data: null });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["set-cookie"]).toBeUndefined();
  }

  it("issues initial proof, shares resend cooldown, confirms the mailed link and requires fresh login", async () => {
    const response: request.Response = await register();
    assertAccepted(response);
    const user: User = await assertPendingAccount();
    expect(await database.dataSource.getRepository(Session).count()).toBe(0);
    expect(database.sendVerification).toHaveBeenCalledTimes(1);
    const message: MailMessage = database.sendVerification.mock.calls[0][0];
    const token: string = verificationTokenFromMessage(message);
    expect(message.to).toBe(user.email);
    expect(response.text).not.toContain(token);
    const stored: EmailVerificationToken = await database.dataSource
      .getRepository(EmailVerificationToken)
      .findOneByOrFail({ tokenDigest: createSha256Digest(token) });
    expect(stored.userId).toBe(user.id);
    expect(stored.expiresAt.getTime() - stored.createdAt.getTime()).toBe(3_600_000);
    const cookie: string = await login();
    await request(app.getHttpServer())
      .post("/auth/email-verification/request")
      .set("Cookie", cookie)
      .send({})
      .expect(202);
    expect(database.sendVerification).toHaveBeenCalledTimes(1);
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(1);
    await request(app.getHttpServer()).post("/auth/email-verification/confirm").send({ token }).expect(200);
    await request(app.getHttpServer()).get("/auth/me").set("Cookie", cookie).expect(401);
    await request(app.getHttpServer()).post("/auth/email-verification/confirm").send({ token }).expect(400);
    const fresh: request.Response = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: input.email, password })
      .expect(200);
    expect(fresh.body.data.user).toMatchObject({ id: user.id, status: UserStatus.ACTIVE, emailVerified: true });
  });

  it("counts initial issuance toward the shared five-per-hour limit", async () => {
    let now: Date = await databaseTime.getDatabaseTimestamp(database.dataSource.manager);
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockImplementation(async () => now);
    assertAccepted(await register());
    const user: User = await assertPendingAccount();
    for (let index: number = 0; index < 4; index += 1) {
      now = new Date(now.getTime() + 60_000);
      await database.verification.request(user.id);
    }
    now = new Date(now.getTime() + 60_000);
    await database.verification.request(user.id);
    expect(database.sendVerification).toHaveBeenCalledTimes(5);
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(5);
  });

  it("retains account, valid proof and issuance quota after uncertain SMTP failure", async () => {
    database.sendVerification.mockRejectedValueOnce(
      new MailDeliveryUnavailableError(new Error("private SMTP details")),
    );
    const response: request.Response = await register();
    assertAccepted(response);
    await assertPendingAccount();
    expect(await database.dataSource.getRepository(Session).count()).toBe(0);
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(1);
    const token: string = verificationTokenFromMessage(database.sendVerification.mock.calls[0][0]);
    const cookie: string = await login();
    await request(app.getHttpServer())
      .post("/auth/email-verification/request")
      .set("Cookie", cookie)
      .send({})
      .expect(202);
    expect(database.sendVerification).toHaveBeenCalledTimes(1);
    await request(app.getHttpServer()).post("/auth/email-verification/confirm").send({ token }).expect(200);
  });

  it("preserves the account when token persistence fails and permits authenticated recovery", async () => {
    await database.dataSource
      .query(`CREATE FUNCTION registration_token_unavailable() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION USING ERRCODE = '08006', MESSAGE = 'private synthetic token failure'; END; $$`);
    try {
      await database.dataSource.query(
        "CREATE TRIGGER registration_token_unavailable BEFORE INSERT ON email_verification_token FOR EACH ROW EXECUTE FUNCTION registration_token_unavailable()",
      );
      assertAccepted(await register());
      await assertPendingAccount();
      expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(0);
      expect(database.sendVerification).not.toHaveBeenCalled();
    } finally {
      await database.dataSource.query(
        "DROP TRIGGER IF EXISTS registration_token_unavailable ON email_verification_token",
      );
      await database.dataSource.query("DROP FUNCTION IF EXISTS registration_token_unavailable()");
    }
    const cookie: string = await login();
    await request(app.getHttpServer())
      .post("/auth/email-verification/request")
      .set("Cookie", cookie)
      .send({})
      .expect(202);
    expect(database.sendVerification).toHaveBeenCalledTimes(1);
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(1);
  });

  it("sends nothing when the account commit fails and rolls back both records", async () => {
    const runner: QueryRunner = database.dataSource.createQueryRunner();
    const failure: Error = Object.assign(new Error("private synthetic account commit failure"), { code: "ECONNRESET" });
    const commit: MockInstance = vi.spyOn(runner, "commitTransaction").mockRejectedValueOnce(failure);
    const create: MockInstance = vi.spyOn(database.dataSource, "createQueryRunner").mockReturnValueOnce(runner);
    try {
      const response: request.Response = await register();
      expect(response.status).toBe(503);
      expect(response.body).toMatchObject({ code: ApiCode.SERVICE_UNAVAILABLE, data: null });
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(response.text).not.toContain("private");
    } finally {
      create.mockRestore();
      commit.mockRestore();
    }
    expect(await database.dataSource.getRepository(User).count()).toBe(0);
    expect(await database.dataSource.getRepository(PasswordCredential).count()).toBe(0);
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(0);
    expect(database.sendVerification).not.toHaveBeenCalled();
  });

  it("commits account, credentials and proof and releases locks before invoking SMTP", async () => {
    database.sendVerification.mockImplementationOnce(async (message: MailMessage): Promise<void> => {
      const token: string = verificationTokenFromMessage(message);
      await database.dataSource.transaction(async (manager: EntityManager): Promise<void> => {
        await manager.query("SET LOCAL lock_timeout = '1s'");
        const user: User | null = await manager.getRepository(User).findOne({
          where: { emailCanonical: input.email.toLowerCase() },
          lock: { mode: "pessimistic_write" },
        });
        expect(user).not.toBeNull();
        expect(await manager.getRepository(PasswordCredential).countBy({ userId: user!.id })).toBe(1);
        expect(
          await manager.getRepository(EmailVerificationToken).countBy({ tokenDigest: createSha256Digest(token) }),
        ).toBe(1);
      });
    });
    assertAccepted(await register());
    expect(database.sendVerification).toHaveBeenCalledTimes(1);
  });

  it("serializes initial delivery and authenticated resend against the same user quota", async () => {
    const initial: TransactionBarrier = new TransactionBarrier();
    const original: EmailVerificationService["request"] = database.verification.request.bind(database.verification);
    vi.spyOn(database.verification, "request").mockImplementationOnce(async (userId: string): Promise<void> => {
      await initial.pause();
      await original(userId);
    });
    const registration: Promise<request.Response> = register().then((response: request.Response) => response);
    const runner: QueryRunner = database.dataSource.createQueryRunner();
    let resend: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      await initial.waitForEntry();
      const user: User = await assertPendingAccount();
      await runner.connect();
      await runner.startTransaction();
      await runner.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [user.id]);
      // Call the service directly for the overlap; the HTTP SessionGuard would also wait on this row.
      resend = Promise.allSettled([original(user.id)]);
      initial.release();
      await database.waitForBlockedResolution(2);
      await runner.commitTransaction();
      assertAccepted(await registration);
      expect((await resend)[0].status).toBe("fulfilled");
      expect(database.sendVerification).toHaveBeenCalledTimes(1);
      expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(1);
    } finally {
      initial.release();
      if (runner.isTransactionActive) {
        await runner.rollbackTransaction();
      }
      await Promise.allSettled([registration, ...(resend === undefined ? [] : [resend])]);
      await runner.release();
    }
  });
});
