import { UserStatus } from "@enums/user-status.enum.ts";
import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import type { QueryRunner } from "typeorm";
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { AuthService, type LoginResult } from "../../src/auth/auth.service.js";
import { LoginDto } from "../../src/auth/dto/login.dto.js";
import { RegisterDto } from "../../src/auth/dto/register.dto.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { PasswordResetToken } from "../../src/auth/entities/password-reset-token.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { PasswordResetService } from "../../src/auth/password-reset.service.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import * as databaseTime from "../../src/database/database-time.js";
import { ApiCode } from "../../src/http/api-response.js";
import { input, password, useAuthDatabase, type AuthDatabase } from "./support/auth-database.js";
import { ControlledSessionService } from "./support/controlled-session.service.js";
import {
  createPasswordResetFixture,
  issueResetProof,
  type PasswordResetFixture,
  type ResetProof,
} from "./support/password-reset.js";
import { TransactionBarrier } from "./support/transaction-barrier.js";

const replacement: string = "  Allowed-Reset-9137!  ";

describe("Password reset confirmation with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("confirms over HTTP once, invalidates sibling links, revokes every session and preserves other accounts", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const second: LoginResult = await database.service.login(LoginDto.fromUnknown({ email: input.email, password }));
    const sibling: ResetProof = await issueResetProof(database, fixture.user);
    const other: User = await database.createPendingUser(
      RegisterDto.fromUnknown({ email: "other-reset@example.com", password }),
    );
    const otherProof: ResetProof = await issueResetProof(database, other);
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const response: request.Response = await request(app.getHttpServer())
        .post("/auth/password-reset/confirm")
        .send({ token: fixture.token, password: replacement })
        .expect(200)
        .expect("Cache-Control", "no-store");
      expect(response.body).toEqual({ code: ApiCode.OK, message: "Password reset. Sign in to continue.", data: null });
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(response.text).not.toContain(fixture.token);
      expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).toEqual(
        fixture.user,
      );
      expect(
        (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: fixture.reset.id }))
          .consumedAt,
      ).not.toBeNull();
      expect(
        (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: sibling.reset.id }))
          .invalidatedAt,
      ).not.toBeNull();
      expect(
        (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: otherProof.reset.id }))
          .invalidatedAt,
      ).toBeNull();
      await expect(database.service.resolveSession(fixture.credential)).resolves.toBeNull();
      await expect(database.service.resolveSession(second.session.credential)).resolves.toBeNull();
      await request(app.getHttpServer())
        .get("/auth/me")
        .set("Cookie", `tenantflow_session_dev=${fixture.credential}`)
        .expect(401);
      await request(app.getHttpServer())
        .post("/auth/password-reset/confirm")
        .send({ token: fixture.token, password: replacement })
        .expect(400);
      await request(app.getHttpServer())
        .post("/auth/password-reset/confirm")
        .send({ token: sibling.token, password: replacement })
        .expect(400);
      await request(app.getHttpServer()).post("/auth/login").send({ email: input.email, password }).expect(401);
      const login: request.Response = await request(app.getHttpServer())
        .post("/auth/login")
        .send({ email: input.email, password: replacement })
        .expect(200);
      expect(login.body.data.user).toMatchObject({ status: UserStatus.PENDING_VERIFICATION, emailVerified: false });
      expect(
        await database.passwords.verify(password, (await database.getPasswordCredential(other.id)).passwordHash),
      ).toBe(true);
      await database.dispatcher.waitForIdle();
      expect(database.sendVerification).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ to: fixture.user.email, subject: "Your TenantFlow password changed" }),
      );
    } finally {
      await app.close();
    }
  });

  it("preserves active status and existing verification after recovery", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    await database.dataSource
      .getRepository(User)
      .update(fixture.user.id, { status: UserStatus.ACTIVE, emailVerifiedAt: fixture.user.createdAt });
    const before: User = await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id });
    await database.reset.confirm(fixture.token, replacement);
    expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).toEqual(before);
  });

  it.each([-1, 0, 1])("checks the exact expiry boundary at offset %i ms", async (offset) => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(
      new Date(fixture.reset.expiresAt.getTime() + offset),
    );
    if (offset < 0) {
      await expect(database.reset.confirm(fixture.token, replacement)).resolves.toBeUndefined();
    } else {
      await expect(database.reset.confirm(fixture.token, replacement)).rejects.toBeInstanceOf(BadRequestException);
      expect(
        (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: fixture.reset.id }))
          .consumedAt,
      ).toBeNull();
    }
  });

  it.each([UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED])(
    "rejects an account currently %s",
    async (status) => {
      const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
      await database.dataSource
        .getRepository(User)
        .update(fixture.user.id, { status, deletedAt: status === UserStatus.DELETED ? fixture.user.createdAt : null });
      await expect(database.reset.confirm(fixture.token, replacement)).rejects.toBeInstanceOf(BadRequestException);
      expect(
        (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: fixture.reset.id }))
          .consumedAt,
      ).toBeNull();
    },
  );

  it.each(["consumed", "invalidated", "email", "credential", "unknown", "future"])(
    "rejects %s proof without changing the password",
    async (change) => {
      const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
      const original: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
      let token: string = fixture.token;
      if (change === "consumed") {
        await database.dataSource
          .getRepository(PasswordResetToken)
          .update(fixture.reset.id, { consumedAt: fixture.reset.createdAt });
      } else if (change === "invalidated") {
        await database.dataSource
          .getRepository(PasswordResetToken)
          .update(fixture.reset.id, { invalidatedAt: fixture.reset.createdAt });
      } else if (change === "email") {
        await database.dataSource
          .getRepository(User)
          .update(fixture.user.id, { email: "changed-reset@example.com", emailCanonical: "changed-reset@example.com" });
      } else if (change === "credential") {
        await database.dataSource.getRepository(PasswordCredential).delete({ userId: fixture.user.id });
      } else if (change === "unknown") {
        token = Buffer.alloc(32, 8).toString("base64url");
      } else {
        vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(
          new Date(fixture.reset.createdAt.getTime() - 1),
        );
      }
      await expect(database.reset.confirm(token, replacement)).rejects.toBeInstanceOf(BadRequestException);
      if (change !== "credential") {
        expect((await database.getPasswordCredential(fixture.user.id)).passwordHash).toBe(original.passwordHash);
      }
    },
  );

  it.each(["weak", "Password1!"])(
    "preserves proof, password and sessions after rejected replacement %s",
    async (newPassword) => {
      const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
      const original: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
      await expect(database.reset.confirm(fixture.token, newPassword)).rejects.toThrow();
      expect((await database.getPasswordCredential(fixture.user.id)).passwordHash).toBe(original.passwordHash);
      expect(
        (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: fixture.reset.id }))
          .consumedAt,
      ).toBeNull();
      await expect(database.service.resolveSession(fixture.credential)).resolves.not.toBeNull();
    },
  );

  it("invalidates expired and future-created sibling proof without violating timestamp constraints", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const expired: ResetProof = await issueResetProof(database, fixture.user);
    const future: ResetProof = await issueResetProof(database, fixture.user);
    await database.dataSource.query(
      "UPDATE password_reset_token SET created_at = created_at - interval '2 hours', expires_at = expires_at - interval '1 hour' WHERE id = $1",
      [expired.reset.id],
    );
    await database.dataSource.query(
      "UPDATE password_reset_token SET created_at = created_at + interval '2 hours', expires_at = expires_at + interval '3 hours' WHERE id = $1",
      [future.reset.id],
    );
    await database.reset.confirm(fixture.token, replacement);
    const stored: PasswordResetToken = await database.dataSource
      .getRepository(PasswordResetToken)
      .findOneByOrFail({ id: future.reset.id });
    expect(stored.invalidatedAt).toEqual(stored.createdAt);
    expect(
      (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: expired.reset.id }))
        .invalidatedAt,
    ).not.toBeNull();
  });

  it.each(["revocation", "commit"])("rolls every write back after %s failure and permits retry", async (stage) => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const sibling: ResetProof = await issueResetProof(database, fixture.user);
    const original: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
    const failure: Error = new Error("synthetic reset failure");
    const controlled: PasswordResetService = new PasswordResetService(
      database.dataSource,
      database.passwords,
      new PasswordBlocklistService(),
      new ControlledSessionService({
        afterRevokeAll: async () => {
          if (stage === "revocation") {
            throw failure;
          }
        },
      }),
      database.dispatcher,
      database.resetMail,
    );
    let commit: MockInstance | undefined;
    let createRunner: MockInstance | undefined;
    if (stage === "commit") {
      const runner: QueryRunner = database.dataSource.createQueryRunner();
      commit = vi.spyOn(runner, "commitTransaction").mockRejectedValue(failure);
      createRunner = vi.spyOn(database.dataSource, "createQueryRunner").mockReturnValue(runner);
    }
    try {
      await expect(controlled.confirm(fixture.token, replacement)).rejects.toBe(failure);
    } finally {
      createRunner?.mockRestore();
      commit?.mockRestore();
    }
    expect((await database.getPasswordCredential(fixture.user.id)).passwordHash).toBe(original.passwordHash);
    expect(
      (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: fixture.reset.id }))
        .consumedAt,
    ).toBeNull();
    expect(
      (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: sibling.reset.id }))
        .invalidatedAt,
    ).toBeNull();
    await expect(database.service.resolveSession(fixture.credential)).resolves.not.toBeNull();
    await expect(database.reset.confirm(fixture.token, replacement)).resolves.toBeUndefined();
  });

  it.each(["same", "sibling"])("serializes overlapping confirmations of %s proof", async (kind) => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const sibling: ResetProof = await issueResetProof(database, fixture.user);
    const barrier: TransactionBarrier = new TransactionBarrier();
    const controlled: PasswordResetService = new PasswordResetService(
      database.dataSource,
      database.passwords,
      new PasswordBlocklistService(),
      new ControlledSessionService({ afterRevokeAll: () => barrier.pause() }),
      database.dispatcher,
      database.resetMail,
    );
    const first: Promise<PromiseSettledResult<void>[]> = Promise.allSettled([
      controlled.confirm(fixture.token, replacement),
    ]);
    let second: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      await barrier.waitForEntry();
      second = Promise.allSettled([
        database.reset.confirm(kind === "same" ? fixture.token : sibling.token, "Allowed-Other-4271!"),
      ]);
      await database.waitForBlockedResolution();
    } finally {
      barrier.release();
      await first;
      await second;
    }
    expect((await first)[0].status).toBe("fulfilled");
    expect((await second!)[0]).toMatchObject({ status: "rejected", reason: expect.any(BadRequestException) });
    expect(
      await database.passwords.verify(
        replacement,
        (await database.getPasswordCredential(fixture.user.id)).passwordHash,
      ),
    ).toBe(true);
  });

  it.each(["account", "invalidated", "expired"])("rechecks %s state after a real row-lock wait", async (change) => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    let outcome: Promise<PromiseSettledResult<void>[]> | undefined;
    await blocker.connect();
    await blocker.startTransaction();
    try {
      if (change === "account") {
        await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [fixture.user.id]);
      } else {
        await blocker.query("SELECT id FROM password_reset_token WHERE id = $1 FOR UPDATE", [fixture.reset.id]);
      }
      outcome = Promise.allSettled([database.reset.confirm(fixture.token, replacement)]);
      await database.waitForBlockedResolution();
      if (change === "account") {
        await blocker.query("UPDATE users SET status = 'frozen' WHERE id = $1", [fixture.user.id]);
      } else if (change === "invalidated") {
        await blocker.query(
          "UPDATE password_reset_token SET invalidated_at = date_trunc('milliseconds', clock_timestamp()) WHERE id = $1",
          [fixture.reset.id],
        );
      } else {
        await blocker.query(
          "UPDATE password_reset_token SET expires_at = date_trunc('milliseconds', clock_timestamp()) - interval '1 millisecond' WHERE id = $1",
          [fixture.reset.id],
        );
      }
      await blocker.commitTransaction();
      expect((await outcome)[0]).toMatchObject({ status: "rejected", reason: expect.any(BadRequestException) });
      expect(
        (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: fixture.reset.id }))
          .consumedAt,
      ).toBeNull();
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await outcome;
      await blocker.release();
    }
  });

  it.each(["reset", "login"])("handles overlap when %s obtains the user lock first", async (firstOperation) => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const barrier: TransactionBarrier = new TransactionBarrier();
    const sessions: ControlledSessionService = new ControlledSessionService(
      firstOperation === "reset" ? { afterRevokeAll: () => barrier.pause() } : { afterCreate: () => barrier.pause() },
    );
    const controlledReset: PasswordResetService = new PasswordResetService(
      database.dataSource,
      database.passwords,
      new PasswordBlocklistService(),
      sessions,
      database.dispatcher,
      database.resetMail,
    );
    const controlledAuth: AuthService = new AuthService(
      new PasswordBlocklistService(),
      database.passwords,
      sessions,
      database.dataSource,
      database.verification,
    );
    const loginInput: LoginDto = LoginDto.fromUnknown({ email: input.email, password });
    let resetResult: Promise<PromiseSettledResult<void>[]> | undefined;
    let loginResult: Promise<PromiseSettledResult<LoginResult>[]> | undefined;
    try {
      if (firstOperation === "reset") {
        resetResult = Promise.allSettled([controlledReset.confirm(fixture.token, replacement)]);
        await barrier.waitForEntry();
        loginResult = Promise.allSettled([database.service.login(loginInput)]);
      } else {
        loginResult = Promise.allSettled([controlledAuth.login(loginInput)]);
        await barrier.waitForEntry();
        resetResult = Promise.allSettled([database.reset.confirm(fixture.token, replacement)]);
      }
      await database.waitForBlockedResolution();
    } finally {
      barrier.release();
      await resetResult;
      await loginResult;
    }
    expect((await resetResult!)[0].status).toBe("fulfilled");
    const login: PromiseSettledResult<LoginResult> = (await loginResult!)[0];
    if (firstOperation === "reset") {
      expect(login).toMatchObject({ status: "rejected", reason: expect.any(UnauthorizedException) });
    } else {
      expect(login.status).toBe("fulfilled");
      if (login.status === "fulfilled") {
        await expect(database.service.resolveSession(login.value.session.credential)).resolves.toBeNull();
      }
    }
  });
});
