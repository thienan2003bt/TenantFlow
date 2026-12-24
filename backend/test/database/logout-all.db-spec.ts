import { UserStatus } from "@enums/user-status.enum.ts";
import { UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { IsNull, type QueryRunner } from "typeorm";
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { mapAuthUser } from "../../src/auth/auth-user.js";
import { AuthService, type LoginResult } from "../../src/auth/auth.service.js";
import { LoginDto } from "../../src/auth/dto/login.dto.js";
import { RegisterDto } from "../../src/auth/dto/register.dto.js";
import { EmailVerificationToken } from "../../src/auth/entities/email-verification-token.entity.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { PasswordResetToken } from "../../src/auth/entities/password-reset-token.entity.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import type { AuthenticatedCaller, ResolvedSession } from "../../src/auth/session.service.js";
import * as databaseTime from "../../src/database/database-time.js";
import { input, password, useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { ControlledSessionService } from "./support/controlled-session.service.js";
import { createPasswordResetFixture, type PasswordResetFixture } from "./support/password-reset.js";

function caller(fixture: SessionFixture): AuthenticatedCaller {
  return { sessionId: fixture.session.id, user: mapAuthUser(fixture.user) };
}

describe("Sign out everywhere with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("revokes every own session over HTTP while preserving other accounts, credentials, proof and fresh login", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const second: LoginResult = await database.service.login(LoginDto.fromUnknown({ email: input.email, password }));
    const other: User = await database.createPendingUser(
      RegisterDto.fromUnknown({ email: "other-logout-all@example.com", password }),
    );
    const otherLogin: LoginResult = await database.service.login(
      LoginDto.fromUnknown({ email: other.email, password }),
    );
    await database.verification.request(fixture.user.id);
    const originalCredential: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
    const originalProof: PasswordResetToken = await database.dataSource
      .getRepository(PasswordResetToken)
      .findOneByOrFail({ id: fixture.reset.id });
    const verification: EmailVerificationToken[] = await database.dataSource
      .getRepository(EmailVerificationToken)
      .find();
    database.sendVerification.mockClear();
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const response: request.Response = await request(app.getHttpServer())
        .post("/auth/logout-all")
        .set("Cookie", "tenantflow_session_dev=" + fixture.credential)
        .send({})
        .expect(204)
        .expect("Cache-Control", "no-store");
      expect(response.text).toBe("");
      expect(response.headers["set-cookie"].at(-1)).toContain("Max-Age=0");
      expect(
        await database.dataSource.getRepository(Session).countBy({ userId: fixture.user.id, revokedAt: IsNull() }),
      ).toBe(0);
      await expect(database.service.resolveSession(fixture.credential)).resolves.toBeNull();
      await expect(database.service.resolveSession(second.session.credential)).resolves.toBeNull();
      await expect(database.service.resolveSession(otherLogin.session.credential)).resolves.not.toBeNull();
      expect(await database.getPasswordCredential(fixture.user.id)).toEqual(originalCredential);
      expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).toEqual(
        fixture.user,
      );
      expect(
        await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: fixture.reset.id }),
      ).toEqual(originalProof);
      expect(await database.dataSource.getRepository(EmailVerificationToken).find()).toEqual(verification);
      expect(database.sendVerification).not.toHaveBeenCalled();
      const denied: request.Response = await request(app.getHttpServer())
        .post("/auth/logout-all")
        .set("Cookie", "tenantflow_session_dev=" + fixture.credential)
        .send({})
        .expect(401);
      expect(denied.body.code).toBe(2003);
      await request(app.getHttpServer())
        .post("/auth/logout")
        .set("Cookie", "tenantflow_session_dev=" + fixture.credential)
        .send({})
        .expect(204);
      await request(app.getHttpServer()).post("/auth/login").send({ email: input.email, password }).expect(200);
    } finally {
      await app.close();
    }
  });
  it("preserves an active account and verification timestamp", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    await database.dataSource
      .getRepository(User)
      .update(fixture.user.id, { status: UserStatus.ACTIVE, emailVerifiedAt: fixture.user.createdAt });
    const original: User = await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id });
    await database.service.logoutAll(caller(fixture));
    expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).toEqual(original);
  });
  it.each([UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED])(
    "denies an account now %s without revoking its sessions",
    async (status) => {
      const fixture: SessionFixture = await database.createSessionFixture();
      await database.dataSource
        .getRepository(User)
        .update(fixture.user.id, { status, deletedAt: status === UserStatus.DELETED ? fixture.user.createdAt : null });
      await expect(database.service.logoutAll(caller(fixture))).rejects.toBeInstanceOf(UnauthorizedException);
      expect(
        (await database.dataSource.getRepository(Session).findOneByOrFail({ id: fixture.session.id })).revokedAt,
      ).toBeNull();
    },
  );
  it.each(["missing", "foreign", "revoked", "future"])(
    "rejects %s requesting authorization without other writes",
    async (mode) => {
      const fixture: SessionFixture = await database.createSessionFixture();
      await database.service.login(LoginDto.fromUnknown({ email: input.email, password }));
      if (mode === "missing") {
        await database.dataSource.getRepository(Session).delete(fixture.session.id);
      } else if (mode === "foreign") {
        const other: User = await database.createPendingUser(
          RegisterDto.fromUnknown({ email: "foreign-session@example.com", password }),
        );
        await database.dataSource.getRepository(Session).update(fixture.session.id, { userId: other.id });
      } else if (mode === "revoked") {
        await database.service.logout(fixture.credential);
      } else {
        vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(
          new Date(fixture.session.createdAt.getTime() - 1),
        );
      }
      const before: Session[] = await database.dataSource.getRepository(Session).findBy({ userId: fixture.user.id });
      await expect(database.service.logoutAll(caller(fixture))).rejects.toBeInstanceOf(UnauthorizedException);
      expect(await database.dataSource.getRepository(Session).findBy({ userId: fixture.user.id })).toEqual(before);
    },
  );
  describe.each(["idle", "absolute"])("%s expiry", (kind) => {
    it.each([-1, 0, 1])("checks offset %i ms with real SQL and a controlled clock", async (offset) => {
      const fixture: SessionFixture = await database.createSessionFixture();
      if (kind === "absolute") {
        await database.dataSource
          .getRepository(Session)
          .update(fixture.session.id, { idleExpiresAt: fixture.session.absoluteExpiresAt });
      }
      const deadline: Date = kind === "idle" ? fixture.session.idleExpiresAt : fixture.session.absoluteExpiresAt;
      vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(new Date(deadline.getTime() + offset));
      if (offset < 0) {
        await expect(database.service.logoutAll(caller(fixture))).resolves.toBeUndefined();
      } else {
        await expect(database.service.logoutAll(caller(fixture))).rejects.toBeInstanceOf(UnauthorizedException);
      }
      expect(
        (await database.dataSource.getRepository(Session).findOneByOrFail({ id: fixture.session.id })).revokedAt !==
          null,
      ).toBe(offset < 0);
    });
  });
  it.each(["revocation", "commit"])(
    "rolls back the complete batch after %s failure and permits retry",
    async (stage) => {
      const fixture: SessionFixture = await database.createSessionFixture();
      await database.service.login(LoginDto.fromUnknown({ email: input.email, password }));
      const before: Session[] = await database.dataSource.getRepository(Session).findBy({ userId: fixture.user.id });
      const failure: Error = new Error("synthetic global revocation failure");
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
      let createRunner: MockInstance | undefined;
      if (stage === "commit") {
        const original: typeof database.dataSource.createQueryRunner = database.dataSource.createQueryRunner.bind(
          database.dataSource,
        );
        createRunner = vi.spyOn(database.dataSource, "createQueryRunner").mockImplementation((mode) => {
          const runner: QueryRunner = original(mode);
          vi.spyOn(runner, "commitTransaction").mockRejectedValue(failure);
          return runner;
        });
      }
      try {
        await expect(controlled.logoutAll(caller(fixture))).rejects.toBe(failure);
      } finally {
        createRunner?.mockRestore();
      }
      expect(await database.dataSource.getRepository(Session).findBy({ userId: fixture.user.id })).toEqual(before);
      await database.service.logoutAll(caller(fixture));
      expect(
        await database.dataSource.getRepository(Session).countBy({ userId: fixture.user.id, revokedAt: IsNull() }),
      ).toBe(0);
    },
  );
  it("preserves a valid browser cookie after rolled-back revocation", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const controlled: AuthService = new AuthService(
      new PasswordBlocklistService(),
      database.passwords,
      new ControlledSessionService({
        afterRevokeAll: async () => {
          throw new Error("synthetic revocation failure");
        },
      }),
      database.dataSource,
      database.verification,
    );
    const app: NestExpressApplication = await database.createHttpApp(controlled);
    try {
      const response: request.Response = await request(app.getHttpServer())
        .post("/auth/logout-all")
        .set("Cookie", "tenantflow_session_dev=" + fixture.credential)
        .send({})
        .expect(500);
      expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
      await expect(database.service.resolveSession(fixture.credential)).resolves.not.toBeNull();
    } finally {
      await app.close();
    }
  });
  it("keeps existing revocation times and revokes future-created sibling rows monotonically", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const second: LoginResult = await database.service.login(LoginDto.fromUnknown({ email: input.email, password }));
    await database.dataSource.query(
      "UPDATE sessions SET created_at = created_at + interval '2 hours', last_seen_at = last_seen_at + interval '2 hours', idle_expires_at = idle_expires_at + interval '2 hours', absolute_expires_at = absolute_expires_at + interval '2 hours' WHERE user_id = $1 AND id <> $2",
      [fixture.user.id, fixture.session.id],
    );
    const sibling: Session = (
      await database.dataSource.getRepository(Session).findBy({ userId: fixture.user.id })
    ).find((row) => row.id !== fixture.session.id)!;
    await database.service.logoutAll(caller(fixture));
    expect((await database.dataSource.getRepository(Session).findOneByOrFail({ id: sibling.id })).revokedAt).toEqual(
      sibling.createdAt,
    );
    await expect(database.service.resolveSession(second.session.credential)).resolves.toBeNull();
    const revoked: Session = await database.dataSource
      .getRepository(Session)
      .findOneByOrFail({ id: fixture.session.id });
    const fresh: LoginResult = await database.service.login(LoginDto.fromUnknown({ email: input.email, password }));
    const resolved: ResolvedSession | null = await database.service.resolveSession(fresh.session.credential);
    await database.service.logoutAll(resolved!.caller);
    expect(
      (await database.dataSource.getRepository(Session).findOneByOrFail({ id: fixture.session.id })).revokedAt,
    ).toEqual(revoked.revokedAt);
  });
});
