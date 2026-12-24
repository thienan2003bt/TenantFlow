import { beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from "vitest";
import { subject } from "./support/subject";
import type { AuthClient, ClientModule, Credentials, Outcome } from "./support/contracts";
import { apiOrigin, jsonResponse, pendingUser, token } from "./support/responses";

const credentials: Credentials = {
  email: "Caller@Example.com",
  password: "  Allowed-Reg-7391!  ",
};
describe("Browser client for the existing Nest auth contract", () => {
  let subjectModule: ClientModule;
  let client: AuthClient;
  let fetcher: Mock<typeof fetch>;
  beforeEach(async () => {
    subjectModule = await subject<ClientModule>("lib/auth/auth-client.ts");
    fetcher = vi.fn<typeof fetch>();
    client = subjectModule.createAuthClient(apiOrigin, fetcher);
  });

  it.each(["\n", "\r", "\r\n", "\u2028", "\u2029"])(
    "rejects newline-suffixed verification proof before fetch %#",
    async (suffix) => {
      await expect(client.confirmEmail(token + suffix)).resolves.toEqual({ ok: false, reason: "invalid-link" });
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it("POSTs proof only in JSON to the fixed confirmation endpoint with safe fetch options", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    await expect(client.confirmEmail(token)).resolves.toEqual({
      ok: true,
      data: null,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, options]: Parameters<typeof fetch> = fetcher.mock.calls[0];
    expect(url).toBe(`${apiOrigin}/auth/email-verification/confirm`);
    expect(String(url)).not.toContain(token);
    expect(options).toMatchObject({
      method: "POST",
      credentials: "include",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      redirect: "error",
    });
    expect(new Headers(options?.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(options?.body))).toEqual({ token });
  });
  it("passes an AbortSignal through to fetch", async () => {
    const controller: AbortController = new AbortController();
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    await client.confirmEmail(token, controller.signal);
    expect(fetcher.mock.calls[0][1]?.signal).toBe(controller.signal);
  });
  it.each(["", "A".repeat(42), `${"A".repeat(42)}B`, "<script>"])(
    "rejects malformed proof before networking %#",
    async (value: string) => {
      await expect(client.confirmEmail(value)).resolves.toEqual({
        ok: false,
        reason: "invalid-link",
      });
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
  it("requests resend with an empty object and browser-managed cookies", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(202, 1002));
    await expect(client.requestVerification()).resolves.toEqual({
      ok: true,
      data: null,
    });
    expect(fetcher.mock.calls[0][0]).toBe(`${apiOrigin}/auth/email-verification/request`);
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      method: "POST",
      credentials: "include",
      cache: "no-store",
    });
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({});
  });
  it("registers without trimming the password or exposing a created identity", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(202, 1002));
    await expect(client.register(credentials)).resolves.toEqual({
      ok: true,
      data: null,
    });
    expect(fetcher.mock.calls[0][0]).toBe(`${apiOrigin}/auth/register`);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual(credentials);
  });
  it("logs in using the same exact password and returns only safe caller fields", async () => {
    fetcher.mockResolvedValueOnce(
      jsonResponse(200, 1001, {
        user: {
          ...pendingUser,
          passwordHash: "private hash",
          token: "private session",
        },
        credential: "private secret",
      }),
    );
    await expect(client.login(credentials)).resolves.toEqual({
      ok: true,
      data: { user: pendingUser },
    });
    expect(fetcher.mock.calls[0][0]).toBe(`${apiOrigin}/auth/login`);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual(credentials);
  });
  it("reads the caller using GET with cookies and no body", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { user: pendingUser }));
    await expect(client.me()).resolves.toEqual({
      ok: true,
      data: { user: pendingUser },
    });
    expect(fetcher.mock.calls[0][0]).toBe(`${apiOrigin}/auth/me`);
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      method: "GET",
      credentials: "include",
      cache: "no-store",
    });
    expect(fetcher.mock.calls[0][1]?.body).toBeUndefined();
  });
  it("handles logout's empty 204 without attempting JSON parsing", async () => {
    const response: Response = new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
    const parse: MockInstance<Response["json"]> = vi.spyOn(response, "json");
    fetcher.mockResolvedValueOnce(response);
    await expect(client.logout()).resolves.toEqual({ ok: true, data: null });
    expect(fetcher.mock.calls[0][0]).toBe(`${apiOrigin}/auth/logout`);
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      method: "POST",
      credentials: "include",
      cache: "no-store",
    });
    expect(parse).not.toHaveBeenCalled();
  });
  it.each([
    [400, 2001, "invalid-link"],
    [403, 2004, "forbidden"],
    [503, 3002, "unavailable"],
    [500, 3001, "unexpected"],
  ])("maps confirmation HTTP %i/code %i without exposing server messages", async (status, code, reason) => {
    fetcher.mockResolvedValueOnce(jsonResponse(Number(status), Number(code)));
    await expect(client.confirmEmail(token)).resolves.toEqual({
      ok: false,
      reason,
    });
  });
  it("maps bad login credentials separately from an absent resend session", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(401, 2002)).mockResolvedValueOnce(jsonResponse(401, 2003));
    await expect(client.login(credentials)).resolves.toEqual({
      ok: false,
      reason: "invalid-credentials",
    });
    await expect(client.requestVerification()).resolves.toEqual({
      ok: false,
      reason: "auth-required",
    });
  });
  it("maps registration validation without displaying raw server text", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(400, 2001));
    await expect(client.register(credentials)).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
  });
  it("returns readable matching retry metadata for rate limiting", async () => {
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 3 } }, { "Retry-After": "3" }),
    );
    await expect(client.confirmEmail(token)).resolves.toEqual({
      ok: false,
      reason: "rate-limited",
      retryAfterSeconds: 3,
    });
  });
  it.each([
    { header: "", retry: 3 },
    { header: "3", retry: 4 },
    { header: "0", retry: 0 },
    { header: "-1", retry: -1 },
    { header: "3.5", retry: 3.5 },
    { header: "Wed, 01 Jan 2020 00:00:00 GMT", retry: 3 },
  ])("rejects unreadable or inconsistent throttling metadata %#", async ({ header, retry }) => {
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: retry } }, { "Retry-After": header }),
    );
    await expect(client.confirmEmail(token)).resolves.toEqual({
      ok: false,
      reason: "unexpected",
    });
  });
  it.each([
    [200, 1002, null],
    [202, 1001, null],
    [200, 1001, { token }],
    [400, 1001, null],
    [200, "1001", null],
  ])("rejects mismatched statuses, codes and confirmation payloads %#", async (status, code, data) => {
    fetcher.mockResolvedValueOnce(
      new Response(JSON.stringify({ code, message: "untrusted", data }), {
        status: Number(status),
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      }),
    );
    await expect(client.confirmEmail(token)).resolves.toEqual({
      ok: false,
      reason: "unexpected",
    });
  });
  it.each([
    null,
    { user: null },
    { user: { ...pendingUser, status: "deleted" } },
    { user: { ...pendingUser, status: "active", emailVerified: false } },
    { user: { ...pendingUser, emailVerified: "false" } },
    { user: { ...pendingUser, id: undefined } },
  ])("rejects malformed/ineligible caller payloads %#", async (data) => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, data));
    await expect(client.login(credentials)).resolves.toEqual({
      ok: false,
      reason: "unexpected",
    });
  });
  it.each<Record<string, string>>([
    { "Cache-Control": "" },
    { "Cache-Control": "public, max-age=60" },
    { "Content-Type": "text/html" },
  ])("rejects unexpected cache or media contracts %#", async (headers) => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, null, {}, headers));
    await expect(client.confirmEmail(token)).resolves.toEqual({
      ok: false,
      reason: "unexpected",
    });
  });
  it("handles malformed JSON safely", async () => {
    fetcher.mockResolvedValueOnce(
      new Response("<html>private proxy failure</html>", {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      }),
    );
    await expect(client.confirmEmail(token)).resolves.toEqual({
      ok: false,
      reason: "unexpected",
    });
  });
  it("reports a network failure once without automatic retries or raw errors", async () => {
    fetcher.mockRejectedValueOnce(new Error(`private socket failure containing ${token}`));
    const result: Outcome = await client.confirmEmail(token);
    expect(result).toEqual({ ok: false, reason: "network" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([
    "relative",
    "javascript:alert(1)",
    "https://user:secret@example.com",
    "http://external.example.com",
    "https://api.example.com/path",
    "https://api.example.com?next=evil",
    "https://api.example.com#existing",
  ])("rejects an unsafe API origin before any request %#", (origin: string) => {
    expect(() => subjectModule.createAuthClient(origin, fetcher)).toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("supports a configured HTTPS API without deriving it from the current URL", async () => {
    const remote: AuthClient = subjectModule.createAuthClient("https://api.example.com", fetcher);
    fetcher.mockResolvedValueOnce(jsonResponse(202, 1002));
    await remote.requestVerification();
    expect(fetcher.mock.calls[0][0]).toBe("https://api.example.com/auth/email-verification/request");
  });
});
