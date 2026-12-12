import { describe, expect, it } from "vitest";
import { createPasswordResetToken, isPasswordResetToken } from "./password-reset-token.js";

describe("Password reset proof", () => {
  it("generates independent canonical 32-byte credentials", () => {
    const first: string = createPasswordResetToken();
    const second: string = createPasswordResetToken();
    expect(isPasswordResetToken(first)).toBe(true);
    expect(Buffer.from(first, "base64url")).toHaveLength(32);
    expect(first).not.toBe(second);
  });

  it.each([null, undefined, 123, "A".repeat(42), `${"A".repeat(42)}B`, `${"A".repeat(43)}\n`])(
    "rejects noncanonical proof %#",
    (value) => {
      expect(isPasswordResetToken(value)).toBe(false);
    },
  );
});
