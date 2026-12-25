import { performance } from "node:perf_hooks";
import { Test, TestingModule } from "@nestjs/testing";
import { getDataSourceToken } from "@nestjs/typeorm";
import { type DataSource, EntityManager, QueryFailedError } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { AuthInputError } from "../errors/auth-input.error.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { PasswordCredential } from "./entities/password-credential.entity.js";
import { PasswordService } from "./password/password.service.js";
import { AuthService, type LoginResult } from "./auth.service.js";
import { LoginDto } from "./dto/login.dto.js";
import { UnauthorizedException } from "@nestjs/common";
import { UserStatus } from "@enums/user-status.enum.ts";
import { User } from "./entities/user.entity.js";
import { RegisterDto } from "./dto/register.dto.js";
import { SessionService, type ResolvedSession } from "./session.service.js";
import { EmailVerificationService } from "./email-verification.service.js";

const input: RegisterDto = RegisterDto.fromUnknown({
  email: "  Alice.Smith+register@Example.com  ",
  password: "  Allowed-Reg-7391!  ",
});
const hash: string = "synthetic-encoded-password-hash";
const failureFor: (fields: Record<string, unknown>) => QueryFailedError = (fields: Record<string, unknown>) =>
  new QueryFailedError(
    "INSERT",
    ["sensitive-query-parameter"],
    Object.assign(new Error("Synthetic database failure"), fields),
  );

describe("AuthService", () => {
  let module: TestingModule;
  let service: AuthService;
  let insert: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let assertAllowed: ReturnType<typeof vi.fn>;
  let hashPassword: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    insert = vi.fn().mockResolvedValue({});
    const manager: EntityManager = { insert } as unknown as EntityManager;
    transaction = vi.fn(async (work: (manager: EntityManager) => Promise<void>) => work(manager));
    assertAllowed = vi.fn();
    hashPassword = vi.fn().mockResolvedValue(hash);
    module = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: EmailVerificationService,
          useValue: { request: vi.fn<EmailVerificationService["request"]>().mockResolvedValue(undefined) },
        },
        {
          provide: SessionService,
          useValue: {
            create: vi.fn<SessionService["create"]>().mockResolvedValue({
              credential: "internal-session",
              expiresInMs: 1_800_000,
              clockSampleStartedAt: performance.now(),
            }),
          },
        },
        { provide: PasswordBlocklistService, useValue: { assertAllowed } },
        { provide: PasswordService, useValue: { hash: hashPassword } },
        { provide: getDataSourceToken(), useValue: { transaction } },
      ],
    }).compile();
    service = module.get(AuthService);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await module?.close();
  });

  it("uses Nest's actual DataSource token and returns no account or credential details", async () => {
    await expect(service.register(input)).resolves.toBeUndefined();
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledTimes(2);
    const user: Pick<User, "id" | "email" | "emailCanonical"> = insert.mock.calls[0][1];
    expect(insert.mock.calls[0][0]).toBe(User);
    expect(user).toEqual({
      id: expect.stringMatching(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/),
      email: "Alice.Smith+register@Example.com",
      emailCanonical: "alice.smith+register@example.com",
    });
    expect(insert).toHaveBeenNthCalledWith(2, PasswordCredential, { userId: user.id, passwordHash: hash });
    expect(assertAllowed).toHaveBeenCalledExactlyOnceWith(input.password);
    expect(hashPassword).toHaveBeenCalledExactlyOnceWith(input.password);
  });

  it("waits for hashing to finish before opening the transaction", async () => {
    let finishHash!: (value: string) => void;
    hashPassword.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finishHash = resolve;
      }),
    );
    const registration: Promise<void> = service.register(input);
    expect(assertAllowed).toHaveBeenCalledTimes(1);
    expect(transaction).not.toHaveBeenCalled();
    finishHash(hash);
    await registration;
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it("rejects a blocked password before hashing or persistence", async () => {
    const error: AuthInputError = new AuthInputError("Blocked password.");
    assertAllowed.mockImplementationOnce(() => {
      throw error;
    });
    await expect(service.register(input)).rejects.toBe(error);
    expect(hashPassword).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("propagates a blocklist operational failure before hashing or persistence", async () => {
    const error: Error = new Error("Blocklist unavailable.");
    assertAllowed.mockImplementationOnce(() => {
      throw error;
    });
    await expect(service.register(input)).rejects.toBe(error);
    expect(hashPassword).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("propagates a hashing failure without opening a transaction", async () => {
    const error: Error = new Error("Hashing unavailable.");
    hashPassword.mockRejectedValueOnce(error);
    await expect(service.register(input)).rejects.toBe(error);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("accepts the specific canonical-email conflict after the transaction rejects", async () => {
    const events: string[] = [];
    const duplicate: QueryFailedError = failureFor({
      code: "23505",
      constraint: "uq_users_email_canonical",
      table: "users",
    });
    insert.mockRejectedValueOnce(duplicate);
    transaction.mockImplementationOnce(async (work: (manager: EntityManager) => Promise<void>) => {
      try {
        await work({ insert } as unknown as EntityManager);
      } catch (error: unknown) {
        events.push("transaction rejected");
        throw error;
      }
    });
    await service.register(input);
    events.push("registration resolved");
    expect(events).toEqual(["transaction rejected", "registration resolved"]);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(assertAllowed).toHaveBeenCalledTimes(1);
    expect(hashPassword).toHaveBeenCalledTimes(1);
  });

  it.each([
    { label: "a different user unique constraint", fields: { code: "23505", constraint: "pk_users", table: "users" } },
    {
      label: "a credential unique constraint",
      fields: { code: "23505", constraint: "pk_password_credentials", table: "password_credentials" },
    },
    {
      label: "the same constraint name on another table",
      fields: { code: "23505", constraint: "uq_users_email_canonical", table: "other_users" },
    },
    {
      label: "a different SQLSTATE",
      fields: { code: "23503", constraint: "uq_users_email_canonical", table: "users" },
    },
    { label: "a missing table field", fields: { code: "23505", constraint: "uq_users_email_canonical" } },
    { label: "missing driver fields", fields: {} },
  ])("does not hide $label", async ({ fields }) => {
    const error: QueryFailedError = failureFor(fields);
    transaction.mockRejectedValueOnce(error);
    await expect(service.register(input)).rejects.toBe(error);
  });

  it("does not classify an ordinary error as a database duplicate", async () => {
    const error: Error = Object.assign(new Error("Unrelated failure"), {
      code: "23505",
      constraint: "uq_users_email_canonical",
      table: "users",
    });
    transaction.mockRejectedValueOnce(error);
    await expect(service.register(input)).rejects.toBe(error);
  });

  it("propagates credential insertion failure out of the transaction callback", async () => {
    const error: QueryFailedError = failureFor({
      code: "23514",
      constraint: "synthetic_credential_failure",
      table: "password_credentials",
    });
    insert.mockResolvedValueOnce({}).mockRejectedValueOnce(error);
    await expect(service.register(input)).rejects.toBe(error);
    expect(insert).toHaveBeenCalledTimes(2);
    // Real rollback is verified by the PostgreSQL suite, not by this stub.
  });

  it.each([
    {
      label: "a raw acquisition error",
      error: Object.assign(new Error("sensitive connection details"), { code: "ECONNREFUSED" }),
    },
    { label: "a query failure", error: failureFor({ code: "08006" }) },
    {
      label: "a pool wrapper",
      error: new Error("pool failed", { cause: Object.assign(new Error("socket failure"), { code: "ECONNRESET" }) }),
    },
  ])("wraps $label with the original cause and does not retry", async ({ error }) => {
    transaction.mockRejectedValueOnce(error);
    const registration: Promise<void> = service.register(input);
    await expect(registration).rejects.toBeInstanceOf(PersistenceUnavailableError);
    await expect(registration).rejects.toHaveProperty("cause", error);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(hashPassword).toHaveBeenCalledTimes(1);
  });

  it.each(["blocklist", "hashing"])(
    "does not classify a connection-like %s failure as database unavailability",
    async (stage) => {
      const error: Error = Object.assign(new Error("not a persistence failure"), { code: "ECONNREFUSED" });
      if (stage === "blocklist") {
        assertAllowed.mockImplementationOnce(() => {
          throw error;
        });
      } else {
        hashPassword.mockRejectedValueOnce(error);
      }
      await expect(service.register(input)).rejects.toBe(error);
      expect(transaction).not.toHaveBeenCalled();
    },
  );

  it("does not log driver errors, query parameters or password hashes", async () => {
    const log: MockInstance<typeof console.log> = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn: MockInstance<typeof console.warn> = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorLog: MockInstance<typeof console.error> = vi.spyOn(console, "error").mockImplementation(() => {});
    const error: QueryFailedError = failureFor({ code: "08006" });
    transaction.mockRejectedValueOnce(error);
    await expect(service.register(input)).rejects.toMatchObject({ name: "PersistenceUnavailableError", cause: error });
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(errorLog).not.toHaveBeenCalled();
  });
});

describe("AuthService login credential checks", () => {
  let module: TestingModule;
  let service: AuthService;
  let user: User;
  let credential: PasswordCredential;
  let findUser: ReturnType<typeof vi.fn>;
  let findCredential: ReturnType<typeof vi.fn>;
  let userWhere: ReturnType<typeof vi.fn>;
  let verifyPassword: ReturnType<typeof vi.fn>;
  let verifyDummy: ReturnType<typeof vi.fn>;
  let assertAllowed: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let manager: EntityManager;
  let findLockedUser: ReturnType<typeof vi.fn>;
  let findLockedCredential: ReturnType<typeof vi.fn>;
  let userLock: ReturnType<typeof vi.fn>;
  let credentialLock: ReturnType<typeof vi.fn>;
  let lockOrder: string[];
  const loginInput: LoginDto = LoginDto.fromUnknown({
    email: " Alice+tag@EXAMPLE.com ",
    password: " Allowed-Reg-7391! ",
  });

  beforeEach(async () => {
    user = Object.assign(new User(), {
      id: "e3d938ef-ea27-4e71-bf48-3299bbb54fe1",
      email: "Alice+tag@Example.com",
      emailCanonical: "alice+tag@example.com",
      status: UserStatus.PENDING_VERIFICATION,
      emailVerifiedAt: null,
    });
    credential = Object.assign(new PasswordCredential(), {
      userId: user.id,
      passwordHash: hash,
      createdAt: new Date("2026-11-28T00:00:00Z"),
      passwordChangedAt: null,
    });
    findUser = vi.fn().mockResolvedValue(user);
    findCredential = vi.fn().mockResolvedValue(credential);
    userWhere = vi.fn().mockReturnThis();
    const userQuery: { where: ReturnType<typeof vi.fn>; getOne: ReturnType<typeof vi.fn> } = {
      where: userWhere,
      getOne: findUser,
    };
    const credentialQuery: {
      addSelect: ReturnType<typeof vi.fn>;
      where: ReturnType<typeof vi.fn>;
      getOne: ReturnType<typeof vi.fn>;
    } = {
      addSelect: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      getOne: findCredential,
    };
    verifyPassword = vi.fn().mockResolvedValue(true);
    verifyDummy = vi.fn().mockResolvedValue(undefined);
    assertAllowed = vi.fn();
    findLockedUser = vi.fn(async () => user);
    findLockedCredential = vi.fn(async () => credential);
    userLock = vi.fn().mockReturnThis();
    credentialLock = vi.fn().mockReturnThis();
    lockOrder = [];
    const lockedUserQuery: Record<"setLock" | "where" | "getOne", ReturnType<typeof vi.fn>> = {
      setLock: userLock,
      where: vi.fn().mockReturnThis(),
      getOne: findLockedUser,
    };
    const lockedCredentialQuery: Record<"setLock" | "addSelect" | "where" | "getOne", ReturnType<typeof vi.fn>> = {
      setLock: credentialLock,
      addSelect: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      getOne: findLockedCredential,
    };
    manager = {
      getRepository: (entity: typeof User | typeof PasswordCredential) => {
        lockOrder.push(entity === User ? "user" : "credential");
        return { createQueryBuilder: () => (entity === User ? lockedUserQuery : lockedCredentialQuery) };
      },
    } as unknown as EntityManager;
    transaction = vi.fn(async (work: (manager: EntityManager) => Promise<LoginResult>) => work(manager));
    module = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: EmailVerificationService,
          useValue: { request: vi.fn<EmailVerificationService["request"]>().mockResolvedValue(undefined) },
        },
        {
          provide: SessionService,
          useValue: {
            create: vi.fn<SessionService["create"]>().mockResolvedValue({
              credential: "internal-session",
              expiresInMs: 1_800_000,
              clockSampleStartedAt: performance.now(),
            }),
          },
        },
        { provide: PasswordBlocklistService, useValue: { assertAllowed } },
        { provide: PasswordService, useValue: { verify: verifyPassword, verifyDummy } },
        {
          provide: getDataSourceToken(),
          useValue: {
            transaction,
            getRepository: (entity: typeof User | typeof PasswordCredential) => ({
              createQueryBuilder: () => (entity === User ? userQuery : credentialQuery),
            }),
          },
        },
      ],
    }).compile();
    service = module.get(AuthService);
  });

  afterEach(async () => {
    await module?.close();
  });

  it.each([UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION])(
    "accepts correct credentials for %s without mutating the account",
    async (status) => {
      user.status = status;
      user.emailVerifiedAt = status === UserStatus.ACTIVE ? new Date("2026-11-28T00:00:00Z") : null;
      const result: LoginResult = await service.login(loginInput);
      expect(userWhere).toHaveBeenCalledExactlyOnceWith("user.emailCanonical = :emailCanonical", {
        emailCanonical: "alice+tag@example.com",
      });
      expect(verifyPassword).toHaveBeenCalledExactlyOnceWith(loginInput.password, credential.passwordHash);
      expect(verifyDummy).not.toHaveBeenCalled();
      expect(assertAllowed).not.toHaveBeenCalled();
      expect(module.get(SessionService).create).toHaveBeenCalledExactlyOnceWith(manager, user.id);
      expect(result.user).toEqual({
        id: user.id,
        email: user.email,
        status,
        emailVerified: status === UserStatus.ACTIVE,
      });
    },
  );

  it.each([UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED])(
    "verifies the stored hash before generic denial for %s",
    async (status) => {
      user.status = status;
      await expect(service.login(loginInput)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(verifyPassword).toHaveBeenCalledExactlyOnceWith(loginInput.password, credential.passwordHash);
      expect(verifyDummy).not.toHaveBeenCalled();
    },
  );

  it("rejects an incorrect password after stored-hash verification", async () => {
    verifyPassword.mockResolvedValueOnce(false);
    await expect(service.login(loginInput)).rejects.toThrow("Invalid email or password.");
    expect(verifyPassword).toHaveBeenCalledTimes(1);
    expect(verifyDummy).not.toHaveBeenCalled();
  });

  it("performs dummy verification for an unknown account before denying it", async () => {
    findUser.mockResolvedValueOnce(null);
    await expect(service.login(loginInput)).rejects.toThrow("Invalid email or password.");
    expect(verifyDummy).toHaveBeenCalledExactlyOnceWith(loginInput.password);
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(findCredential).not.toHaveBeenCalled();
  });

  it("performs dummy verification for a missing credential before denying it", async () => {
    findCredential.mockResolvedValueOnce(null);
    await expect(service.login(loginInput)).rejects.toThrow("Invalid email or password.");
    expect(verifyDummy).toHaveBeenCalledExactlyOnceWith(loginInput.password);
    expect(verifyPassword).not.toHaveBeenCalled();
  });

  it("does not apply the registration blocklist to an existing password", async () => {
    assertAllowed.mockImplementation(() => {
      throw new AuthInputError("Blocked at registration.");
    });
    await expect(
      service.login(LoginDto.fromUnknown({ email: loginInput.email, password: "Password1!" })),
    ).resolves.toMatchObject({ user: { id: user.id } });
    expect(assertAllowed).not.toHaveBeenCalled();
  });

  it.each(["user", "credential"])(
    "wraps recognized %s lookup unavailability with its original cause",
    async (stage) => {
      const error: Error = Object.assign(new Error("sensitive database details"), { code: "ECONNREFUSED" });
      (stage === "user" ? findUser : findCredential).mockRejectedValueOnce(error);
      const login: Promise<LoginResult> = service.login(loginInput);
      await expect(login).rejects.toBeInstanceOf(PersistenceUnavailableError);
      await expect(login).rejects.toHaveProperty("cause", error);
      expect(verifyPassword).not.toHaveBeenCalled();
      expect(verifyDummy).not.toHaveBeenCalled();
    },
  );

  it("does not reinterpret an unexpected canonical-email write conflict as a login denial", async () => {
    const error: QueryFailedError = failureFor({
      code: "23505",
      constraint: "uq_users_email_canonical",
      table: "users",
    });
    findUser.mockRejectedValueOnce(error);
    await expect(service.login(loginInput)).rejects.toBe(error);
  });

  it.each(["stored", "dummy"])(
    "does not classify a connection-like %s verifier failure as persistence unavailability",
    async (stage) => {
      const error: Error = Object.assign(new Error("sensitive verifier failure"), { code: "ECONNRESET" });
      if (stage === "dummy") {
        findUser.mockResolvedValueOnce(null);
        verifyDummy.mockRejectedValueOnce(error);
      } else {
        verifyPassword.mockRejectedValueOnce(error);
      }
      await expect(service.login(loginInput)).rejects.toBe(error);
    },
  );
  it("locks the user before its credential through the transaction manager", async () => {
    await service.login(loginInput);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(lockOrder).toEqual(["user", "credential"]);
    expect(userLock).toHaveBeenCalledExactlyOnceWith("pessimistic_write");
    expect(credentialLock).toHaveBeenCalledExactlyOnceWith("pessimistic_read");
    expect(findUser).toHaveBeenCalledTimes(1);
    expect(findCredential).toHaveBeenCalledTimes(1);
  });

  it.each(["missing", "frozen", "email"])(
    "denies a %s user state discovered under the transaction lock",
    async (change) => {
      const current: User = Object.assign(new User(), user);
      if (change === "missing") {
        findLockedUser.mockResolvedValueOnce(null);
      } else {
        if (change === "frozen") {
          current.status = UserStatus.FROZEN;
        } else {
          current.emailCanonical = "changed@example.com";
        }
        findLockedUser.mockResolvedValueOnce(current);
      }
      await expect(service.login(loginInput)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(verifyPassword).toHaveBeenCalledTimes(1);
      expect(findLockedCredential).not.toHaveBeenCalled();
    },
  );

  it.each(["missing", "hash", "createdAt", "changedAt"])("denies a %s credential snapshot change", async (change) => {
    const current: PasswordCredential = Object.assign(new PasswordCredential(), credential);
    if (change === "missing") {
      findLockedCredential.mockResolvedValueOnce(null);
    } else {
      if (change === "hash") {
        current.passwordHash = "a different encoded hash";
      } else if (change === "createdAt") {
        current.createdAt = new Date(credential.createdAt.getTime() + 1);
      } else {
        current.passwordChangedAt = new Date();
      }
      findLockedCredential.mockResolvedValueOnce(current);
    }
    await expect(service.login(loginInput)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("projects fresh permitted account state from the locked row", async () => {
    findLockedUser.mockResolvedValueOnce(
      Object.assign(new User(), user, {
        status: UserStatus.ACTIVE,
        emailVerifiedAt: new Date(),
        email: "ALICE+tag@Example.com",
      }),
    );
    const result: LoginResult = await service.login(loginInput);
    expect(result.user).toMatchObject({
      status: UserStatus.ACTIVE,
      emailVerified: true,
      email: "ALICE+tag@Example.com",
    });
  });

  it("finishes password verification before opening the locking transaction", async () => {
    let started!: () => void;
    let finish!: () => void;
    const verifying: Promise<void> = new Promise<void>((resolve) => {
      started = resolve;
    });
    const continuation: Promise<void> = new Promise<void>((resolve) => {
      finish = resolve;
    });
    verifyPassword.mockImplementationOnce(async () => {
      started();
      await continuation;
      return true;
    });
    const result: Promise<LoginResult> = service.login(loginInput);
    await verifying;
    expect(transaction).not.toHaveBeenCalled();
    finish();
    await result;
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it.each(["user-lock", "credential-lock", "commit"])(
    "classifies recognized %s failure without returning caller data",
    async (stage) => {
      const error: Error = Object.assign(new Error("sensitive transaction failure"), { code: "ECONNRESET" });
      if (stage === "user-lock") {
        findLockedUser.mockRejectedValueOnce(error);
      } else if (stage === "credential-lock") {
        findLockedCredential.mockRejectedValueOnce(error);
      } else {
        transaction.mockImplementationOnce(async (work: (manager: EntityManager) => Promise<LoginResult>) => {
          await work(manager);
          throw error;
        });
      }
      const result: Promise<LoginResult> = service.login(loginInput);
      await expect(result).rejects.toBeInstanceOf(PersistenceUnavailableError);
      await expect(result).rejects.toHaveProperty("cause", error);
    },
  );
});

describe("AuthService session resolution transaction", () => {
  let service: AuthService;
  let manager: EntityManager;
  let resolveSession: ReturnType<typeof vi.fn<SessionService["resolve"]>>;
  let transaction: ReturnType<typeof vi.fn>;
  const credential: string = Buffer.alloc(32, 7).toString("base64url");
  const resolved: ResolvedSession = {
    caller: {
      sessionId: "session-id",
      user: { id: "user-id", email: "caller@example.com", status: "active", emailVerified: true },
    },
    cookie: { credential, expiresInMs: 1_800_000, clockSampleStartedAt: 1000 },
  };

  beforeEach(() => {
    manager = {} as EntityManager;
    resolveSession = vi.fn<SessionService["resolve"]>().mockResolvedValue(resolved);
    transaction = vi.fn(async (work: (manager: EntityManager) => Promise<ResolvedSession | null>) => work(manager));
    service = new AuthService(
      {} as PasswordBlocklistService,
      {} as PasswordService,
      { resolve: resolveSession } as unknown as SessionService,
      { transaction } as unknown as DataSource,
      {} as EmailVerificationService,
    );
  });

  it("uses the outer transaction manager and returns the committed resolution", async () => {
    await expect(service.resolveSession(credential)).resolves.toBe(resolved);
    expect(resolveSession).toHaveBeenCalledExactlyOnceWith(manager, credential);
  });

  it("keeps invalid authentication as null", async () => {
    resolveSession.mockResolvedValueOnce(null);
    await expect(service.resolveSession(credential)).resolves.toBeNull();
  });

  it.each(["resolution", "commit"])(
    "classifies recognized %s connection failure without returning the caller",
    async (stage) => {
      const cause: Error = Object.assign(new Error("sensitive connection details"), { code: "ECONNRESET" });
      if (stage === "resolution") {
        resolveSession.mockRejectedValueOnce(cause);
      } else {
        transaction.mockImplementationOnce(
          async (work: (manager: EntityManager) => Promise<ResolvedSession | null>) => {
            await work(manager);
            throw cause;
          },
        );
      }
      const pending: Promise<ResolvedSession | null> = service.resolveSession(credential);
      await expect(pending).rejects.toBeInstanceOf(PersistenceUnavailableError);
      await expect(pending).rejects.toHaveProperty("cause", cause);
    },
  );

  it("propagates unexpected failures instead of treating them as invalid authentication", async () => {
    const cause: Error = new Error("unexpected resolution error");
    resolveSession.mockRejectedValueOnce(cause);
    await expect(service.resolveSession(credential)).rejects.toBe(cause);
  });
});
