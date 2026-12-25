import type { EntityManager } from "typeorm";
import { SessionService, type IssuedSession, type ResolvedSession } from "../../../src/auth/session.service.js";

export interface SessionHooks {
  afterCreate?: (manager: EntityManager, session: IssuedSession) => Promise<void>;
  afterResolve?: (manager: EntityManager, result: ResolvedSession | null) => Promise<void>;
  afterRevoke?: (manager: EntityManager) => Promise<void>;
  afterRevokeAll?: (manager: EntityManager) => Promise<void>;
}

/** Allows integration tests to observe, pause or fail operations before commit. */
export class ControlledSessionService extends SessionService {
  constructor(private readonly hooks: SessionHooks) {
    super();
  }

  override async create(manager: EntityManager, userId: string): Promise<IssuedSession> {
    const session: IssuedSession = await super.create(manager, userId);
    await this.hooks.afterCreate?.(manager, session);
    return session;
  }

  override async resolve(manager: EntityManager, credential: string): Promise<ResolvedSession | null> {
    const result: ResolvedSession | null = await super.resolve(manager, credential);
    await this.hooks.afterResolve?.(manager, result);
    return result;
  }

  override async revoke(manager: EntityManager, credential: string): Promise<void> {
    await super.revoke(manager, credential);
    await this.hooks.afterRevoke?.(manager);
  }

  override async revokeAllForUser(manager: EntityManager, userId: string, now: Date): Promise<void> {
    await super.revokeAllForUser(manager, userId, now);
    await this.hooks.afterRevokeAll?.(manager);
  }
}
