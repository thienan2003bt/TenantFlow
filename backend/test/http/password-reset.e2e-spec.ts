import { PasswordChangeService } from "../../src/auth/password-change-service.js";
import { AuthWorkDispatcherService } from "../../src/auth/auth-work-dispatcher.service.js";
import { BadRequestException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { AuthController } from "../../src/auth/auth.controller.js";
import { AuthService } from "../../src/auth/auth.service.js";
import { PASSWORD_RESET_MESSAGE } from "../../src/auth/dto/auth-response.dto.js";
import { EmailVerificationService } from "../../src/auth/email-verification.service.js";
import { PasswordResetService } from "../../src/auth/password-reset.service.js";
import { SessionCookieService } from "../../src/auth/session-cookie.service.js";
import { PersistenceUnavailableError } from "../../src/errors/persistence-unavailable.error.js";
import { ApiCode } from "../../src/http/api-response.js";
import { configureHttpApplication, httpApplicationOptions } from "../../src/http/configure-http.js";
import { ValidationModule } from "../../src/validation/validation.module.js";

const path: string = "/auth/password-reset/confirm";
const token: string = Buffer.alloc(32, 7).toString("base64url");
const password: string = "  Allowed-Reset-9137!  ";

describe("Password reset HTTP contract (workflow doubled)", () => {
  let app: NestExpressApplication;
  let confirm: Mock<PasswordResetService["confirm"]>;

  beforeEach(async () => {
    confirm = vi.fn<PasswordResetService["confirm"]>().mockResolvedValue(undefined);
    const module: TestingModule = await Test.createTestingModule({
      imports: [ValidationModule],
      controllers: [AuthController],
      providers: [
        { provide: PasswordChangeService, useValue: { change: vi.fn().mockResolvedValue(undefined) } },
        { provide: AuthWorkDispatcherService, useValue: { enqueue: vi.fn().mockReturnValue(true) } },
        { provide: AuthService, useValue: {} },
        { provide: EmailVerificationService, useValue: {} },
        { provide: PasswordResetService, useValue: { confirm } },
        SessionCookieService,
        { provide: ConfigService, useValue: new ConfigService({ NODE_ENV: "test" }) },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>(httpApplicationOptions);
    configureHttpApplication(app);
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });

  it("accepts exact input without a session and returns a secret-free success", async () => {
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .send({ token, password })
      .expect(200)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: ApiCode.OK, message: PASSWORD_RESET_MESSAGE, data: null });
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(response.text).not.toContain(token);
    expect(response.text).not.toContain(password);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(token, password);
  });

  it("waits for confirmation completion before returning success", async () => {
    let finish!: () => void;
    let enter!: () => void;
    const entered: Promise<void> = new Promise<void>((resolve) => {
      enter = resolve;
    });
    confirm.mockImplementationOnce(async () => {
      enter();
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    let completed: boolean = false;
    const response: Promise<request.Response> = request(app.getHttpServer())
      .post(path)
      .send({ token, password })
      .then((result) => {
        completed = true;
        return result;
      });
    try {
      await entered;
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
      { token },
      { password },
      { token: null, password },
      { token, password: "weak" },
      { token, password: "A1!a".repeat(33) },
      { token, password: "Allowed-Reset-9137!\ud800" },
      { token: `${token}\n`, password },
      { token: `${"A".repeat(42)}B`, password },
      { token, password, userId: "forged" },
      { token, password, constructor: "reserved" },
      [{ token, password }],
    ].map((body) => ({ body })),
  )("rejects invalid input before the workflow %#", async ({ body }) => {
    const response: request.Response = await request(app.getHttpServer()).post(path).send(body).expect(400);
    expect(response.body).toEqual({
      code: ApiCode.INVALID_INPUT,
      message: "Invalid password reset input or link.",
      data: null,
    });
    expect(confirm).not.toHaveBeenCalled();
  });

  it.each([
    { error: new BadRequestException("private proof details"), status: 400, code: ApiCode.INVALID_INPUT },
    {
      error: new PersistenceUnavailableError("private database details"),
      status: 503,
      code: ApiCode.SERVICE_UNAVAILABLE,
    },
    { error: new Error("private SQL and password details"), status: 500, code: ApiCode.INTERNAL_ERROR },
  ])("maps workflow failure to safe $status", async ({ error, status, code }) => {
    confirm.mockRejectedValue(error);
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .send({ token, password })
      .expect(status)
      .expect("Cache-Control", "no-store");
    expect(response.body).toMatchObject({ code, data: null });
    expect(response.text).not.toContain("private");
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it("counts invalid attempts and returns readable consistent retry metadata", async () => {
    for (let attempt: number = 0; attempt < 10; attempt += 1) {
      await request(app.getHttpServer()).post(path).send({}).expect(400);
    }
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .set("Origin", "http://localhost:3000")
      .send({ token, password })
      .expect(429);
    expect(response.body).toMatchObject({ code: ApiCode.RATE_LIMITED, data: null });
    expect(Number(response.headers["retry-after"])).toBe(response.body.meta.retryAfterSeconds);
    expect(response.headers["access-control-expose-headers"]).toContain("Retry-After");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("rejects foreign origins and non-JSON input without invoking the workflow", async () => {
    await request(app.getHttpServer())
      .post(path)
      .set("Origin", "https://foreign.example")
      .send({ token, password })
      .expect(403);
    await request(app.getHttpServer()).post(path).type("text").send("private input").expect(415);
    expect(confirm).not.toHaveBeenCalled();
  });
});
