import { describe, expect, it } from "vitest";
import { renderVerificationEmail, type VerificationEmailContent } from "./email-verification-template.js";

const token: string = Buffer.alloc(32, 7).toString("base64url");
const expiresAt: Date = new Date("2026-12-06T12:00:00.123Z");

describe("Verification email assets", () => {
  it("renders HTML and a text alternative with the same exact proof and UTC expiry", () => {
    const content: VerificationEmailContent = renderVerificationEmail(token, expiresAt);
    for (const body of [content.html, content.text]) {
      expect(body).toContain(token);
      expect(body).toContain(expiresAt.toISOString());
      expect(body).not.toMatch(/\{\{|\}\}/);
    }
    expect(content.html).toContain('lang="en"');
    expect(content.html).toContain('role="presentation"');
    expect(content.html).toMatch(/style="[^"]*word-break: break-all/);
    expect(content.text).not.toMatch(/<\/?[a-z]/i);
  });

  it("keeps styling inline and loads no remote assets or activation links", () => {
    const { html }: VerificationEmailContent = renderVerificationEmail(token, expiresAt);
    expect(html).not.toMatch(/<(style|script|link|img|iframe)\b/i);
    expect(html).not.toMatch(/\b(?:src|href)\s*=/i);
    expect(html).toContain("CC0-1.0");
  });

  it.each(["<img src=x onerror=alert(1)>", `${"A".repeat(42)}B`, "", `${token}\n`])(
    "rejects unsafe or malformed token input %#",
    (value) => {
      expect(() => renderVerificationEmail(value, expiresAt)).toThrow("Invalid verification email content");
    },
  );

  it("rejects an invalid expiry rather than emitting a broken message", () => {
    expect(() => renderVerificationEmail(token, new Date(Number.NaN))).toThrow("Invalid verification email content");
  });
});
