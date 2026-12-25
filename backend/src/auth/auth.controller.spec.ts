import { PasswordChangeService } from "./password-change-service.js";
import { AuthWorkDispatcherService } from "./auth-work-dispatcher.service.js";
import { PasswordResetService } from "./password-reset.service.js";
import { ConfigService } from "@nestjs/config";
import { EmailVerificationService } from "./email-verification.service.js";
import { performance } from "node:perf_hooks";
import { SessionCookieService } from "./session-cookie.service.js";
import { ApiCode } from "../http/api-response.js";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { configureHttpApplication, httpApplicationOptions } from "../http/configure-http.js";
import { Logger, UnauthorizedException, type INestApplication } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import request from "supertest";
import type { App } from "supertest/types.js";
import { QueryFailedError } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from "vitest";
import { AuthInputError } from "../errors/auth-input.error.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { AuthController } from "./auth.controller.js";
import { AuthService, type LoginResult } from "./auth.service.js";
import { RegisterDto } from "./dto/register.dto.js";
import { ValidationModule } from "../validation/validation.module.js";
import { AuthEmailConstraint } from "./dto/auth-input.constraints.js";

const input: { email: string; password: string } = {
  email: "  Alice+registration@Example.com  ",
  password: "Allowed-Reg-7391!",
};

describe("AuthController (HTTP, auth service stubbed)", () => {
  let app: INestApplication<App>;
  let register: Mock<AuthService["register"]>;
  let login: Mock<AuthService["login"]>;

  beforeEach(async () => {
    register = vi.fn<AuthService["register"]>().mockResolvedValue(undefined);
    login = vi.fn<AuthService["login"]>().mockResolvedValue({
      user: { id: "login-user-id", email: "alice@example.com", status: "pending_verification", emailVerified: false },
      session: {
        credential: "internal-cookie-secret",
        expiresInMs: 1_800_000,
        clockSampleStartedAt: performance.now(),
      },
    });
    const module: TestingModule = await Test.createTestingModule({
      imports: [ValidationModule],
      controllers: [AuthController],
      providers: [
        { provide: PasswordChangeService, useValue: { change: vi.fn().mockResolvedValue(undefined) } },
        { provide: AuthWorkDispatcherService, useValue: { enqueue: vi.fn().mockReturnValue(true) } },
        { provide: PasswordResetService, useValue: { confirm: vi.fn().mockResolvedValue(undefined) } },
        { provide: EmailVerificationService, useValue: { request: vi.fn().mockResolvedValue(undefined) } },
        SessionCookieService,
        { provide: ConfigService, useValue: { getOrThrow: () => "test" } },
        { provide: AuthService, useValue: { register, login } },
      ],
    }).compile();
    const application: NestExpressApplication =
      module.createNestApplication<NestExpressApplication>(httpApplicationOptions);
    configureHttpApplication(application);
    app = application;
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });

  it("sets an HttpOnly cookie and keeps the internal session out of the public login response", async () => {
    const response: request.Response = await request(app.getHttpServer())
      .post("/auth/login")
      .send(input)
      .expect(200)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({
      code: ApiCode.OK,
      message: "OK",
      data: {
        user: { id: "login-user-id", email: "alice@example.com", status: "pending_verification", emailVerified: false },
      },
    });
    expect(response.headers["set-cookie"]?.[0]).toMatch(
      /^tenantflow_session_dev=internal-cookie-secret;.*HttpOnly; SameSite=Lax/,
    );
    expect(response.text).not.toContain("internal-cookie-secret");
  });

  it("waits for the login service to resolve before writing a cookie", async () => {
    let announce!: () => void;
    let finish!: (result: LoginResult) => void;
    const entered: Promise<void> = new Promise<void>((resolve) => {
      announce = resolve;
    });
    const pending: Promise<LoginResult> = new Promise<LoginResult>((resolve) => {
      finish = resolve;
    });
    login.mockImplementationOnce(() => {
      announce();
      return pending;
    });
    const write: MockInstance = vi.spyOn(app.get(SessionCookieService), "write");
    const response: Promise<request.Response> = request(app.getHttpServer())
      .post("/auth/login")
      .send(input)
      .then((result) => result);
    await entered;
    expect(write).not.toHaveBeenCalled();
    finish({
      user: { id: "user-id", email: "alice@example.com", status: "active", emailVerified: true },
      session: { credential: "private-secret", expiresInMs: 1_800_000, clockSampleStartedAt: performance.now() },
    });
    expect((await response).status).toBe(200);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("keeps login and registration admission buckets independent", async () => {
    for (let attempt: number = 0; attempt < 10; attempt += 1) {
      await request(app.getHttpServer()).post("/auth/login").send(input).expect(200);
    }
    for (let attempt: number = 0; attempt < 5; attempt += 1) {
      await request(app.getHttpServer()).post("/auth/register").send(input).expect(202);
    }
    const registration: request.Response = await request(app.getHttpServer())
      .post("/auth/register")
      .send(input)
      .expect(429);
    const loginResponse: request.Response = await request(app.getHttpServer())
      .post("/auth/login")
      .send(input)
      .expect(429);
    expect(registration.body.message).toBe("Too many registration attempts.");
    expect(loginResponse.body.message).toBe("Too many login attempts.");
  });

  it("returns a sanitized 503 when the login service reports a persistence-boundary failure", async () => {
    const failure: PersistenceUnavailableError = new PersistenceUnavailableError(
      "sensitive lookup details",
      new Error("sensitive cause"),
    );
    login.mockRejectedValueOnce(failure);
    const response: request.Response = await request(app.getHttpServer()).post("/auth/login").send(input).expect(503);
    expect(response.body).toEqual({
      code: ApiCode.SERVICE_UNAVAILABLE,
      message: "Service temporarily unavailable.",
      data: null,
    });
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(response.text).not.toContain("sensitive");
  });

  it("returns a safe 401 for an invalid-credentials rejection instead of turning it into a 500", async () => {
    login.mockRejectedValueOnce(new UnauthorizedException("sensitive-credential-details"));
    const response: request.Response = await request(app.getHttpServer())
      .post("/auth/login")
      .send(input)
      .expect(401)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({
      code: ApiCode.INVALID_CREDENTIALS,
      message: "Invalid email or password.",
      data: null,
    });
    expect(response.text).not.toContain("sensitive-credential-details");
  });

  it("returns a safe 429 with Retry-After when the existing login guard rejects an attempt", async () => {
    for (let attempt: number = 0; attempt < 10; attempt += 1) {
      await request(app.getHttpServer()).post("/auth/login").send(input).expect(200);
    }
    const response: request.Response = await request(app.getHttpServer())
      .post("/AUTH/LOGIN/")
      .send(input)
      .expect(429)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({
      code: ApiCode.RATE_LIMITED,
      message: "Too many login attempts.",
      data: null,
      meta: { retryAfterSeconds: expect.any(Number) },
    });
    expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
    expect(login).toHaveBeenCalledTimes(10);
  });

  it("counts invalid login attempts, resets at 60 seconds and reports retry metadata consistently", async () => {
    const initial: number = Date.now();
    const clock: MockInstance<typeof Date.now> = vi.spyOn(Date, "now").mockReturnValue(initial);
    for (let attempt: number = 0; attempt < 10; attempt += 1) {
      await request(app.getHttpServer()).post("/auth/login").send({}).expect(400);
    }
    clock.mockReturnValue(initial + 59_999);
    const denied: request.Response = await request(app.getHttpServer())
      .post("/auth/login")
      .send(input)
      .expect(429)
      .expect("Retry-After", "1");
    expect(denied.body).toEqual({
      code: ApiCode.RATE_LIMITED,
      message: "Too many login attempts.",
      data: null,
      meta: { retryAfterSeconds: 1 },
    });
    expect(login).not.toHaveBeenCalled();
    clock.mockReturnValue(initial + 60_000);
    const accepted: request.Response = await request(app.getHttpServer()).post("/auth/login").send(input).expect(200);
    expect(accepted.body.code).toBe(ApiCode.OK);
    expect(accepted.body).not.toHaveProperty("meta");
    expect(login).toHaveBeenCalledTimes(1);
  });

  it("returns the fixed accepted response without account details or a session cookie", async () => {
    const response: request.Response = await request(app.getHttpServer())
      .post("/auth/register")
      .send(input)
      .expect(202)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: ApiCode.ACCEPTED, message: "Registration request accepted.", data: null });
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(register).toHaveBeenCalledExactlyOnceWith(RegisterDto.fromUnknown(input));
    expect(register.mock.calls[0][0]).toBeInstanceOf(RegisterDto);
  });

  it("awaits registration before returning an accepted response", async () => {
    let finishRegistration!: () => void;
    let notifyStarted!: () => void;
    const started: Promise<void> = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    register.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishRegistration = resolve;
          notifyStarted();
        }),
    );
    let completed: boolean = false;
    const response: Promise<request.Response> = request(app.getHttpServer())
      .post("/auth/register")
      .send(input)
      .then((result: request.Response) => {
        completed = true;
        return result;
      });
    await started;
    expect(completed).toBe(false);
    finishRegistration();
    expect((await response).status).toBe(202);
  });

  it("maps blocklist rejection to a fixed 400 without echoing the error", async () => {
    register.mockRejectedValueOnce(new AuthInputError("sensitive-input-details"));
    const response: request.Response = await request(app.getHttpServer())
      .post("/auth/register")
      .send(input)
      .expect(400)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: ApiCode.INVALID_INPUT, message: "Invalid registration input.", data: null });
    expect(response.text).not.toContain("sensitive-input-details");
  });

  it.each([
    { label: "missing fields", body: {} },
    { label: "an invalid email", body: { ...input, email: "invalid" } },
    { label: "an invalid password", body: { ...input, password: "weak" } },
    { label: "a client-supplied canonical email", body: { ...input, emailCanonical: "forged@example.com" } },
    { label: "an array", body: [input] },
    ...["__proto__", "constructor", "prototype", "toString", "hasOwnProperty"].map((key) => ({
      label: `a reserved ${key} field`,
      body: { ...input, [key]: "untrusted" },
    })),
  ])("rejects $label in the pipe before invoking registration", async ({ body }) => {
    const response: request.Response = await request(app.getHttpServer())
      .post("/auth/register")
      .send(body)
      .expect(400)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: ApiCode.INVALID_INPUT, message: "Invalid registration input.", data: null });
    expect(register).not.toHaveBeenCalled();
  });

  it("sanitizes an unexpected pipe failure before the controller method executes", async () => {
    const logError: ReturnType<typeof vi.spyOn> = vi.spyOn(Logger.prototype, "error").mockImplementation(() => {});
    vi.spyOn(AuthEmailConstraint.prototype, "validate").mockImplementationOnce(() => {
      throw new Error("sensitive-pipe-details");
    });
    const response: request.Response = await request(app.getHttpServer())
      .post("/auth/register")
      .send(input)
      .expect(500)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({
      code: ApiCode.INTERNAL_ERROR,
      message: "An unexpected error occurred.",
      data: null,
    });
    expect(register).not.toHaveBeenCalled();
    expect(logError).not.toHaveBeenCalled();
  });

  it("returns a fixed 503 for the persistence marker without exposing its message or cause", async () => {
    const logError: ReturnType<typeof vi.spyOn> = vi.spyOn(Logger.prototype, "error").mockImplementation(() => {});
    const consoleError: ReturnType<typeof vi.spyOn> = vi.spyOn(console, "error").mockImplementation(() => {});
    const cause: QueryFailedError = new QueryFailedError(
      "sensitive query",
      ["sensitive-password-hash"],
      new Error("sensitive driver details"),
    );
    const failure: PersistenceUnavailableError = new PersistenceUnavailableError(
      "sensitive custom error message",
      cause,
    );
    expect(failure.getCause()).toBe(cause);
    register.mockRejectedValueOnce(failure);
    const response: request.Response = await request(app.getHttpServer())
      .post("/auth/register")
      .send(input)
      .expect(503)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({
      code: ApiCode.SERVICE_UNAVAILABLE,
      message: "Service temporarily unavailable.",
      data: null,
    });
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(logError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: "an unclassified connection-like error",
      failure: Object.assign(new Error("sensitive connection details"), { code: "ECONNREFUSED" }),
    },
    {
      label: "a spoofed persistence marker name",
      failure: Object.assign(new Error("sensitive details"), { name: "PersistenceUnavailableError" }),
    },
    {
      label: "a database error containing query parameters",
      failure: new QueryFailedError("INSERT INTO users", ["sensitive-password-hash"], new Error("database details")),
    },
    { label: "a non-Error string rejection", failure: "sensitive-rejection" },
    { label: "a non-Error object rejection", failure: { password: "sensitive-password" } },
  ])("maps $label to a safe 500 without logging the raw failure", async ({ failure }) => {
    const logError: ReturnType<typeof vi.spyOn> = vi.spyOn(Logger.prototype, "error").mockImplementation(() => {});
    const consoleError: ReturnType<typeof vi.spyOn> = vi.spyOn(console, "error").mockImplementation(() => {});
    register.mockRejectedValueOnce(failure);
    const response: request.Response = await request(app.getHttpServer())
      .post("/auth/register")
      .send(input)
      .expect(500)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({
      code: ApiCode.INTERNAL_ERROR,
      message: "An unexpected error occurred.",
      data: null,
    });
    expect(logError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });
});
