import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LinkModule, VerificationBrowser } from "./support/contracts";
import { subject } from "./support/subject";
import { token } from "./support/responses";

describe("Verification proof capture and URL scrubbing", () => {
  let subjectModule: LinkModule;
  beforeEach(async () => {
    subjectModule = await subject<LinkModule>("lib/auth/verification-token.ts");
  });
  function browser(hash: string, search: string = ""): VerificationBrowser {
    return {
      location: { pathname: "/auth/verify-email", hash, search },
      history: { state: { keep: true }, replaceState: vi.fn() },
    };
  }
  it("returns canonical proof from the fragment and replaces the current history entry", () => {
    const view: VerificationBrowser = browser(`#token=${token}`, "?tracking=ignored");
    expect(subjectModule.captureVerificationToken(view)).toBe(token);
    expect(view.history.replaceState).toHaveBeenCalledExactlyOnceWith({ keep: true }, "", "/auth/verify-email");
  });
  it("accepts a percent-encoded fragment value after one URL decode", () => {
    expect(subjectModule.captureVerificationToken(browser(`#token=%42${token.slice(1)}`))).toBe(token);
  });
  it.each([
    "",
    "#",
    "#token=",
    "#other=value",
    `#token=${token}&token=${token}`,
    `#token=${token}&next=https://evil.example`,
    `#token=${"A".repeat(42)}`,
    `#token=${"A".repeat(42)}B`,
    `#token=${token}=`,
    "#token=%3Cscript%3E",
    `#token=${token}%0A`,
    `#token=${token}%0D`,
    `#token=${token}%0D%0A`,
    `#token=${token}%E2%80%A8`,
    `#token=${token}%E2%80%A9`,
    "#token=%E0%A4%A",
  ])("rejects missing, malformed or ambiguous proof and still scrubs the URL %#", (hash: string) => {
    const view: VerificationBrowser = browser(hash);
    expect(subjectModule.captureVerificationToken(view)).toBeNull();
    expect(view.history.replaceState).toHaveBeenCalledExactlyOnceWith({ keep: true }, "", "/auth/verify-email");
  });
  it("never accepts proof or a redirect destination from the query string", () => {
    const view: VerificationBrowser = browser("", `?token=${token}&next=https://evil.example`);
    expect(subjectModule.captureVerificationToken(view)).toBeNull();
    expect(view.history.replaceState).toHaveBeenCalledWith({ keep: true }, "", "/auth/verify-email");
  });
  it("stops if history cannot be scrubbed instead of proceeding with exposed proof", () => {
    const view: VerificationBrowser = browser(`#token=${token}`);
    view.history.replaceState = () => {
      throw new DOMException("blocked history operation");
    };
    expect(() => subjectModule.captureVerificationToken(view)).toThrow();
  });
});
