import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { createAuthClient } from "../lib/auth/auth-client";
import type { AuthClient, Outcome, ProfilePatch } from "../lib/auth/types";
import { emptyProfile, savedProfile } from "./support/profiles";
import { apiOrigin, jsonResponse, pendingUser } from "./support/responses";

describe("Browser client for private profile reads and revision-checked updates", () => {
  let fetcher: Mock<typeof fetch>;
  let client: AuthClient;

  beforeEach(() => {
    fetcher = vi.fn<typeof fetch>();
    client = createAuthClient(apiOrigin, fetcher);
  });

  it("reads a virtual empty profile with cookies, cancellation and no request body", async () => {
    const controller: AbortController = new AbortController();
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { profile: emptyProfile }));
    await expect(client.getProfile(controller.signal)).resolves.toEqual({ ok: true, data: { profile: emptyProfile } });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      apiOrigin + "/profile",
      expect.objectContaining({
        method: "GET",
        credentials: "include",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: controller.signal,
      }),
    );
    expect(fetcher.mock.calls[0][1]?.body).toBeUndefined();
  });

  it("projects only profile fields and accepts canonical Unicode and the maximum revision", async () => {
    fetcher.mockResolvedValueOnce(
      jsonResponse(200, 1001, {
        profile: { ...savedProfile, revision: 2147483647, userId: "private", user: { passwordHash: "private" } },
        secret: "private",
      }),
    );
    await expect(client.getProfile()).resolves.toEqual({
      ok: true,
      data: { profile: { ...savedProfile, revision: 2147483647 } },
    });
  });

  it("allows persisted profiles with every optional field cleared", async () => {
    const cleared: typeof savedProfile = { ...savedProfile, firstName: null, lastName: null, bio: null };
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { profile: cleared }));
    await expect(client.getProfile()).resolves.toEqual({ ok: true, data: { profile: cleared } });
  });

  it("PATCHes only allowed supplied fields, explicit clears and the expected revision", async () => {
    const controller: AbortController = new AbortController();
    const input: ProfilePatch & { userId: string; visibility: string; email: string } = {
      expectedRevision: 3,
      firstName: "New",
      bio: null,
      userId: "other",
      visibility: "public",
      email: "other@example.com",
    };
    fetcher.mockResolvedValueOnce(
      jsonResponse(200, 1001, { profile: { ...savedProfile, firstName: "New", bio: null, revision: 4 } }),
    );
    const result: Outcome<unknown> = await client.updateProfile(input, controller.signal);
    expect(result.ok).toBe(true);
    expect(fetcher.mock.calls[0][0]).toBe(apiOrigin + "/profile");
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      method: "PATCH",
      credentials: "include",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: controller.signal,
    });
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
      expectedRevision: 3,
      firstName: "New",
      bio: null,
    });
  });

  const invalidProfiles: unknown[] = [
    null,
    [],
    {},
    { ...savedProfile, firstName: undefined },
    { ...savedProfile, lastName: 12 },
    { ...savedProfile, bio: {} },
    { ...savedProfile, firstName: "" },
    { ...savedProfile, firstName: " An " },
    { ...savedProfile, firstName: "An\u2028Trieu" },
    { ...savedProfile, firstName: "\ud800" },
    { ...savedProfile, firstName: "😀".repeat(101) },
    { ...savedProfile, bio: "😀".repeat(501) },
    { ...savedProfile, bio: "Hello\r\nworld" },
    { ...savedProfile, bio: "\u0000Hello" },
    { ...savedProfile, revision: "3" },
    { ...savedProfile, revision: null },
    { ...savedProfile, revision: -1 },
    { ...savedProfile, revision: 1.5 },
    { ...savedProfile, revision: 2147483648 },
    { ...savedProfile, revision: Number.MAX_SAFE_INTEGER },
    { ...emptyProfile, firstName: "An" },
    { ...emptyProfile, createdAt: savedProfile.createdAt },
    { ...savedProfile, revision: 0 },
    { ...savedProfile, createdAt: null },
    { ...savedProfile, updatedAt: "infinity" },
    { ...savedProfile, updatedAt: "2026-11-01T00:00:00.000Z" },
    { ...savedProfile, updatedAt: "2026-12-02" },
    { ...savedProfile, updatedAt: "2026-12-02T00:00:00Z" },
    { ...savedProfile, updatedAt: "2026-12-02T01:00:00.000+01:00" },
  ];
  it.each(invalidProfiles.map((profile: unknown) => ({ profile })))(
    "rejects malformed profile responses %#",
    async ({ profile }) => {
      fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { profile }));
      await expect(client.getProfile()).resolves.toEqual({ ok: false, reason: "unexpected" });
    },
  );

  it.each([
    [400, 2001, "invalid-input"],
    [401, 2003, "auth-required"],
    [403, 2004, "forbidden"],
    [409, 2009, "revision-conflict"],
    [500, 3001, "unexpected"],
    [503, 3002, "unavailable"],
  ] as const)("maps update HTTP %i/code %i to safe outcomes", async (status, code, reason) => {
    fetcher.mockResolvedValueOnce(jsonResponse(status, code));
    await expect(client.updateProfile({ expectedRevision: 3, bio: null })).resolves.toEqual({ ok: false, reason });
  });

  it("recognizes conflicts only on the profile contract and never exposes error payloads", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(409, 2009));
    await expect(client.login({ email: pendingUser.email, password: "Allowed-Reg-7391!" })).resolves.toEqual({
      ok: false,
      reason: "unexpected",
    });
    fetcher.mockResolvedValueOnce(jsonResponse(409, 2009, { private: "dependency detail" }));
    await expect(client.updateProfile({ expectedRevision: 3, bio: null })).resolves.toEqual({
      ok: false,
      reason: "unexpected",
    });
  });

  it("requires matching readable Retry-After metadata", async () => {
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 2 } }, { "Retry-After": "2" }),
    );
    await expect(client.getProfile()).resolves.toEqual({ ok: false, reason: "rate-limited", retryAfterSeconds: 2 });
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 3 } }, { "Retry-After": "2" }),
    );
    await expect(client.getProfile()).resolves.toEqual({ ok: false, reason: "unexpected" });
  });

  it.each(["read", "update", "caller", "logout"] as const)(
    "rejects an absent no-store response directive for %s",
    async (operation) => {
      const response: Response =
        operation === "logout"
          ? new Response(null, { status: 204 })
          : jsonResponse(200, 1001, operation === "caller" ? { user: pendingUser } : { profile: savedProfile });
      response.headers.delete("Cache-Control");
      fetcher.mockResolvedValueOnce(response);
      const result: Outcome<unknown> =
        operation === "read"
          ? await client.getProfile()
          : operation === "update"
            ? await client.updateProfile({ expectedRevision: 3, bio: null })
            : operation === "caller"
              ? await client.me()
              : await client.logout();
      expect(result).toEqual({ ok: false, reason: "unexpected" });
    },
  );

  it("accepts a no-store directive among other cache directives", async () => {
    fetcher.mockResolvedValueOnce(
      jsonResponse(200, 1001, { profile: savedProfile }, {}, { "Cache-Control": "private, NO-STORE" }),
    );
    await expect(client.getProfile()).resolves.toEqual({ ok: true, data: { profile: savedProfile } });
  });

  it.each([
    { status: 200, code: 1002, data: { profile: savedProfile } },
    { status: 202, code: 1001, data: { profile: savedProfile } },
    { status: 200, code: 1001, data: null },
    { status: 200, code: 1001, data: { user: pendingUser } },
  ])("rejects mismatched profile envelopes %#", async ({ status, code, data }) => {
    fetcher.mockResolvedValueOnce(jsonResponse(status, code, data));
    await expect(client.getProfile()).resolves.toEqual({ ok: false, reason: "unexpected" });
  });

  it("does not replay uncertain writes or expose transport details", async () => {
    fetcher.mockRejectedValueOnce(new Error("private dependency details"));
    await expect(client.updateProfile({ expectedRevision: 3, bio: "New" })).resolves.toEqual({
      ok: false,
      reason: "network",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
