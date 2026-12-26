import type { EntityManager, EntityTarget, ObjectLiteral, Repository } from "typeorm";
import { vi, type Mock } from "vitest";
import { Tenant } from "../../src/tenants/entities/tenant.entity.js";
import { TenantMembership } from "../../src/tenants/entities/tenant-membership.entity.js";
import type { TenantListRow } from "../../src/tenants/tenant-view.js";
import { createTenantHarness, tenantNow } from "./tenant-creation.js";

export const readTenantId: string = "11111111-1111-4111-8111-111111111111";
export const nextTenantId: string = "22222222-2222-4222-8222-222222222222";
const fluentMethods: readonly FluentMethod[] = [
  "innerJoin",
  "where",
  "andWhere",
  "select",
  "addSelect",
  "orderBy",
  "limit",
  "setLock",
] as const;
type FluentMethod = "innerJoin" | "where" | "andWhere" | "select" | "addSelect" | "orderBy" | "limit" | "setLock";
type ReadBuilder = Record<FluentMethod, Mock<(...args: unknown[]) => ReadBuilder>> & {
  getRawMany: Mock<() => Promise<TenantListRow[]>>;
  getOne: Mock<() => Promise<Tenant | null>>;
};

/** Keeps real read workflows while doubling SQL execution for unit/HTTP boundaries. */
export function createTenantReadHarness() {
  const base: ReturnType<typeof createTenantHarness> = createTenantHarness();
  const tenant: Tenant = Object.assign(new Tenant(), {
    id: readTenantId,
    ownerUserId: base.actor.user.id,
    name: "Studio",
    status: "active",
    createdAt: tenantNow,
    updatedAt: tenantNow,
    deletedAt: null,
  });
  const membership: TenantMembership = Object.assign(new TenantMembership(), {
    id: "33333333-3333-4333-8333-333333333333",
    tenantId: tenant.id,
    userId: base.actor.user.id,
    status: "active",
    createdAt: tenantNow,
    updatedAt: tenantNow,
    joinedAt: tenantNow,
    removedAt: null,
  });
  const row: TenantListRow = {
    tenantId: tenant.id,
    name: tenant.name,
    tenantStatus: tenant.status,
    ownerUserId: tenant.ownerUserId,
    createdAt: tenantNow,
    updatedAt: tenantNow,
    membershipId: membership.id,
    userId: membership.userId,
    membershipStatus: membership.status,
    joinedAt: tenantNow,
  };
  const builder: ReadBuilder = {} as ReadBuilder;
  for (const method of fluentMethods) {
    builder[method] = vi.fn<(...args: unknown[]) => ReadBuilder>().mockImplementation(() => builder);
  }
  builder.getRawMany = vi.fn<() => Promise<TenantListRow[]>>().mockResolvedValue([row]);
  builder.getOne = vi.fn<() => Promise<Tenant | null>>().mockResolvedValue(tenant);
  const members: Mock<(options: unknown) => Promise<TenantMembership | null>> = vi
    .fn<(options: unknown) => Promise<TenantMembership | null>>()
    .mockResolvedValue(membership);
  const original: EntityManager["getRepository"] = base.manager.getRepository.bind(base.manager);
  base.manager.getRepository = <T extends ObjectLiteral>(target: EntityTarget<T>): Repository<T> => {
    if (target === Tenant) {
      return { createQueryBuilder: () => builder } as unknown as Repository<T>;
    }
    if (target === TenantMembership) {
      return { findOne: members } as unknown as Repository<T>;
    }
    return original(target);
  };
  base.clock.mockImplementation(async () => {
    if (base.users.mock.calls.length === 0 || base.users.mock.calls.length !== base.sessions.mock.calls.length) {
      throw new Error("Read clock must follow paired caller locks.");
    }
    return [{ now: tenantNow }];
  });
  return { ...base, tenant, membership, row, builder, members };
}
