import { UserStatus } from "@enums/user-status.enum.ts";
import { UnauthorizedException } from "@nestjs/common";
import type { DataSource, EntityManager, FindOneOptions } from "typeorm";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { Session } from "../auth/entities/session.entity.js";
import { User } from "../auth/entities/user.entity.js";
import type { AuthenticatedCaller } from "../auth/session.service.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { Profile } from "./entities/profile.entity.js";
import { ProfileService } from "./profile.service.js";

type Work = (manager: EntityManager) => Promise<unknown>;
const now: Date = new Date("2026-12-24T12:00:00Z");
const actor: AuthenticatedCaller = {
  sessionId: "session-id",
  user: { id: "stored-user", email: "private@example.com", status: "pending_verification", emailVerified: false },
};
describe("Profile reads with transaction-bound authorization", () => {
  let service: ProfileService;
  let manager: EntityManager;
  let transaction: Mock<(isolation: string, work: Work) => Promise<unknown>>;
  let users: Mock<(options: FindOneOptions<User>) => Promise<User | null>>;
  let sessions: Mock<(options: FindOneOptions<Session>) => Promise<Session | null>>;
  let profiles: Mock<(options: FindOneOptions<Profile>) => Promise<Profile | null>>;
  let clock: Mock<() => Promise<{ now: Date }[]>>;
  beforeEach(() => {
    users = vi
      .fn<(options: FindOneOptions<User>) => Promise<User | null>>()
      .mockResolvedValue(
        Object.assign(new User(), { id: actor.user.id, status: UserStatus.PENDING_VERIFICATION, deletedAt: null }),
      );
    sessions = vi.fn<(options: FindOneOptions<Session>) => Promise<Session | null>>().mockResolvedValue(
      Object.assign(new Session(), {
        id: actor.sessionId,
        userId: actor.user.id,
        revokedAt: null,
        createdAt: new Date(now.getTime() - 60_000),
        idleExpiresAt: new Date(now.getTime() + 60_000),
        absoluteExpiresAt: new Date(now.getTime() + 3_600_000),
      }),
    );
    profiles = vi.fn<(options: FindOneOptions<Profile>) => Promise<Profile | null>>().mockResolvedValue(null);
    clock = vi.fn<() => Promise<{ now: Date }[]>>().mockImplementation(async () => {
      expect(users).toHaveBeenCalledTimes(1);
      expect(sessions).toHaveBeenCalledTimes(1);
      expect(profiles).not.toHaveBeenCalled();
      return [{ now }];
    });
    manager = {
      getRepository: (entity: unknown) => {
        if (entity === User) {
          return { findOne: users };
        }
        if (entity === Session) {
          return { findOne: sessions };
        }
        if (entity === Profile) {
          return { findOne: profiles };
        }
        throw new Error("Unexpected repository");
      },
      query: clock,
    } as unknown as EntityManager;
    transaction = vi
      .fn<(isolation: string, work: Work) => Promise<unknown>>()
      .mockImplementation(async (_isolation, work) => work(manager));
    service = new ProfileService({ transaction } as unknown as DataSource);
  });
  it("returns the initial empty view without requiring or creating a row", async () => {
    await expect(service.getProfile(actor)).resolves.toEqual({
      firstName: null,
      lastName: null,
      bio: null,
      revision: 0,
      createdAt: null,
      updatedAt: null,
    });
    expect(transaction).toHaveBeenCalledExactlyOnceWith("READ COMMITTED", expect.any(Function));
    expect(users).toHaveBeenCalledExactlyOnceWith({
      where: { id: actor.user.id },
      lock: { mode: "pessimistic_write" },
    });
    expect(sessions).toHaveBeenCalledExactlyOnceWith({
      where: { id: actor.sessionId, userId: actor.user.id },
      lock: { mode: "pessimistic_write" },
    });
    expect(profiles).toHaveBeenCalledExactlyOnceWith({
      where: { userId: actor.user.id },
      lock: { mode: "pessimistic_write" },
    });
  });
  it.each([UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION])(
    "projects only declared fields for %s",
    async (status) => {
      users.mockResolvedValueOnce(Object.assign(new User(), { id: actor.user.id, status, deletedAt: null }));
      profiles.mockResolvedValueOnce(
        Object.assign(new Profile(), {
          userId: actor.user.id,
          firstName: "Án 😀",
          lastName: null,
          bio: "Line one\nLine two",
          revision: 3,
          createdAt: now,
          updatedAt: now,
          privateField: "hidden",
        }),
      );
      await expect(service.getProfile(actor)).resolves.toEqual({
        firstName: "Án 😀",
        lastName: null,
        bio: "Line one\nLine two",
        revision: 3,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
    },
  );
  it.each([UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED])(
    "denies a currently %s user before profile lookup",
    async (status) => {
      users.mockResolvedValueOnce(Object.assign(new User(), { id: actor.user.id, status, deletedAt: null }));
      await expect(service.getProfile(actor)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(profiles).not.toHaveBeenCalled();
    },
  );
  it.each([null, Object.assign(new User(), { id: actor.user.id, status: UserStatus.ACTIVE, deletedAt: now })])(
    "denies missing/deleted accounts %#",
    async (user) => {
      users.mockResolvedValueOnce(user);
      await expect(service.getProfile(actor)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(profiles).not.toHaveBeenCalled();
    },
  );
  it.each(["missing", "revoked", "future", "idle", "absolute"])(
    "denies %s requesting proof before returning private data",
    async (mode) => {
      sessions.mockResolvedValueOnce(
        mode === "missing"
          ? null
          : Object.assign(new Session(), {
              revokedAt: mode === "revoked" ? now : null,
              createdAt: new Date(now.getTime() + (mode === "future" ? 1 : -60_000)),
              idleExpiresAt: new Date(now.getTime() + (mode === "idle" ? 0 : 60_000)),
              absoluteExpiresAt: new Date(now.getTime() + (mode === "absolute" ? 0 : 3_600_000)),
            }),
      );
      await expect(service.getProfile(actor)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(profiles).not.toHaveBeenCalled();
    },
  );
  it.each(["lookup", "clock", "profile", "commit"])("does not return success after %s failure", async (stage) => {
    const failure: Error = new Error("private dependency detail");
    if (stage === "lookup") {
      users.mockRejectedValueOnce(failure);
    } else if (stage === "clock") {
      clock.mockRejectedValueOnce(failure);
    } else if (stage === "profile") {
      profiles.mockRejectedValueOnce(failure);
    } else {
      transaction.mockImplementationOnce(async (_isolation, work) => {
        await work(manager);
        throw failure;
      });
    }
    await expect(service.getProfile(actor)).rejects.toBe(failure);
  });
  it("maps recognized persistence unavailability without replacing unexpected failures", async () => {
    transaction.mockRejectedValueOnce(Object.assign(new Error("private detail"), { code: "ECONNRESET" }));
    await expect(service.getProfile(actor)).rejects.toBeInstanceOf(PersistenceUnavailableError);
  });
});
