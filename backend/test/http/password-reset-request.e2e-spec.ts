import { PasswordChangeService } from "../../src/auth/password-change-service.js";
import { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { AuthController } from "../../src/auth/auth.controller.js";
import { AuthService } from "../../src/auth/auth.service.js";
import { AuthWorkDispatcherService } from "../../src/auth/auth-work-dispatcher.service.js";
import { PASSWORD_RESET_REQUEST_MESSAGE } from "../../src/auth/dto/auth-response.dto.js";
import { EmailVerificationService } from "../../src/auth/email-verification.service.js";
import { PasswordResetService } from "../../src/auth/password-reset.service.js";
import { SessionCookieService } from "../../src/auth/session-cookie.service.js";
import { ApiCode } from "../../src/http/api-response.js";
import { configureHttpApplication, httpApplicationOptions } from "../../src/http/configure-http.js";
import { ValidationModule } from "../../src/validation/validation.module.js";

const path: string = "/auth/password-reset/request";

describe("Public password reset admission with real dispatcher and doubled worker", () => {
  let app: NestExpressApplication;
  let dispatcher: AuthWorkDispatcherService;
  let worker: Mock<PasswordResetService["request"]>;

  beforeEach(async () => {
    worker = vi.fn<PasswordResetService["request"]>().mockResolvedValue(undefined);
    const module: TestingModule = await Test.createTestingModule({
      imports: [ValidationModule],
      controllers: [AuthController],
      providers: [
        { provide: PasswordChangeService, useValue: { change: vi.fn().mockResolvedValue(undefined) } },
        AuthWorkDispatcherService,
        SessionCookieService,
        { provide: AuthService, useValue: {} },
        { provide: EmailVerificationService, useValue: {} },
        { provide: PasswordResetService, useValue: { request: worker } },
        { provide: ConfigService, useValue: new ConfigService({ NODE_ENV: "test" }) },
      ],
    }).compile();
    dispatcher = module.get(AuthWorkDispatcherService);
    app = module.createNestApplication<NestExpressApplication>(httpApplicationOptions);
    configureHttpApplication(app);
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });

  it("returns generic acceptance without waiting for account lookup or delivery", async () => {
    let release!: () => void;
    const held: Promise<void> = new Promise<void>((resolve) => {
      release = resolve;
    });
    worker.mockImplementationOnce(async () => held);
    try {
      const response: request.Response = await request(app.getHttpServer())
        .post(path)
        .send({ email: "  Stored+reset@Example.com  " })
        .expect(202)
        .expect("Cache-Control", "no-store");
      expect(response.body).toEqual({ code: ApiCode.ACCEPTED, message: PASSWORD_RESET_REQUEST_MESSAGE, data: null });
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(response.text).not.toContain("Stored");
    } finally {
      release();
      await dispatcher.waitForIdle();
    }
    expect(worker).toHaveBeenCalledExactlyOnceWith("Stored+reset@Example.com");
  });

  it.each(
    [
      {},
      { email: null },
      { email: "invalid" },
      { email: "person@example.com", userId: "forged" },
      { email: "person@example.com", password: "forged" },
      { email: "person@example.com", destination: "https://evil.example" },
      { email: "person@example.com", constructor: "reserved" },
      [{ email: "person@example.com" }],
    ].map((body) => ({ body })),
  )("rejects invalid input before admission %#", async ({ body }) => {
    const response: request.Response = await request(app.getHttpServer()).post(path).send(body).expect(400);
    expect(response.body).toEqual({
      code: ApiCode.INVALID_INPUT,
      message: "Invalid password reset request.",
      data: null,
    });
    expect(worker).not.toHaveBeenCalled();
  });

  it("returns a safe overload response without accepting another account job", async () => {
    let release!: () => void;
    const held: Promise<void> = new Promise<void>((resolve) => {
      release = resolve;
    });
    for (let index: number = 0; index < 22; index += 1) {
      expect(dispatcher.enqueue(async () => held)).toBe(true);
    }
    try {
      const response: request.Response = await request(app.getHttpServer())
        .post(path)
        .send({ email: "person@example.com" })
        .expect(503);
      expect(response.body).toEqual({
        code: ApiCode.SERVICE_UNAVAILABLE,
        message: "Service temporarily unavailable.",
        data: null,
      });
      expect(worker).not.toHaveBeenCalled();
    } finally {
      release();
      await dispatcher.waitForIdle();
    }
  });

  it("rejects admission once dispatcher shutdown begins", async () => {
    await dispatcher.onModuleDestroy();
    await request(app.getHttpServer()).post(path).send({ email: "person@example.com" }).expect(503);
    expect(worker).not.toHaveBeenCalled();
  });

  it("counts invalid requests, exposes Retry-After and rejects foreign origins", async () => {
    await request(app.getHttpServer())
      .post(path)
      .set("Origin", "https://foreign.example")
      .send({ email: "person@example.com" })
      .expect(403);
    for (let attempt: number = 0; attempt < 10; attempt += 1) {
      await request(app.getHttpServer()).post(path).send({}).expect(400);
    }
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .set("Origin", "http://localhost:3000")
      .send({ email: "person@example.com" })
      .expect(429);
    expect(Number(response.headers["retry-after"])).toBe(response.body.meta.retryAfterSeconds);
    expect(response.headers["access-control-expose-headers"]).toContain("Retry-After");
    expect(worker).not.toHaveBeenCalled();
  });
});
