import { describe, expect, it } from "vitest";
import { Session } from "../auth/entities/session.entity.js";
import { isSessionEligible } from "./session-eligibility.js";

describe("Shared session eligibility", () => {
  const now: Date = new Date("2026-12-26T12:00:00Z");
  function session(): Session {
    return Object.assign(new Session(), {
      revokedAt: null,
      createdAt: now,
      idleExpiresAt: new Date(now.getTime() + 1),
      absoluteExpiresAt: new Date(now.getTime() + 2),
    });
  }
  it("permits exact creation time until the first deadline", () => {
    expect(isSessionEligible(session(), now)).toBe(true);
  });
  it("rejects missing or revoked sessions", () => {
    expect(isSessionEligible(null, now)).toBe(false);
    expect(isSessionEligible(Object.assign(session(), { revokedAt: now }), now)).toBe(false);
  });
  it.each(["createdAt", "idleExpiresAt", "absoluteExpiresAt"] as const)("enforces %s boundary", (field) => {
    const value: Session = session();
    value[field] = field === "createdAt" ? new Date(now.getTime() + 1) : now;
    expect(isSessionEligible(value, now)).toBe(false);
  });
});
