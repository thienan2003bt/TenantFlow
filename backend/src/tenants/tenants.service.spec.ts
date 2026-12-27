import { UserStatus } from "@enums/user-status.enum.ts";
import { UnauthorizedException } from "@nestjs/common";
import { beforeEach, describe, expect, it } from "vitest";
import { createTenantHarness, tenantNow } from "../../test/support/tenant-creation.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { TenantAccessDeniedError } from "../errors/tenant-access-denied.error.js";
import { TenantMembership } from "./entities/tenant-membership.entity.js";
import { Tenant } from "./entities/tenant.entity.js";
import type { TenantAccess } from "./tenant-view.js";

describe("Atomic tenant creation workflow", () => {
  let h: ReturnType<typeof createTenantHarness>;
  beforeEach(() => {
    h = createTenantHarness();
  });

  it("uses the locked caller, scoped session, one clock and explicit private projection", async () => {
    const result: TenantAccess = await h.service.createTenant(h.actor, { name: "  Tổ chức 🚀  " });
    expect(h.transaction).toHaveBeenCalledWith("READ COMMITTED", expect.any(Function));
    expect(h.users).toHaveBeenCalledWith({ where: { id: h.actor.user.id }, lock: { mode: "pessimistic_write" } });
    expect(h.sessions).toHaveBeenCalledWith({
      where: { id: h.actor.sessionId, userId: h.actor.user.id },
      lock: { mode: "pessimistic_write" },
    });
    expect(h.users.mock.invocationCallOrder[0]).toBeLessThan(h.sessions.mock.invocationCallOrder[0]);
    expect(h.clock).toHaveBeenCalledTimes(1);
    expect(h.insert.mock.calls).toEqual([
      [
        Tenant,
        expect.objectContaining({
          id: result.tenant.id,
          ownerUserId: h.actor.user.id,
          name: "Tổ chức 🚀",
          createdAt: tenantNow,
          updatedAt: tenantNow,
          deletedAt: null,
        }),
      ],
      [
        TenantMembership,
        expect.objectContaining({
          id: result.membership.id,
          tenantId: result.tenant.id,
          userId: h.actor.user.id,
          joinedAt: tenantNow,
          removedAt: null,
        }),
      ],
    ]);
    expect(result).toEqual({
      tenant: {
        id: expect.stringMatching(/^[0-9a-f-]{14}4[0-9a-f-]{21}$/),
        name: "Tổ chức 🚀",
        status: "active",
        createdAt: tenantNow.toISOString(),
        updatedAt: tenantNow.toISOString(),
      },
      membership: { id: expect.any(String), status: "active", isOwner: true, joinedAt: tenantNow.toISOString() },
    });
    expect(result.tenant.id).not.toBe(result.membership.id);
  });

  it.each([{}, { name: "" }, { name: "Studio", ownerUserId: "other" }])(
    "rejects invalid direct input before starting a transaction %#",
    async (input) => {
      await expect(h.service.createTenant(h.actor, input)).rejects.toThrow();
      expect(h.transaction).not.toHaveBeenCalled();
    },
  );

  it.each([UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED])(
    "rejects currently %s accounts",
    async (status) => {
      h.user.status = status;
      await expect(h.service.createTenant(h.actor, { name: "Studio" })).rejects.toBeInstanceOf(UnauthorizedException);
      expect(h.insert).not.toHaveBeenCalled();
    },
  );
  it.each(["missing", "deleted"])("rejects %s accounts", async (mode) => {
    if (mode === "missing") {
      h.users.mockResolvedValue(null);
    } else {
      h.user.deletedAt = tenantNow;
    }
    await expect(h.service.createTenant(h.actor, { name: "Studio" })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(h.insert).not.toHaveBeenCalled();
  });
  it.each(["missing", "revoked", "future", "idle", "absolute"])("rejects %s requesting sessions", async (mode) => {
    if (mode === "missing") {
      h.sessions.mockResolvedValue(null);
    }
    if (mode === "revoked") {
      h.session.revokedAt = tenantNow;
    }
    if (mode === "future") {
      h.session.createdAt = new Date(tenantNow.getTime() + 1);
    }
    if (mode === "idle") {
      h.session.idleExpiresAt = tenantNow;
    }
    if (mode === "absolute") {
      h.session.absoluteExpiresAt = tenantNow;
    }
    await expect(h.service.createTenant(h.actor, { name: "Studio" })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(h.insert).not.toHaveBeenCalled();
  });
  it("denies valid pending sessions without inserting rows", async () => {
    h.user.status = UserStatus.PENDING_VERIFICATION;
    h.user.emailVerifiedAt = null;
    await expect(h.service.createTenant(h.actor, { name: "Studio" })).rejects.toBeInstanceOf(TenantAccessDeniedError);
    expect(h.insert).not.toHaveBeenCalled();
  });
  it("checks session expiry before pending-account denial", async () => {
    h.user.status = UserStatus.PENDING_VERIFICATION;
    h.user.emailVerifiedAt = null;
    h.session.idleExpiresAt = tenantNow;
    await expect(h.service.createTenant(h.actor, { name: "Studio" })).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it("uses fresh stored activation instead of stale caller claims", async () => {
    h.actor.user.status = "pending_verification";
    h.actor.user.emailVerified = false;
    await expect(h.service.createTenant(h.actor, { name: "Studio" })).resolves.toMatchObject({
      membership: { isOwner: true },
    });
  });
  it("requires stored verification as well as active status", async () => {
    h.user.emailVerifiedAt = null;
    await expect(h.service.createTenant(h.actor, { name: "Studio" })).rejects.toBeInstanceOf(TenantAccessDeniedError);
  });
  it.each(["user", "session", "clock", "tenant", "membership", "commit"])(
    "propagates %s failures without false success",
    async (stage) => {
      const failure: Error = new Error("Synthetic persistence failure.");
      if (stage === "user") {
        h.users.mockRejectedValueOnce(failure);
      }
      if (stage === "session") {
        h.sessions.mockRejectedValueOnce(failure);
      }
      if (stage === "clock") {
        h.clock.mockRejectedValueOnce(failure);
      }
      if (stage === "tenant") {
        h.insert.mockRejectedValueOnce(failure);
      }
      if (stage === "membership") {
        h.insert.mockResolvedValueOnce({}).mockRejectedValueOnce(failure);
      }
      if (stage === "commit") {
        h.transaction.mockImplementationOnce(async (_isolation, work) => {
          await work(h.manager);
          throw failure;
        });
      }
      await expect(h.service.createTenant(h.actor, { name: "Studio" })).rejects.toBe(failure);
      if (stage === "tenant") {
        expect(h.insert).toHaveBeenCalledTimes(1);
      }
    },
  );
  it("maps unavailable persistence and retains its internal cause", async () => {
    const failure: Error = Object.assign(new Error("private connection detail"), { code: "ECONNRESET" });
    h.transaction.mockRejectedValueOnce(failure);
    await expect(h.service.createTenant(h.actor, { name: "Studio" })).rejects.toMatchObject({
      cause: failure,
      constructor: PersistenceUnavailableError,
    });
  });
  it("waits for commit before returning success", async () => {
    let release!: () => void;
    let entered!: () => void;
    const wait: Promise<void> = new Promise((resolve) => {
      release = resolve;
    });
    const ready: Promise<void> = new Promise((resolve) => {
      entered = resolve;
    });
    h.transaction.mockImplementationOnce(async (_isolation, work) => {
      const result: unknown = await work(h.manager);
      entered();
      await wait;
      return result;
    });
    let finished: boolean = false;
    const result: Promise<TenantAccess> = h.service.createTenant(h.actor, { name: "Studio" }).then((value) => {
      finished = true;
      return value;
    });
    try {
      await ready;
      expect(finished).toBe(false);
    } finally {
      release();
    }
    await expect(result).resolves.toMatchObject({ membership: { isOwner: true } });
  });
});
