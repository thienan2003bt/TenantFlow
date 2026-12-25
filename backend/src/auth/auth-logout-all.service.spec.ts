import { UserStatus } from "@enums/user-status.enum.ts";
import { UnauthorizedException } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import { getDataSourceToken } from "@nestjs/typeorm";
import type { EntityManager, FindOneOptions } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { AuthService } from "./auth.service.js";
import { EmailVerificationService } from "./email-verification.service.js";
import { Session } from "./entities/session.entity.js";
import { User } from "./entities/user.entity.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionService, type AuthenticatedCaller } from "./session.service.js";

type Work = (manager: EntityManager) => Promise<void>;
const now: Date = new Date("2026-12-24T10:00:00Z");
const caller: AuthenticatedCaller = {
  sessionId: "caller-session",
  user: { id: "caller-user", email: "stored@example.com", status: "active", emailVerified: true },
};

describe("Account-wide logout workflow", () => {
  let module: TestingModule;
  let service: AuthService;
  let manager: EntityManager;
  let transaction: Mock<(isolation: string, work: Work) => Promise<void>>;
  let userLookup: Mock<(options: FindOneOptions<User>) => Promise<User | null>>;
  let sessionLookup: Mock<(options: FindOneOptions<Session>) => Promise<Session | null>>;
  let clock: Mock<() => Promise<{ now: Date }[]>>;
  let revoke: Mock<SessionService["revokeAllForUser"]>;

  beforeEach(async () => {
    userLookup = vi
      .fn<(options: FindOneOptions<User>) => Promise<User | null>>()
      .mockResolvedValue(Object.assign(new User(), { id: caller.user.id, status: UserStatus.ACTIVE, deletedAt: null }));
    sessionLookup = vi.fn<(options: FindOneOptions<Session>) => Promise<Session | null>>().mockResolvedValue(
      Object.assign(new Session(), {
        id: caller.sessionId,
        userId: caller.user.id,
        revokedAt: null,
        createdAt: new Date(now.getTime() - 60_000),
        idleExpiresAt: new Date(now.getTime() + 60_000),
        absoluteExpiresAt: new Date(now.getTime() + 3_600_000),
      }),
    );
    clock = vi.fn<() => Promise<{ now: Date }[]>>().mockImplementation(async () => {
      expect(userLookup).toHaveBeenCalledTimes(1);
      expect(sessionLookup).toHaveBeenCalledTimes(1);
      return [{ now }];
    });
    manager = {
      getRepository: (target: unknown) => {
        if (target === User) {
          return { findOne: userLookup };
        }
        if (target === Session) {
          return { findOne: sessionLookup };
        }
        throw new Error("Unexpected repository");
      },
      query: clock,
    } as unknown as EntityManager;
    transaction = vi
      .fn<(isolation: string, work: Work) => Promise<void>>()
      .mockImplementation(async (_isolation, work) => work(manager));
    revoke = vi.fn<SessionService["revokeAllForUser"]>().mockResolvedValue(undefined);
    module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PasswordBlocklistService, useValue: {} },
        { provide: PasswordService, useValue: {} },
        { provide: EmailVerificationService, useValue: {} },
        { provide: SessionService, useValue: { revokeAllForUser: revoke } },
        { provide: getDataSourceToken(), useValue: { transaction } },
      ],
    }).compile();
    service = module.get(AuthService);
  });
  afterEach(async () => {
    await module?.close();
    vi.restoreAllMocks();
  });

  it.each([UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION])(
    "revokes the resolved account in READ COMMITTED for %s",
    async (status) => {
      userLookup.mockResolvedValueOnce(Object.assign(new User(), { id: caller.user.id, status, deletedAt: null }));
      await service.logoutAll(caller);
      expect(transaction).toHaveBeenCalledExactlyOnceWith("READ COMMITTED", expect.any(Function));
      expect(userLookup).toHaveBeenCalledExactlyOnceWith({
        where: { id: caller.user.id },
        lock: { mode: "pessimistic_write" },
      });
      expect(sessionLookup).toHaveBeenCalledExactlyOnceWith({
        where: { id: caller.sessionId, userId: caller.user.id },
        lock: { mode: "pessimistic_write" },
      });
      expect(revoke).toHaveBeenCalledExactlyOnceWith(manager, caller.user.id, now);
    },
  );
  it.each([UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED])(
    "denies a currently %s account before session work",
    async (status) => {
      userLookup.mockResolvedValueOnce(Object.assign(new User(), { id: caller.user.id, status, deletedAt: null }));
      await expect(service.logoutAll(caller)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(sessionLookup).not.toHaveBeenCalled();
      expect(revoke).not.toHaveBeenCalled();
    },
  );
  it.each([null, Object.assign(new User(), { id: caller.user.id, status: UserStatus.ACTIVE, deletedAt: now })])(
    "denies missing or deleted users %#",
    async (user) => {
      userLookup.mockResolvedValueOnce(user);
      await expect(service.logoutAll(caller)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(revoke).not.toHaveBeenCalled();
    },
  );
  it.each(["missing", "revoked", "future"])("denies %s requesting sessions without revocation", async (mode) => {
    const session: Session | null =
      mode === "missing"
        ? null
        : Object.assign(new Session(), {
            revokedAt: mode === "revoked" ? now : null,
            createdAt: new Date(now.getTime() + (mode === "future" ? 1 : -60_000)),
            idleExpiresAt: new Date(now.getTime() + 60_000),
            absoluteExpiresAt: new Date(now.getTime() + 3_600_000),
          });
    sessionLookup.mockResolvedValueOnce(session);
    await expect(service.logoutAll(caller)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(revoke).not.toHaveBeenCalled();
  });
  describe.each(["idle", "absolute"])("%s deadline", (kind) => {
    it.each([-1, 0, 1])("checks deadline offset %i ms", async (offset) => {
      const deadline: Date = new Date(now.getTime() + offset);
      sessionLookup.mockResolvedValueOnce(
        Object.assign(new Session(), {
          revokedAt: null,
          createdAt: new Date(now.getTime() - 60_000),
          idleExpiresAt: deadline,
          absoluteExpiresAt: kind === "absolute" ? deadline : new Date(now.getTime() + 3_600_000),
        }),
      );
      if (offset > 0) {
        await expect(service.logoutAll(caller)).resolves.toBeUndefined();
      } else {
        await expect(service.logoutAll(caller)).rejects.toBeInstanceOf(UnauthorizedException);
        expect(revoke).not.toHaveBeenCalled();
      }
    });
  });
  it.each(["lookup", "clock", "revoke", "commit"])("preserves unexpected %s failures", async (stage) => {
    const failure: Error = new Error("private dependency detail");
    if (stage === "lookup") {
      userLookup.mockRejectedValueOnce(failure);
    } else if (stage === "clock") {
      clock.mockRejectedValueOnce(failure);
    } else if (stage === "revoke") {
      revoke.mockRejectedValueOnce(failure);
    } else {
      transaction.mockImplementationOnce(async (_isolation, work) => {
        await work(manager);
        throw failure;
      });
    }
    await expect(service.logoutAll(caller)).rejects.toBe(failure);
  });
  it("maps unavailable persistence to a safe dependency failure", async () => {
    const failure: Error = Object.assign(new Error("private connection detail"), { code: "ECONNRESET" });
    transaction.mockRejectedValueOnce(failure);
    await expect(service.logoutAll(caller)).rejects.toMatchObject({
      name: PersistenceUnavailableError.name,
      cause: failure,
    });
    expect(revoke).not.toHaveBeenCalled();
  });
});
