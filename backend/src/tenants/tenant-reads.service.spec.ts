import { UserStatus } from "@enums/user-status.enum.ts";
import { NotFoundException, UnauthorizedException } from "@nestjs/common";
import { beforeEach, describe, expect, it } from "vitest";
import { createTenantReadHarness, nextTenantId, readTenantId } from "../../test/support/tenant-reads.js";
import { tenantNow } from "../../test/support/tenant-creation.js";
import { TransactionBarrier } from "../../test/database/support/transaction-barrier.js";
import { TenantAccessDeniedError } from "../errors/tenant-access-denied.error.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { TenantMembership } from "./entities/tenant-membership.entity.js";
import type { TenantAccess, TenantListPage } from "./tenant-view.js";

describe("Tenant reads with transaction-bound persistence doubles", () => {
  let h: ReturnType<typeof createTenantReadHarness>;
  beforeEach(() => {
    h = createTenantReadHarness();
  });
  it("returns a bounded empty page after two fresh caller checks", async () => {
    h.builder.getRawMany.mockResolvedValue([]);
    await expect(h.service.listTenants(h.actor, {})).resolves.toEqual({ items: [], nextCursor: null });
    expect(h.builder.limit).toHaveBeenCalledWith(21);
    expect(h.users).toHaveBeenCalledTimes(2);
    expect(h.sessions).toHaveBeenCalledTimes(2);
    expect(h.clock).toHaveBeenCalledTimes(2);
    expect(h.insert).not.toHaveBeenCalled();
  });
  it("returns only the requested page and uses its last returned ID as cursor", async () => {
    h.builder.getRawMany.mockResolvedValue([
      h.row,
      { ...h.row, tenantId: nextTenantId, ownerUserId: "other-owner" },
      { ...h.row, tenantId: "ffffffff-ffff-4fff-8fff-ffffffffffff" },
    ]);
    const result: TenantListPage = await h.service.listTenants(h.actor, { limit: "2" });
    expect(result.items).toHaveLength(2);
    expect(result.nextCursor).toBe(nextTenantId);
    expect(result.items[1].membership.isOwner).toBe(false);
    expect(Object.keys(result.items[0].tenant).sort()).toEqual(["createdAt", "id", "name", "status", "updatedAt"]);
    expect(Object.keys(result.items[0].membership).sort()).toEqual(["id", "isOwner", "joinedAt", "status"]);
    expect(h.builder.innerJoin).toHaveBeenCalledWith(
      TenantMembership,
      "membership",
      expect.stringContaining("membership.user_id = :userId"),
      { userId: h.actor.user.id },
    );
    expect(h.builder.orderBy).toHaveBeenCalledWith("tenant.id", "ASC");
    expect(h.builder.limit).toHaveBeenCalledWith(3);
  });
  it("normalizes the cursor and terminates a short page without an extra cursor", async () => {
    const after: string = "abcdefab-1234-4567-89ab-123456abcdef";
    const result: TenantListPage = await h.service.listTenants(h.actor, { after: after.toUpperCase() });
    expect(h.builder.andWhere).toHaveBeenCalledWith("tenant.id > :after", { after });
    expect(result.nextCursor).toBeNull();
  });
  it("locks a scoped tenant before the requesting membership and projects private data", async () => {
    const result: TenantAccess = await h.service.getTenants(h.actor, readTenantId);
    expect(h.builder.where).toHaveBeenCalledWith("tenant.id = :tenantId", { tenantId: readTenantId });
    expect(h.builder.andWhere).toHaveBeenCalledWith(expect.stringContaining("membership.user_id = :userId"), {
      userId: h.actor.user.id,
    });
    expect(h.builder.setLock).toHaveBeenCalledWith("pessimistic_write");
    expect(h.members).toHaveBeenCalledWith({
      where: { tenantId: readTenantId, userId: h.actor.user.id, status: "active", removedAt: expect.anything() },
      lock: { mode: "pessimistic_write" },
    });
    expect(h.builder.getOne.mock.invocationCallOrder[0]).toBeLessThan(h.members.mock.invocationCallOrder[0]);
    expect(result).toEqual({
      tenant: {
        id: readTenantId,
        name: "Studio",
        status: "active",
        createdAt: tenantNow.toISOString(),
        updatedAt: tenantNow.toISOString(),
      },
      membership: { id: h.membership.id, status: "active", isOwner: true, joinedAt: tenantNow.toISOString() },
    });
    expect(h.insert).not.toHaveBeenCalled();
  });
  it.each(["tenant", "membership"])("uses the same safe not-found outcome for missing %s", async (stage) => {
    if (stage === "tenant") {
      h.builder.getOne.mockResolvedValue(null);
    } else {
      h.members.mockResolvedValue(null);
    }
    await expect(h.service.getTenants(h.actor, readTenantId)).rejects.toBeInstanceOf(NotFoundException);
    expect(h.clock).toHaveBeenCalledTimes(2);
  });
  it.each(["list", "detail"])("rejects invalid direct %s input without persistence", async (operation) => {
    const result: Promise<unknown> =
      operation === "list"
        ? h.service.listTenants(h.actor, { userId: "forged" })
        : h.service.getTenants(h.actor, "not-uuid");
    await expect(result).rejects.toThrow();
    expect(h.transaction).not.toHaveBeenCalled();
  });
  it.each(["list", "detail"])("denies pending callers before %s queries", async (operation) => {
    h.user.status = UserStatus.PENDING_VERIFICATION;
    h.user.emailVerifiedAt = null;
    const result: Promise<unknown> =
      operation === "list" ? h.service.listTenants(h.actor, {}) : h.service.getTenants(h.actor, readTenantId);
    await expect(result).rejects.toBeInstanceOf(TenantAccessDeniedError);
    expect(h.builder.getOne).not.toHaveBeenCalled();
    expect(h.builder.getRawMany).not.toHaveBeenCalled();
  });
  it.each(["success", "not-found", "list"])("rechecks expiry before publishing %s", async (outcome) => {
    if (outcome === "not-found") {
      h.builder.getOne.mockResolvedValue(null);
    }
    h.clock.mockResolvedValueOnce([{ now: tenantNow }]).mockResolvedValueOnce([{ now: h.session.idleExpiresAt }]);
    const result: Promise<unknown> =
      outcome === "list" ? h.service.listTenants(h.actor, {}) : h.service.getTenants(h.actor, readTenantId);
    await expect(result).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it.each(["lookup", "membership", "clock", "commit"])("does not return a result after %s failure", async (stage) => {
    const failure: Error = new Error("Synthetic read failure.");
    if (stage === "lookup") {
      h.builder.getOne.mockRejectedValueOnce(failure);
    }
    if (stage === "membership") {
      h.members.mockRejectedValueOnce(failure);
    }
    if (stage === "clock") {
      h.clock.mockResolvedValueOnce([{ now: tenantNow }]).mockRejectedValueOnce(failure);
    }
    if (stage === "commit") {
      h.transaction.mockImplementationOnce(async (_isolation, work) => {
        await work(h.manager);
        throw failure;
      });
    }
    await expect(h.service.getTenants(h.actor, readTenantId)).rejects.toBe(failure);
  });
  it("maps unavailable reads and waits for commit before returning protected fields", async () => {
    h.builder.getRawMany.mockRejectedValueOnce(Object.assign(new Error("private failure"), { code: "ECONNRESET" }));
    await expect(h.service.listTenants(h.actor, {})).rejects.toBeInstanceOf(PersistenceUnavailableError);
    const barrier: TransactionBarrier = new TransactionBarrier();
    h.transaction.mockImplementationOnce(async (_isolation, work) => {
      const result: unknown = await work(h.manager);
      await barrier.pause();
      return result;
    });
    let settled: boolean = false;
    const attempt: Promise<TenantAccess> = h.service.getTenants(h.actor, readTenantId).then((result) => {
      settled = true;
      return result;
    });
    try {
      await barrier.waitForEntry();
      expect(settled).toBe(false);
    } finally {
      barrier.release();
    }
    await expect(attempt).resolves.toMatchObject({ tenant: { id: readTenantId } });
  });
});
