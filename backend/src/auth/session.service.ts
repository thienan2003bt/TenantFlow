import { UserStatus } from "@enums/user-status.enum.ts";
import { Injectable } from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { EntityManager, UpdateResult } from "typeorm";
import { toAuthUser } from "./auth-user.js";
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
    const credentialDigest: string = createHash("sha256").update(credential, "ascii").digest("hex");

    // Sample after eligibility locks. Track elapsed time without comparing host and database clocks.
    const clockSampleStartedAt: number = performance.now();
    const rows: { now: Date }[] = await manager.query<{ now: Date }[]>(
      "SELECT date_trunc('milliseconds', clock_timestamp()) AS now",
    );

    const createdAt: Date = rows[0].now;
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
    const credentialDigest: string = createHash("sha256").update(credential, "ascii").digest("hex");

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
    const rows: { now: Date }[] = await manager.query<{ now: Date }[]>(
      `SELECT date_trunc('milliseconds', clock_timestamp()) AS now`,
    );
    const now: Date = rows[0].now;
    const nowMs: number = now.getTime();
    if (nowMs >= session.idleExpiresAt.getTime() || nowMs >= session.absoluteExpiresAt.getTime()) {
      // Expired session already
      return null;
    }

    const lastSeenAt: Date = new Date(Math.max(session.lastSeenAt.getTime(), nowMs));
    const idleExpiresAt: Date = new Date(
      Math.min(session.absoluteExpiresAt.getTime(), Math.max(session.idleExpiresAt.getTime(), nowMs + 30 * 60 * 1000)),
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
        user: toAuthUser(foundUser),
      },
      cookie: {
        credential,
        expiresInMs: idleExpiresAt.getTime() - nowMs,
        clockSampleStartedAt,
      },
    };
  }
}
