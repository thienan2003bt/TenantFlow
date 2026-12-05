export const EMAIL_VERIFICATION_TOKEN_PATTERN: RegExp = /^[A-Za-z0-9_-]{43}$/;

/** Checks the canonical base64url encoding of a 32-byte verification token. */
export function isEmailVerificationToken(value: unknown): value is string {
  if (typeof value !== "string" || EMAIL_VERIFICATION_TOKEN_PATTERN.test(value) === false) {
    return false;
  }

  const decoded: Buffer = Buffer.from(value, "base64url");
  return decoded.length === 32 && decoded.toString("base64url") === value;
}
