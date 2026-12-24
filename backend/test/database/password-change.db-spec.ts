import { UserStatus } from "@enums/user-status.enum.ts";
import { UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import type { QueryRunner } from "typeorm";
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { LoginResult } from "../../src/auth/auth.service.js";
import { LoginDto } from "../../src/auth/dto/login.dto.js";
import { RegisterDto } from "../../src/auth/dto/register.dto.js";
import { PasswordResetToken } from "../../src/auth/entities/password-reset-token.entity.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { PasswordChangeService } from "../../src/auth/password-change-service.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import type { AuthenticatedCaller } from "../../src/auth/session.service.js";
import * as databaseTime from "../../src/database/database-time.js";
import { input, password, useAuthDatabase, type AuthDatabase } from "./support/auth-database.js";
import { ControlledSessionService } from "./support/controlled-session.service.js";
import {
  createPasswordResetFixture,
  issueResetProof,
  type PasswordResetFixture,
  type ResetProof,
} from "./support/password-reset.js";

const replacement: string = "  Allowed-Change-8426!  ";
function caller(fixture: PasswordResetFixture): AuthenticatedCaller {
  return {
    sessionId: fixture.session.id,
    user: {
      id: fixture.user.id,
      email: fixture.user.email,
      status: fixture.user.status,
      emailVerified: fixture.user.emailVerifiedAt !== null,
    },
  };
}

describe("Authenticated password change with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("changes over HTTP, clears the cookie, retires all access and preserves other accounts and account state", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const original: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
    const second: LoginResult = await database.service.login(LoginDto.fromUnknown({ email: input.email, password }));
    const sibling: ResetProof = await issueResetProof(database, fixture.user);
    const other: User = await database.createPendingUser(
      RegisterDto.fromUnknown({ email: "other-change@example.com", password }),
    );
    const otherProof: ResetProof = await issueResetProof(database, other);
    const otherSession: LoginResult = await database.service.login(
      LoginDto.fromUnknown({ email: other.email, password }),
    );
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const response: request.Response = await request(app.getHttpServer())
        .post("/auth/password/change")
        .set("Cookie", "tenantflow_session_dev=" + fixture.credential)
        .send({ currentPassword: password, newPassword: replacement })
        .expect(200);
      expect(response.body).toEqual({ code: 1001, message: "Password changed. Sign in to continue.", data: null });
      expect(response.headers["set-cookie"].at(-1)).toContain("Max-Age=0");
      expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).toEqual(
        fixture.user,
      );
      const stored: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
      expect(stored.createdAt).toEqual(original.createdAt);
      expect(stored.passwordChangedAt).not.toBeNull();
      expect(await database.passwords.verify(replacement, stored.passwordHash)).toBe(true);
      for (const proof of [fixture.reset, sibling.reset]) {
        const token: PasswordResetToken = await database.dataSource
          .getRepository(PasswordResetToken)
          .findOneByOrFail({ id: proof.id });
        expect(token.consumedAt).toBeNull();
        expect(token.invalidatedAt).not.toBeNull();
      }
      expect(
        (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: otherProof.reset.id }))
          .invalidatedAt,
      ).toBeNull();
      await expect(database.service.resolveSession(otherSession.session.credential)).resolves.not.toBeNull();
      await expect(database.service.resolveSession(fixture.credential)).resolves.toBeNull();
      await expect(database.service.resolveSession(second.session.credential)).resolves.toBeNull();
      await request(app.getHttpServer())
        .get("/auth/me")
        .set("Cookie", "tenantflow_session_dev=" + fixture.credential)
        .expect(401);
      await request(app.getHttpServer())
        .post("/auth/password-reset/confirm")
        .send({ token: fixture.token, password: "Allowed-Other-5913!" })
        .expect(400);
      await request(app.getHttpServer()).post("/auth/login").send({ email: input.email, password }).expect(401);
      const login: request.Response = await request(app.getHttpServer())
        .post("/auth/login")
        .send({ email: input.email, password: replacement })
        .expect(200);
      expect(login.body.data.user).toMatchObject({ status: "pending_verification", emailVerified: false });
      await database.dispatcher.waitForIdle();
      expect(database.sendVerification).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ to: fixture.user.email, subject: "Your TenantFlow password changed" }),
      );
    } finally {
      await app.close();
    }
  });

  it("preserves active status and verified email", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    await database.dataSource
      .getRepository(User)
      .update(fixture.user.id, { status: UserStatus.ACTIVE, emailVerifiedAt: fixture.user.createdAt });
    const original: User = await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id });
    await database.change.change(caller(fixture), { currentPassword: password, newPassword: replacement });
    expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).toEqual(original);
  });

  it.each(["wrong-current", "unchanged", "blocked"])(
    "preserves password, proof and valid sessions after %s",
    async (mode) => {
      const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
      const original: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
      await expect(
        database.change.change(caller(fixture), {
          currentPassword: mode === "wrong-current" ? "Wrong-Current-7391!" : password,
          newPassword: mode === "unchanged" ? password : mode === "blocked" ? "Password1!" : replacement,
        }),
      ).rejects.toThrow();
      expect(await database.getPasswordCredential(fixture.user.id)).toEqual(original);
      expect(
        (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: fixture.reset.id }))
          .invalidatedAt,
      ).toBeNull();
      await expect(database.service.resolveSession(fixture.credential)).resolves.not.toBeNull();
      expect(database.sendVerification).not.toHaveBeenCalled();
    },
  );

  it.each([UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED])("denies an account now %s", async (status) => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const original: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
    await database.dataSource
      .getRepository(User)
      .update(fixture.user.id, { status, deletedAt: status === UserStatus.DELETED ? fixture.user.createdAt : null });
    await expect(
      database.change.change(caller(fixture), { currentPassword: password, newPassword: replacement }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(await database.getPasswordCredential(fixture.user.id)).toEqual(original);
  });

  it.each(["missing", "other-account", "revoked", "future"])("denies %s session authorization", async (mode) => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const original: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
    const actor: AuthenticatedCaller = caller(fixture);
    if (mode === "missing") {
      await database.dataSource.getRepository(Session).delete(fixture.session.id);
    } else if (mode === "other-account") {
      const other: User = await database.createPendingUser(
        RegisterDto.fromUnknown({ email: "session-owner@example.com", password }),
      );
      await database.dataSource.getRepository(Session).update(fixture.session.id, { userId: other.id });
    } else if (mode === "revoked") {
      await database.service.logout(fixture.credential);
    } else {
      vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(
        new Date(fixture.session.createdAt.getTime() - 1),
      );
    }
    await expect(
      database.change.change(actor, { currentPassword: password, newPassword: replacement }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(await database.getPasswordCredential(fixture.user.id)).toEqual(original);
    expect(
      (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: fixture.reset.id }))
        .invalidatedAt,
    ).toBeNull();
  });

  it.each(["idle", "absolute"])("checks exact %s expiry equality after locks", async (kind) => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    if (kind === "absolute") {
      await database.dataSource
        .getRepository(Session)
        .update(fixture.session.id, { idleExpiresAt: fixture.session.absoluteExpiresAt });
    }
    const deadline: Date = kind === "idle" ? fixture.session.idleExpiresAt : fixture.session.absoluteExpiresAt;
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(deadline);
    await expect(
      database.change.change(caller(fixture), { currentPassword: password, newPassword: replacement }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("accepts the last valid millisecond before both session deadlines", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    await database.dataSource
      .getRepository(Session)
      .update(fixture.session.id, { idleExpiresAt: fixture.session.absoluteExpiresAt });
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(
      new Date(fixture.session.absoluteExpiresAt.getTime() - 1),
    );
    await expect(
      database.change.change(caller(fixture), { currentPassword: password, newPassword: replacement }),
    ).resolves.toBeUndefined();
  });

  it("invalidates future-created and expired unused proof without touching consumed proof", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const future: ResetProof = await issueResetProof(database, fixture.user);
    const consumed: ResetProof = await issueResetProof(database, fixture.user);
    await database.dataSource.query(
      "UPDATE password_reset_token SET created_at = created_at + interval '2 hours', expires_at = expires_at + interval '3 hours' WHERE id = $1",
      [future.reset.id],
    );
    await database.dataSource.query(
      "UPDATE password_reset_token SET created_at = created_at - interval '2 hours', expires_at = expires_at - interval '1 hour' WHERE id = $1",
      [fixture.reset.id],
    );
    await database.dataSource
      .getRepository(PasswordResetToken)
      .update(consumed.reset.id, { consumedAt: consumed.reset.createdAt });
    await database.change.change(caller(fixture), { currentPassword: password, newPassword: replacement });
    const stored: PasswordResetToken = await database.dataSource
      .getRepository(PasswordResetToken)
      .findOneByOrFail({ id: future.reset.id });
    expect(stored.invalidatedAt).toEqual(stored.createdAt);
    expect(
      (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: fixture.reset.id }))
        .invalidatedAt,
    ).not.toBeNull();
    expect(
      (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: consumed.reset.id }))
        .invalidatedAt,
    ).toBeNull();
  });

  it.each(["revocation", "commit"])("rolls all writes back after %s failure and permits retry", async (stage) => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const original: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
    const failure: Error = new Error("synthetic password change failure");
    const controlled: PasswordChangeService = new PasswordChangeService(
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
    let createRunner: MockInstance | undefined;
    if (stage === "commit") {
      const createOriginal: typeof database.dataSource.createQueryRunner = database.dataSource.createQueryRunner.bind(
        database.dataSource,
      );
      createRunner = vi.spyOn(database.dataSource, "createQueryRunner").mockImplementation((mode) => {
        const runner: QueryRunner = createOriginal(mode);
        vi.spyOn(runner, "commitTransaction").mockRejectedValue(failure);
        return runner;
      });
    }
    try {
      await expect(
        controlled.change(caller(fixture), { currentPassword: password, newPassword: replacement }),
      ).rejects.toBe(failure);
    } finally {
      createRunner?.mockRestore();
    }
    expect(await database.getPasswordCredential(fixture.user.id)).toEqual(original);
    expect(
      (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: fixture.reset.id }))
        .invalidatedAt,
    ).toBeNull();
    expect(
      (await database.dataSource.getRepository(Session).findOneByOrFail({ id: fixture.session.id })).revokedAt,
    ).toBeNull();
    expect(database.sendVerification).not.toHaveBeenCalled();
    await database.change.change(caller(fixture), { currentPassword: password, newPassword: replacement });
  });
});
