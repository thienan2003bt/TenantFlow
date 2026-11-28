import { ConfigService } from "@nestjs/config";
import { Test, type TestingModule } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { performance } from "node:perf_hooks";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from "vitest";
import { AuthController } from "../src/auth/auth.controller.js";
import { AuthService, type AuthUser } from "../src/auth/auth.service.js";
import { SessionCookieService } from "../src/auth/session-cookie.service.js";
import { SessionGuard } from "../src/auth/session.guard.js";
import type { ResolvedSession } from "../src/auth/session.service.js";
import { PersistenceUnavailableError } from "../src/errors/persistence-unavailable.error.js";
import { ApiCode } from "../src/http/api-response.js";
import { configureHttpApplication, httpApplicationOptions } from "../src/http/configure-http.js";
import { ValidationModule } from "../src/validation/validation.module.js";

const credential: string = Buffer.alloc(32, 7).toString("base64url");
const cookie: string = `tenantflow_session_dev=${credential}`;
const user: AuthUser = {
  id: "caller-id",
  email: "caller@example.com",
  status: "pending_verification",
  emailVerified: false,
};

function resolution(): ResolvedSession {
  return {
    caller: { sessionId: "private-session-id", user },
    cookie: { credential, expiresInMs: 1_800_000, clockSampleStartedAt: performance.now() },
  };
}

describe("Current caller HTTP contract (persistence stubbed)", () => {
  let app: NestExpressApplication;
  let resolveSession: Mock<AuthService["resolveSession"]>;

  beforeEach(async () => {
    resolveSession = vi.fn<AuthService["resolveSession"]>().mockImplementation(async () => resolution());
    const module: TestingModule = await Test.createTestingModule({
      imports: [ValidationModule],
      controllers: [AuthController],
      providers: [
        SessionCookieService,
        SessionGuard,
        { provide: ConfigService, useValue: new ConfigService({ NODE_ENV: "test" }) },
        { provide: AuthService, useValue: { resolveSession } },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>(httpApplicationOptions);
    configureHttpApplication(app);
    await app.init();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await app?.close();
  });

  it.each([
    undefined,
    "tenantflow_session_dev=invalid",
    `${cookie}; ${cookie}`,
    `tenantflow_session_dev=${"A".repeat(42)}B`,
  ])("returns authentication-required and clears invalid cookie %s before resolution", async (header) => {
    const pending: request.Test = request(app.getHttpServer()).get("/auth/me");
    if (header !== undefined) {
      pending.set("Cookie", header);
    }
    const response: request.Response = await pending.expect(401).expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: ApiCode.AUTH_REQUIRED, message: "Authentication required.", data: null });
    expect(resolveSession).not.toHaveBeenCalled();
    const attributes: string[] = response.headers["set-cookie"][0].split("; ");
    expect(attributes).toEqual(
      expect.arrayContaining(["tenantflow_session_dev=", "Max-Age=0", "Path=/", "HttpOnly", "SameSite=Lax"]),
    );
  });

  it("returns current caller data and refreshes the same credential without exposing internal session data", async () => {
    const response: request.Response = await request(app.getHttpServer())
      .get("/auth/me")
      .set("Cookie", cookie)
      .expect(200)
      .expect("Cache-Control", "no-store");
    expect(resolveSession).toHaveBeenCalledExactlyOnceWith(credential);
    expect(response.body).toEqual({ code: ApiCode.OK, message: "OK", data: { user } });
    expect(response.text).not.toContain(credential);
    expect(response.text).not.toContain("private-session-id");
    const attributes: string[] = response.headers["set-cookie"][0].split("; ");
    expect(attributes).toEqual(expect.arrayContaining([cookie, "Path=/", "HttpOnly", "SameSite=Lax"]));
    const maxAge: number = Number(attributes.find((attribute) => attribute.startsWith("Max-Age="))?.slice(8));
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThan(1800);
  });

  it("clears a canonical cookie when resolution denies it", async () => {
    resolveSession.mockResolvedValueOnce(null);
    const response: request.Response = await request(app.getHttpServer())
      .get("/auth/me")
      .set("Cookie", cookie)
      .expect(401);
    expect(response.body.code).toBe(ApiCode.AUTH_REQUIRED);
    expect(response.headers["set-cookie"]?.[0]).toContain("Max-Age=0");
  });

  it.each(["unavailable", "unexpected"])("preserves the cookie and sanitizes %s resolution errors", async (kind) => {
    const cause: Error = new Error("sensitive database details");
    resolveSession.mockRejectedValueOnce(
      kind === "unavailable" ? new PersistenceUnavailableError(undefined, cause) : cause,
    );
    const response: request.Response = await request(app.getHttpServer())
      .get("/auth/me")
      .set("Cookie", cookie)
      .expect(kind === "unavailable" ? 503 : 500);
    expect(response.body).toEqual({
      code: kind === "unavailable" ? ApiCode.SERVICE_UNAVAILABLE : ApiCode.INTERNAL_ERROR,
      message: kind === "unavailable" ? "Service temporarily unavailable." : "An unexpected error occurred.",
      data: null,
    });
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(response.text).not.toContain("sensitive");
  });

  it("writes no refreshed cookie until resolution has committed", async () => {
    let announce!: () => void;
    let finish!: (result: ResolvedSession) => void;
    const entered: Promise<void> = new Promise<void>((resolve) => {
      announce = resolve;
    });
    const continuation: Promise<ResolvedSession> = new Promise<ResolvedSession>((resolve) => {
      finish = resolve;
    });
    resolveSession.mockImplementationOnce(() => {
      announce();
      return continuation;
    });
    const write: MockInstance = vi.spyOn(app.get(SessionCookieService), "write");
    const response: Promise<request.Response> = request(app.getHttpServer())
      .get("/auth/me")
      .set("Cookie", cookie)
      .then((result) => result);
    await entered;
    try {
      expect(write).not.toHaveBeenCalled();
    } finally {
      finish(resolution());
    }
    expect((await response).status).toBe(200);
    expect(write).toHaveBeenCalledTimes(1);
  });
});
