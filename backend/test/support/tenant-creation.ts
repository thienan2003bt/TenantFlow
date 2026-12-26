import { UserStatus } from "@enums/user-status.enum.ts";
import type { DataSource, EntityManager, FindOneOptions } from "typeorm";
import { vi, type Mock } from "vitest";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import type { AuthenticatedCaller } from "../../src/auth/session.service.js";
import { TenantsService } from "../../src/tenants/tenants.service.js";

type Work = (manager: EntityManager) => Promise<unknown>;
export const tenantNow: Date = new Date("2026-12-26T12:00:00Z");

/** Builds explicit persistence doubles while retaining the real tenant workflow. */
export function createTenantHarness() {
  const actor: AuthenticatedCaller = {
    sessionId: "session",
    user: { id: "user", email: "private@example.com", status: "active", emailVerified: true },
  };
  const user: User = Object.assign(new User(), {
    id: actor.user.id,
    status: UserStatus.ACTIVE,
    emailVerifiedAt: tenantNow,
    deletedAt: null,
  });
  const session: Session = Object.assign(new Session(), {
    id: actor.sessionId,
    userId: actor.user.id,
    revokedAt: null,
    createdAt: new Date(tenantNow.getTime() - 60_000),
    idleExpiresAt: new Date(tenantNow.getTime() + 60_000),
    absoluteExpiresAt: new Date(tenantNow.getTime() + 3_600_000),
  });
  const users: Mock<(options: FindOneOptions<User>) => Promise<User | null>> = vi
    .fn<(options: FindOneOptions<User>) => Promise<User | null>>()
    .mockResolvedValue(user);
  const sessions: Mock<(options: FindOneOptions<Session>) => Promise<Session | null>> = vi
    .fn<(options: FindOneOptions<Session>) => Promise<Session | null>>()
    .mockResolvedValue(session);
  const clock: Mock<() => Promise<{ now: Date }[]>> = vi
    .fn<() => Promise<{ now: Date }[]>>()
    .mockImplementation(async () => {
      if (users.mock.calls.length !== 1 || sessions.mock.calls.length !== 1) {
        throw new Error("Clock must follow both caller locks.");
      }
      return [{ now: tenantNow }];
    });
  const insert: Mock<(entity: unknown, row: object) => Promise<unknown>> = vi
    .fn<(entity: unknown, row: object) => Promise<unknown>>()
    .mockResolvedValue({});
  const manager: EntityManager = {
    getRepository: (entity: unknown) => ({ findOne: entity === User ? users : sessions }),
    query: clock,
    create: <T extends object>(entity: new () => T, row: Partial<T>): T => Object.assign(new entity(), row),
    insert,
  } as unknown as EntityManager;
  const transaction: Mock<(isolation: string, work: Work) => Promise<unknown>> = vi
    .fn<(isolation: string, work: Work) => Promise<unknown>>()
    .mockImplementation(async (_isolation, work) => {
      users.mockClear();
      sessions.mockClear();
      return work(manager);
    });
  const dataSource: DataSource = { transaction, isInitialized: false } as unknown as DataSource;
  return {
    actor,
    user,
    session,
    users,
    sessions,
    clock,
    insert,
    transaction,
    manager,
    dataSource,
    service: new TenantsService(dataSource),
  };
}
