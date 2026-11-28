import { createHash } from "node:crypto";
import type { EntityManager } from "typeorm";
import { describe, expect, it, vi } from "vitest";
import { Session } from "./entities/session.entity.js";
import { SessionService, type IssuedSession } from "./session.service.js";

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
