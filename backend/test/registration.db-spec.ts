import { createHash } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { SessionService } from "../src/auth/session.service.js";
import { SessionCookieService } from "../src/auth/session-cookie.service.js";
import { ApiCode } from "../src/http/api-response.js";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { configureHttpApplication, httpApplicationOptions } from "../src/http/configure-http.js";
import "reflect-metadata";
import { UnauthorizedException, type INestApplication } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import request from "supertest";
import type { App } from "supertest/types.js";
import { AuthController } from "../src/auth/auth.controller.js";
import { ValidationModule } from "../src/validation/validation.module.js";
import { setTimeout as delay } from "node:timers/promises";
import { DataSource, type DataSourceOptions, type QueryRunner, type EntityManager } from "typeorm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { UserStatus } from "@enums/user-status.enum.ts";
import { RegisterDto } from "../src/auth/dto/register.dto.js";
import { LoginDto } from "../src/auth/dto/login.dto.js";
import { AuthService, type LoginResult } from "../src/auth/auth.service.js";
import { PasswordService } from "../src/auth/password/password.service.js";
import { PasswordBlocklistService } from "../src/auth/password/password-blocklist.service.js";
import { PasswordCredential } from "../src/auth/entities/password-credential.entity.js";
import { Session } from "../src/auth/entities/session.entity.js";
import { User } from "../src/auth/entities/user.entity.js";
import { createDatabaseOptions } from "../src/database/database.options.js";

const env: NodeJS.ProcessEnv = process.env;
if (
  !/^tenantflow-registration-db-[a-f0-9-]{36}$/.test(env.TENANTFLOW_TEST_DB_OWNER || "") ||
  env.TENANTFLOW_TEST_DB_HOST !== "127.0.0.1" ||
  env.TENANTFLOW_TEST_DB_USERNAME !== "registration_test" ||
  env.TENANTFLOW_TEST_DB_NAME !== "tenantflow_registration_test" ||
  !env.TENANTFLOW_TEST_DB_PASSWORD ||
  !/^\d+$/.test(env.TENANTFLOW_TEST_DB_PORT || "")
) {
  throw new Error("Run this suite through npm run test:db against its disposable container only.");
}
const options: DataSourceOptions = {
  ...createDatabaseOptions({
    DB_HOST: env.TENANTFLOW_TEST_DB_HOST,
    DB_PORT: Number(env.TENANTFLOW_TEST_DB_PORT),
    DB_USERNAME: env.TENANTFLOW_TEST_DB_USERNAME!,
    DB_PASSWORD: env.TENANTFLOW_TEST_DB_PASSWORD,
    DB_NAME: env.TENANTFLOW_TEST_DB_NAME,
  }),
  extra: { max: 8, connectionTimeoutMillis: 5000, statement_timeout: 15000, lock_timeout: 15000 },
};
const password: string = "  Allowed-Reg-7391!  ";
const input: RegisterDto = RegisterDto.fromUnknown({ email: " Alice.Smith+register@Example.com ", password });

describe("AuthService with isolated PostgreSQL", () => {
  it("issues distinct HTTP cookies backed only by digests and database deadlines", async () => {
    await service.register(input);
    const app: NestExpressApplication = await createHttpApp();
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
        const session: Session = await dataSource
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
      expect(await dataSource.getRepository(Session).count()).toBe(2);
    } finally {
      await app.close();
    }
  });

  it("rolls back an inserted session when issuance fails within the login transaction", async () => {
    await service.register(input);
    class FailingSessionService extends SessionService {
      override async create(manager: EntityManager, userId: string): Promise<never> {
        await super.create(manager, userId);
        throw Object.assign(new Error("synthetic issuance failure"), { code: "ECONNRESET" });
      }
    }
    const controlled: AuthService = new AuthService(
      new PasswordBlocklistService(),
      passwords,
      new FailingSessionService(),
      dataSource,
    );
    const app: NestExpressApplication = await createHttpApp(controlled);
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
    expect(await dataSource.getRepository(Session).count()).toBe(0);
    expect(await dataSource.getRepository(User).count()).toBe(1);
    expect(await dataSource.getRepository(PasswordCredential).count()).toBe(1);
  });

  let dataSource: DataSource;
  let service: AuthService;
  const passwords: PasswordService = new PasswordService();
  let migrationReport: { pendingBefore: boolean; pendingAfter: boolean; revertedTables: string[] };

  beforeAll(async () => {
    dataSource = new DataSource(options);
    await dataSource.initialize();
    const pendingBefore: boolean = await dataSource.showMigrations();
    await dataSource.runMigrations();
    const pendingAfter: boolean = await dataSource.showMigrations();
    await dataSource.undoLastMigration();
    const rows: { tablename: string }[] = await dataSource.query<{ tablename: string }[]>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
    );
    await dataSource.runMigrations();
    migrationReport = { pendingBefore, pendingAfter, revertedTables: rows.map((row) => row.tablename) };
    service = new AuthService(new PasswordBlocklistService(), passwords, new SessionService(), dataSource);
  });

  beforeEach(async () => {
    await dataSource.query('TRUNCATE TABLE "sessions", "password_credentials", "users"');
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  });

  async function credentialFor(userId: string): Promise<PasswordCredential> {
    return dataSource
      .getRepository(PasswordCredential)
      .createQueryBuilder("credential")
      .addSelect("credential.passwordHash")
      .where("credential.userId = :userId", { userId })
      .getOneOrFail();
  }

  async function createHttpApp(authService: AuthService = service): Promise<NestExpressApplication> {
    const module: TestingModule = await Test.createTestingModule({
      imports: [ValidationModule],
      controllers: [AuthController],
      providers: [
        SessionCookieService,
        { provide: ConfigService, useValue: { getOrThrow: () => "test" } },
        { provide: AuthService, useValue: authService },
      ],
    }).compile();
    const app: NestExpressApplication = module.createNestApplication<NestExpressApplication>(httpApplicationOptions);
    configureHttpApplication(app);
    await app.init();
    return app;
  }

  it("reads the separately mapped password hash when checking login credentials", async () => {
    await service.register(input);
    const login: AuthService = new AuthService(
      new PasswordBlocklistService(),
      passwords,
      new SessionService(),
      dataSource,
    );
    const result: LoginResult = await login.login(
      LoginDto.fromUnknown({ email: "  ALICE.SMITH+REGISTER@example.COM  ", password }),
    );
    const user: User = await dataSource.getRepository(User).findOneByOrFail({ email: input.email });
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
    await service.register(input);
    const user: User = await dataSource.getRepository(User).findOneByOrFail({ email: input.email });
    const verifiedAt: Date | null = status === UserStatus.ACTIVE ? new Date() : null;
    await dataSource.getRepository(User).update(user.id, {
      status,
      emailVerifiedAt: verifiedAt,
      deletedAt: status === UserStatus.DELETED ? new Date() : null,
    });
    const loginInput: LoginDto = LoginDto.fromUnknown({ email: input.email.toLowerCase(), password });
    if (status === UserStatus.ACTIVE || status === UserStatus.PENDING_VERIFICATION) {
      const result: LoginResult = await service.login(loginInput);
      expect(result.user).toEqual({
        id: user.id,
        email: user.email,
        status,
        emailVerified: verifiedAt !== null,
      });
    } else {
      await expect(service.login(loginInput)).rejects.toBeInstanceOf(UnauthorizedException);
    }
    expect((await dataSource.getRepository(User).findOneByOrFail({ id: user.id })).status).toBe(status);
  });

  it("performs safe denial for unknown canonical email using the real dummy verifier", async () => {
    await expect(
      service.login(LoginDto.fromUnknown({ email: "unknown@example.com", password })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("accepts a matching stored password even if it is now on the registration blocklist", async () => {
    await service.register(input);
    const user: User = await dataSource.getRepository(User).findOneByOrFail({ email: input.email });
    const storedPasswordHash: string = await passwords.hash("Password1!");
    await dataSource.getRepository(PasswordCredential).update(user.id, { passwordHash: storedPasswordHash });
    await expect(
      service.login(LoginDto.fromUnknown({ email: input.email, password: "Password1!" })),
    ).resolves.toMatchObject({ user: { id: user.id } });
  });

  it("rejects login when the user has no password credential instead of verifying an empty hash", async () => {
    await service.register(input);
    const user: User = await dataSource.getRepository(User).findOneByOrFail({ email: input.email });
    await dataSource.getRepository(PasswordCredential).delete({ userId: user.id });
    const login: AuthService = new AuthService(
      new PasswordBlocklistService(),
      passwords,
      new SessionService(),
      dataSource,
    );
    await expect(login.login(LoginDto.fromUnknown({ email: input.email, password }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it.each(["frozen", "password", "credential-time", "email", "activated"])(
    "rechecks %s state changed after real password verification",
    async (change) => {
      await service.register(input);
      const user: User = await dataSource.getRepository(User).findOneByOrFail({ email: input.email });
      let announce!: () => void;
      let proceed!: () => void;
      const verified: Promise<void> = new Promise<void>((resolve) => {
        announce = resolve;
      });
      const continuation: Promise<void> = new Promise<void>((resolve) => {
        proceed = resolve;
      });
      const controlledPasswords: PasswordService = new PasswordService();
      controlledPasswords.verify = async (raw: string, encoded: string): Promise<boolean> => {
        const matches: boolean = await passwords.verify(raw, encoded);
        announce();
        await continuation;
        return matches;
      };
      const controlled: AuthService = new AuthService(
        new PasswordBlocklistService(),
        controlledPasswords,
        new SessionService(),
        dataSource,
      );
      const outcome: Promise<PromiseSettledResult<LoginResult>> = Promise.allSettled([
        controlled.login(LoginDto.fromUnknown({ email: input.email, password })),
      ]).then(([result]) => result);
      try {
        await Promise.race([
          verified,
          outcome.then(() => {
            throw new Error("Login ended before the verification barrier.");
          }),
        ]);
        if (change === "frozen") {
          await dataSource.getRepository(User).update(user.id, { status: UserStatus.FROZEN });
        } else if (change === "password") {
          await dataSource
            .getRepository(PasswordCredential)
            .update(user.id, { passwordHash: await passwords.hash("Different-Allowed-8329!") });
        } else if (change === "credential-time") {
          await dataSource.getRepository(PasswordCredential).update(user.id, { passwordChangedAt: new Date() });
        } else if (change === "email") {
          await dataSource
            .getRepository(User)
            .update(user.id, { email: "changed@example.com", emailCanonical: "changed@example.com" });
        } else {
          await dataSource
            .getRepository(User)
            .update(user.id, { status: UserStatus.ACTIVE, emailVerifiedAt: new Date() });
        }
        proceed();
        const result: PromiseSettledResult<LoginResult> = await outcome;
        if (change === "activated") {
          expect(result.status).toBe("fulfilled");
          if (result.status === "fulfilled") {
            expect(result.value.user).toMatchObject({ status: UserStatus.ACTIVE, emailVerified: true });
          }
        } else {
          expect(result.status).toBe("rejected");
          if (result.status === "rejected") {
            expect(result.reason).toBeInstanceOf(UnauthorizedException);
          }
        }
      } finally {
        proceed();
        await outcome;
      }
    },
  );

  it.each(["user", "credential"])("rechecks %s changes committed while the row lock is awaited", async (target) => {
    await service.register(input);
    const user: User = await dataSource.getRepository(User).findOneByOrFail({ email: input.email });
    const changedHash: string = await passwords.hash("Different-Allowed-8329!");
    const blocker: QueryRunner = dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();
    let outcome: Promise<PromiseSettledResult<LoginResult>> | undefined;
    try {
      if (target === "user") {
        await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [user.id]);
      } else {
        await blocker.query("SELECT user_id FROM password_credentials WHERE user_id = $1 FOR UPDATE", [user.id]);
      }
      outcome = Promise.allSettled([service.login(LoginDto.fromUnknown({ email: input.email, password }))]).then(
        ([result]) => result,
      );
      const deadline: number = Date.now() + 5000;
      let waiting: boolean = false;
      while (Date.now() < deadline) {
        const rows: { waiting: number }[] = await dataSource.query<{ waiting: number }[]>(
          "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FOR %'",
        );
        if (rows[0].waiting > 0) {
          waiting = true;
          break;
        }
        await delay(10);
      }
      expect(waiting).toBe(true);
      if (target === "user") {
        await blocker.query("UPDATE users SET status = 'frozen' WHERE id = $1", [user.id]);
      } else {
        await blocker.query("UPDATE password_credentials SET password_hash = $1 WHERE user_id = $2", [
          changedHash,
          user.id,
        ]);
      }
      await blocker.commitTransaction();
      const result: PromiseSettledResult<LoginResult> = await outcome;
      expect(result.status).toBe("rejected");
      if (result.status === "rejected") {
        expect(result.reason).toBeInstanceOf(UnauthorizedException);
      }
      expect(await dataSource.getRepository(Session).count()).toBe(0);
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await outcome;
      await blocker.release();
    }
  });

  it("registers new and duplicate accounts over protected HTTP without changing credentials", async () => {
    const app: NestExpressApplication = await createHttpApp();
    try {
      const first: request.Response = await request(app.getHttpServer())
        .post("/auth/register")
        .set("Origin", "http://localhost:3000")
        .set("Sec-Fetch-Site", "cross-site")
        .send({ email: " Alice.Smith+register@Example.com ", password })
        .expect(202)
        .expect("Cache-Control", "no-store");
      const user: User = await dataSource
        .getRepository(User)
        .findOneByOrFail({ emailCanonical: "alice.smith+register@example.com" });
      const original: PasswordCredential = await credentialFor(user.id);
      const duplicate: request.Response = await request(app.getHttpServer())
        .post("/auth/register")
        .set("Origin", "http://localhost:3000")
        .set("Sec-Fetch-Site", "cross-site")
        .send({ email: input.email.toLowerCase(), password: "Different-Allowed-8329!" })
        .expect(202)
        .expect("Cache-Control", "no-store");
      expect(first.body).toEqual({ code: ApiCode.ACCEPTED, message: "Registration request accepted.", data: null });
      expect(duplicate.body).toEqual(first.body);
      expect(first.headers["set-cookie"]).toBeUndefined();
      expect(duplicate.headers["set-cookie"]).toBeUndefined();
      expect(user.status).toBe("pending_verification");
      expect(user.email).toBe("Alice.Smith+register@Example.com");
      expect(await dataSource.getRepository(User).count()).toBe(1);
      expect(await dataSource.getRepository(PasswordCredential).count()).toBe(1);
      expect((await credentialFor(user.id)).passwordHash).toBe(original.passwordHash);
      expect(await passwords.verify(password, original.passwordHash)).toBe(true);
      expect(await dataSource.getRepository(Session).count()).toBe(0);
    } finally {
      await app.close();
    }
  });

  it("rejects foreign origins and throttles invalid requests before creating database rows", async () => {
    const app: NestExpressApplication = await createHttpApp();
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
      expect(await dataSource.getRepository(User).count()).toBe(0);
      expect(await dataSource.getRepository(PasswordCredential).count()).toBe(0);
      expect(await dataSource.getRepository(Session).count()).toBe(0);
    } finally {
      await app.close();
    }
  });

  it("applies, reverts and reapplies the actual migration without synchronization", async () => {
    expect(migrationReport).toEqual({ pendingBefore: true, pendingAfter: false, revertedTables: ["migrations"] });
    expect(await dataSource.showMigrations()).toBe(false);
    expect(dataSource.options.synchronize).toBe(false);
    const version: { server_version_num: string }[] =
      await dataSource.query<{ server_version_num: string }[]>("SHOW server_version_num");
    expect(Number(version[0].server_version_num)).toBeGreaterThanOrEqual(170000);
    expect(Number(version[0].server_version_num)).toBeLessThan(180000);
  });

  it("creates one pending account and a real verifiable hash without creating a session", async () => {
    await expect(service.register(input)).resolves.toBeUndefined();
    const user: User = await dataSource
      .getRepository(User)
      .findOneByOrFail({ emailCanonical: "alice.smith+register@example.com" });
    expect(user.email).toBe("Alice.Smith+register@Example.com");
    expect(user.status).toBe("pending_verification");
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.deletedAt).toBeNull();
    expect(user.createdAt).toBeInstanceOf(Date);
    const credential: PasswordCredential = await credentialFor(user.id);
    expect(credential.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await passwords.verify(password, credential.passwordHash)).toBe(true);
    expect(await passwords.verify(password.trim(), credential.passwordHash)).toBe(false);
    expect(
      (await dataSource.getRepository(PasswordCredential).findOneByOrFail({ userId: user.id })).passwordHash,
    ).toBeUndefined();
    expect(await dataSource.getRepository(User).count()).toBe(1);
    expect(await dataSource.getRepository(PasswordCredential).count()).toBe(1);
    expect(await dataSource.getRepository(Session).count()).toBe(0);
  });

  it.each(["pending_verification", "active", "inactive", "frozen", "deleted"])(
    "preserves an existing %s account and credential on duplicate registration",
    async (status) => {
      await service.register(input);
      const user: User = await dataSource
        .getRepository(User)
        .findOneByOrFail({ emailCanonical: "alice.smith+register@example.com" });
      const original: PasswordCredential = await credentialFor(user.id);
      await dataSource.query(
        "UPDATE users SET status = $1::varchar, email_verified_at = CASE WHEN $1::varchar = 'active' THEN CURRENT_TIMESTAMP ELSE NULL END, deleted_at = CASE WHEN $1::varchar = 'deleted' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id = $2",
        [status, user.id],
      );
      await expect(
        service.register(
          RegisterDto.fromUnknown({ email: input.email.toLowerCase(), password: "Different-Allowed-8329!" }),
        ),
      ).resolves.toBeUndefined();
      expect(await dataSource.getRepository(User).count()).toBe(1);
      expect(await dataSource.getRepository(PasswordCredential).count()).toBe(1);
      expect((await credentialFor(user.id)).passwordHash).toBe(original.passwordHash);
      expect((await dataSource.getRepository(User).findOneByOrFail({ id: user.id })).status).toBe(status);
      expect(await dataSource.getRepository(Session).count()).toBe(0);
    },
  );

  it("rolls back the user when credential insertion fails inside the actual transaction", async () => {
    await dataSource.query(`CREATE FUNCTION registration_test_reject() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id) THEN
          RAISE EXCEPTION 'Expected user insert before credential insert';
        END IF;
        RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'registration_test_credential_failure', MESSAGE = 'Synthetic credential failure';
      END; $$`);
    await dataSource.query(
      "CREATE TRIGGER registration_test_reject BEFORE INSERT ON password_credentials FOR EACH ROW EXECUTE FUNCTION registration_test_reject()",
    );
    try {
      await expect(service.register(input)).rejects.toMatchObject({
        driverError: { code: "23514", constraint: "registration_test_credential_failure" },
      });
      expect(await dataSource.getRepository(User).count()).toBe(0);
      expect(await dataSource.getRepository(PasswordCredential).count()).toBe(0);
      expect(await dataSource.getRepository(Session).count()).toBe(0);
    } finally {
      await dataSource.query("DROP TRIGGER IF EXISTS registration_test_reject ON password_credentials");
      await dataSource.query("DROP FUNCTION IF EXISTS registration_test_reject()");
    }
  });

  it("returns a safe HTTP 503 and rolls back a server-reported connection failure", async () => {
    let app: INestApplication<App> | undefined;
    // This is a synthetic server SQLSTATE, not a simulated network disconnect.
    await dataSource.query(`CREATE FUNCTION registration_test_unavailable() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION USING ERRCODE = '08006', MESSAGE = 'Synthetic connection failure with sensitive details';
      END; $$`);
    try {
      await dataSource.query(
        "CREATE TRIGGER registration_test_unavailable BEFORE INSERT ON password_credentials FOR EACH ROW EXECUTE FUNCTION registration_test_unavailable()",
      );
      app = await createHttpApp();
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
      expect(await dataSource.getRepository(User).count()).toBe(0);
      expect(await dataSource.getRepository(PasswordCredential).count()).toBe(0);
      expect(await dataSource.getRepository(Session).count()).toBe(0);
    } finally {
      await app?.close();
      await dataSource.query("DROP TRIGGER IF EXISTS registration_test_unavailable ON password_credentials");
      await dataSource.query("DROP FUNCTION IF EXISTS registration_test_unavailable()");
    }
  });

  it("handles truly overlapping canonical-email inserts without replacing the winning password", async () => {
    const blocker: QueryRunner = dataSource.createQueryRunner();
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
        const rows: { waiting: boolean }[] = await dataSource.query<{ waiting: boolean }[]>(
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
      await dataSource.query(`CREATE FUNCTION registration_test_wait() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(739124); RETURN NEW; END; $$`);
      await dataSource.query(
        "CREATE TRIGGER registration_test_wait BEFORE INSERT ON password_credentials FOR EACH ROW EXECUTE FUNCTION registration_test_wait()",
      );
      pending.push(track(service.register(input)));
      await waitForLock("advisory");
      pending.push(
        track(
          service.register(
            RegisterDto.fromUnknown({ email: input.email.toLowerCase(), password: "Different-Allowed-8329!" }),
          ),
        ),
      );
      await waitForLock("transactionid");
      await blocker.query("SELECT pg_advisory_unlock(739124)");
      expect((await Promise.all(pending)).map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
      expect(await dataSource.getRepository(User).count()).toBe(1);
      expect(await dataSource.getRepository(PasswordCredential).count()).toBe(1);
      expect(await dataSource.getRepository(Session).count()).toBe(0);
      const user: User = await dataSource
        .getRepository(User)
        .findOneByOrFail({ emailCanonical: "alice.smith+register@example.com" });
      const credential: PasswordCredential = await credentialFor(user.id);
      expect(await passwords.verify(password, credential.passwordHash)).toBe(true);
      expect(await passwords.verify("Different-Allowed-8329!", credential.passwordHash)).toBe(false);
    } finally {
      await blocker.query("SELECT pg_advisory_unlock(739124)");
      await Promise.all(pending);
      await dataSource.query("DROP TRIGGER IF EXISTS registration_test_wait ON password_credentials");
      await dataSource.query("DROP FUNCTION IF EXISTS registration_test_wait()");
      await blocker.release();
    }
  });

  it("propagates unavailable persistence without creating an account", async () => {
    const closed: DataSource = new DataSource(options);
    await closed.initialize();
    await closed.destroy();
    const unavailable: AuthService = new AuthService(
      new PasswordBlocklistService(),
      passwords,
      new SessionService(),
      closed,
    );
    await expect(unavailable.register(input)).rejects.toBeInstanceOf(Error);
    expect(await dataSource.getRepository(User).count()).toBe(0);
  });
});
