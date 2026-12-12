import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { AuthClient, ClientModule, Outcome, PasswordResetInput } from "./support/contracts";
import { subject } from "./support/subject";
import { apiOrigin, jsonResponse, token } from "./support/responses";

describe("Password reset Nest client contract", () => {
  let client: AuthClient;
  let fetcher: Mock<typeof fetch>;
  beforeEach(async () => {
    const clientModule: ClientModule = await subject<ClientModule>("lib/auth/auth-client.ts");
    fetcher = vi.fn<typeof fetch>();
    client = clientModule.createAuthClient(apiOrigin, fetcher);
  });
  it("requests generic acceptance with only the email and safe transport", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(202, 1002));
    const controller: AbortController = new AbortController();
    await expect(client.requestPasswordReset("caller@example.com", controller.signal)).resolves.toEqual({
      ok: true,
      data: null,
    });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      apiOrigin + "/auth/password-reset/request",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "caller@example.com" }),
        signal: controller.signal,
      }),
    );
  });
  it("accepts 200/1001 confirmation with the exact password and only allowed fields", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    const input: PasswordResetInput & { confirmation: string } = {
      token,
      password: "  Exact-7391!\u{1f600}  ",
      confirmation: "UI-only",
    };
    const controller: AbortController = new AbortController();
    await expect(client.confirmPasswordReset(input, controller.signal)).resolves.toEqual({ ok: true, data: null });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      apiOrigin + "/auth/password-reset/confirm",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password: input.password }),
        signal: controller.signal,
      }),
    );
  });
  it("does not mistake request acceptance for successful confirmation", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(202, 1002));
    await expect(client.confirmPasswordReset({ token, password: "Allowed-7391!" })).resolves.toEqual({
      ok: false,
      reason: "unexpected",
    });
  });
  it.each(["bad", token + "\n", "A".repeat(42) + "B"])(
    "rejects malformed proof before fetch %#",
    async (value: string) => {
      await expect(client.confirmPasswordReset({ token: value, password: "Allowed-7391!" })).resolves.toEqual({
        ok: false,
        reason: "invalid-link",
      });
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
  describe.each(["request", "confirm"] as const)("%s failures", (operation) => {
    function send(): Promise<Outcome> {
      return operation === "request"
        ? client.requestPasswordReset("caller@example.com")
        : client.confirmPasswordReset({ token, password: "Allowed-7391!" });
    }
    it.each([
      [400, 2001, "invalid-input"],
      [403, 2004, "forbidden"],
      [503, 3002, "unavailable"],
      [500, 3001, "unexpected"],
    ] as const)("maps %i/%i safely", async (status, code, reason) => {
      fetcher.mockResolvedValueOnce(jsonResponse(status, code));
      await expect(send()).resolves.toEqual({ ok: false, reason });
    });
    it("honors matching Retry-After metadata", async () => {
      fetcher.mockResolvedValueOnce(
        jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 3 } }, { "Retry-After": "3" }),
      );
      await expect(send()).resolves.toEqual({ ok: false, reason: "rate-limited", retryAfterSeconds: 3 });
    });
    it("returns a safe failure on network errors", async () => {
      fetcher.mockRejectedValueOnce(new Error("private " + token));
      await expect(send()).resolves.toEqual({ ok: false, reason: "network" });
    });
    it("rejects success envelopes containing proof or caller data", async () => {
      fetcher.mockResolvedValueOnce(
        jsonResponse(operation === "request" ? 202 : 200, operation === "request" ? 1002 : 1001, { token }),
      );
      await expect(send()).resolves.toEqual({ ok: false, reason: "unexpected" });
    });
  });
});
