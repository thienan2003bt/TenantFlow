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
import { createTenantHarness, tenantNow } from "../support/tenant-creation.js";

const credential: string = Buffer.alloc(32, 11).toString("base64url");
const cookie: string = "tenantflow_session_dev=" + credential;

describe("POST tenants through AppModule with persistence/resolution doubles", () => {
  let app: NestExpressApplication;
  let h: ReturnType<typeof createTenantHarness>;
  let resolveSession: Mock<AuthService["resolveSession"]>;
  beforeEach(async () => {
    h = createTenantHarness();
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
  function post(body: object = { name: " Studio " }): request.Test {
    return request(app.getHttpServer()).post("/tenants").set("Cookie", cookie).send(body);
  }
  it("returns committed canonical fields with a valid cookie and no private actor data", async () => {
    const response: request.Response = await post().expect(201).expect("Cache-Control", "no-store");
    expect(response.body).toEqual({
      code: 1001,
      message: "OK",
      data: {
        tenant: {
          id: expect.any(String),
          name: "Studio",
          status: "active",
          createdAt: tenantNow.toISOString(),
          updatedAt: tenantNow.toISOString(),
        },
        membership: { id: expect.any(String), status: "active", isOwner: true, joinedAt: tenantNow.toISOString() },
      },
    });
    expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
    expect(h.insert).toHaveBeenCalledTimes(2);
  });
  it("returns 401/code 2003 for missing proof before starting creation", async () => {
    const response: request.Response = await request(app.getHttpServer())
      .post("/tenants")
      .send({ name: "Studio" })
      .expect(401)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: 2003, message: "Authentication required.", data: null });
    expect(response.headers["set-cookie"].at(-1)).toContain("Max-Age=0");
    expect(h.transaction).not.toHaveBeenCalled();
  });
  it("clears proof after the transaction detects revoked authorization", async () => {
    h.session.revokedAt = tenantNow;
    const response: request.Response = await post().expect(401);
    expect(response.body.code).toBe(2003);
    expect(response.headers["set-cookie"].at(-1)).toContain("Max-Age=0");
    expect(h.insert).not.toHaveBeenCalled();
  });
  it("distinguishes stored verification denial from CSRF without ending the session", async () => {
    h.user.status = UserStatus.PENDING_VERIFICATION;
    h.user.emailVerifiedAt = null;
    const response: request.Response = await post().expect(403).expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: 2010, message: "Verify your email before using organizations.", data: null });
    expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
    expect(h.insert).not.toHaveBeenCalled();
  });
  it.each([
    {},
    { name: "" },
    { name: 1 },
    { name: "\nStudio" },
    { name: "Studio", ownerUserId: "forged" },
    { name: "Studio", roles: ["owner"] },
  ])("rejects strict DTO input with the tenant message %#", async (body) => {
    const response: request.Response = await post(body).expect(400).expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: 2001, message: "Invalid tenant input.", data: null });
    expect(h.transaction).not.toHaveBeenCalled();
  });
  it("rejects foreign origins before authentication, admission and writes", async () => {
    const response: request.Response = await post()
      .set("Origin", "https://foreign.example")
      .expect(403)
      .expect("Cache-Control", "no-store");
    expect(response.body.code).toBe(2004);
    expect(resolveSession).not.toHaveBeenCalled();
    expect(h.insert).not.toHaveBeenCalled();
    for (let attempt: number = 0; attempt < 5; attempt += 1) {
      await post().expect(201);
    }
  });
  it("rejects unsupported media and encoding without database work", async () => {
    await request(app.getHttpServer())
      .post("/tenants")
      .set("Content-Type", "text/plain")
      .send("text")
      .expect(415)
      .expect("Cache-Control", "no-store");
    await post().set("Content-Encoding", "gzip").expect(415);
    expect(h.transaction).not.toHaveBeenCalled();
  });
  it("rejects malformed JSON and oversized bodies before authentication", async () => {
    const malformed: request.Response = await request(app.getHttpServer())
      .post("/tenants")
      .set("Content-Type", "application/json")
      .send('{"name":')
      .expect(400)
      .expect("Cache-Control", "no-store");
    expect(malformed.body.message).toBe("Invalid tenant input.");
    await post({ name: "a".repeat(17_000) })
      .expect(413)
      .expect("Cache-Control", "no-store");
    expect(resolveSession).not.toHaveBeenCalled();
  });
  it("counts five admitted auth/DTO failures in the shared creation bucket", async () => {
    await request(app.getHttpServer()).post("/tenants").send({ name: "Studio" }).expect(401);
    for (let attempt: number = 0; attempt < 4; attempt += 1) {
      await post({}).expect(400);
    }
    const response: request.Response = await post().expect(429);
    expect(response.body).toEqual({
      code: 2008,
      message: "Too many organization creation attempts.",
      data: null,
      meta: { retryAfterSeconds: Number(response.headers["retry-after"]) },
    });
    expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
    expect(h.transaction).not.toHaveBeenCalled();
  });
  it.each([
    { code: "ECONNRESET", status: 503, apiCode: 3002 },
    { code: "unexpected", status: 500, apiCode: 3001 },
  ])("returns safe $status and preserves valid authentication", async ({ code, status, apiCode }) => {
    h.transaction.mockRejectedValueOnce(Object.assign(new Error("private database detail"), { code }));
    const response: request.Response = await post().expect(status).expect("Cache-Control", "no-store");
    expect(response.body).toMatchObject({ code: apiCode, data: null });
    expect(JSON.stringify(response.body)).not.toContain("private database detail");
    expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
  });
  it("advertises credentialed POST preflight and readable retry headers", async () => {
    await request(app.getHttpServer())
      .options("/tenants")
      .set("Origin", "http://localhost:3000")
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type")
      .expect(204)
      .expect("Access-Control-Allow-Origin", "http://localhost:3000")
      .expect("Access-Control-Allow-Credentials", "true");
    await post()
      .set("Origin", "http://localhost:3000")
      .expect(201)
      .expect("Access-Control-Expose-Headers", "Retry-After");
  });
  it("documents 201, strict input, private nested projections and both 403 outcomes", async () => {
    const response: request.Response = await request(app.getHttpServer()).get("/docs-json").expect(200);
    const document: OpenAPIObject = response.body;
    expect(document.paths["/tenants"].post?.responses["201"]).toMatchObject({
      content: { "application/json": { schema: { $ref: "#/components/schemas/CreateTenantResponse" } } },
    });
    expect(document.components?.schemas?.CreateTenantDto).toMatchObject({
      additionalProperties: false,
      required: ["name"],
    });
    expect(document.components?.schemas?.TenantAccessResponse).toMatchObject({
      properties: {
        tenant: { $ref: "#/components/schemas/TenantResponse" },
        membership: { $ref: "#/components/schemas/MembershipResponse" },
      },
    });
    expect(document.paths["/tenants"].post?.responses["403"]).toMatchObject({
      content: {
        "application/json": {
          examples: {
            csrfRejected: { value: { code: 2004, data: null } },
            accessDenied: { value: { code: 2010, data: null } },
          },
        },
      },
    });
    expect(document.paths["/tenants"].get?.responses["200"]).toBeDefined();
  });
});
