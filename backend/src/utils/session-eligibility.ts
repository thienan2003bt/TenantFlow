import { Session } from "../auth/entities/session.entity.js";

/** Determines whether the issued session is still eligible - this function does not check its authority. */
export function isSessionEligible(session: Session | null, now: Date): boolean {
  if (session === null || session.revokedAt !== null) {
    return false;
  }

  const nowMs: number = now.getTime();
  if (nowMs < session.createdAt.getTime()) {
    return false;
  } else if (nowMs >= session.idleExpiresAt.getTime()) {
    return false;
  } else if (nowMs >= session.absoluteExpiresAt.getTime()) {
    return false;
  }

  return true;
}
