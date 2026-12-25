import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { AuthClient, ChangePasswordInput, ClientModule } from "./support/contracts";
import { subject } from "./support/subject";
import { apiOrigin, jsonResponse } from "./support/responses";

describe("Authenticated password change client", () => {
  let client: AuthClient;
  let fetcher: Mock<typeof fetch>;
  const input: ChangePasswordInput = { currentPassword: "  Current-7391!  ", newPassword: "  Replacement-8426!😀  " };
  beforeEach(async () => {
    const clientModule: ClientModule = await subject<ClientModule>("lib/auth/auth-client.ts");
    fetcher = vi.fn<typeof fetch>();
    client = clientModule.createAuthClient(apiOrigin, fetcher);
  });
  it("projects exact password fields and retains the credentialed safe transport", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    const controller: AbortController = new AbortController();
    const submitted: ChangePasswordInput & { confirmation: string; userId: string } = {
      ...input,
      confirmation: "UI only",
      userId: "forged",
    };
    await expect(client.changePassword(submitted, controller.signal)).resolves.toEqual({ ok: true, data: null });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(apiOrigin + "/auth/password/change", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  });
  it.each([
    [400, 2001, "invalid-input"],
    [401, 2003, "auth-required"],
    [403, 2004, "forbidden"],
    [503, 3002, "unavailable"],
    [500, 3001, "unexpected"],
  ] as const)("maps %i/%i without exposing server details", async (status, code, reason) => {
    fetcher.mockResolvedValueOnce(jsonResponse(status, code));
    await expect(client.changePassword(input)).resolves.toEqual({ ok: false, reason });
  });
  it("retains validated retry metadata", async () => {
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 2 } }, { "Retry-After": "2" }),
    );
    await expect(client.changePassword(input)).resolves.toEqual({
      ok: false,
      reason: "rate-limited",
      retryAfterSeconds: 2,
    });
  });
  it("does not retry an ambiguous network failure", async () => {
    fetcher.mockRejectedValueOnce(new Error("private password detail"));
    await expect(client.changePassword(input)).resolves.toEqual({ ok: false, reason: "network" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([
    () => jsonResponse(202, 1002),
    () => jsonResponse(200, 1001, { user: "unexpected" }),
    () => jsonResponse(200, 1001, null, {}, { "Cache-Control": "public" }),
    () =>
      new Response("not JSON", {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      }),
  ])("rejects an unsafe or mismatched success envelope %#", async (response) => {
    fetcher.mockResolvedValueOnce(response());
    await expect(client.changePassword(input)).resolves.toEqual({ ok: false, reason: "unexpected" });
  });
});
