import { UserStatus } from "@enums/user-status.enum.ts";
import { UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createHash } from "node:crypto";
import "reflect-metadata";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { AuthService, type LoginResult } from "../../src/auth/auth.service.js";
import { LoginDto } from "../../src/auth/dto/login.dto.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import { SessionService } from "../../src/auth/session.service.js";
import { ApiCode } from "../../src/http/api-response.js";

import { input, password, useAuthDatabase, type AuthDatabase } from "./support/auth-database.js";
import { ControlledSessionService } from "./support/controlled-session.service.js";

describe("Login with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase(false);

  it("issues distinct HTTP cookies backed only by digests and database deadlines", async () => {
    await database.service.register(input);
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const credentials: string[] = [];
      for (let attempt: number = 0; attempt < 2; attempt += 1) {
        const response: request.Response = await request(app.getHttpServer())
          .post("/auth/login")
          .send({ email: input.email, password })
          .expect(200);
        const cookie: string = response.headers["set-cookie"][0];
        const credential: string = /^tenantflow_session_dev=([A-Za-z0-9_-]{43});/.exec(cookie)![1];
        credentials.push(credential);
        expect(cookie).toContain("Path=/");
        expect(cookie).toContain("HttpOnly");
        expect(cookie).toContain("SameSite=Lax");
        expect(cookie).not.toContain("Domain=");
        expect(cookie).not.toContain("Secure");
        const maxAge: number = Number(/Max-Age=(\d+)/.exec(cookie)![1]);
        expect(maxAge).toBeGreaterThan(0);
        expect(maxAge).toBeLessThan(1800);
        expect(response.body.data).toEqual({
          user: {
            id: expect.any(String),
            email: input.email,
            status: UserStatus.PENDING_VERIFICATION,
            emailVerified: false,
          },
        });
        expect(response.text).not.toContain(credential);
        const session: Session = await database.dataSource
          .getRepository(Session)
          .createQueryBuilder("session")
          .addSelect("session.credentialDigest")
          .where("session.credentialDigest = :digest", {
            digest: createHash("sha256").update(credential, "ascii").digest("hex"),
          })
          .getOneOrFail();
        expect(session.createdAt).toEqual(session.lastSeenAt);
        expect(session.idleExpiresAt.getTime() - session.createdAt.getTime()).toBe(1_800_000);
        expect(session.absoluteExpiresAt.getTime() - session.createdAt.getTime()).toBe(86_400_000);
        expect(session.revokedAt).toBeNull();
        expect(JSON.stringify(session)).not.toContain(credential);
      }
      expect(credentials[0]).not.toBe(credentials[1]);
      expect(await database.dataSource.getRepository(Session).count()).toBe(2);
    } finally {
      await app.close();
    }
  });

  it("rolls back an inserted session when issuance fails within the login transaction", async () => {
    await database.service.register(input);

    const controlled: AuthService = new AuthService(
      new PasswordBlocklistService(),
      database.passwords,
      new ControlledSessionService({
        afterCreate: async () => {
          throw Object.assign(new Error("synthetic issuance failure"), { code: "ECONNRESET" });
        },
      }),
      database.dataSource,
      database.verification,
    );
    const app: NestExpressApplication = await database.createHttpApp(controlled);
    try {
      const response: request.Response = await request(app.getHttpServer())
        .post("/auth/login")
        .send({ email: input.email, password })
        .expect(503);
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(response.body).toEqual({
        code: ApiCode.SERVICE_UNAVAILABLE,
        message: "Service temporarily unavailable.",
        data: null,
      });
    } finally {
      await app.close();
    }
    expect(await database.dataSource.getRepository(Session).count()).toBe(0);
    expect(await database.dataSource.getRepository(User).count()).toBe(1);
    expect(await database.dataSource.getRepository(PasswordCredential).count()).toBe(1);
  });

  it("reads the separately mapped password hash when checking login credentials", async () => {
    await database.service.register(input);
    const login: AuthService = new AuthService(
      new PasswordBlocklistService(),
      database.passwords,
      new SessionService(),
      database.dataSource,
      database.verification,
    );
    const result: LoginResult = await login.login(
      LoginDto.fromUnknown({ email: "  ALICE.SMITH+REGISTER@example.COM  ", password }),
    );
    const user: User = await database.dataSource.getRepository(User).findOneByOrFail({ email: input.email });
    expect(result.user).toEqual({ id: user.id, email: user.email, status: user.status, emailVerified: false });
    await expect(
      login.login(LoginDto.fromUnknown({ email: input.email, password: "Wrong-Password-7391!" })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it.each([
    UserStatus.ACTIVE,
    UserStatus.PENDING_VERIFICATION,
    UserStatus.INACTIVE,
    UserStatus.FROZEN,
    UserStatus.DELETED,
  ])("enforces stored account eligibility for %s using real hashes", async (status) => {
    await database.service.register(input);
    const user: User = await database.dataSource.getRepository(User).findOneByOrFail({ email: input.email });
    const verifiedAt: Date | null = status === UserStatus.ACTIVE ? new Date() : null;
    await database.dataSource.getRepository(User).update(user.id, {
      status,
      emailVerifiedAt: verifiedAt,
      deletedAt: status === UserStatus.DELETED ? new Date() : null,
    });
    const loginInput: LoginDto = LoginDto.fromUnknown({ email: input.email.toLowerCase(), password });
    if (status === UserStatus.ACTIVE || status === UserStatus.PENDING_VERIFICATION) {
      const result: LoginResult = await database.service.login(loginInput);
      expect(result.user).toEqual({
        id: user.id,
        email: user.email,
        status,
        emailVerified: verifiedAt !== null,
      });
    } else {
      await expect(database.service.login(loginInput)).rejects.toBeInstanceOf(UnauthorizedException);
    }
    expect((await database.dataSource.getRepository(User).findOneByOrFail({ id: user.id })).status).toBe(status);
  });

  it("performs safe denial for unknown canonical email using the real dummy verifier", async () => {
    await expect(
      database.service.login(LoginDto.fromUnknown({ email: "unknown@example.com", password })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("accepts a matching stored password even if it is now on the registration blocklist", async () => {
    await database.service.register(input);
    const user: User = await database.dataSource.getRepository(User).findOneByOrFail({ email: input.email });
    const storedPasswordHash: string = await database.passwords.hash("Password1!");
    await database.dataSource.getRepository(PasswordCredential).update(user.id, { passwordHash: storedPasswordHash });
    await expect(
      database.service.login(LoginDto.fromUnknown({ email: input.email, password: "Password1!" })),
    ).resolves.toMatchObject({ user: { id: user.id } });
  });

  it("rejects login when the user has no password credential instead of verifying an empty hash", async () => {
    await database.service.register(input);
    const user: User = await database.dataSource.getRepository(User).findOneByOrFail({ email: input.email });
    await database.dataSource.getRepository(PasswordCredential).delete({ userId: user.id });
    const login: AuthService = new AuthService(
      new PasswordBlocklistService(),
      database.passwords,
      new SessionService(),
      database.dataSource,
      database.verification,
    );
    await expect(login.login(LoginDto.fromUnknown({ email: input.email, password }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
