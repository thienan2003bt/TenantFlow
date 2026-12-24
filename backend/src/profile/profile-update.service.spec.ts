import { UserStatus } from "@enums/user-status.enum.ts";
import { BadRequestException, ConflictException, UnauthorizedException } from "@nestjs/common";
import type { DataSource, EntityManager, UpdateResult } from "typeorm";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { User } from "../auth/entities/user.entity.js";
import { Session } from "../auth/entities/session.entity.js";
import type { AuthenticatedCaller } from "../auth/session.service.js";
import { Profile } from "./entities/profile.entity.js";
import { ProfileService } from "./profile.service.js";

const now: Date = new Date("2026-12-24T18:00:00Z");
const caller: AuthenticatedCaller = {
  sessionId: "session",
  user: { id: "user", email: "private@example.com", status: "active", emailVerified: true },
};
type Work = (manager: EntityManager) => Promise<unknown>;
describe("Conditional profile update workflow", () => {
  let service: ProfileService;
  let manager: EntityManager;
  let user: User;
  let session: Session;
  let profile: Profile | null;
  let transaction: Mock<(isolation: string, work: Work) => Promise<unknown>>;
  let insert: Mock<(entity: unknown, row: unknown) => Promise<unknown>>;
  let update: Mock<(entity: unknown, criteria: unknown, row: unknown) => Promise<UpdateResult>>;
  beforeEach(() => {
    user = Object.assign(new User(), { id: "user", status: UserStatus.ACTIVE, deletedAt: null });
    session = Object.assign(new Session(), {
      revokedAt: null,
      createdAt: new Date(now.getTime() - 60_000),
      idleExpiresAt: new Date(now.getTime() + 60_000),
      absoluteExpiresAt: new Date(now.getTime() + 3_600_000),
    });
    profile = Object.assign(new Profile(), {
      userId: "user",
      firstName: "Old",
      lastName: "Name",
      bio: "Bio",
      revision: 3,
      createdAt: new Date(now.getTime() - 30_000),
      updatedAt: new Date(now.getTime() - 10_000),
    });
    insert = vi.fn<(entity: unknown, row: unknown) => Promise<unknown>>().mockResolvedValue({});
    update = vi
      .fn<(entity: unknown, criteria: unknown, row: unknown) => Promise<UpdateResult>>()
      .mockResolvedValue({ affected: 1, raw: [], generatedMaps: [] });
    manager = {
      getRepository: (entity: unknown) => ({
        findOne: async () => (entity === User ? user : entity === Session ? session : profile),
      }),
      query: async () => [{ now }],
      insert,
      update,
    } as unknown as EntityManager;
    transaction = vi
      .fn<(isolation: string, work: Work) => Promise<unknown>>()
      .mockImplementation(async (_isolation, work) => work(manager));
    service = new ProfileService({ transaction } as unknown as DataSource);
  });
  it.each([UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION])(
    "updates %s callers conditionally while preserving omitted fields",
    async (status) => {
      user.status = status;
      await expect(service.updateProfile(caller, { expectedRevision: 3, firstName: "  New  " })).resolves.toMatchObject(
        {
          firstName: "New",
          lastName: "Name",
          bio: "Bio",
          revision: 4,
          createdAt: profile!.createdAt.toISOString(),
          updatedAt: now.toISOString(),
        },
      );
      expect(transaction).toHaveBeenCalledWith("READ COMMITTED", expect.any(Function));
      expect(update).toHaveBeenCalledExactlyOnceWith(
        Profile,
        { userId: "user", revision: 3 },
        expect.objectContaining({ firstName: "New", lastName: "Name", bio: "Bio", revision: 4 }),
      );
      expect(insert).not.toHaveBeenCalled();
    },
  );
  it("creates only a meaningful first profile with shared database timestamps", async () => {
    profile = null;
    await expect(service.updateProfile(caller, { expectedRevision: 0, bio: "New" })).resolves.toEqual({
      firstName: null,
      lastName: null,
      bio: "New",
      revision: 1,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    expect(insert).toHaveBeenCalledWith(
      Profile,
      expect.objectContaining({ userId: "user", revision: 1, createdAt: now, updatedAt: now }),
    );
  });
  it.each([null, "", "  "])("does not create a row for an empty initial save %#", async (firstName) => {
    profile = null;
    await expect(service.updateProfile(caller, { expectedRevision: 0, firstName })).resolves.toMatchObject({
      revision: 0,
      firstName: null,
    });
    expect(insert).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
  it("clears supplied values while preserving an existing row and its creation time", async () => {
    await expect(
      service.updateProfile(caller, { expectedRevision: 3, firstName: null, lastName: " ", bio: "" }),
    ).resolves.toMatchObject({
      firstName: null,
      lastName: null,
      bio: null,
      revision: 4,
      createdAt: profile!.createdAt.toISOString(),
    });
  });
  it("preserves revision and time for a canonical no-op", async () => {
    await expect(service.updateProfile(caller, { expectedRevision: 3, firstName: " Old " })).resolves.toMatchObject({
      revision: 3,
      updatedAt: profile!.updatedAt.toISOString(),
    });
    expect(update).not.toHaveBeenCalled();
  });
  it.each(["changed", "no-op"])("rejects stale revision before a %s update", async (kind) => {
    await expect(
      service.updateProfile(caller, { expectedRevision: 2, firstName: kind === "no-op" ? "Old" : "New" }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });
  it("rejects a nonzero revision for a missing row", async () => {
    profile = null;
    await expect(service.updateProfile(caller, { expectedRevision: 1, firstName: "New" })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
  it("keeps timestamps monotonic after clock regression", async () => {
    profile!.updatedAt = new Date(now.getTime() + 60_000);
    await expect(service.updateProfile(caller, { expectedRevision: 3, firstName: "New" })).resolves.toMatchObject({
      updatedAt: profile!.updatedAt.toISOString(),
      revision: 4,
    });
  });
  it("does not overflow a saturated revision or reject its legitimate no-op", async () => {
    profile!.revision = 2147483647;
    await expect(service.updateProfile(caller, { expectedRevision: 2147483647, firstName: "New" })).rejects.toThrow(
      "revision is exhausted",
    );
    await expect(
      service.updateProfile(caller, { expectedRevision: 2147483647, firstName: "Old" }),
    ).resolves.toMatchObject({ revision: 2147483647 });
    expect(update).not.toHaveBeenCalled();
  });
  it("rejects malformed direct calls before a transaction", async () => {
    await expect(service.updateProfile(caller, { expectedRevision: 3 })).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction).not.toHaveBeenCalled();
  });
  it.each([UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED])(
    "does not mutate a currently %s account",
    async (status) => {
      user.status = status;
      await expect(service.updateProfile(caller, { expectedRevision: 3, firstName: "New" })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(update).not.toHaveBeenCalled();
    },
  );
  it("does not mutate with proof revoked after the guard", async () => {
    session.revokedAt = now;
    await expect(service.updateProfile(caller, { expectedRevision: 3, bio: "New" })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(update).not.toHaveBeenCalled();
  });
  it("refuses success if a conditional write does not affect exactly one row", async () => {
    update.mockResolvedValueOnce({ affected: 0, raw: [], generatedMaps: [] });
    await expect(service.updateProfile(caller, { expectedRevision: 3, firstName: "New" })).rejects.toThrow(
      "locked revision",
    );
  });
  it.each(["insert", "update", "commit"])("propagates %s failure without returning a profile", async (stage) => {
    const failure: Error = new Error("synthetic dependency failure");
    if (stage === "insert") {
      profile = null;
      insert.mockRejectedValueOnce(failure);
    } else if (stage === "update") {
      update.mockRejectedValueOnce(failure);
    } else {
      transaction.mockImplementationOnce(async (_isolation, work) => {
        await work(manager);
        throw failure;
      });
    }
    await expect(
      service.updateProfile(caller, { expectedRevision: profile?.revision ?? 0, firstName: "New" }),
    ).rejects.toBe(failure);
  });
});
