import { EmailVerificationService } from "./email-verification.service.js";
import { UserStatus } from "@enums/user-status.enum.ts";
import { BadRequestException } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import { getDataSourceToken } from "@nestjs/typeorm";
import type { EntityManager } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { createSha256Digest } from "../utils/hash.utils.js";
import { AuthService } from "./auth.service.js";
import { EmailVerificationToken } from "./entities/email-verification-token.entity.js";
import { User } from "./entities/user.entity.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionService } from "./session.service.js";

const now: Date = new Date("2026-12-06T00:00:00.123Z");
const token: string = Buffer.alloc(32, 7).toString("base64url");

describe("AuthService email confirmation (persistence doubled)", () => {
  let module: TestingModule;
  let service: AuthService;
  let manager: EntityManager;
  let user: User;
  let verification: EmailVerificationToken;
  let findToken: ReturnType<typeof vi.fn>;
  let findUser: ReturnType<typeof vi.fn>;
  let execute: ReturnType<typeof vi.fn>;
  let updateUser: ReturnType<typeof vi.fn>;
  let query: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let revokeAll: Mock<SessionService["revokeAllForUser"]>;
  let events: string[];

  beforeEach(async () => {
    events = [];
    user = Object.assign(new User(), {
      id: "user-id",
      email: "caller@example.com",
      emailCanonical: "caller@example.com",
      status: UserStatus.PENDING_VERIFICATION,
      emailVerifiedAt: null,
      deletedAt: null,
      createdAt: new Date(now.getTime() - 60_000),
      updatedAt: new Date(now.getTime() - 60_000),
    });
    verification = Object.assign(new EmailVerificationToken(), {
      id: "token-id",
      userId: user.id,
      emailCanonical: user.emailCanonical,
      tokenDigest: createSha256Digest(token),
      createdAt: new Date(now.getTime() - 30_000),
      expiresAt: new Date(now.getTime() + 60_000),
      consumedAt: null,
    });
    findToken = vi.fn().mockImplementation(async () => {
      events.push("token");
      return verification;
    });
    findUser = vi.fn().mockImplementation(async () => {
      events.push("user");
      return user;
    });
    query = vi.fn().mockImplementation(async () => {
      events.push("clock");
      return [{ now }];
    });
    execute = vi.fn().mockResolvedValue({ affected: 1 });
    updateUser = vi.fn().mockResolvedValue({ affected: 1 });
    revokeAll = vi.fn<SessionService["revokeAllForUser"]>().mockResolvedValue(undefined);
    // Only the persistence boundary is doubled; the workflow under test remains real.
    manager = {
      getRepository: (entity: typeof User | typeof EmailVerificationToken) => ({
        findOne: entity === User ? findUser : findToken,
      }),
      query,
      update: updateUser,
      createQueryBuilder: () => ({
        update: vi.fn().mockReturnThis(),
        set: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        andWhere: vi.fn().mockReturnThis(),
        execute,
      }),
    } as unknown as EntityManager;
    transaction = vi.fn(async (_isolation: string, work: (transactionManager: EntityManager) => Promise<void>) => {
      await work(manager);
    });
    module = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: EmailVerificationService,
          useValue: { request: vi.fn<EmailVerificationService["request"]>().mockResolvedValue(undefined) },
        },
        { provide: getDataSourceToken(), useValue: { transaction } },
        { provide: PasswordBlocklistService, useValue: {} },
        { provide: PasswordService, useValue: {} },
        { provide: SessionService, useValue: { revokeAllForUser: revokeAll } },
      ],
    }).compile();
    service = module.get(AuthService);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await module?.close();
  });

  it("checks the digest, locks user before token, and uses one post-lock database timestamp", async () => {
    await expect(service.verifyEmail(token)).resolves.toBeUndefined();
    expect(transaction.mock.calls[0][0]).toBe("READ COMMITTED");
    expect(findToken.mock.calls[0][0].where).toEqual({ tokenDigest: createSha256Digest(token) });
    expect(findUser).toHaveBeenCalledWith({ where: { id: user.id }, lock: { mode: "pessimistic_write" } });
    expect(findToken.mock.calls[1][0].lock).toEqual({ mode: "pessimistic_write" });
    expect(events).toEqual(["token", "user", "token", "clock"]);
    expect(updateUser).toHaveBeenCalledWith(User, user.id, {
      status: UserStatus.ACTIVE,
      emailVerifiedAt: now,
      updatedAt: now,
    });
    expect(revokeAll).toHaveBeenCalledExactlyOnceWith(manager, user.id, now);
  });

  it("awaits the locked token lookup before reading time or changing account state", async () => {
    let finish!: (value: EmailVerificationToken) => void;
    let entered!: () => void;
    const reached: Promise<void> = new Promise<void>((resolve) => {
      entered = resolve;
    });
    findToken.mockResolvedValueOnce(verification).mockImplementationOnce(() => {
      entered();
      return new Promise<EmailVerificationToken>((resolve) => {
        finish = resolve;
      });
    });
    const result: Promise<void> = service.verifyEmail(token);
    try {
      await reached;
      expect(query).not.toHaveBeenCalled();
      expect(updateUser).not.toHaveBeenCalled();
    } finally {
      finish(verification);
      await result;
    }
    expect(updateUser).toHaveBeenCalledTimes(1);
  });

  it("preserves a later account update timestamp", async () => {
    user.updatedAt = new Date(now.getTime() + 1000);
    await service.verifyEmail(token);
    expect(updateUser.mock.calls[0][2].updatedAt).toEqual(user.updatedAt);
  });

  it("rejects noncanonical input before opening a transaction", async () => {
    await expect(service.verifyEmail(`${"A".repeat(42)}B`)).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each(["unknown", "missing-user", "missing-token", "consumed", "changed-email"])(
    "rejects %s credentials without writes",
    async (scenario) => {
      if (scenario === "unknown") {
        findToken.mockResolvedValueOnce(null);
      } else if (scenario === "missing-user") {
        findUser.mockResolvedValueOnce(null);
      } else if (scenario === "missing-token") {
        findToken.mockResolvedValueOnce(verification).mockResolvedValueOnce(null);
      } else if (scenario === "consumed") {
        verification.consumedAt = new Date(now.getTime() - 1);
      } else {
        verification.emailCanonical = "previous@example.com";
      }
      await expect(service.verifyEmail(token)).rejects.toBeInstanceOf(BadRequestException);
      expect(execute).not.toHaveBeenCalled();
      expect(updateUser).not.toHaveBeenCalled();
      expect(revokeAll).not.toHaveBeenCalled();
    },
  );

  it.each([UserStatus.ACTIVE, UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED])(
    "refuses activation from %s",
    async (status) => {
      user.status = status;
      await expect(service.verifyEmail(token)).rejects.toBeInstanceOf(BadRequestException);
      expect(updateUser).not.toHaveBeenCalled();
    },
  );

  it.each([-1, 0, 1])("enforces the expiry boundary at offset %i milliseconds", async (offset) => {
    verification.expiresAt = new Date(now.getTime() - offset);
    if (offset < 0) {
      await expect(service.verifyEmail(token)).resolves.toBeUndefined();
    } else {
      await expect(service.verifyEmail(token)).rejects.toBeInstanceOf(BadRequestException);
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("rejects a token whose creation lies after the sampled database clock", async () => {
    verification.createdAt = new Date(now.getTime() + 1);
    await expect(service.verifyEmail(token)).rejects.toBeInstanceOf(BadRequestException);
    expect(execute).not.toHaveBeenCalled();
  });

  it("does not activate when the conditional consumption updates no row", async () => {
    execute.mockResolvedValueOnce({ affected: 0 });
    await expect(service.verifyEmail(token)).rejects.toBeInstanceOf(BadRequestException);
    expect(updateUser).not.toHaveBeenCalled();
    expect(revokeAll).not.toHaveBeenCalled();
  });

  it("does not report success when the account update misses its locked row", async () => {
    updateUser.mockResolvedValueOnce({ affected: 0 });
    await expect(service.verifyEmail(token)).rejects.toThrow("locked account");
    expect(revokeAll).not.toHaveBeenCalled();
  });

  it.each(["lookup", "consumption", "activation", "revocation", "commit"])(
    "classifies a persistence failure during %s",
    async (stage) => {
      const failure: Error = Object.assign(new Error("private database details"), { code: "ECONNRESET" });
      if (stage === "lookup") {
        findToken.mockRejectedValueOnce(failure);
      } else if (stage === "consumption") {
        execute.mockRejectedValueOnce(failure);
      } else if (stage === "activation") {
        updateUser.mockRejectedValueOnce(failure);
      } else if (stage === "revocation") {
        revokeAll.mockRejectedValueOnce(failure);
      } else {
        transaction.mockImplementationOnce(async (_isolation: string, work: (m: EntityManager) => Promise<void>) => {
          await work(manager);
          throw failure;
        });
      }
      await expect(service.verifyEmail(token)).rejects.toBeInstanceOf(PersistenceUnavailableError);
    },
  );

  it("preserves unexpected failures for the safe HTTP error boundary", async () => {
    const failure: Error = new Error("unexpected failure");
    findToken.mockRejectedValueOnce(failure);
    await expect(service.verifyEmail(token)).rejects.toBe(failure);
  });
});
