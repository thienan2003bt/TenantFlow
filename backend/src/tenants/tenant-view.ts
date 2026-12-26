import { TenantMembership, TenantMembershipStatus } from "./entities/tenant-membership.entity.js";
import { Tenant, TenantStatus } from "./entities/tenant.entity.js";

export interface TenantView {
  id: string;
  name: string;
  status: TenantStatus;
  createdAt: string;
  updatedAt: string;
}

export interface MembershipView {
  id: string;
  status: TenantMembershipStatus;
  isOwner: boolean;
  joinedAt: string;
}

export interface TenantAccess {
  tenant: TenantView;
  membership: MembershipView;
}

/** Projects organization and caller membership fields for the public API. */
export function mapTenantAccess(tenant: Tenant, membership: TenantMembership): TenantAccess {
  return {
    tenant: {
      id: tenant.id,
      name: tenant.name,
      status: tenant.status,
      createdAt: tenant.createdAt.toISOString(),
      updatedAt: tenant.updatedAt.toISOString(),
    },
    membership: {
      id: membership.id,
      status: membership.status,
      isOwner: membership.userId === tenant.ownerUserId,
      joinedAt: membership.joinedAt.toISOString(),
    },
  };
}

export interface TenantListPage {
  items: TenantAccess[];
  nextCursor: string | null;
}

export interface TenantListRow {
  tenantId: string;
  name: string;
  tenantStatus: TenantStatus;
  ownerUserId: string;
  createdAt: Date;
  updatedAt: Date;
  membershipId: string;
  userId: string;
  membershipStatus: TenantMembershipStatus;
  joinedAt: Date;
}

/** Projects explicit database columns into the public tenant response. */
export function mapTenantListRow(row: TenantListRow): TenantAccess {
  return {
    tenant: {
      id: row.tenantId,
      name: row.name,
      status: row.tenantStatus,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    },
    membership: {
      id: row.membershipId,
      status: row.membershipStatus,
      isOwner: row.ownerUserId === row.userId,
      joinedAt: row.joinedAt.toISOString(),
    },
  };
}
