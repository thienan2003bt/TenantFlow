import { UserStatus } from "@enums/user-status.enum.ts";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource, type EntityManager } from "typeorm";
import { Session } from "../auth/entities/session.entity.js";
import { User } from "../auth/entities/user.entity.js";
import type { AuthenticatedCaller } from "../auth/session.service.js";
import { getDatabaseTimestamp } from "../database/database-time.js";
import { isPersistenceUnavailable } from "../database/is-persistence-unavailable.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { Profile } from "./entities/profile.entity.js";

export interface AuthProfile {
  firstName: string | null;
  lastName: string | null;
  bio: string | null;
  revision: number;
  createdAt: string | null;
  updatedAt: string | null;
}

@Injectable()
export class ProfileService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Reads the private profile after rechecking current account and session authorization. */
  async getProfile(caller: AuthenticatedCaller): Promise<AuthProfile> {
    try {
      return await this.dataSource.transaction(
        "READ COMMITTED",
        async (manager: EntityManager): Promise<AuthProfile> => {
          const user: User | null = await manager
            .getRepository(User)
            .findOne({ where: { id: caller.user.id }, lock: { mode: "pessimistic_write" } });
          if (
            user === null ||
            user.deletedAt !== null ||
            ![UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION].includes(user.status)
          ) {
            throw new UnauthorizedException();
          }
          const session: Session | null = await manager
            .getRepository(Session)
            .findOne({ where: { id: caller.sessionId, userId: user.id }, lock: { mode: "pessimistic_write" } });
          const now: Date = await getDatabaseTimestamp(manager);
          const nowMs: number = now.getTime();
          if (
            session === null ||
            session.revokedAt !== null ||
            nowMs < session.createdAt.getTime() ||
            nowMs >= session.idleExpiresAt.getTime() ||
            nowMs >= session.absoluteExpiresAt.getTime()
          ) {
            throw new UnauthorizedException();
          }
          const profile: Profile | null = await manager
            .getRepository(Profile)
            .findOne({ where: { userId: user.id }, lock: { mode: "pessimistic_write" } });
          return profile === null
            ? { firstName: null, lastName: null, bio: null, revision: 0, createdAt: null, updatedAt: null }
            : {
                firstName: profile.firstName,
                lastName: profile.lastName,
                bio: profile.bio,
                revision: profile.revision,
                createdAt: profile.createdAt.toISOString(),
                updatedAt: profile.updatedAt.toISOString(),
              };
        },
      );
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error)) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }
  }
}
