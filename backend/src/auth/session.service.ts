import { Injectable } from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { EntityManager } from "typeorm";
import { Session } from "./entities/session.entity.js";

/** Internal handoff to the cookie writer; never serialize this object in a response. */
export interface IssuedSession {
  credential: string;
  expiresInMs: number;
  clockSampleStartedAt: number;
}

@Injectable()
export class SessionService {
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
}
