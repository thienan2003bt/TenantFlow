import { describe, expect, it } from "vitest";
import {
  DEFAULT_FRONTEND_VERIFICATION_URL,
  normalizeFrontendVerificationUrl,
} from "../config/frontend-verification.config.js";
import { buildVerificationLink } from "./verification-link.js";

const token: string = Buffer.alloc(32, 7).toString("base64url");
describe("Frontend verification link contract", () => {
  it("puts proof in the fragment and leaves the frontend HTTP request target secret-free", () => {
    const link: URL = new URL(buildVerificationLink(DEFAULT_FRONTEND_VERIFICATION_URL, token));
    expect(link.origin).toBe("http://localhost:3000");
    expect(link.pathname).toBe("/auth/verify-email");
    expect(link.search).toBe("");
    expect(new URLSearchParams(link.hash.slice(1)).get("token")).toBe(token);
    expect(`${link.origin}${link.pathname}${link.search}`).not.toContain(token);
  });
  it("supports a configured HTTPS frontend path", () => {
    expect(buildVerificationLink("https://app.example.com/account/verify", token)).toBe(
      `https://app.example.com/account/verify#token=${token}`,
    );
  });
  it.each([
    undefined,
    123,
    "relative/path",
    "javascript:alert(1)",
    "data:text/html,test",
    "https://user:pass@example.com/verify",
    "http://app.example.com/verify",
    "https://app.example.com/verify?next=evil",
    "https://app.example.com/verify#existing",
    "https://app.example.com/verify?",
    "https://app.example.com/verify#",
  ])("rejects unsafe or ambiguous page configuration %#", (value) => {
    expect(() => normalizeFrontendVerificationUrl(value)).toThrow();
  });
  it.each(["<script>", "A".repeat(42), `${"A".repeat(42)}B`])("rejects malformed proof %#", (value) => {
    expect(() => buildVerificationLink(DEFAULT_FRONTEND_VERIFICATION_URL, value)).toThrow("Invalid verification proof");
  });
});
