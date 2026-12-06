import { UserStatus } from "@enums/user-status.enum.ts";
import { BadRequestException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import type { QueryRunner } from "typeorm";
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { AuthService, type LoginResult } from "../../src/auth/auth.service.js";
import { LoginDto } from "../../src/auth/dto/login.dto.js";
import { EmailVerificationToken } from "../../src/auth/entities/email-verification-token.entity.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import * as databaseTime from "../../src/database/database-time.js";
import { ApiCode } from "../../src/http/api-response.js";
import { input, password, useAuthDatabase, type AuthDatabase } from "./support/auth-database.js";
import { ControlledSessionService } from "./support/controlled-session.service.js";
import { createVerificationFixture, type VerificationFixture } from "./support/email-verification.js";

describe("Email confirmation with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("confirms over HTTP, rejects replay, revokes all prior sessions and allows fresh active login", async () => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    const second: LoginResult = await database.service.login(LoginDto.fromUnknown({ email: input.email, password }));
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const response: request.Response = await request(app.getHttpServer())
        .post("/auth/email-verification/confirm")
        .send({ token: fixture.token })
        .expect(200)
        .expect("Cache-Control", "no-store");
      expect(response.body).toMatchObject({ code: ApiCode.OK, data: null });
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(response.text).not.toContain(fixture.token);
      const stored: User = await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id });
      const consumed: EmailVerificationToken = await database.dataSource
        .getRepository(EmailVerificationToken)
        .findOneByOrFail({ id: fixture.verification.id });
      expect(stored.status).toBe(UserStatus.ACTIVE);
      expect(stored.emailVerifiedAt).toEqual(consumed.consumedAt);
      expect(consumed.consumedAt).not.toBeNull();
      await expect(database.service.resolveSession(fixture.credential)).resolves.toBeNull();
      await expect(database.service.resolveSession(second.session.credential)).resolves.toBeNull();
      const sessions: Session[] = await database.dataSource.getRepository(Session).findBy({ userId: stored.id });
      expect(sessions).toHaveLength(2);
      expect(sessions.every((session) => session.revokedAt !== null)).toBe(true);
      await request(app.getHttpServer())
        .get("/auth/me")
        .set("Cookie", `tenantflow_session_dev=${fixture.credential}`)
        .expect(401);
      const replay: request.Response = await request(app.getHttpServer())
        .post("/auth/email-verification/confirm")
        .send({ token: fixture.token })
        .expect(400);
      expect(replay.body).toEqual({
        code: ApiCode.INVALID_INPUT,
        message: "Invalid or expired verification link.",
        data: null,
      });
      const login: request.Response = await request(app.getHttpServer())
        .post("/auth/login")
        .send({ email: input.email, password })
        .expect(200);
      expect(login.body.data.user).toMatchObject({ status: UserStatus.ACTIVE, emailVerified: true });
    } finally {
      await app.close();
    }
  });

  it.each([-1, 0, 1])("checks expiry at offset %i ms using a controlled database clock", async (offset) => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(
      new Date(fixture.verification.expiresAt.getTime() + offset),
    );
    if (offset < 0) {
      await expect(database.service.verifyEmail(fixture.token)).resolves.toBeUndefined();
    } else {
      await expect(database.service.verifyEmail(fixture.token)).rejects.toBeInstanceOf(BadRequestException);
      expect((await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).status).toBe(
        UserStatus.PENDING_VERIFICATION,
      );
      expect(
        (
          await database.dataSource
            .getRepository(EmailVerificationToken)
            .findOneByOrFail({ id: fixture.verification.id })
        ).consumedAt,
      ).toBeNull();
    }
  });

  it.each([UserStatus.ACTIVE, UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED])(
    "cannot activate an account currently %s",
    async (status) => {
      const fixture: VerificationFixture = await createVerificationFixture(database);
      await database.dataSource.getRepository(User).update(fixture.user.id, {
        status,
        emailVerifiedAt: status === UserStatus.ACTIVE ? fixture.user.createdAt : null,
        deletedAt: status === UserStatus.DELETED ? fixture.user.createdAt : null,
      });
      await expect(database.service.verifyEmail(fixture.token)).rejects.toBeInstanceOf(BadRequestException);
      expect(
        (
          await database.dataSource
            .getRepository(EmailVerificationToken)
            .findOneByOrFail({ id: fixture.verification.id })
        ).consumedAt,
      ).toBeNull();
    },
  );

  it("rejects an old email snapshot without consuming the token", async () => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    await database.dataSource.getRepository(User).update(fixture.user.id, {
      email: "changed@example.com",
      emailCanonical: "changed@example.com",
    });
    await expect(database.service.verifyEmail(fixture.token)).rejects.toBeInstanceOf(BadRequestException);
    expect(
      (await database.dataSource.getRepository(EmailVerificationToken).findOneByOrFail({ id: fixture.verification.id }))
        .consumedAt,
    ).toBeNull();
  });

  it("rejects an already-consumed token even while the account is pending", async () => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    await database.dataSource.getRepository(EmailVerificationToken).update(fixture.verification.id, {
      consumedAt: fixture.verification.createdAt,
    });
    await expect(database.service.verifyEmail(fixture.token)).rejects.toBeInstanceOf(BadRequestException);
    expect((await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).status).toBe(
      UserStatus.PENDING_VERIFICATION,
    );
  });

  it.each(["revocation", "commit"])(
    "rolls all writes back on a %s failure and permits a later retry",
    async (stage) => {
      const fixture: VerificationFixture = await createVerificationFixture(database);
      const failure: Error = new Error("synthetic verification failure");
      let commit: MockInstance | undefined;
      let createRunner: MockInstance | undefined;
      const controlled: AuthService = new AuthService(
        new PasswordBlocklistService(),
        database.passwords,
        new ControlledSessionService({
          afterRevokeAll: async () => {
            if (stage === "revocation") {
              throw failure;
            }
          },
        }),
        database.dataSource,
        database.verification,
      );
      if (stage === "commit") {
        const runner: QueryRunner = database.dataSource.createQueryRunner();
        commit = vi.spyOn(runner, "commitTransaction").mockRejectedValue(failure);
        createRunner = vi.spyOn(database.dataSource, "createQueryRunner").mockReturnValueOnce(runner);
      }
      try {
        await expect(controlled.verifyEmail(fixture.token)).rejects.toBe(failure);
      } finally {
        createRunner?.mockRestore();
        commit?.mockRestore();
      }
      expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).toEqual(
        fixture.user,
      );
      expect(
        (
          await database.dataSource
            .getRepository(EmailVerificationToken)
            .findOneByOrFail({ id: fixture.verification.id })
        ).consumedAt,
      ).toBeNull();
      expect(await database.dataSource.getRepository(Session).findOneByOrFail({ id: fixture.session.id })).toEqual(
        fixture.session,
      );
      await expect(database.service.verifyEmail(fixture.token)).resolves.toBeUndefined();
    },
  );

  it("allows exactly one of two confirmations queued on the same user lock", async () => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();
    let outcomes: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [fixture.user.id]);
      outcomes = Promise.allSettled([
        database.service.verifyEmail(fixture.token),
        database.service.verifyEmail(fixture.token),
      ]);
      await database.waitForBlockedResolution(2);
      await blocker.commitTransaction();
      const results: PromiseSettledResult<void>[] = await outcomes;
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      const rejected: PromiseRejectedResult[] = results.filter((result) => result.status === "rejected");
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(BadRequestException);
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await outcomes;
      await blocker.release();
    }
  });

  it.each(["account", "consumed", "expired"])("rechecks %s state changed during a real lock wait", async (change) => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();
    let outcome: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      if (change === "account") {
        await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [fixture.user.id]);
      } else {
        await blocker.query("SELECT id FROM email_verification_token WHERE id = $1 FOR UPDATE", [
          fixture.verification.id,
        ]);
      }
      outcome = Promise.allSettled([database.service.verifyEmail(fixture.token)]);
      await database.waitForBlockedResolution();
      if (change === "account") {
        await blocker.query("UPDATE users SET status = 'frozen' WHERE id = $1", [fixture.user.id]);
      } else if (change === "consumed") {
        await blocker.query("UPDATE email_verification_token SET consumed_at = clock_timestamp() WHERE id = $1", [
          fixture.verification.id,
        ]);
      } else {
        await blocker.query(
          "UPDATE email_verification_token SET expires_at = date_trunc('milliseconds', clock_timestamp()) - interval '1 millisecond' WHERE id = $1",
          [fixture.verification.id],
        );
      }
      await blocker.commitTransaction();
      const result: PromiseSettledResult<void> = (await outcome)[0];
      expect(result.status).toBe("rejected");
      if (result.status === "rejected") {
        expect(result.reason).toBeInstanceOf(BadRequestException);
      }
      expect(
        (await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).emailVerifiedAt,
      ).toBeNull();
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await outcome;
      await blocker.release();
    }
  });
});
