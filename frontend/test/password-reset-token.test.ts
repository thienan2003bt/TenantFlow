import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PasswordResetBrowser, PasswordResetModule } from "./support/contracts";
import { subject } from "./support/subject";
import { token } from "./support/responses";

describe("Password reset proof and password boundaries", () => {
  let helpers: PasswordResetModule;
  beforeEach(async () => {
    helpers = await subject<PasswordResetModule>("lib/auth/password-reset-token.ts");
  });
  function browser(hash: string, search: string = ""): PasswordResetBrowser {
    return {
      location: { pathname: "/auth/reset-password", hash, search },
      history: { state: { keep: true }, replaceState: vi.fn() },
    };
  }
  it("captures fragment proof and removes query/fragment while preserving history state", () => {
    const view: PasswordResetBrowser = browser("#token=" + token, "?tracking=ignored");
    expect(helpers.capturePasswordResetToken(view)).toBe(token);
    expect(view.history.replaceState).toHaveBeenCalledExactlyOnceWith({ keep: true }, "", "/auth/reset-password");
  });
  it("decodes a percent-encoded fragment once", () => {
    expect(helpers.capturePasswordResetToken(browser("#token=%42" + token.slice(1)))).toBe(token);
  });
  it.each([
    "",
    "#",
    "#token=",
    "#other=value",
    "#token=" + token + "&token=" + token,
    "#token=" + token + "&next=https://evil.example",
    "#token=" + token + "%0A",
    "#token=" + "A".repeat(42) + "B",
    "#token=" + token + "=",
    "#token=%E0%A4%A",
  ])("rejects missing, malformed or ambiguous fragments and still scrubs them %#", (hash: string) => {
    const view: PasswordResetBrowser = browser(hash);
    expect(helpers.capturePasswordResetToken(view)).toBeNull();
    expect(view.history.replaceState).toHaveBeenCalledOnce();
  });
  it("never accepts proof from the query string", () => {
    expect(helpers.capturePasswordResetToken(browser("", "?token=" + token))).toBeNull();
  });
  it("fails closed if history cannot be scrubbed", () => {
    const view: PasswordResetBrowser = browser("#token=" + token);
    view.history.replaceState = () => {
      throw new DOMException("blocked history");
    };
    expect(() => helpers.capturePasswordResetToken(view)).toThrow();
  });
  it.each([
    null,
    undefined,
    43,
    {},
    "",
    "A".repeat(42),
    "A".repeat(44),
    token + "\n",
    token + "\r\n",
    "A".repeat(42) + "B",
  ])("rejects noncanonical token input %#", (value: unknown) => {
    expect(helpers.isPasswordResetToken(value)).toBe(false);
  });
  it.each([token, "A".repeat(43), "_".repeat(42) + "8"])("accepts canonical 32-byte proof %#", (value: string) => {
    expect(helpers.isPasswordResetToken(value)).toBe(true);
  });
  it.each([
    ["a".repeat(7), false],
    ["a".repeat(8), true],
    ["a".repeat(128), true],
    ["a".repeat(129), false],
    ["\u{1f600}".repeat(7), false],
    ["\u{1f600}".repeat(8), true],
    ["\u{1f600}".repeat(128), true],
    ["\u{1f600}".repeat(129), false],
    ["Allowed-7391!\ud800", false],
    ["Allowed-7391!\udc00", false],
  ])("counts code points and rejects unpaired surrogates %#", (password: string, expected: boolean) => {
    expect(helpers.hasValidResetPasswordLength(password)).toBe(expected);
  });
});
