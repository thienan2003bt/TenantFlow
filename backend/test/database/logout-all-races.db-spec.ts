import { UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import type { QueryRunner } from "typeorm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mapAuthUser } from "../../src/auth/auth-user.js";
import { AuthService, type LoginResult } from "../../src/auth/auth.service.js";
import { LoginDto } from "../../src/auth/dto/login.dto.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import type { AuthenticatedCaller, ResolvedSession } from "../../src/auth/session.service.js";
import { input, password, useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { ControlledSessionService } from "./support/controlled-session.service.js";
import { TransactionBarrier } from "./support/transaction-barrier.js";

function caller(fixture: SessionFixture): AuthenticatedCaller {
  return { sessionId: fixture.session.id, user: mapAuthUser(fixture.user) };
}

describe("Sign out everywhere concurrency with real user/session locks", () => {
  const database: AuthDatabase = useAuthDatabase();
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["account", "revoked", "expired"])("rechecks %s after waiting for the user lock", async (mode) => {
    const fixture: SessionFixture = await database.createSessionFixture();
    await database.service.login(LoginDto.fromUnknown({ email: input.email, password }));
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    let outcome: Promise<PromiseSettledResult<void>[]> | undefined;
    await blocker.connect();
    await blocker.startTransaction();
    try {
      await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [fixture.user.id]);
      outcome = Promise.allSettled([database.service.logoutAll(caller(fixture))]);
      await database.waitForBlockedResolution();
      if (mode === "account") {
        await blocker.query("UPDATE users SET status = 'frozen' WHERE id = $1", [fixture.user.id]);
      } else if (mode === "revoked") {
        await blocker.query(
          "UPDATE sessions SET revoked_at = date_trunc('milliseconds', clock_timestamp()) WHERE id = $1",
          [fixture.session.id],
        );
      } else {
        await blocker.query(
          "UPDATE sessions SET idle_expires_at = date_trunc('milliseconds', clock_timestamp()) - interval '1 millisecond' WHERE id = $1",
          [fixture.session.id],
        );
      }
      await blocker.commitTransaction();
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await outcome;
      await blocker.release();
    }
    expect((await outcome!)[0]).toMatchObject({ status: "rejected", reason: expect.any(UnauthorizedException) });
    const siblings: Session[] = await database.dataSource.getRepository(Session).findBy({ userId: fixture.user.id });
    expect(siblings.filter((row) => row.id !== fixture.session.id).every((row) => row.revokedAt === null)).toBe(true);
  });
  it("rejects a session revoked after the HTTP guard committed", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const barrier: TransactionBarrier = new TransactionBarrier();
    const original: AuthService["logoutAll"] = database.service.logoutAll.bind(database.service);
    vi.spyOn(database.service, "logoutAll").mockImplementationOnce(async (actor: AuthenticatedCaller) => {
      await barrier.pause();
      await original(actor);
    });
    const app: NestExpressApplication = await database.createHttpApp();
    let response: Promise<request.Response> | undefined;
    try {
      response = request(app.getHttpServer())
        .post("/auth/logout-all")
        .set("Cookie", "tenantflow_session_dev=" + fixture.credential)
        .send({})
        .then((result) => result);
      await barrier.waitForEntry();
      await database.service.logout(fixture.credential);
    } finally {
      barrier.release();
      await response;
      await app.close();
    }
    expect((await response!).status).toBe(401);
    expect((await response!).body.code).toBe(2003);
    expect((await response!).headers["set-cookie"].at(-1)).toContain("Max-Age=0");
  });
  it.each(["logout-all", "login"])("serializes login when %s obtains the user lock first", async (first) => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const barrier: TransactionBarrier = new TransactionBarrier();
    const sessions: ControlledSessionService = new ControlledSessionService(
      first === "logout-all" ? { afterRevokeAll: () => barrier.pause() } : { afterCreate: () => barrier.pause() },
    );
    const controlled: AuthService = new AuthService(
      new PasswordBlocklistService(),
      database.passwords,
      sessions,
      database.dataSource,
      database.verification,
    );
    const loginInput: LoginDto = LoginDto.fromUnknown({ email: input.email, password });
    let revoked: Promise<PromiseSettledResult<void>[]> | undefined;
    let login: Promise<PromiseSettledResult<LoginResult>[]> | undefined;
    try {
      if (first === "logout-all") {
        revoked = Promise.allSettled([controlled.logoutAll(caller(fixture))]);
        await barrier.waitForEntry();
        login = Promise.allSettled([database.service.login(loginInput)]);
      } else {
        login = Promise.allSettled([controlled.login(loginInput)]);
        await barrier.waitForEntry();
        revoked = Promise.allSettled([database.service.logoutAll(caller(fixture))]);
      }
      await database.waitForBlockedResolution();
    } finally {
      barrier.release();
      await revoked;
      await login;
    }
    expect((await revoked!)[0].status).toBe("fulfilled");
    const result: PromiseSettledResult<LoginResult> = (await login!)[0];
    expect(result.status).toBe("fulfilled");
    if (result.status === "fulfilled") {
      const current: ResolvedSession | null = await database.service.resolveSession(result.value.session.credential);
      expect(current !== null).toBe(first === "logout-all");
    }
    await expect(database.service.resolveSession(fixture.credential)).resolves.toBeNull();
  });
  it.each(["logout-all", "renewal"])(
    "keeps revoked sessions invalid when %s holds the user lock first",
    async (first) => {
      const fixture: SessionFixture = await database.createSessionFixture();
      const barrier: TransactionBarrier = new TransactionBarrier();
      const sessions: ControlledSessionService = new ControlledSessionService(
        first === "logout-all" ? { afterRevokeAll: () => barrier.pause() } : { afterResolve: () => barrier.pause() },
      );
      const controlled: AuthService = new AuthService(
        new PasswordBlocklistService(),
        database.passwords,
        sessions,
        database.dataSource,
        database.verification,
      );
      let revoked: Promise<PromiseSettledResult<void>[]> | undefined;
      let renewal: Promise<PromiseSettledResult<ResolvedSession | null>[]> | undefined;
      try {
        if (first === "logout-all") {
          revoked = Promise.allSettled([controlled.logoutAll(caller(fixture))]);
          await barrier.waitForEntry();
          renewal = Promise.allSettled([database.service.resolveSession(fixture.credential)]);
        } else {
          renewal = Promise.allSettled([controlled.resolveSession(fixture.credential)]);
          await barrier.waitForEntry();
          revoked = Promise.allSettled([database.service.logoutAll(caller(fixture))]);
        }
        await database.waitForBlockedResolution();
      } finally {
        barrier.release();
        await revoked;
        await renewal;
      }
      expect((await revoked!)[0].status).toBe("fulfilled");
      const result: PromiseSettledResult<ResolvedSession | null> = (await renewal!)[0];
      expect(result.status).toBe("fulfilled");
      if (result.status === "fulfilled") {
        expect(result.value !== null).toBe(first === "renewal");
      }
      await expect(database.service.resolveSession(fixture.credential)).resolves.toBeNull();
    },
  );
  it("permits only one overlapping revocation from the same resolved session", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const barrier: TransactionBarrier = new TransactionBarrier();
    const controlled: AuthService = new AuthService(
      new PasswordBlocklistService(),
      database.passwords,
      new ControlledSessionService({ afterRevokeAll: () => barrier.pause() }),
      database.dataSource,
      database.verification,
    );
    const first: Promise<PromiseSettledResult<void>[]> = Promise.allSettled([controlled.logoutAll(caller(fixture))]);
    let second: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      await barrier.waitForEntry();
      second = Promise.allSettled([database.service.logoutAll(caller(fixture))]);
      await database.waitForBlockedResolution();
    } finally {
      barrier.release();
      await first;
      await second;
    }
    expect((await first)[0].status).toBe("fulfilled");
    expect((await second!)[0]).toMatchObject({ status: "rejected", reason: expect.any(UnauthorizedException) });
  });
});
