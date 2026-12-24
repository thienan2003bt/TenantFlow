import { PasswordChangeService } from "../../src/auth/password-change-service.js";
import { AuthWorkDispatcherService } from "../../src/auth/auth-work-dispatcher.service.js";
import { PasswordResetService } from "../../src/auth/password-reset.service.js";
import { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import { performance } from "node:perf_hooks";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { AuthController } from "../../src/auth/auth.controller.js";
import { AuthService } from "../../src/auth/auth.service.js";
import { VERIFICATION_REQUEST_ACCEPTED_MESSAGE } from "../../src/auth/dto/auth-response.dto.js";
import { EmailVerificationService } from "../../src/auth/email-verification.service.js";
import { SessionCookieService } from "../../src/auth/session-cookie.service.js";
import { SessionGuard } from "../../src/auth/session.guard.js";
import { MailDeliveryUnavailableError } from "../../src/errors/mail-delivery-unavailable.error.js";
import { PersistenceUnavailableError } from "../../src/errors/persistence-unavailable.error.js";
import { ApiCode } from "../../src/http/api-response.js";
import { configureHttpApplication, httpApplicationOptions } from "../../src/http/configure-http.js";
import { ValidationModule } from "../../src/validation/validation.module.js";

const path: string = "/auth/email-verification/request";
const credential: string = Buffer.alloc(32, 7).toString("base64url");
const cookie: string = `tenantflow_session_dev=${credential}`;

describe("Verification request HTTP contract (workflow and session persistence doubled)", () => {
  let app: NestExpressApplication;
  let issue: Mock<EmailVerificationService["request"]>;
  let resolveSession: Mock<AuthService["resolveSession"]>;

  beforeEach(async () => {
    issue = vi.fn<EmailVerificationService["request"]>().mockResolvedValue(undefined);
    resolveSession = vi.fn<AuthService["resolveSession"]>().mockImplementation(async () => ({
      caller: {
        sessionId: "internal-session",
        user: {
          id: "server-user-id",
          email: "caller@example.com",
          status: "pending_verification",
          emailVerified: false,
        },
      },
      cookie: { credential, expiresInMs: 1_800_000, clockSampleStartedAt: performance.now() },
    }));
    const module: TestingModule = await Test.createTestingModule({
      imports: [ValidationModule],
      controllers: [AuthController],
      providers: [
        { provide: PasswordChangeService, useValue: { change: vi.fn().mockResolvedValue(undefined) } },
        { provide: AuthWorkDispatcherService, useValue: { enqueue: vi.fn().mockReturnValue(true) } },
        { provide: PasswordResetService, useValue: { confirm: vi.fn().mockResolvedValue(undefined) } },
        SessionGuard,
        SessionCookieService,
        { provide: ConfigService, useValue: new ConfigService({ NODE_ENV: "test" }) },
        { provide: AuthService, useValue: { resolveSession } },
        { provide: EmailVerificationService, useValue: { request: issue } },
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

  it.each([false, true])("accepts an empty request (JSON: %s) and uses only the guard's user ID", async (json) => {
    const pending: request.Test = request(app.getHttpServer()).post(path).set("Cookie", cookie);
    if (json) {
      pending.send({});
    }
    const response: request.Response = await pending.expect(202).expect("Cache-Control", "no-store");
    expect(resolveSession).toHaveBeenCalledExactlyOnceWith(credential);
    expect(issue).toHaveBeenCalledExactlyOnceWith("server-user-id");
    expect(response.body).toEqual({
      code: ApiCode.ACCEPTED,
      message: VERIFICATION_REQUEST_ACCEPTED_MESSAGE,
      data: null,
    });
    expect(response.text).not.toContain(credential);
    expect(response.text).not.toContain("server-user-id");
    expect(response.headers["set-cookie"][0]).toContain("HttpOnly");
  });

  it.each([undefined, "tenantflow_session_dev=invalid"])(
    "rejects missing/malformed authentication %#",
    async (header) => {
      const pending: request.Test = request(app.getHttpServer()).post(path).send({});
      if (header !== undefined) {
        pending.set("Cookie", header);
      }
      const response: request.Response = await pending.expect(401);
      expect(response.body).toEqual({ code: ApiCode.AUTH_REQUIRED, message: "Authentication required.", data: null });
      expect(issue).not.toHaveBeenCalled();
      expect(resolveSession).not.toHaveBeenCalled();
    },
  );

  it("rejects a well-formed but invalid session before issuance", async () => {
    resolveSession.mockResolvedValueOnce(null);
    await request(app.getHttpServer()).post(path).set("Cookie", cookie).send({}).expect(401);
    expect(issue).not.toHaveBeenCalled();
  });

  it.each([
    { body: { userId: "forged" } },
    { body: { email: "other@example.com" } },
    { body: [] },
    { body: { token: "forged" } },
  ])("rejects nonempty or array payload %# before authentication", async ({ body }) => {
    await request(app.getHttpServer()).post(path).set("Cookie", cookie).send(body).expect(400);
    expect(resolveSession).not.toHaveBeenCalled();
    expect(issue).not.toHaveBeenCalled();
  });

  it("rejects foreign origin, unsupported media/encoding, malformed JSON and oversized payload before issuance", async () => {
    await request(app.getHttpServer())
      .post(path)
      .set("Origin", "https://foreign.example")
      .set("Cookie", cookie)
      .send({})
      .expect(403);
    await request(app.getHttpServer()).post(path).type("text").send("nonempty").expect(415);
    await request(app.getHttpServer()).post(path).set("Content-Encoding", "gzip").send({}).expect(415);
    await request(app.getHttpServer()).post(path).type("json").send("{").expect(400);
    await request(app.getHttpServer())
      .post(path)
      .send({ extra: "A".repeat(17_000) })
      .expect(413);
    expect(issue).not.toHaveBeenCalled();
  });

  it("waits for the issuance/delivery workflow before returning 202", async () => {
    let finish!: () => void;
    let announce!: () => void;
    const entered: Promise<void> = new Promise<void>((resolve) => {
      announce = resolve;
    });
    issue.mockImplementationOnce(() => {
      announce();
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    let completed: boolean = false;
    const pending: Promise<request.Response> = request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .send({})
      .then((response) => {
        completed = true;
        return response;
      });
    try {
      await entered;
      expect(completed).toBe(false);
    } finally {
      finish();
      await pending;
    }
    expect((await pending).status).toBe(202);
  });

  it.each([
    {
      failure: new MailDeliveryUnavailableError(new Error("private SMTP details")),
      status: 503,
      code: ApiCode.SERVICE_UNAVAILABLE,
    },
    {
      failure: new PersistenceUnavailableError("private database details"),
      status: 503,
      code: ApiCode.SERVICE_UNAVAILABLE,
    },
    { failure: new Error("private token data"), status: 500, code: ApiCode.INTERNAL_ERROR },
  ])("returns sanitized $status when the workflow fails", async ({ failure, status, code }) => {
    issue.mockRejectedValueOnce(failure);
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .send({})
      .expect(status)
      .expect("Cache-Control", "no-store");
    expect(response.body).toMatchObject({ code, data: null });
    expect(response.text).not.toContain("private");
  });

  it("throttles by socket before session/database work and keeps confirmation's bucket separate", async () => {
    for (let attempt: number = 0; attempt < 10; attempt += 1) {
      await request(app.getHttpServer()).post(path).set("X-Forwarded-For", `192.0.2.${attempt}`).send({}).expect(401);
    }
    const response: request.Response = await request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .set("Origin", "http://localhost:3000")
      .set("Sec-Fetch-Site", "cross-site")
      .send({})
      .expect(429);
    expect(response.body).toEqual({
      code: ApiCode.RATE_LIMITED,
      message: "Too many verification requests.",
      data: null,
      meta: { retryAfterSeconds: Number(response.headers["retry-after"]) },
    });
    expect(response.headers["access-control-expose-headers"]).toContain("Retry-After");
    expect(resolveSession).not.toHaveBeenCalled();
    expect(issue).not.toHaveBeenCalled();
    await request(app.getHttpServer()).post("/auth/email-verification/confirm").send({}).expect(400);
  });
});
