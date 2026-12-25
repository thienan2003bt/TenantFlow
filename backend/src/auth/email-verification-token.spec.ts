import { describe, expect, it } from "vitest";
import { isEmailVerificationToken } from "./email-verification-token.js";

describe("Email verification token encoding", () => {
  it.each([0, 7, 255])("accepts canonical 32-byte credentials containing byte %i", (byte) => {
    const token: string = Buffer.alloc(32, byte).toString("base64url");
    expect(isEmailVerificationToken(token)).toBe(true);
  });

  it.each([
    undefined,
    null,
    123,
    {},
    [],
    "",
    "A".repeat(42),
    "A".repeat(44),
    `${"A".repeat(42)}=`,
    `${"A".repeat(42)}+`,
    `${"A".repeat(42)}/`,
    `${"A".repeat(42)}\n`,
    ` ${"A".repeat(43)}`,
    `${"A".repeat(43)} `,
  ])("rejects malformed input %#", (value) => {
    expect(isEmailVerificationToken(value)).toBe(false);
  });

  it("rejects a noncanonical encoding even when it decodes to the same bytes", () => {
    const canonical: string = "A".repeat(43);
    const alternative: string = `${"A".repeat(42)}B`;
    expect(Buffer.from(alternative, "base64url")).toEqual(Buffer.from(canonical, "base64url"));
    expect(isEmailVerificationToken(alternative)).toBe(false);
  });
});
