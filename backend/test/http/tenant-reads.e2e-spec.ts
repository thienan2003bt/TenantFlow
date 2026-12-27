import { Environment } from "@enums/environment.enum.ts";
import { UserStatus } from "@enums/user-status.enum.ts";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import { getDataSourceToken } from "@nestjs/typeorm";
import type { OpenAPIObject } from "@nestjs/swagger";
import { performance } from "node:perf_hooks";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { AppModule } from "../../src/app.module.js";
import { AuthService } from "../../src/auth/auth.service.js";
import type { ResolvedSession } from "../../src/auth/session.service.js";
import { configureHttpApplication, httpApplicationOptions } from "../../src/http/configure-http.js";
import { configureOpenApi } from "../../src/http/configure-openapi.js";
import { createTenantReadHarness, readTenantId } from "../support/tenant-reads.js";
import { tenantNow } from "../support/tenant-creation.js";

const credential: string = Buffer.alloc(32, 12).toString("base64url");
const cookie: string = "tenantflow_session_dev=" + credential;
const detail: string = "/tenants/" + readTenantId;

describe("Tenant read routes through AppModule with SQL/resolution doubles", () => {
  let app: NestExpressApplication;
  let h: ReturnType<typeof createTenantReadHarness>;
  let resolveSession: Mock<AuthService["resolveSession"]>;
  beforeEach(async () => {
    h = createTenantReadHarness();
    resolveSession = vi.fn<AuthService["resolveSession"]>().mockImplementation(async (): Promise<ResolvedSession> => ({
      caller: h.actor,
      cookie: { credential, expiresInMs: 1_800_000, clockSampleStartedAt: performance.now() },
    }));
    const module: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(getDataSourceToken())
      .useValue(h.dataSource)
      .overrideProvider(AuthService)
      .useValue({ resolveSession })
      .compile();
    app = module.createNestApplication<NestExpressApplication>(httpApplicationOptions);
    configureHttpApplication(app);
    configureOpenApi(app, Environment.DEVELOPMENT);
    await app.init();
  });
  afterEach(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });
  function get(url: string = "/tenants"): request.Test {
    return request(app.getHttpServer()).get(url).set("Cookie", cookie);
  }

  it("returns only the public list projection and a terminal cursor", async () => {
    const response: request.Response = await get().expect(200).expect("Cache-Control", "no-store");
    expect(response.body).toEqual({
      code: 1001,
      message: "OK",
      data: {
        items: [
          {
            tenant: {
              id: readTenantId,
              name: "Studio",
              status: "active",
              createdAt: tenantNow.toISOString(),
              updatedAt: tenantNow.toISOString(),
            },
            membership: { id: h.membership.id, status: "active", isOwner: true, joinedAt: tenantNow.toISOString() },
          },
        ],
        nextCursor: null,
      },
    });
    expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
    expect(h.insert).not.toHaveBeenCalled();
  });
  it("returns an accessible detail through the real route and guard", async () => {
    const response: request.Response = await get(detail).expect(200).expect("Cache-Control", "no-store");
    expect(response.body).toEqual({
      code: 1001,
      message: "OK",
      data: {
        tenant: {
          id: readTenantId,
          name: "Studio",
          status: "active",
          createdAt: tenantNow.toISOString(),
          updatedAt: tenantNow.toISOString(),
        },
        membership: { id: h.membership.id, status: "active", isOwner: true, joinedAt: tenantNow.toISOString() },
      },
    });
    expect(h.members).toHaveBeenCalledTimes(1);
    expect(h.insert).not.toHaveBeenCalled();
  });
  it("returns a successful empty list rather than a not-found response", async () => {
    h.builder.getRawMany.mockResolvedValue([]);
    const response: request.Response = await get().expect(200);
    expect(response.body.data).toEqual({ items: [], nextCursor: null });
  });
  it.each(["/tenants", detail, "/tenants/not-uuid"])("maps unauthenticated %s to 401/code 2003", async (url) => {
    const response: request.Response = await request(app.getHttpServer())
      .get(url)
      .expect(401)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: 2003, message: "Authentication required.", data: null });
    expect(response.headers["set-cookie"].at(-1)).toContain("Max-Age=0");
    expect(h.transaction).not.toHaveBeenCalled();
  });
  it.each(["/tenants", detail])("preserves valid pending authentication on %s", async (url) => {
    h.user.status = UserStatus.PENDING_VERIFICATION;
    h.user.emailVerifiedAt = null;
    const response: request.Response = await get(url).expect(403).expect("Cache-Control", "no-store");
    expect(response.body.code).toBe(2010);
    expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
  });
  it.each(["tenant", "membership"])("gives the same safe 404 for unavailable %s", async (stage) => {
    if (stage === "tenant") {
      h.builder.getOne.mockResolvedValue(null);
    } else {
      h.members.mockResolvedValue(null);
    }
    const response: request.Response = await get(detail).expect(404).expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: 2005, message: "Resource not found.", data: null });
    expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
  });
  it.each([
    "limit=0",
    "limit=51",
    "limit=01",
    "limit=1&limit=2",
    "after=id",
    "after=id&after=other",
    "unknown=value",
    "constructor=value",
    "__proto__=value",
    "prototype=value",
    "toString=value",
  ])("rejects malformed/unsupported query %s before persistence", async (query) => {
    const response: request.Response = await get("/tenants?" + query)
      .expect(400)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: 2001, message: "Invalid tenant input.", data: null });
    expect(h.transaction).not.toHaveBeenCalled();
  });
  it("normalizes cursor input and enforces a maximum bounded fetch", async () => {
    const id: string = "abcdefab-1234-4567-89ab-123456abcdef";
    await get("/tenants?limit=50&after=" + id.toUpperCase()).expect(200);
    expect(h.builder.limit).toHaveBeenCalledWith(51);
    expect(h.builder.andWhere).toHaveBeenCalledWith("tenant.id > :after", { after: id });
  });
  it("rejects malformed detail IDs before persistence and leaves deeper paths unmapped", async () => {
    const response: request.Response = await get("/tenants/not-uuid").expect(400);
    expect(response.body.code).toBe(2001);
    await get(detail + "/extra").expect(404);
    expect(h.transaction).not.toHaveBeenCalled();
  });
  it.each(["/tenants", detail])("authorizes HEAD %s and emits no body", async (url) => {
    const response: request.Response = await request(app.getHttpServer())
      .head(url)
      .set("Cookie", cookie)
      .expect(200)
      .expect("Cache-Control", "no-store");
    expect(response.text ?? "").toBe("");
    expect(resolveSession).toHaveBeenCalledTimes(1);
  });
  it("clears proof after a final deadline recheck fails", async () => {
    h.clock.mockResolvedValueOnce([{ now: tenantNow }]).mockResolvedValueOnce([{ now: h.session.idleExpiresAt }]);
    const response: request.Response = await get(detail).expect(401);
    expect(response.body.code).toBe(2003);
    expect(response.headers["set-cookie"].at(-1)).toContain("Max-Age=0");
  });
  it.each([
    { code: "ECONNRESET", status: 503, apiCode: 3002 },
    { code: "unexpected", status: 500, apiCode: 3001 },
  ])("returns safe $status for read failure", async ({ code, status, apiCode }) => {
    h.builder.getRawMany.mockRejectedValueOnce(Object.assign(new Error("private dependency detail"), { code }));
    const response: request.Response = await get().expect(status).expect("Cache-Control", "no-store");
    expect(response.body).toMatchObject({ code: apiCode, data: null });
    expect(JSON.stringify(response.body)).not.toContain("private dependency detail");
    expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
  });
  it("shares one detail quota across IDs/HEAD while keeping the list quota independent", async () => {
    await request(app.getHttpServer()).head(detail).set("Cookie", cookie).expect(200);
    for (let attempt: number = 1; attempt < 30; attempt += 1) {
      await get("/tenants/invalid-" + attempt).expect(400);
    }
    const response: request.Response = await get(detail)
      .set("Origin", "http://localhost:3000")
      .expect(429)
      .expect("Access-Control-Expose-Headers", "Retry-After");
    expect(response.body).toEqual({
      code: 2008,
      message: "Too many organization reads.",
      data: null,
      meta: { retryAfterSeconds: Number(response.headers["retry-after"]) },
    });
    expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
    await get().expect(200);
  });
  it("documents GET query/path inputs, 404 and shared 403 outcomes without a request body", async () => {
    const response: request.Response = await request(app.getHttpServer()).get("/docs-json").expect(200);
    const doc: OpenAPIObject = response.body;
    expect(doc.paths["/tenants"].get?.requestBody).toBeUndefined();
    expect(doc.paths["/tenants"].get?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "limit",
          in: "query",
          schema: { type: "integer", minimum: 1, maximum: 50, default: 20 },
        }),
      ]),
    );
    expect(doc.paths["/tenants/{tenantId}"]?.get?.responses["404"]).toBeDefined();
    expect(doc.paths["/tenants/{tenantId}"]?.get?.requestBody).toBeUndefined();
    expect(doc.paths["/tenants/{tenantId}"]?.get?.responses["403"]).toMatchObject({
      content: {
        "application/json": {
          examples: { accessDenied: { value: { code: 2010 } }, csrfRejected: { value: { code: 2004 } } },
        },
      },
    });
    expect(doc.paths["/tenants"].post?.responses["201"]).toBeDefined();
  });
});
