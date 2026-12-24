import { PasswordChangeService } from "../../src/auth/password-change-service.js";
import { AuthWorkDispatcherService } from "../../src/auth/auth-work-dispatcher.service.js";
import { PasswordResetService } from "../../src/auth/password-reset.service.js";
import { BadRequestException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { EmailVerificationService } from "../../src/auth/email-verification.service.js";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { AuthController } from "../../src/auth/auth.controller.js";
import { AuthService } from "../../src/auth/auth.service.js";
import { EMAIL_VERIFIED_MESSAGE } from "../../src/auth/dto/auth-response.dto.js";
import { SessionCookieService } from "../../src/auth/session-cookie.service.js";
import { PersistenceUnavailableError } from "../../src/errors/persistence-unavailable.error.js";
import { ApiCode } from "../../src/http/api-response.js";
import { configureHttpApplication, httpApplicationOptions } from "../../src/http/configure-http.js";
import { ValidationModule } from "../../src/validation/validation.module.js";

const path: string = "/auth/email-verification/confirm";
const token: string = Buffer.alloc(32, 7).toString("base64url");

describe("Email confirmation HTTP contract (workflow stubbed)", () => {
  let app: NestExpressApplication;
  let verifyEmail: Mock<AuthService["verifyEmail"]>;

  beforeEach(async () => {
    verifyEmail = vi.fn<AuthService["verifyEmail"]>().mockResolvedValue(undefined);
    const module: TestingModule = await Test.createTestingModule({
      imports: [ValidationModule],
      controllers: [AuthController],
      providers: [
        { provide: PasswordChangeService, useValue: { change: vi.fn().mockResolvedValue(undefined) } },
        { provide: AuthWorkDispatcherService, useValue: { enqueue: vi.fn().mockReturnValue(true) } },
        { provide: PasswordResetService, useValue: { confirm: vi.fn().mockResolvedValue(undefined) } },
        { provide: EmailVerificationService, useValue: { request: vi.fn().mockResolvedValue(undefined) } },
        SessionCookieService,
        { provide: ConfigService, useValue: new ConfigService({ NODE_ENV: "test" }) },
        { provide: AuthService, useValue: { verifyEmail } },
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

  it("accepts the exact token without authentication and returns no account or cookie", async () => {
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .send({ token })
      .expect(200)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: ApiCode.OK, message: EMAIL_VERIFIED_MESSAGE, data: null });
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(response.text).not.toContain(token);
    expect(verifyEmail).toHaveBeenCalledExactlyOnceWith(token);
  });

  it("waits for the workflow to finish before reporting success", async () => {
    let finish!: () => void;
    let entered!: () => void;
    const reached: Promise<void> = new Promise<void>((resolve) => {
      entered = resolve;
    });
    verifyEmail.mockImplementationOnce(() => {
      entered();
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    let completed: boolean = false;
    const response: Promise<request.Response> = request(app.getHttpServer())
      .post(path)
      .send({ token })
      .then((value) => {
        completed = true;
        return value;
      });
    try {
      await reached;
      expect(completed).toBe(false);
    } finally {
      finish();
      await response;
    }
    expect((await response).status).toBe(200);
  });

  it.each(
    [
      {},
      { token: null },
      { token: 123 },
      { token: "A".repeat(42) },
      { token: "A".repeat(44) },
      { token: `${"A".repeat(42)}+` },
      { token: ` ${token}` },
      { token: `${token}\n` },
      { token, userId: "forged" },
      { token, constructor: "reserved" },
      [{ token }],
    ].map((body) => ({ body })),
  )("rejects invalid body %# before the workflow", async ({ body }) => {
    const response: request.Response = await request(app.getHttpServer()).post(path).send(body).expect(400);
    expect(response.body).toEqual({
      code: ApiCode.INVALID_INPUT,
      message: "Invalid or expired verification link.",
      data: null,
    });
    expect(verifyEmail).not.toHaveBeenCalled();
  });

  it.each([
    {
      error: new BadRequestException("private token state"),
      status: 400,
      code: ApiCode.INVALID_INPUT,
      message: "Invalid or expired verification link.",
    },
    {
      error: new PersistenceUnavailableError("private database details"),
      status: 503,
      code: ApiCode.SERVICE_UNAVAILABLE,
      message: "Service temporarily unavailable.",
    },
    {
      error: new Error("private query and token"),
      status: 500,
      code: ApiCode.INTERNAL_ERROR,
      message: "An unexpected error occurred.",
    },
  ])("returns a safe $status for a workflow failure", async ({ error, status, code, message }) => {
    verifyEmail.mockRejectedValueOnce(error);
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .send({ token })
      .expect(status)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code, message, data: null });
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(response.text).not.toContain("private");
    expect(response.text).not.toContain(token);
  });

  it("rejects foreign origins before workflow execution", async () => {
    await request(app.getHttpServer()).post(path).set("Origin", "https://foreign.example").send({ token }).expect(403);
    expect(verifyEmail).not.toHaveBeenCalled();
  });

  it("rejects unsupported media, compression, malformed JSON and oversized bodies", async () => {
    await request(app.getHttpServer()).post(path).type("text").send(token).expect(415);
    await request(app.getHttpServer()).post(path).set("Content-Encoding", "gzip").send({ token }).expect(415);
    await request(app.getHttpServer()).post(path).type("json").send('{"token":').expect(400);
    await request(app.getHttpServer())
      .post(path)
      .send({ token: "A".repeat(17_000) })
      .expect(413);
    expect(verifyEmail).not.toHaveBeenCalled();
  });

  it("counts DTO-invalid attempts by socket, exposes retry metadata, and keeps other route buckets independent", async () => {
    for (let attempt: number = 0; attempt < 10; attempt += 1) {
      await request(app.getHttpServer()).post(path).set("X-Forwarded-For", `192.0.2.${attempt}`).send({}).expect(400);
    }
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .set("Origin", "http://localhost:3000")
      .set("Sec-Fetch-Site", "cross-site")
      .send({ token })
      .expect(429)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({
      code: ApiCode.RATE_LIMITED,
      message: "Too many verification attempts.",
      data: null,
      meta: { retryAfterSeconds: Number(response.headers["retry-after"]) },
    });
    expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
    expect(response.headers["access-control-expose-headers"]).toContain("Retry-After");
    await request(app.getHttpServer()).post("/auth/register").send({}).expect(400);
    expect(verifyEmail).not.toHaveBeenCalled();
  });
});
