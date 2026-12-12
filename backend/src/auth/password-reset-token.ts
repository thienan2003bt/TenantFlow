import { randomBytes } from "node:crypto";

export const PASSWORD_RESET_TOKEN_PATTERN: RegExp = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

/** Password reset token lifetime before being invalidated: 30 minutes */
export const PASSWORD_RESET_TOKEN_LIFETIME_MS: number = 30 * 60 * 1000;

/** Creates an opaque password-reset token containing 32 random bytes. */
export function createPasswordResetToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Checks the canonical base64url encoding of a 32-byte reset token. */
export function isPasswordResetToken(value: unknown): value is string {
  if (typeof value !== "string" || PASSWORD_RESET_TOKEN_PATTERN.test(value) === false) {
    return false;
  }

  const decoded: Buffer = Buffer.from(value, "base64url");
  return decoded.length === 32 && decoded.toString("base64url") === value;
}
