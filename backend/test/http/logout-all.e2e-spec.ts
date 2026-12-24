import { UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import { performance } from "node:perf_hooks";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from "vitest";
import { Environment } from "@enums/environment.enum.ts";
import { AuthModule } from "../../src/auth/auth.module.js";
import { AuthService } from "../../src/auth/auth.service.js";
import { EmailVerificationService } from "../../src/auth/email-verification.service.js";
import { PasswordResetService } from "../../src/auth/password-reset.service.js";
import { PasswordChangeService } from "../../src/auth/password-change-service.js";
import { SessionCookieService } from "../../src/auth/session-cookie.service.js";
import type { ResolvedSession } from "../../src/auth/session.service.js";
import { PersistenceUnavailableError } from "../../src/errors/persistence-unavailable.error.js";
import { configureHttpApplication, httpApplicationOptions } from "../../src/http/configure-http.js";
import { configureOpenApi } from "../../src/http/configure-openapi.js";
import { ValidationModule } from "../../src/validation/validation.module.js";

const path: string = "/auth/logout-all";
const credential: string = Buffer.alloc(32, 7).toString("base64url");
const cookie: string = "tenantflow_session_dev=" + credential;
function resolution(): ResolvedSession {
  return {
    caller: {
      sessionId: "private-session",
      user: { id: "caller-id", email: "stored@example.com", status: "pending_verification", emailVerified: false },
    },
    cookie: { credential, expiresInMs: 1_800_000, clockSampleStartedAt: performance.now() },
  };
}
function lastCookie(response: request.Response): string {
  const value: string | undefined = response.headers["set-cookie"]?.at(-1);
  expect(value).toBeDefined();
  return value ?? "";
}

describe("Sign out everywhere HTTP through AuthModule (workflow doubled)", () => {
  let app: NestExpressApplication;
  let logoutAll: Mock<AuthService["logoutAll"]>;
  let resolveSession: Mock<AuthService["resolveSession"]>;
  beforeEach(async () => {
    logoutAll = vi.fn<AuthService["logoutAll"]>().mockResolvedValue(undefined);
    resolveSession = vi.fn<AuthService["resolveSession"]>().mockImplementation(async () => resolution());
    const module: TestingModule = await Test.createTestingModule({ imports: [AuthModule, ValidationModule] })
      .overrideProvider(AuthService)
      .useValue({ logoutAll, resolveSession, logout: vi.fn().mockResolvedValue(undefined) })
      .overrideProvider(PasswordChangeService)
      .useValue({})
      .overrideProvider(PasswordResetService)
      .useValue({})
      .overrideProvider(EmailVerificationService)
      .useValue({})
      .overrideProvider(ConfigService)
      .useValue(new ConfigService({ NODE_ENV: "test" }))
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

  it.each(["omitted", "json"])("accepts %s empty input and expires the cookie after success", async (body) => {
    const pending: request.Test = request(app.getHttpServer()).post(path).set("Cookie", cookie);
    if (body === "json") {
      pending.send({});
    }
    const response: request.Response = await pending.expect(204).expect("Cache-Control", "no-store");
    expect(response.text).toBe("");
    expect(lastCookie(response).split("; ")).toEqual(
      expect.arrayContaining(["tenantflow_session_dev=", "Max-Age=0", "Path=/", "HttpOnly", "SameSite=Lax"]),
    );
    expect(logoutAll).toHaveBeenCalledExactlyOnceWith(resolution().caller);
  });
  it("waits for committed revocation before clearing the cookie", async () => {
    let enter!: () => void;
    let finish!: () => void;
    const entered: Promise<void> = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const completed: Promise<void> = new Promise<void>((resolve) => {
      finish = resolve;
    });
    logoutAll.mockImplementationOnce(async () => {
      enter();
      await completed;
    });
    const clear: MockInstance = vi.spyOn(app.get(SessionCookieService), "clear");
    const response: Promise<request.Response> = request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .send({})
      .then((result) => result);
    try {
      await entered;
      expect(clear).not.toHaveBeenCalled();
    } finally {
      finish();
      await response;
    }
    expect((await response).status).toBe(204);
    expect(clear).toHaveBeenCalledTimes(1);
  });
  it.each([undefined, "tenantflow_session_dev=bad", cookie + "; " + cookie])(
    "denies missing or malformed authentication %#",
    async (header) => {
      const pending: request.Test = request(app.getHttpServer()).post(path).send({});
      if (header !== undefined) {
        pending.set("Cookie", header);
      }
      const response: request.Response = await pending.expect(401);
      expect(response.body).toEqual({ code: 2003, message: "Authentication required.", data: null });
      expect(lastCookie(response)).toContain("Max-Age=0");
      expect(resolveSession).not.toHaveBeenCalled();
      expect(logoutAll).not.toHaveBeenCalled();
    },
  );
  it("denies an expired/revoked session before account-wide revocation", async () => {
    resolveSession.mockResolvedValueOnce(null);
    await request(app.getHttpServer()).post(path).set("Cookie", cookie).send({}).expect(401);
    expect(logoutAll).not.toHaveBeenCalled();
  });
  it.each([
    '{"userId":"forged"}',
    '{"sessionId":"forged"}',
    '{"email":"override@example.com"}',
    '{"password":"private"}',
    '{"constructor":"reserved"}',
    "[]",
    "null",
  ])("rejects nonempty/nonobject JSON %#", async (body) => {
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .type("json")
      .send(body)
      .expect(400);
    expect(response.body).toEqual({ code: 2001, message: "Invalid sign-out-everywhere request.", data: null });
    expect(resolveSession).not.toHaveBeenCalled();
    expect(logoutAll).not.toHaveBeenCalled();
  });
  it.each([
    { error: new UnauthorizedException("private session detail"), status: 401, code: 2003 },
    { error: new PersistenceUnavailableError("private connection detail"), status: 503, code: 3002 },
    { error: new Error("private SQL detail"), status: 500, code: 3001 },
  ])("maps safe $status and clears only invalid authentication", async ({ error, status, code }) => {
    logoutAll.mockRejectedValueOnce(error);
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .send({})
      .expect(status)
      .expect("Cache-Control", "no-store");
    expect(response.body).toMatchObject({ code, data: null });
    expect(response.text).not.toContain("private");
    expect(lastCookie(response).includes("Max-Age=0")).toBe(status === 401);
  });
  it("uses an independent admitted-attempt bucket", async () => {
    for (let attempt: number = 0; attempt < 10; attempt += 1) {
      await request(app.getHttpServer()).post(path).set("Cookie", cookie).send({}).expect(204);
    }
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .send({})
      .expect(429);
    expect(response.body.code).toBe(2008);
    expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
    expect(logoutAll).toHaveBeenCalledTimes(10);
    await request(app.getHttpServer()).post("/auth/logout").set("Cookie", cookie).send({}).expect(204);
  });
  it("rejects cross-site, unsupported and oversized input before auth work", async () => {
    await request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .set("Sec-Fetch-Site", "cross-site")
      .send({})
      .expect(403);
    await request(app.getHttpServer()).post(path).set("Cookie", cookie).type("text").send("bad").expect(415);
    await request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .send({ padding: "x".repeat(20_000) })
      .expect(413);
    expect(resolveSession).not.toHaveBeenCalled();
    expect(logoutAll).not.toHaveBeenCalled();
  });
  it("documents cookie authentication, optional strict empty input and empty success", async () => {
    const response: request.Response = await request(app.getHttpServer()).get("/docs-json").expect(200);
    const operation: request.Response["body"] = response.body.paths[path].post;
    expect(operation.security).toContainEqual({ session: [] });
    expect(operation.requestBody).toMatchObject({
      required: false,
      content: { "application/json": { schema: { type: "object", additionalProperties: false, maxProperties: 0 } } },
    });
    expect(operation.responses["204"].headers["Set-Cookie"]).toBeDefined();
    expect(operation.responses["204"].content).toBeUndefined();
    expect(operation.responses["401"].content["application/json"].example.code).toBe(2003);
  });
});
