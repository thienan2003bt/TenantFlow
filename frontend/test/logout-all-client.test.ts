import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { AuthClient, ClientModule } from "./support/contracts";
import { subject } from "./support/subject";
import { apiOrigin, jsonResponse } from "./support/responses";

describe("Sign out everywhere browser client", () => {
  let client: AuthClient;
  let fetcher: Mock<typeof fetch>;
  beforeEach(async () => {
    const clientModule: ClientModule = await subject<ClientModule>("lib/auth/auth-client.ts");
    fetcher = vi.fn<typeof fetch>();
    client = clientModule.createAuthClient(apiOrigin, fetcher);
  });
  it("sends no client-selected target and accepts an empty no-store 204", async () => {
    fetcher.mockResolvedValueOnce(new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } }));
    const controller: AbortController = new AbortController();
    await expect(client.logoutAll(controller.signal)).resolves.toEqual({ ok: true, data: null });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      apiOrigin + "/auth/logout-all",
      expect.objectContaining({
        method: "POST",
        body: "{}",
        credentials: "include",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  it.each([
    [401, 2003, "auth-required"],
    [503, 3002, "unavailable"],
    [500, 3001, "unexpected"],
    [403, 2004, "forbidden"],
  ] as const)("maps %i without rendering untrusted messages", async (status, code, reason) => {
    fetcher.mockResolvedValueOnce(jsonResponse(status, code));
    await expect(client.logoutAll()).resolves.toEqual({ ok: false, reason });
  });
  it("returns an explicit cooldown without an automatic retry", async () => {
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 3 } }, { "Retry-After": "3" }),
    );
    await expect(client.logoutAll()).resolves.toEqual({ ok: false, reason: "rate-limited", retryAfterSeconds: 3 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("preserves an uncertain network outcome without retrying", async () => {
    fetcher.mockRejectedValueOnce(new TypeError("private transport detail"));
    await expect(client.logoutAll()).resolves.toEqual({ ok: false, reason: "network" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([
    () => new Response(null, { status: 204 }),
    () => jsonResponse(200, 1001),
    () => jsonResponse(401, 2003, { secret: "unexpected" }),
  ])("rejects an unsafe or mismatched response %#", async (response) => {
    fetcher.mockResolvedValueOnce(response());
    await expect(client.logoutAll()).resolves.toEqual({ ok: false, reason: "unexpected" });
  });
});
