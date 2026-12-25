import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import { performance } from "node:perf_hooks";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from "vitest";
import { AuthModule } from "../../src/auth/auth.module.js";
import { AuthService } from "../../src/auth/auth.service.js";
import { EmailVerificationService } from "../../src/auth/email-verification.service.js";
import { PasswordChangeService } from "../../src/auth/password-change-service.js";
import { PasswordResetService } from "../../src/auth/password-reset.service.js";
import { SessionCookieService } from "../../src/auth/session-cookie.service.js";
import type { ResolvedSession } from "../../src/auth/session.service.js";
import { PersistenceUnavailableError } from "../../src/errors/persistence-unavailable.error.js";
import { ApiCode } from "../../src/http/api-response.js";
import { configureHttpApplication, httpApplicationOptions } from "../../src/http/configure-http.js";
import { configureOpenApi } from "../../src/http/configure-openapi.js";
import type { OperationObject } from "@nestjs/swagger";
import { Environment } from "@enums/environment.enum.ts";
import { ValidationModule } from "../../src/validation/validation.module.js";

const path: string = "/auth/password/change";
const credential: string = Buffer.alloc(32, 7).toString("base64url");
const cookie: string = "tenantflow_session_dev=" + credential;
const input: { currentPassword: string; newPassword: string } = {
  currentPassword: "  Allowed-Current-7391!  ",
  newPassword: "  Allowed-Change-8426!  ",
};
function lastCookie(response: request.Response): string {
  const value: string | undefined = response.headers["set-cookie"]?.at(-1);
  expect(value).toBeDefined();
  return value ?? "";
}

function resolution(): ResolvedSession {
  return {
    caller: {
      sessionId: "private-session",
      user: { id: "caller-id", email: "caller@example.com", status: "pending_verification", emailVerified: false },
    },
    cookie: { credential, expiresInMs: 1_800_000, clockSampleStartedAt: performance.now() },
  };
}

describe("Password change HTTP contract through AuthModule (workflow doubled)", () => {
  let app: NestExpressApplication;
  let change: Mock<PasswordChangeService["change"]>;
  let resolveSession: Mock<AuthService["resolveSession"]>;

  beforeEach(async () => {
    change = vi.fn<PasswordChangeService["change"]>().mockResolvedValue(undefined);
    resolveSession = vi.fn<AuthService["resolveSession"]>().mockImplementation(async () => resolution());
    const module: TestingModule = await Test.createTestingModule({ imports: [AuthModule, ValidationModule] })
      .overrideProvider(AuthService)
      .useValue({ resolveSession })
      .overrideProvider(PasswordChangeService)
      .useValue({ change })
      .overrideProvider(PasswordResetService)
      .useValue({ confirm: vi.fn().mockResolvedValue(undefined) })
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

  it("passes only the resolved caller and exact passwords, then clears its refreshed cookie", async () => {
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .send(input)
      .expect(200)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: ApiCode.OK, message: "Password changed. Sign in to continue.", data: null });
    expect(change).toHaveBeenCalledExactlyOnceWith(resolution().caller, input);
    expect(lastCookie(response).split("; ")).toEqual(
      expect.arrayContaining(["tenantflow_session_dev=", "Max-Age=0", "Path=/", "HttpOnly", "SameSite=Lax"]),
    );
    expect(response.text).not.toContain(credential);
    expect(response.text).not.toContain(input.currentPassword);
    expect(response.text).not.toContain(input.newPassword);
    expect(response.text).not.toContain("private-session");
  });

  it("waits for committed completion before clearing the cookie", async () => {
    let enter!: () => void;
    let finish!: () => void;
    const entered: Promise<void> = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const pending: Promise<void> = new Promise<void>((resolve) => {
      finish = resolve;
    });
    change.mockImplementationOnce(async () => {
      enter();
      await pending;
    });
    const clear: MockInstance<SessionCookieService["clear"]> = vi.spyOn(app.get(SessionCookieService), "clear");
    const response: Promise<request.Response> = request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .send(input)
      .then((result) => result);
    try {
      await entered;
      expect(clear).not.toHaveBeenCalled();
    } finally {
      finish();
      await response;
    }
    expect((await response).status).toBe(200);
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, "tenantflow_session_dev=invalid", cookie + "; " + cookie])(
    "denies malformed or missing authentication %#",
    async (header) => {
      const pending: request.Test = request(app.getHttpServer()).post(path).send(input);
      if (header !== undefined) {
        pending.set("Cookie", header);
      }
      const response: request.Response = await pending.expect(401);
      expect(response.body).toEqual({ code: ApiCode.AUTH_REQUIRED, message: "Authentication required.", data: null });
      expect(lastCookie(response)).toContain("Max-Age=0");
      expect(resolveSession).not.toHaveBeenCalled();
      expect(change).not.toHaveBeenCalled();
    },
  );

  it("denies a well-formed expired or revoked session before the workflow", async () => {
    resolveSession.mockResolvedValue(null);
    await request(app.getHttpServer()).post(path).set("Cookie", cookie).send(input).expect(401);
    expect(change).not.toHaveBeenCalled();
  });

  it.each(
    [
      {},
      { currentPassword: input.currentPassword },
      { newPassword: input.newPassword },
      { ...input, currentPassword: null },
      { ...input, newPassword: 123 },
      { ...input, newPassword: "weak" },
      { ...input, newPassword: "A1!a".repeat(33) },
      { ...input, currentPassword: "Allowed-Current-7391!\ud800" },
      { ...input, newPassword: "Allowed-Change-8426!\ud800" },
      { ...input, userId: "forged" },
      { ...input, sessionId: "forged" },
      { ...input, email: "override@example.com" },
      { ...input, repeatedPassword: input.newPassword },
      { ...input, constructor: "reserved" },
      [input],
    ].map((body) => ({ body })),
  )("rejects invalid or extra fields before the workflow %#", async ({ body }) => {
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .send(body)
      .expect(400);
    expect(response.body).toEqual({
      code: ApiCode.INVALID_INPUT,
      message: "Invalid password change input or current password.",
      data: null,
    });
    expect(change).not.toHaveBeenCalled();
    expect(lastCookie(response)).not.toContain("Max-Age=0");
  });

  it.each([
    { error: new BadRequestException("private current password detail"), status: 400, code: ApiCode.INVALID_INPUT },
    { error: new UnauthorizedException("private revocation detail"), status: 401, code: ApiCode.AUTH_REQUIRED },
    {
      error: new PersistenceUnavailableError("private database detail"),
      status: 503,
      code: ApiCode.SERVICE_UNAVAILABLE,
    },
    { error: new Error("private SQL detail"), status: 500, code: ApiCode.INTERNAL_ERROR },
  ])("maps service failure to safe $status with correct cookie handling", async ({ error, status, code }) => {
    change.mockRejectedValue(error);
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .send(input)
      .expect(status)
      .expect("Cache-Control", "no-store");
    expect(response.body).toMatchObject({ code, data: null });
    expect(response.text).not.toContain("private");
    expect(lastCookie(response).includes("Max-Age=0")).toBe(status === 401);
  });

  it("counts DTO-invalid attempts and keeps the reset bucket independent", async () => {
    for (let attempt: number = 0; attempt < 10; attempt += 1) {
      await request(app.getHttpServer()).post(path).set("Cookie", cookie).send({}).expect(400);
    }
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .send(input)
      .expect(429);
    expect(response.body.code).toBe(ApiCode.RATE_LIMITED);
    expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
    expect(change).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .post("/auth/password-reset/confirm")
      .send({ token: Buffer.alloc(32, 8).toString("base64url"), password: input.newPassword })
      .expect(200);
  });

  it("rejects cross-site admission before authentication or password work", async () => {
    await request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .set("Sec-Fetch-Site", "cross-site")
      .send(input)
      .expect(403);
    expect(resolveSession).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
  });

  it("rejects unsupported media and oversized JSON before password work", async () => {
    await request(app.getHttpServer()).post(path).set("Cookie", cookie).type("text").send("private input").expect(415);
    await request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .send({ ...input, padding: "x".repeat(20_000) })
      .expect(413);
    expect(change).not.toHaveBeenCalled();
  });

  it("documents strict input, cookie authentication and safe response schemas", async () => {
    const response: request.Response = await request(app.getHttpServer()).get("/docs-json").expect(200);
    const operation: OperationObject = response.body.paths[path].post;
    expect(operation.security).toContainEqual({ session: [] });
    expect(operation.responses?.["200"]).toHaveProperty("headers.Set-Cookie");
    expect(operation.responses?.["401"]).toMatchObject({
      content: { "application/json": { example: { code: ApiCode.AUTH_REQUIRED } } },
    });
    expect(response.body.components.schemas.ChangePasswordDto).toMatchObject({
      additionalProperties: false,
      required: ["currentPassword", "newPassword"],
    });
    expect(Object.keys(response.body.components.schemas.ChangePasswordDto.properties)).toEqual([
      "currentPassword",
      "newPassword",
    ]);
  });
});
