import { UserStatus } from "@enums/user-status.enum.ts";
import { User } from "./entities/user.entity.js";
import { createHash } from "node:crypto";
import type { EntityManager } from "typeorm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "./entities/session.entity.js";
import { SessionService, type IssuedSession, type ResolvedSession } from "./session.service.js";

describe("SessionService issuance", () => {
  it("stores only a digest and sets deadlines from one database timestamp", async () => {
    const now: Date = new Date("2026-11-28T00:00:00.123Z");
    const query: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue([{ now }]);
    const insert: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue({});
    const manager: EntityManager = { query, insert } as unknown as EntityManager;
    const service: SessionService = new SessionService();
    const first: IssuedSession = await service.create(manager, "user-id");
    const second: IssuedSession = await service.create(manager, "user-id");
    expect(first.credential).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(first.credential, "base64url").length).toBe(32);
    expect(second.credential).not.toBe(first.credential);
    expect(first.expiresInMs).toBe(1_800_000);
    expect(query).toHaveBeenCalledWith("SELECT date_trunc('milliseconds', clock_timestamp()) AS now");
    expect(insert).toHaveBeenNthCalledWith(1, Session, {
      id: expect.stringMatching(/^[a-f0-9-]{14}4[a-f0-9-]{21}$/),
      userId: "user-id",
      credentialDigest: createHash("sha256").update(first.credential, "ascii").digest("hex"),
      createdAt: now,
      lastSeenAt: now,
      revokedAt: null,
      idleExpiresAt: new Date(now.getTime() + 1_800_000),
      absoluteExpiresAt: new Date(now.getTime() + 86_400_000),
    });
    expect(JSON.stringify(insert.mock.calls)).not.toContain(first.credential);
    expect(insert.mock.calls[0][1].id).not.toBe(insert.mock.calls[1][1].id);
  });

  it("does not return a credential when the insert fails", async () => {
    const failure: Error = new Error("insert failed");
    const manager: EntityManager = {
      query: vi.fn().mockResolvedValue([{ now: new Date() }]),
      insert: vi.fn().mockRejectedValue(failure),
    } as unknown as EntityManager;
    await expect(new SessionService().create(manager, "user-id")).rejects.toBe(failure);
  });
});

describe("SessionService resolution boundaries", () => {
  const now: Date = new Date("2026-11-28T01:00:00.000Z");
  let session: Session;
  let manager: EntityManager;
  let set: ReturnType<typeof vi.fn>;
  let execute: ReturnType<typeof vi.fn>;
  let createQueryBuilder: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    session = Object.assign(new Session(), {
      id: "session-id",
      userId: "user-id",
      revokedAt: null,
      createdAt: new Date(now.getTime() - 60_000),
      lastSeenAt: new Date(now.getTime() - 30_000),
      idleExpiresAt: new Date(now.getTime() + 60_000),
      absoluteExpiresAt: new Date(now.getTime() + 3_600_000),
    });
    set = vi.fn().mockReturnThis();
    execute = vi.fn().mockResolvedValue({ affected: 1 });
    createQueryBuilder = vi.fn().mockReturnValue({
      update: vi.fn().mockReturnThis(),
      set,
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      execute,
    });
    const findSession: ReturnType<typeof vi.fn> = vi.fn().mockImplementation(async () => session);
    const user: User = Object.assign(new User(), {
      id: "user-id",
      email: "caller@example.com",
      status: UserStatus.PENDING_VERIFICATION,
      emailVerifiedAt: null,
    });
    manager = {
      getRepository: (entity: typeof Session | typeof User) => ({
        findOne: entity === Session ? findSession : vi.fn().mockResolvedValue(user),
      }),
      query: vi.fn().mockResolvedValue([{ now }]),
      createQueryBuilder,
    } as unknown as EntityManager;
  });

  it.each(["idle", "absolute"])("treats equality with the %s deadline as expired", async (deadline) => {
    session.idleExpiresAt = now;
    if (deadline === "absolute") {
      session.absoluteExpiresAt = now;
    }
    await expect(new SessionService().resolve(manager, "credential")).resolves.toBeNull();
    expect(createQueryBuilder).not.toHaveBeenCalled();
  });

  it("caps idle renewal at the absolute deadline", async () => {
    session.absoluteExpiresAt = new Date(now.getTime() + 120_000);
    const resolved: ResolvedSession | null = await new SessionService().resolve(manager, "credential");
    expect(set).toHaveBeenCalledWith({ lastSeenAt: now, idleExpiresAt: session.absoluteExpiresAt });
    expect(resolved?.cookie.expiresInMs).toBe(120_000);
  });

  it("does not move activity or idle expiry backwards when the database clock steps back", async () => {
    session.lastSeenAt = new Date(now.getTime() + 1000);
    session.idleExpiresAt = new Date(now.getTime() + 1_801_000);
    await new SessionService().resolve(manager, "credential");
    expect(set).toHaveBeenCalledWith({ lastSeenAt: session.lastSeenAt, idleExpiresAt: session.idleExpiresAt });
  });

  it("denies a failed conditional renewal instead of authorizing the stale session", async () => {
    execute.mockResolvedValueOnce({ affected: 0 });
    await expect(new SessionService().resolve(manager, "credential")).resolves.toBeNull();
  });

  it("propagates renewal failure so the outer transaction can roll back", async () => {
    const failure: Error = new Error("renewal failed");
    execute.mockRejectedValueOnce(failure);
    await expect(new SessionService().resolve(manager, "credential")).rejects.toBe(failure);
  });
});

describe("SessionService cleanup failures", () => {
  it("propagates a clock query failure without attempting deletion", async () => {
    const failure: Error = new Error("clock unavailable");
    const createQueryBuilder: ReturnType<typeof vi.fn> = vi.fn();
    const manager: EntityManager = {
      query: vi.fn().mockRejectedValue(failure),
      createQueryBuilder,
    } as unknown as EntityManager;
    await expect(new SessionService().cleanup(manager)).rejects.toBe(failure);
    expect(createQueryBuilder).not.toHaveBeenCalled();
  });
});
