import { UserStatus } from "@enums/user-status.enum.ts";
import { Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { randomUUID } from "node:crypto";
import { DataSource, IsNull, SelectQueryBuilder, type EntityManager } from "typeorm";
import { Session } from "../auth/entities/session.entity.js";
import { User } from "../auth/entities/user.entity.js";
import type { AuthenticatedCaller } from "../auth/session.service.js";
import { getDatabaseTimestamp } from "../database/database-time.js";
import { isPersistenceUnavailable } from "../database/is-persistence-unavailable.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { TenantAccessDeniedError } from "../errors/tenant-access-denied.error.js";
import { isSessionEligible } from "../utils/session-eligibility.js";
import { isUserAccessable } from "../utils/user-status.js";
import { TenantMembership } from "./entities/tenant-membership.entity.js";
import { Tenant } from "./entities/tenant.entity.js";
import { parseTenantId, parseTenantList, TenantListInput } from "./tenant-list-input.js";
import { mapTenantAccess, mapTenantListRow, TenantListPage, TenantListRow, type TenantAccess } from "./tenant-view.js";
import { parseCreateTenant, type CreateTenantInput } from "./tenants-input.js";

@Injectable()
export class TenantsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Locks and rechecks the requesting account and session before tenant creation. */
  private async lockCaller(
    manager: EntityManager,
    caller: AuthenticatedCaller,
  ): Promise<{ userId: string; now: Date }> {
    const user: User | null = await manager.getRepository(User).findOne({
      where: { id: caller.user.id },
      lock: { mode: "pessimistic_write" },
    });
    if (user === null || user.deletedAt !== null || isUserAccessable(user.status) === false) {
      throw new UnauthorizedException();
    }

    const session: Session | null = await manager.getRepository(Session).findOne({
      where: { id: caller.sessionId, userId: user.id },
      lock: { mode: "pessimistic_write" },
    });
    const now: Date = await getDatabaseTimestamp(manager);
    if (isSessionEligible(session, now) === false) {
      throw new UnauthorizedException();
    }
    if (user.status !== UserStatus.ACTIVE || user.emailVerifiedAt === null) {
      throw new TenantAccessDeniedError();
    }

    return { userId: user.id, now };
  }

  /** Authorizes reads and rechecks deadlines after resource-lock waits. */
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
      if (isPersistenceUnavailable(error) === true) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }
  }

  /** Creates an organization and its owner membership after fresh authorization checks. */
  async createTenant(caller: AuthenticatedCaller, input: unknown): Promise<TenantAccess> {
    const parsed: CreateTenantInput = parseCreateTenant(input);

    try {
      return await this.dataSource.transaction(
        "READ COMMITTED",
        async (manager: EntityManager): Promise<TenantAccess> => {
          const { userId, now }: { userId: string; now: Date } = await this.lockCaller(manager, caller);

          const tenant: Tenant = manager.create(Tenant, {
            id: randomUUID(),
            name: parsed.name,
            ownerUserId: userId,
            status: "active",
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          });

          const membership: TenantMembership = manager.create(TenantMembership, {
            id: randomUUID(),
            tenantId: tenant.id,
            userId: userId,
            status: "active",
            createdAt: now,
            updatedAt: now,
            joinedAt: now,
            removedAt: null,
          });

          await manager.insert(Tenant, tenant);
          await manager.insert(TenantMembership, membership);

          return mapTenantAccess(tenant, membership);
        },
      );
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error) === true) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }
  }

  /** Lists organizations through the caller's current active memberships. */
  async listTenants(caller: AuthenticatedCaller, input: unknown): Promise<TenantListPage> {
    const parsed: TenantListInput = parseTenantList(input);
    return this.withTenantRead(caller, async (manager: EntityManager, userId): Promise<TenantListPage> => {
      const query: SelectQueryBuilder<Tenant> = manager
        .getRepository(Tenant)
        .createQueryBuilder("tenant")
        .innerJoin(
          TenantMembership,
          "membership",
          "membership.tenant_id = tenant.id AND membership.user_id = :userId",
          { userId },
        )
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

      return {
        items,
        nextCursor: rows.length > parsed.limit ? items[items.length - 1].tenant.id : null,
      };
    });
  }

  /** Reads one organization after locking its accessible tenant and caller membership. */
  async getTenants(caller: AuthenticatedCaller, input: unknown): Promise<TenantAccess> {
    const tenantId: string = parseTenantId(input);

    return this.withTenantRead(caller, async (manager: EntityManager, userId: string): Promise<TenantAccess> => {
      const tenant: Tenant | null = await manager
        .getRepository(Tenant)
        .createQueryBuilder("tenant")
        .where("tenant.id = :tenantId", { tenantId })
        .andWhere("tenant.status = :active", { active: "active" })
        .andWhere("tenant.deleted_at IS NULL")
        .andWhere(
          `EXISTS (
          SELECT 1
          FROM tenant_memberships membership
          WHERE membership.tenant_id = tenant.id
            AND membership.user_id = :userId
            AND membership.status = :active
            AND membership.removed_at IS NULL
        )`,
          { userId },
        )
        .setLock("pessimistic_write")
        .getOne();
      if (tenant === null) {
        throw new NotFoundException();
      }

      const membership: TenantMembership | null = await manager.getRepository(TenantMembership).findOne({
        where: { tenantId: tenantId, userId: userId, status: "active", removedAt: IsNull() },
        lock: { mode: "pessimistic_write" },
      });
      if (membership === null) {
        throw new NotFoundException();
      }

      return mapTenantAccess(tenant, membership);
    });
  }
}
