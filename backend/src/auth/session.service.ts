import { UserStatus } from "@enums/user-status.enum.ts";
import { Injectable } from "@nestjs/common";
import { randomBytes, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { DeleteResult, EntityManager, UpdateResult } from "typeorm";
import { getDatabaseTimestamp } from "../database/database-time.js";
import { getLatestDate } from "../utils/date.utils.js";
import { createSha256Digest } from "../utils/hash.utils.js";
import { mapAuthUser } from "./auth-user.js";
import type { AuthUser } from "./auth.service.js";
import { Session } from "./entities/session.entity.js";
import { User } from "./entities/user.entity.js";

/** Internal handoff to the cookie writer; never serialize this object in a response. */
export interface IssuedSession {
  credential: string;
  expiresInMs: number;
  clockSampleStartedAt: number;
}

export interface AuthenticatedCaller {
  sessionId: string;
  user: AuthUser;
}

export interface ResolvedSession {
  caller: AuthenticatedCaller;
  cookie: IssuedSession;
}

@Injectable()
export class SessionService {
  /**
   * Create a new auth session record for a specific user given their unique id.
   */
  async create(manager: EntityManager, userId: string): Promise<IssuedSession> {
    const credential: string = randomBytes(32).toString("base64url");
    const credentialDigest: string = createSha256Digest(credential);

    // Sample after eligibility locks. Track elapsed time without comparing host and database clocks.
    const clockSampleStartedAt: number = performance.now();
    const createdAt: Date = await getDatabaseTimestamp(manager);
    const idleExpiresAt: Date = new Date(createdAt.getTime() + 30 * 60 * 1000);
    const absoluteExpiresAt: Date = new Date(createdAt.getTime() + 24 * 60 * 60 * 1000);

    await manager.insert(Session, {
      id: randomUUID(),
      userId,
      credentialDigest,
      createdAt,
      lastSeenAt: createdAt,
      idleExpiresAt,
      absoluteExpiresAt,
      revokedAt: null,
    });

    return {
      credential,
      expiresInMs: Math.min(idleExpiresAt.getTime(), absoluteExpiresAt.getTime()) - createdAt.getTime(),
      clockSampleStartedAt,
    };
  }

  /**
   * Resolves a credential and conditionally renews its session using the caller's transaction.
   * Locks the user before the session and samples database time after those lock waits.
   */
  async resolve(manager: EntityManager, credential: string): Promise<ResolvedSession | null> {
    const credentialDigest: string = createSha256Digest(credential);

    const foundSession: Session | null = await manager.getRepository(Session).findOne({
      select: { id: true, userId: true },
      where: { credentialDigest },
    });
    if (foundSession === null) {
      return null;
    }

    const foundUser: User | null = await manager.getRepository(User).findOne({
      where: { id: foundSession.userId },
      lock: { mode: "pessimistic_write" },
    });
    if (
      foundUser === null ||
      [UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION].includes(foundUser.status) === false
    ) {
      return null;
    }

    const session: Session | null = await manager.getRepository(Session).findOne({
      where: {
        id: foundSession.id,
        userId: foundUser.id,
        credentialDigest,
      },
      lock: { mode: "pessimistic_write" },
    });
    if (session === null || session.revokedAt !== null) {
      // Not found session and already-revoked session are blocked here.
      return null;
    }

    const clockSampleStartedAt: number = performance.now();
    const now: Date = await getDatabaseTimestamp(manager);
    const nowMs: number = now.getTime();
    if (nowMs >= session.idleExpiresAt.getTime() || nowMs >= session.absoluteExpiresAt.getTime()) {
      // Expired session already
      return null;
    }

    const lastSeenAt: Date = getLatestDate(now, session.lastSeenAt);
    const idleExpiresAt: Date = new Date(
      Math.min(
        session.absoluteExpiresAt.getTime(),
        getLatestDate(session.idleExpiresAt, new Date(nowMs + 30 * 60 * 1000)).getTime(),
      ),
    );

    const updatedSession: UpdateResult = await manager
      .createQueryBuilder()
      .update(Session)
      .set({ lastSeenAt, idleExpiresAt })
      .where("id= :id", { id: session.id })
      .andWhere("user_id= :userId", { userId: foundUser.id })
      .andWhere("credential_digest= :credentialDigest", { credentialDigest })
      .andWhere("revoked_at IS NULL")
      .andWhere("idle_expires_at > :now", { now })
      .andWhere("absolute_expires_at > :now", { now })
      .execute();
    if (updatedSession.affected !== 1) {
      return null;
    }

    return {
      caller: {
        sessionId: session.id,
        user: mapAuthUser(foundUser),
      },
      cookie: {
        credential,
        expiresInMs: idleExpiresAt.getTime() - nowMs,
        clockSampleStartedAt,
      },
    };
  }

  /** Revokes the matching session using the caller's transaction. */
  async revoke(manager: EntityManager, credential: string): Promise<void> {
    const credentialDigest: string = createSha256Digest(credential);

    const candidateSession: Session | null = await manager.getRepository(Session).findOne({
      select: { id: true, userId: true },
      where: { credentialDigest },
    });
    if (candidateSession === null) {
      return;
    }

    const foundUser: User | null = await manager.getRepository(User).findOne({
      where: { id: candidateSession.userId },
      lock: { mode: "pessimistic_write" },
    });
    if (foundUser === null) {
      return;
    }

    const session: Session | null = await manager.getRepository(Session).findOne({
      where: {
        id: candidateSession.id,
        userId: foundUser.id,
        credentialDigest,
      },
      lock: { mode: "pessimistic_write" },
    });
    if (session === null || session.revokedAt !== null) {
      // Already revoked session also being blocked here.
      return;
    }

    const now: Date = await getDatabaseTimestamp(manager);
    const revokedAt: Date = getLatestDate(now, session.createdAt);

    const updated: UpdateResult = await manager
      .createQueryBuilder()
      .update(Session)
      .set({ revokedAt })
      .where("id= :id", { id: session.id })
      .andWhere("user_id= :userId", { userId: foundUser.id })
      .andWhere("credential_digest= :credentialDigest", { credentialDigest })
      .andWhere("revoked_at IS NULL")
      .execute();
    if (updated.affected !== 1) {
      throw new Error("Session revocation did not update the locked session");
    }
  }

  /** Revokes the user's sessions after the caller has locked the user row. */
  async revokeAllForUser(manager: EntityManager, userId: string, now: Date): Promise<void> {
    await manager
      .createQueryBuilder()
      .update(Session)
      .set({ revokedAt: () => `GREATEST(:revokedAt, created_at)` })
      .where("user_id= :userId", { userId })
      .andWhere("revoked_at IS NULL")
      .setParameter("revokedAt", now)
      .execute();
  }

  /** Deletes one bounded batch of sessions beyond their retention period. */
  async cleanup(manager: EntityManager): Promise<number> {
    const now: Date = await getDatabaseTimestamp(manager);
    const cutoff: Date = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const retainedUntilCutoffQuery: string =
      "(idle_expires_at <= :cutoff OR absolute_expires_at <= :cutoff OR revoked_at <= :cutoff)";

    const candidates: Pick<Session, "id">[] = await manager
      .getRepository(Session)
      .createQueryBuilder("session")
      .select("session.id")
      .where(retainedUntilCutoffQuery, { cutoff })
      .orderBy("session.id", "ASC")
      .limit(100)
      .setLock("pessimistic_write")
      .setOnLocked("skip_locked")
      .getMany();
    if (candidates.length === 0) {
      return 0;
    }

    // Keep the selection locks and the defensive eligibility recheck in the caller's transaction.
    const deleted: DeleteResult = await manager
      .createQueryBuilder()
      .delete()
      .from(Session)
      .whereInIds(candidates.map((session) => session.id))
      .andWhere(retainedUntilCutoffQuery, { cutoff })
      .execute();

    return deleted.affected ?? 0;
  }
}
