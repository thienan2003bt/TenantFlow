# Checkpoint 3 - Service and projections

Companion to the [controller/helper guide](CHECKPOINT_3_BACKEND.md), retained as implementation guidance.
The service is implemented and passes offline regressions; PostgreSQL isolation/lock-wait acceptance remains pending.
The installed detail service method is getTenants; illustrative guide names do not override the current source.

## 1. List projection

In src/tenants/tenant-view.ts, add these exported types and mapper. Retain mapTenantAccess unchanged.

```typescript
export interface TenantListPage { items: TenantAccess[]; nextCursor: string | null; }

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

/** Projects explicit PostgreSQL list columns without serializing persistence records. */
export function mapTenantListRow(row: TenantListRow): TenantAccess {
  return {
    tenant: { id: row.tenantId, name: row.name, status: row.tenantStatus,
      createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() },
    membership: { id: row.membershipId, status: row.membershipStatus,
      isOwner: row.ownerUserId === row.userId, joinedAt: row.joinedAt.toISOString() },
  };
}
```

The existing file already imports TenantStatus/TenantMembershipStatus. Private owner/user columns stay internal.

## 2. Service imports

In tenants.service.ts, add NotFoundException to the Nest import and IsNull to the TypeORM import.
Import parseTenantList, parseTenantId and type TenantListInput from ./tenants-list-input.js.
Import mapTenantListRow, type TenantListRow and type TenantListPage from ./tenant-view.js.
Keep current createTenant and lockCaller behavior.

## 3. Scoped list

Add this method inside TenantsService:

```typescript
/** Lists organizations through the caller's current active memberships. */
async listTenants(caller: AuthenticatedCaller, input: unknown): Promise<TenantListPage> {
  const parsed: TenantListInput = parseTenantList(input);
  return this.withTenantRead(caller, async (manager, userId) => {
    const query: SelectQueryBuilder<Tenant> = manager.getRepository(Tenant).createQueryBuilder("tenant")
      .innerJoin(TenantMembership, "membership",
        "membership.tenant_id = tenant.id AND membership.user_id = :userId", { userId })
      .where("tenant.status = :active", { active: "active" })
      .andWhere("tenant.deleted_at IS NULL")
      .andWhere("membership.status = :active")
      .andWhere("membership.removed_at IS NULL")
      .select("tenant.id", "tenantId")
      .addSelect("tenant.name", "name")
      .addSelect("tenant.status", "tenantStatus")
      .addSelect("tenant.owner_user_id", "ownerUserId")
      .addSelect("tenant.created_at", "createdAt")
      .addSelect("tenant.updated_at", "updatedAt")
      .addSelect("membership.id", "membershipId")
      .addSelect("membership.user_id", "userId")
      .addSelect("membership.status", "membershipStatus")
      .addSelect("membership.joined_at", "joinedAt")
      .orderBy("tenant.id", "ASC")
      .limit(parsed.limit + 1);
    if (parsed.after !== undefined) {
      query.andWhere("tenant.id > :after", { after: parsed.after });
    }
    const rows: TenantListRow[] = await query.getRawMany<TenantListRow>();
    const items: TenantAccess[] = rows.slice(0, parsed.limit).map(mapTenantListRow);
    return { items, nextCursor: rows.length > parsed.limit ? items[items.length - 1].tenant.id : null };
  });
}
```

Import type SelectQueryBuilder from typeorm for this query declaration.
Only eligible joined rows count toward pagination. A foreign cursor remains only a UUID ordering boundary.
An empty result returns items: [] and nextCursor: null. No count query or unbounded fetch is needed.

## 4. Scoped detail and lock order

Add this method:

```typescript
/** Reads one organization after locking its accessible tenant and caller membership. */
async getTenant(caller: AuthenticatedCaller, input: unknown): Promise<TenantAccess> {
  const tenantId: string = parseTenantId(input);
  return this.withTenantRead(caller, async (manager, userId) => {
    const tenant: Tenant | null = await manager.getRepository(Tenant).createQueryBuilder("tenant")
      .where("tenant.id = :tenantId", { tenantId })
      .andWhere("tenant.status = :active", { active: "active" })
      .andWhere("tenant.deleted_at IS NULL")
      .andWhere(`EXISTS (
        SELECT 1 FROM tenant_memberships membership
        WHERE membership.tenant_id = tenant.id AND membership.user_id = :userId
          AND membership.status = :active AND membership.removed_at IS NULL
      )`, { userId })
      .setLock("pessimistic_write")
      .getOne();
    if (tenant === null) {
      throw new NotFoundException();
    }
    const membership: TenantMembership | null = await manager.getRepository(TenantMembership).findOne({
      where: { tenantId, userId, status: "active", removedAt: IsNull() },
      lock: { mode: "pessimistic_write" },
    });
    if (membership === null) {
      throw new NotFoundException();
    }
    return mapTenantAccess(tenant, membership);
  });
}
```

Both query and business logic enforce caller membership. The EXISTS predicate scopes the tenant lookup before loading it;
the separate membership lookup rechecks after waits. Lock order is user → session → tenant → membership.
Stored ownership never bypasses removed/inactive membership. Missing, foreign, archived and deleted tenants share 404/code 2005.

## 5. Transaction wrapper and deadline recheck

Add this private method; it reuses the existing lockCaller:

```typescript
/** Authorizes reads transactionally and checks deadlines again after resource-lock waits. */
private async withTenantRead<T>(
  caller: AuthenticatedCaller,
  work: (manager: EntityManager, userId: string) => Promise<T>,
): Promise<T> {
  try {
    return await this.dataSource.transaction("READ COMMITTED", async (manager: EntityManager): Promise<T> => {
      const { userId }: { userId: string; now: Date } = await this.lockCaller(manager, caller);
      let result: T;
      try {
        result = await work(manager, userId);
      } catch (error: unknown) {
        if (error instanceof NotFoundException) {
          await this.lockCaller(manager, caller);
        }
        throw error;
      }
      await this.lockCaller(manager, caller);
      return result;
    });
  } catch (error: unknown) {
    if (isPersistenceUnavailable(error)) {
      throw new PersistenceUnavailableError(undefined, error);
    }
    throw error;
  }
}
```

The second call reacquires locks already owned by this transaction; it samples database time after tenant/membership waits.
A safe not-found outcome also rechecks deadlines before returning 404. It does not renew/revoke sessions or acquire another user's locks. Expiry equality returns 401, and commit failure
cannot publish protected data. Keep operational errors safe and preserve valid cookies via the controller boundary.

## 6. Evidence required

The agent adds focused input/DTO, service and assembled-HTTP tests after implementation. Real PostgreSQL tests establish
UUID pagination, tenant isolation, membership/tenant changes during lock waits and expiry during those waits.
Offline mocks cannot prove those SQL guarantees. Run only the developer-owned database procedure described in the main guide.
There is no new schema or migration in this checkpoint. TypeORM's [transaction contract](https://typeorm.io/docs/transactions/)
requires using the supplied manager; these queries all do so.
