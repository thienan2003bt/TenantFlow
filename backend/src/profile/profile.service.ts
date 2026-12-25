import { UserStatus } from "@enums/user-status.enum.ts";
import { ConflictException, Injectable, UnauthorizedException } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource, type EntityManager, type UpdateResult } from "typeorm";
import { Session } from "../auth/entities/session.entity.js";
import { User } from "../auth/entities/user.entity.js";
import type { AuthenticatedCaller } from "../auth/session.service.js";
import { getDatabaseTimestamp } from "../database/database-time.js";
import { isPersistenceUnavailable } from "../database/is-persistence-unavailable.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { getLatestDate } from "../utils/date.utils.js";
import { Profile } from "./entities/profile.entity.js";
import { MAX_PROFILE_REVISION, parseProfileUpdate, type ProfileUpdateInput } from "./profile-input.js";

export interface AuthProfile {
  firstName: string | null;
  lastName: string | null;
  bio: string | null;
  revision: number;
  createdAt: string | null;
  updatedAt: string | null;
}

/** Projects only the public profile contract, including the unpersisted empty state. */
function profileView(profile: Profile | null): AuthProfile {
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
}

@Injectable()
export class ProfileService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Reads the private profile after rechecking current account and session authorization. */
  async getProfile(caller: AuthenticatedCaller): Promise<AuthProfile> {
    return this.withProfile(caller, async (_manager, _userId, _now, profile) => profileView(profile));
  }

  /** Commits a conditional partial profile update, preserving no-op revisions and timestamps. */
  async updateProfile(caller: AuthenticatedCaller, input: unknown): Promise<AuthProfile> {
    const patch: ProfileUpdateInput = parseProfileUpdate(input);
    return this.withProfile(caller, async (manager, userId, now, current) => {
      if (patch.expectedRevision !== (current?.revision ?? 0)) {
        throw new ConflictException();
      }

      const firstName: string | null = patch.firstName === undefined ? (current?.firstName ?? null) : patch.firstName;
      const lastName: string | null = patch.lastName === undefined ? (current?.lastName ?? null) : patch.lastName;
      const bio: string | null = patch.bio === undefined ? (current?.bio ?? null) : patch.bio;
      if (
        firstName === (current?.firstName ?? null) &&
        lastName === (current?.lastName ?? null) &&
        bio === (current?.bio ?? null)
      ) {
        return profileView(current);
      }

      if (current === null) {
        const created: Profile = Object.assign(new Profile(), {
          userId,
          firstName,
          lastName,
          bio,
          revision: 1,
          createdAt: now,
          updatedAt: now,
        });
        await manager.insert(Profile, created);
        return profileView(created);
      }
      if (current.revision === MAX_PROFILE_REVISION) {
        throw new Error("Profile revision is exhausted.");
      }

      const updated: Profile = Object.assign(new Profile(), current, {
        firstName,
        lastName,
        bio,
        revision: current.revision + 1,
        updatedAt: getLatestDate(now, current.updatedAt),
      });
      const result: UpdateResult = await manager.update(
        Profile,
        { userId, revision: current.revision },
        {
          firstName,
          lastName,
          bio,
          revision: updated.revision,
          updatedAt: updated.updatedAt,
        },
      );
      if (result.affected !== 1) {
        throw new Error("Profile update did not affect the locked revision.");
      }

      return profileView(updated);
    });
  }

  /** Uses one caller-owned transaction and a consistent user/session/profile lock order. */
  private async withProfile(
    caller: AuthenticatedCaller,
    work: (manager: EntityManager, userId: string, now: Date, profile: Profile | null) => Promise<AuthProfile>,
  ): Promise<AuthProfile> {
    try {
      return await this.dataSource.transaction(
        "READ COMMITTED",
        async (manager: EntityManager): Promise<AuthProfile> => {
          const { userId, now }: { userId: string; now: Date } = await this.lockCaller(manager, caller);
          const profile: Profile | null = await manager
            .getRepository(Profile)
            .findOne({ where: { userId }, lock: { mode: "pessimistic_write" } });
          return work(manager, userId, now, profile);
        },
      );
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error)) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }
  }

  /** Rechecks eligibility and requesting proof after authorization lock waits. */
  private async lockCaller(
    manager: EntityManager,
    caller: AuthenticatedCaller,
  ): Promise<{ userId: string; now: Date }> {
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

    return { userId: user.id, now };
  }
}
