import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { createTenantClient } from "../lib/tenants/tenant-client";
import type { TenantAccess, TenantClient, TenantFailureReason } from "../lib/tenants/types";
import { apiOrigin, jsonResponse, tenantAccess } from "./support/tenants";

describe("Tenant client talks only to the configured Nest API", () => {
  let fetcher: Mock<typeof fetch>;
  let client: TenantClient;
  beforeEach(() => {
    fetcher = vi.fn<typeof fetch>();
    client = createTenantClient(apiOrigin, fetcher);
  });
  it("sends canonical name only and accepts a 201 projection", async () => {
    const access: TenantAccess = tenantAccess();
    fetcher.mockResolvedValue(jsonResponse(201, 1001, access));
    const controller: AbortController = new AbortController();
    expect(await client.create("  Cedar Studio  ", controller.signal)).toEqual({ ok: true, data: access });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(apiOrigin + "/tenants", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: '{"name":"Cedar Studio"}',
    });
  });
  it("uses canonical query values and returns validated cursor pagination", async () => {
    const access: TenantAccess = tenantAccess(2);
    fetcher.mockResolvedValue(jsonResponse(200, 1001, { items: [access], nextCursor: access.tenant.id }));
    expect(await client.list({ limit: 1, after: tenantAccess().tenant.id.toUpperCase() })).toEqual({
      ok: true,
      data: { items: [access], nextCursor: access.tenant.id },
    });
    expect(fetcher.mock.calls[0][0]).toBe(`${apiOrigin}/tenants?limit=1&after=${tenantAccess().tenant.id}`);
    expect(fetcher.mock.calls[0][1]).not.toHaveProperty("body");
  });
  it("defaults to a bounded list and accepts the empty state", async () => {
    fetcher.mockResolvedValue(jsonResponse(200, 1001, { items: [], nextCursor: null }));
    expect(await client.list()).toEqual({ ok: true, data: { items: [], nextCursor: null } });
    expect(fetcher.mock.calls[0][0]).toBe(apiOrigin + "/tenants?limit=20");
  });
  it("canonicalizes the detail URL and checks its returned ID", async () => {
    const access: TenantAccess = tenantAccess();
    fetcher.mockResolvedValue(jsonResponse(200, 1001, access));
    expect(await client.get(access.tenant.id.toUpperCase())).toEqual({ ok: true, data: access });
    expect(fetcher.mock.calls[0][0]).toBe(apiOrigin + "/tenants/" + access.tenant.id);
    fetcher.mockResolvedValue(jsonResponse(200, 1001, tenantAccess(2)));
    expect(await client.get(access.tenant.id)).toEqual({ ok: false, reason: "unexpected" });
  });
  it.each([0, 51, 1.5, NaN, Infinity])("rejects invalid list limit %s without fetch", async (limit) => {
    expect(await client.list({ limit })).toEqual({ ok: false, reason: "invalid-input" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects malformed cursors, paths and names without fetch", async () => {
    expect(await client.list({ after: "../account" })).toEqual({ ok: false, reason: "invalid-input" });
    expect(await client.get("../account")).toEqual({ ok: false, reason: "invalid-input" });
    expect(await client.create(" ")).toEqual({ ok: false, reason: "invalid-input" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  const failures: [number, number, TenantFailureReason][] = [
    [400, 2001, "invalid-input"],
    [401, 2003, "auth-required"],
    [403, 2010, "verification-required"],
    [403, 2004, "forbidden"],
    [404, 2005, "not-found"],
    [503, 3002, "unavailable"],
    [500, 3001, "unexpected"],
    [403, 2003, "unexpected"],
    [200, 2005, "unexpected"],
  ];
  it.each(failures)("maps only matching status %s/code %s to %s", async (status, code, reason) => {
    fetcher.mockResolvedValue(jsonResponse(status, code));
    expect(await client.get(tenantAccess().tenant.id)).toEqual({ ok: false, reason });
  });
  it("reads a matching throttle header and metadata", async () => {
    fetcher.mockResolvedValue(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 60 } }, { "Retry-After": "60" }),
    );
    expect(await client.list()).toEqual({ ok: false, reason: "rate-limited", retryAfterSeconds: 60 });
  });
  it.each(["", "0", "-1", "1.5", "060", "3601", "9007199254740992", "Fri, 01 Jan 2027 00:00:00 GMT"])(
    "rejects unsafe cooldown %s",
    async (raw) => {
      fetcher.mockResolvedValue(
        jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: Number(raw) } }, { "Retry-After": raw }),
      );
      expect(await client.list()).toEqual({ ok: false, reason: "unexpected" });
    },
  );
  it("rejects absent or mismatched retry metadata", async () => {
    fetcher
      .mockResolvedValueOnce(jsonResponse(429, 2008, null, {}, { "Retry-After": "60" }))
      .mockResolvedValueOnce(
        jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 30 } }, { "Retry-After": "60" }),
      );
    expect(await client.list()).toEqual({ ok: false, reason: "unexpected" });
    expect(await client.list()).toEqual({ ok: false, reason: "unexpected" });
  });
  it.each([
    null,
    {},
    { tenant: tenantAccess().tenant },
    { ...tenantAccess(), ownerEmail: "private@example.com" },
    { ...tenantAccess(), tenant: { ...tenantAccess().tenant, ownerUserId: "private" } },
    { ...tenantAccess(), tenant: { ...tenantAccess().tenant, status: "archived" } },
    { ...tenantAccess(), tenant: { ...tenantAccess().tenant, name: " name " } },
    { ...tenantAccess(), tenant: { ...tenantAccess().tenant, createdAt: "yesterday" } },
    { ...tenantAccess(), tenant: { ...tenantAccess().tenant, updatedAt: "2025-01-01T00:00:00.000Z" } },
    { ...tenantAccess(), membership: { ...tenantAccess().membership, status: "removed" } },
    { ...tenantAccess(), membership: { ...tenantAccess().membership, isOwner: "true" } },
    { ...tenantAccess(), membership: { ...tenantAccess().membership, joinedAt: "2025-01-01T00:00:00.000Z" } },
  ])("rejects malformed/private detail projection %#", async (data) => {
    fetcher.mockResolvedValue(jsonResponse(200, 1001, data));
    expect(await client.get(tenantAccess().tenant.id)).toEqual({ ok: false, reason: "unexpected" });
  });
  it.each([
    { items: [tenantAccess()], nextCursor: "bad" },
    { items: [], nextCursor: tenantAccess().tenant.id },
    { items: [tenantAccess()], nextCursor: tenantAccess(2).tenant.id },
    { items: [tenantAccess(), tenantAccess()], nextCursor: null },
    { items: [tenantAccess(2), tenantAccess()], nextCursor: null },
    { items: [], nextCursor: null, count: 7 },
    { items: [null], nextCursor: null },
  ])("rejects malformed or non-progressing list %#", async (data) => {
    fetcher.mockResolvedValue(jsonResponse(200, 1001, data));
    expect(await client.list()).toEqual({ ok: false, reason: "unexpected" });
  });
  it("rejects overfull pages and rows before the requested cursor", async () => {
    fetcher
      .mockResolvedValueOnce(jsonResponse(200, 1001, { items: [tenantAccess(), tenantAccess(2)], nextCursor: null }))
      .mockResolvedValueOnce(jsonResponse(200, 1001, { items: [tenantAccess()], nextCursor: null }));
    expect(await client.list({ limit: 1 })).toEqual({ ok: false, reason: "unexpected" });
    expect(await client.list({ after: tenantAccess(2).tenant.id })).toEqual({ ok: false, reason: "unexpected" });
  });
  it("rejects malformed JSON, missing no-store, wrong media type and non-null error data", async () => {
    fetcher
      .mockResolvedValueOnce(
        new Response("{", { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }),
      )
      .mockResolvedValueOnce(jsonResponse(200, 1001, tenantAccess(), {}, { "Cache-Control": "private" }))
      .mockResolvedValueOnce(jsonResponse(200, 1001, tenantAccess(), {}, { "Content-Type": "text/html" }))
      .mockResolvedValueOnce(jsonResponse(401, 2003, { private: true }));
    for (let index: number = 0; index < 4; index++) {
      expect(await client.get(tenantAccess().tenant.id)).toEqual({ ok: false, reason: "unexpected" });
    }
  });
  it("treats a 200 create response as uncertain and never retries a failed fetch", async () => {
    fetcher
      .mockResolvedValueOnce(jsonResponse(200, 1001, tenantAccess()))
      .mockRejectedValueOnce(new Error("private network detail"));
    expect(await client.create("Studio")).toEqual({ ok: false, reason: "unexpected" });
    expect(await client.create("Studio")).toEqual({ ok: false, reason: "network" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("rejects a credential-stealing API origin before fetch", () => {
    expect(() => createTenantClient("http://example.com", fetcher)).toThrow();
    expect(() => createTenantClient("https://user:password@example.com", fetcher)).toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("requires creation to confirm the requested name and owner membership", async () => {
    const access: TenantAccess = tenantAccess();
    fetcher.mockResolvedValueOnce(jsonResponse(201, 1001, access));
    expect(await client.create("Different Studio")).toEqual({ ok: false, reason: "unexpected" });
    access.membership.isOwner = false;
    fetcher.mockResolvedValueOnce(jsonResponse(201, 1001, access));
    expect(await client.create("Cedar Studio")).toEqual({ ok: false, reason: "unexpected" });
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, access));
    expect(await client.get(access.tenant.id)).toEqual({ ok: true, data: access });
  });
});
