import { TenantsController } from "../../../src/tenants/tenants.controller.js";
import { TenantsService } from "../../../src/tenants/tenants.service.js";
import { ProfileController } from "../../../src/profile/profile.controller.js";
import { ProfileService } from "../../../src/profile/profile.service.js";
import { PasswordChangeService } from "../../../src/auth/password-change-service.js";
import { AuthWorkDispatcherService } from "../../../src/auth/auth-work-dispatcher.service.js";
import { PasswordResetMailService } from "../../../src/auth/password-reset-mail.service.js";
import { PasswordResetService } from "../../../src/auth/password-reset.service.js";
import { ConfigService } from "@nestjs/config";
import { getDataSourceToken } from "@nestjs/typeorm";
import { EmailVerificationService } from "../../../src/auth/email-verification.service.js";
import { MailerService } from "../../../src/mailer/mailer.service.js";
import { MailerModule } from "../../../src/mailer/mailer.module.js";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import { randomUUID, createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import "reflect-metadata";
import { DataSource, type DataSourceOptions } from "typeorm";
import { afterAll, beforeAll, beforeEach, vi, type Mock } from "vitest";
import { AuthController } from "../../../src/auth/auth.controller.js";
import { AuthService, type LoginResult } from "../../../src/auth/auth.service.js";
import { LoginDto } from "../../../src/auth/dto/login.dto.js";
import { RegisterDto } from "../../../src/auth/dto/register.dto.js";
import { PasswordCredential } from "../../../src/auth/entities/password-credential.entity.js";
import { Session } from "../../../src/auth/entities/session.entity.js";
import { User } from "../../../src/auth/entities/user.entity.js";
import { PasswordBlocklistService } from "../../../src/auth/password/password-blocklist.service.js";
import { PasswordService } from "../../../src/auth/password/password.service.js";
import { SessionCookieService } from "../../../src/auth/session-cookie.service.js";
import { SessionService } from "../../../src/auth/session.service.js";
import { createDatabaseOptions } from "../../../src/database/database.options.js";
import { configureHttpApplication, httpApplicationOptions } from "../../../src/http/configure-http.js";
import { ValidationModule } from "../../../src/validation/validation.module.js";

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
export const options: DataSourceOptions = {
  ...createDatabaseOptions({
    DB_HOST: env.TENANTFLOW_TEST_DB_HOST,
    DB_PORT: Number(env.TENANTFLOW_TEST_DB_PORT),
    DB_USERNAME: env.TENANTFLOW_TEST_DB_USERNAME!,
    DB_PASSWORD: env.TENANTFLOW_TEST_DB_PASSWORD,
    DB_NAME: env.TENANTFLOW_TEST_DB_NAME,
  }),
  extra: { max: 8, connectionTimeoutMillis: 5000, statement_timeout: 15000, lock_timeout: 15000 },
};
export const password: string = "  Allowed-Reg-7391!  ";
export const input: RegisterDto = RegisterDto.fromUnknown({ email: " Alice.Smith+register@Example.com ", password });

export interface SessionFixture {
  user: User;
  session: Session;
  credential: string;
}

export interface AuthDatabase {
  readonly sendVerification: Mock<MailerService["send"]>;
  readonly dataSource: DataSource;
  readonly service: AuthService;
  readonly verification: EmailVerificationService;
  readonly reset: PasswordResetService;
  readonly change: PasswordChangeService;
  readonly dispatcher: AuthWorkDispatcherService;
  readonly resetMail: PasswordResetMailService;
  readonly passwords: PasswordService;
  readonly migrationReport: { pendingBefore: boolean; pendingAfter: boolean; revertedTables: string[] };
  getPasswordCredential(userId: string): Promise<PasswordCredential>;
  createHttpApp(authService?: AuthService): Promise<NestExpressApplication>;
  createPendingUser(registration?: RegisterDto): Promise<User>;
  createSessionFixture(): Promise<SessionFixture>;
  waitForBlockedResolution(count?: number): Promise<void>;
}

/** Registers isolated database lifecycle hooks and exposes shared auth fixtures. */
export function useAuthDatabase(verifyMigrations: boolean = false): AuthDatabase {
  let dataSource: DataSource;
  let service: AuthService;
  let verification: EmailVerificationService;
  let reset: PasswordResetService;
  let change: PasswordChangeService;
  let dispatcher: AuthWorkDispatcherService;
  let resetMail: PasswordResetMailService;
  let authModule: TestingModule;
  const passwords: PasswordService = new PasswordService();
  const sendVerification: Mock<MailerService["send"]> = vi.fn<MailerService["send"]>().mockResolvedValue(undefined);
  let migrationReport: { pendingBefore: boolean; pendingAfter: boolean; revertedTables: string[] };

  beforeAll(async () => {
    dataSource = new DataSource(options);
    await dataSource.initialize();
    if (verifyMigrations) {
      // This is an ownership-checked disposable database; reverse the complete registered chain.
      await dataSource.runMigrations();
      for (let index: number = 0; index < dataSource.migrations.length; index += 1) {
        await dataSource.undoLastMigration();
      }
      const pendingBefore: boolean = await dataSource.showMigrations();
      await dataSource.runMigrations();
      const pendingAfter: boolean = await dataSource.showMigrations();
      for (let index: number = 0; index < dataSource.migrations.length; index += 1) {
        await dataSource.undoLastMigration();
      }
      const rows: { tablename: string }[] = await dataSource.query<{ tablename: string }[]>(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
      );
      await dataSource.runMigrations();
      migrationReport = { pendingBefore, pendingAfter, revertedTables: rows.map((row) => row.tablename) };
    } else {
      await dataSource.runMigrations();
    }
    authModule = await Test.createTestingModule({
      imports: [MailerModule],
      providers: [
        AuthService,
        PasswordResetService,
        PasswordChangeService,
        AuthWorkDispatcherService,
        PasswordResetMailService,
        EmailVerificationService,
        PasswordBlocklistService,
        SessionService,
        { provide: PasswordService, useValue: passwords },
        { provide: getDataSourceToken(), useValue: dataSource },
        { provide: ConfigService, useValue: new ConfigService({ NODE_ENV: "test" }) },
      ],
    })
      .overrideProvider(MailerService)
      .useValue({ send: sendVerification })
      .compile();
    service = authModule.get(AuthService);
    verification = authModule.get(EmailVerificationService);
    reset = authModule.get(PasswordResetService);
    change = authModule.get(PasswordChangeService);
    dispatcher = authModule.get(AuthWorkDispatcherService);
    resetMail = authModule.get(PasswordResetMailService);
  });

  beforeEach(async () => {
    await dispatcher.waitForIdle();
    sendVerification.mockReset();
    sendVerification.mockResolvedValue(undefined);
    await dataSource.query(
      'TRUNCATE TABLE "tenant_memberships", "tenants", "user_profiles", "password_reset_token", "email_verification_token", "sessions", "password_credentials", "users"',
    );
  });

  afterAll(async () => {
    await authModule?.close();
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  });

  async function getPasswordCredential(userId: string): Promise<PasswordCredential> {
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
      controllers: [AuthController, ProfileController, TenantsController],
      providers: [
        { provide: EmailVerificationService, useValue: verification },
        { provide: PasswordResetService, useValue: reset },
        { provide: PasswordChangeService, useValue: change },
        {
          provide: AuthWorkDispatcherService,
          useValue: { enqueue: (work: () => Promise<void>): boolean => dispatcher.enqueue(work) },
        },
        { provide: getDataSourceToken(), useValue: dataSource },
        SessionCookieService,
        ProfileService,
        TenantsService,
        { provide: ConfigService, useValue: new ConfigService({ NODE_ENV: "test" }) },
        { provide: AuthService, useValue: authService },
      ],
    }).compile();
    const app: NestExpressApplication = module.createNestApplication<NestExpressApplication>(httpApplicationOptions);
    configureHttpApplication(app);
    await app.init();
    return app;
  }

  /** Seeds a pending account without registration delivery for unrelated lifecycle fixtures. */
  async function createPendingUser(registration: RegisterDto = input): Promise<User> {
    const userId: string = randomUUID();
    const passwordHash: string = await passwords.hash(registration.password);
    await dataSource.transaction(async (manager): Promise<void> => {
      await manager.insert(User, {
        id: userId,
        email: registration.email,
        emailCanonical: registration.email.toLowerCase(),
      });
      await manager.insert(PasswordCredential, { userId, passwordHash });
    });
    return dataSource.getRepository(User).findOneByOrFail({ id: userId });
  }

  async function createSessionFixture(): Promise<SessionFixture> {
    await createPendingUser();
    const login: LoginResult = await service.login(LoginDto.fromUnknown({ email: input.email, password }));
    const credential: string = login.session.credential;
    const user: User = await dataSource.getRepository(User).findOneByOrFail({ id: login.user.id });
    const session: Session = await dataSource
      .getRepository(Session)
      .findOneByOrFail({ credentialDigest: createHash("sha256").update(credential, "ascii").digest("hex") });
    return { user, session, credential };
  }

  async function waitForBlockedResolution(count: number = 1): Promise<void> {
    const deadline: number = Date.now() + 5000;
    while (Date.now() < deadline) {
      const rows: { waiting: number }[] = await dataSource.query<{ waiting: number }[]>(
        "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FOR %'",
      );
      if (rows[0].waiting >= count) {
        return;
      }
      await delay(10);
    }
    throw new Error("Resolution did not reach the expected row-lock barrier.");
  }

  return {
    get dataSource(): DataSource {
      return dataSource;
    },
    get service(): AuthService {
      return service;
    },
    get migrationReport(): AuthDatabase["migrationReport"] {
      return migrationReport;
    },
    get verification(): EmailVerificationService {
      return verification;
    },
    get change(): PasswordChangeService {
      return change;
    },
    get reset(): PasswordResetService {
      return reset;
    },
    get dispatcher(): AuthWorkDispatcherService {
      return dispatcher;
    },
    get resetMail(): PasswordResetMailService {
      return resetMail;
    },
    passwords,
    sendVerification,
    createPendingUser,
    getPasswordCredential,
    createHttpApp,
    createSessionFixture,
    waitForBlockedResolution,
  };
}
