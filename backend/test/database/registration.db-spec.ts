import { type INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { setTimeout as delay } from "node:timers/promises";
import "reflect-metadata";
import request from "supertest";
import type { App } from "supertest/types.js";
import { DataSource, type QueryRunner } from "typeorm";
import { describe, expect, it } from "vitest";
import { AuthService } from "../../src/auth/auth.service.js";
import { RegisterDto } from "../../src/auth/dto/register.dto.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { EmailVerificationToken } from "../../src/auth/entities/email-verification-token.entity.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import { SessionService } from "../../src/auth/session.service.js";
import { ApiCode } from "../../src/http/api-response.js";

import { input, options, password, useAuthDatabase, type AuthDatabase } from "./support/auth-database.js";

describe("Registration with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase(true);

  it("registers new and duplicate accounts over protected HTTP without changing credentials", async () => {
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const first: request.Response = await request(app.getHttpServer())
        .post("/auth/register")
        .set("Origin", "http://localhost:3000")
        .set("Sec-Fetch-Site", "cross-site")
        .send({ email: " Alice.Smith+register@Example.com ", password })
        .expect(202)
        .expect("Cache-Control", "no-store");
      const user: User = await database.dataSource
        .getRepository(User)
        .findOneByOrFail({ emailCanonical: "alice.smith+register@example.com" });
      const original: PasswordCredential = await database.getPasswordCredential(user.id);
      const duplicate: request.Response = await request(app.getHttpServer())
        .post("/auth/register")
        .set("Origin", "http://localhost:3000")
        .set("Sec-Fetch-Site", "cross-site")
        .send({ email: input.email.toLowerCase(), password: "Different-Allowed-8329!" })
        .expect(202)
        .expect("Cache-Control", "no-store");
      expect(first.body).toEqual({ code: ApiCode.ACCEPTED, message: "Registration request accepted.", data: null });
      expect(duplicate.body).toEqual(first.body);
      expect(database.sendVerification).toHaveBeenCalledTimes(1);
      expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(1);
      expect(first.headers["set-cookie"]).toBeUndefined();
      expect(duplicate.headers["set-cookie"]).toBeUndefined();
      expect(user.status).toBe("pending_verification");
      expect(user.email).toBe("Alice.Smith+register@Example.com");
      expect(await database.dataSource.getRepository(User).count()).toBe(1);
      expect(await database.dataSource.getRepository(PasswordCredential).count()).toBe(1);
      expect((await database.getPasswordCredential(user.id)).passwordHash).toBe(original.passwordHash);
      expect(await database.passwords.verify(password, original.passwordHash)).toBe(true);
      expect(await database.dataSource.getRepository(Session).count()).toBe(0);
    } finally {
      await app.close();
    }
  });

  it("rejects foreign origins and throttles invalid requests before creating database rows", async () => {
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      await request(app.getHttpServer())
        .post("/auth/register")
        .set("Origin", "https://foreign.example")
        .send({ email: input.email, password })
        .expect(403);
      for (let attempt: number = 0; attempt < 5; attempt += 1) {
        await request(app.getHttpServer())
          .post("/auth/register")
          .send({ email: input.email, password: "weak" })
          .expect(400);
      }
      await request(app.getHttpServer())
        .post("/auth/register")
        .send({ email: input.email, password })
        .expect(429)
        .expect("Cache-Control", "no-store");
      expect(await database.dataSource.getRepository(User).count()).toBe(0);
      expect(await database.dataSource.getRepository(PasswordCredential).count()).toBe(0);
      expect(await database.dataSource.getRepository(Session).count()).toBe(0);
      expect(database.sendVerification).not.toHaveBeenCalled();
      expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(0);
    } finally {
      await app.close();
    }
  });

  it("applies, reverts and reapplies the actual migration without synchronization", async () => {
    expect(database.migrationReport).toEqual({
      pendingBefore: true,
      pendingAfter: false,
      revertedTables: ["migrations"],
    });
    expect(await database.dataSource.showMigrations()).toBe(false);
    expect(database.dataSource.options.synchronize).toBe(false);
    const version: { server_version_num: string }[] =
      await database.dataSource.query<{ server_version_num: string }[]>("SHOW server_version_num");
    expect(Number(version[0].server_version_num)).toBeGreaterThanOrEqual(170000);
    expect(Number(version[0].server_version_num)).toBeLessThan(180000);
  });

  it("creates one pending account and a real verifiable hash without creating a session", async () => {
    await expect(database.service.register(input)).resolves.toBeUndefined();
    const user: User = await database.dataSource
      .getRepository(User)
      .findOneByOrFail({ emailCanonical: "alice.smith+register@example.com" });
    expect(user.email).toBe("Alice.Smith+register@Example.com");
    expect(user.status).toBe("pending_verification");
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.deletedAt).toBeNull();
    expect(user.createdAt).toBeInstanceOf(Date);
    const credential: PasswordCredential = await database.getPasswordCredential(user.id);
    expect(credential.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await database.passwords.verify(password, credential.passwordHash)).toBe(true);
    expect(await database.passwords.verify(password.trim(), credential.passwordHash)).toBe(false);
    expect(
      (await database.dataSource.getRepository(PasswordCredential).findOneByOrFail({ userId: user.id })).passwordHash,
    ).toBeUndefined();
    expect(await database.dataSource.getRepository(User).count()).toBe(1);
    expect(await database.dataSource.getRepository(PasswordCredential).count()).toBe(1);
    expect(await database.dataSource.getRepository(Session).count()).toBe(0);
  });

  it.each(["pending_verification", "active", "inactive", "frozen", "deleted"])(
    "preserves an existing %s account and credential on duplicate registration",
    async (status) => {
      await database.service.register(input);
      const user: User = await database.dataSource
        .getRepository(User)
        .findOneByOrFail({ emailCanonical: "alice.smith+register@example.com" });
      const original: PasswordCredential = await database.getPasswordCredential(user.id);
      await database.dataSource.query(
        "UPDATE users SET status = $1::varchar, email_verified_at = CASE WHEN $1::varchar = 'active' THEN CURRENT_TIMESTAMP ELSE NULL END, deleted_at = CASE WHEN $1::varchar = 'deleted' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id = $2",
        [status, user.id],
      );
      await expect(
        database.service.register(
          RegisterDto.fromUnknown({ email: input.email.toLowerCase(), password: "Different-Allowed-8329!" }),
        ),
      ).resolves.toBeUndefined();
      expect(await database.dataSource.getRepository(User).count()).toBe(1);
      expect(await database.dataSource.getRepository(PasswordCredential).count()).toBe(1);
      expect((await database.getPasswordCredential(user.id)).passwordHash).toBe(original.passwordHash);
      expect((await database.dataSource.getRepository(User).findOneByOrFail({ id: user.id })).status).toBe(status);
      expect(database.sendVerification).toHaveBeenCalledTimes(1);
      expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(1);
      expect(await database.dataSource.getRepository(Session).count()).toBe(0);
    },
  );

  it("rolls back the user when credential insertion fails inside the actual transaction", async () => {
    await database.dataSource.query(`CREATE FUNCTION registration_test_reject() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id) THEN
          RAISE EXCEPTION 'Expected user insert before credential insert';
        END IF;
        RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'registration_test_credential_failure', MESSAGE = 'Synthetic credential failure';
      END; $$`);
    await database.dataSource.query(
      "CREATE TRIGGER registration_test_reject BEFORE INSERT ON password_credentials FOR EACH ROW EXECUTE FUNCTION registration_test_reject()",
    );
    try {
      await expect(database.service.register(input)).rejects.toMatchObject({
        driverError: { code: "23514", constraint: "registration_test_credential_failure" },
      });
      expect(await database.dataSource.getRepository(User).count()).toBe(0);
      expect(await database.dataSource.getRepository(PasswordCredential).count()).toBe(0);
      expect(await database.dataSource.getRepository(Session).count()).toBe(0);
    } finally {
      await database.dataSource.query("DROP TRIGGER IF EXISTS registration_test_reject ON password_credentials");
      await database.dataSource.query("DROP FUNCTION IF EXISTS registration_test_reject()");
    }
  });

  it("returns a safe HTTP 503 and rolls back a server-reported connection failure", async () => {
    let app: INestApplication<App> | undefined;
    // This is a synthetic server SQLSTATE, not a simulated network disconnect.
    await database.dataSource
      .query(`CREATE FUNCTION registration_test_unavailable() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION USING ERRCODE = '08006', MESSAGE = 'Synthetic connection failure with sensitive details';
      END; $$`);
    try {
      await database.dataSource.query(
        "CREATE TRIGGER registration_test_unavailable BEFORE INSERT ON password_credentials FOR EACH ROW EXECUTE FUNCTION registration_test_unavailable()",
      );
      app = await database.createHttpApp();
      const response: request.Response = await request(app.getHttpServer())
        .post("/auth/register")
        .send({ email: input.email, password })
        .expect(503)
        .expect("Cache-Control", "no-store");
      expect(response.body).toEqual({
        code: ApiCode.SERVICE_UNAVAILABLE,
        message: "Service temporarily unavailable.",
        data: null,
      });
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(await database.dataSource.getRepository(User).count()).toBe(0);
      expect(await database.dataSource.getRepository(PasswordCredential).count()).toBe(0);
      expect(await database.dataSource.getRepository(Session).count()).toBe(0);
    } finally {
      await app?.close();
      await database.dataSource.query("DROP TRIGGER IF EXISTS registration_test_unavailable ON password_credentials");
      await database.dataSource.query("DROP FUNCTION IF EXISTS registration_test_unavailable()");
    }
  });

  it("handles truly overlapping canonical-email inserts without replacing the winning password", async () => {
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    await blocker.connect();
    const pending: Promise<{ status: string; reason?: unknown }>[] = [];
    const track: (work: Promise<void>) => Promise<{ status: string; reason?: unknown }> = (work: Promise<void>) =>
      work.then(
        () => ({ status: "fulfilled" }),
        (reason: unknown) => ({ status: "rejected", reason }),
      );
    const waitForLock: (event: string) => Promise<void> = async (event: string) => {
      const deadline: number = Date.now() + 5000;
      while (Date.now() < deadline) {
        const rows: { waiting: boolean }[] = await database.dataSource.query<{ waiting: boolean }[]>(
          "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = $1) AS waiting",
          [event],
        );
        if (rows[0].waiting) {
          return;
        }
        await delay(20);
      }
      throw new Error(`Expected concurrent database wait: ${event}`);
    };
    try {
      await blocker.query("SELECT pg_advisory_lock(739124)");
      await database.dataSource.query(`CREATE FUNCTION registration_test_wait() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(739124); RETURN NEW; END; $$`);
      await database.dataSource.query(
        "CREATE TRIGGER registration_test_wait BEFORE INSERT ON password_credentials FOR EACH ROW EXECUTE FUNCTION registration_test_wait()",
      );
      pending.push(track(database.service.register(input)));
      await waitForLock("advisory");
      pending.push(
        track(
          database.service.register(
            RegisterDto.fromUnknown({ email: input.email.toLowerCase(), password: "Different-Allowed-8329!" }),
          ),
        ),
      );
      await waitForLock("transactionid");
      await blocker.query("SELECT pg_advisory_unlock(739124)");
      expect((await Promise.all(pending)).map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
      expect(database.sendVerification).toHaveBeenCalledTimes(1);
      expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(1);
      expect(await database.dataSource.getRepository(User).count()).toBe(1);
      expect(await database.dataSource.getRepository(PasswordCredential).count()).toBe(1);
      expect(await database.dataSource.getRepository(Session).count()).toBe(0);
      const user: User = await database.dataSource
        .getRepository(User)
        .findOneByOrFail({ emailCanonical: "alice.smith+register@example.com" });
      const credential: PasswordCredential = await database.getPasswordCredential(user.id);
      expect(await database.passwords.verify(password, credential.passwordHash)).toBe(true);
      expect(await database.passwords.verify("Different-Allowed-8329!", credential.passwordHash)).toBe(false);
    } finally {
      await blocker.query("SELECT pg_advisory_unlock(739124)");
      await Promise.all(pending);
      await database.dataSource.query("DROP TRIGGER IF EXISTS registration_test_wait ON password_credentials");
      await database.dataSource.query("DROP FUNCTION IF EXISTS registration_test_wait()");
      await blocker.release();
    }
  });

  it("propagates unavailable persistence without creating an account", async () => {
    const closed: DataSource = new DataSource(options);
    await closed.initialize();
    await closed.destroy();
    const unavailable: AuthService = new AuthService(
      new PasswordBlocklistService(),
      database.passwords,
      new SessionService(),
      closed,
      database.verification,
    );
    await expect(unavailable.register(input)).rejects.toBeInstanceOf(Error);
    expect(await database.dataSource.getRepository(User).count()).toBe(0);
  });
});
