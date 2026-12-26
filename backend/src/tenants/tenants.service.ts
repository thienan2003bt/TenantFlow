import { UserStatus } from "@enums/user-status.enum.ts";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { randomUUID } from "node:crypto";
import { DataSource, type EntityManager } from "typeorm";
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
import { mapTenantAccess, type TenantAccess } from "./tenant-view.js";
import { type CreateTenantInput, parseCreateTenant } from "./tenants-input.js";

@Injectable()
export class TenantsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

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
}
