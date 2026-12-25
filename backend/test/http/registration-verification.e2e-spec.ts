import { Logger } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import { getDataSourceToken } from "@nestjs/typeorm";
import request from "supertest";
import { QueryFailedError, type EntityManager } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { AppModule } from "../../src/app.module.js";
import { EmailVerificationService } from "../../src/auth/email-verification.service.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { PasswordService } from "../../src/auth/password/password.service.js";
import { MailDeliveryUnavailableError } from "../../src/errors/mail-delivery-unavailable.error.js";
import { PersistenceUnavailableError } from "../../src/errors/persistence-unavailable.error.js";
import { ApiCode } from "../../src/http/api-response.js";
import { configureHttpApplication, httpApplicationOptions } from "../../src/http/configure-http.js";

const input: { email: string; password: string } = { email: "Caller@Example.com", password: "Allowed-Reg-7391!" };
const accepted: { code: ApiCode; message: string; data: null } = {
  code: ApiCode.ACCEPTED,
  message: "Registration request accepted.",
  data: null,
};

describe("Registration delivery HTTP contract (persistence/issuance doubled)", () => {
  let app: NestExpressApplication;
  let transaction: ReturnType<typeof vi.fn>;
  let insert: ReturnType<typeof vi.fn>;
  let issue: Mock<EmailVerificationService["request"]>;
  beforeEach(async () => {
    vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    insert = vi.fn().mockResolvedValue({});
    const manager: EntityManager = { insert } as unknown as EntityManager;
    transaction = vi.fn(async (work: (manager: EntityManager) => Promise<void>): Promise<void> => work(manager));
    issue = vi.fn<EmailVerificationService["request"]>().mockResolvedValue(undefined);
    const module: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(getDataSourceToken())
      .useValue({ transaction, isInitialized: false })
      .overrideProvider(PasswordService)
      .useValue({ hash: vi.fn().mockResolvedValue("encoded-hash") })
      .overrideProvider(EmailVerificationService)
      .useValue({ request: issue })
      .compile();
    app = module.createNestApplication<NestExpressApplication>(httpApplicationOptions);
    configureHttpApplication(app);
    await app.init();
  });
  afterEach(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });

  async function register(): Promise<request.Response> {
    return request(app.getHttpServer()).post("/auth/register").set("Origin", "http://localhost:3000").send(input);
  }
  function expectAccepted(response: request.Response): void {
    expect(response.status).toBe(202);
    expect(response.body).toEqual(accepted);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(response.text).not.toMatch(/private|encoded-hash|Allowed-Reg/);
  }
  it("keeps the generic envelope and sends only for the newly committed account", async () => {
    const response: request.Response = await register();
    expectAccepted(response);
    const user: Pick<User, "id"> = insert.mock.calls[0][1];
    expect(response.text).not.toContain(user.id);
    expect(issue).toHaveBeenCalledExactlyOnceWith(user.id);
  });
  it("keeps the same envelope for duplicate registration without requesting delivery", async () => {
    transaction.mockRejectedValueOnce(
      new QueryFailedError(
        "INSERT",
        [],
        Object.assign(new Error("duplicate"), {
          code: "23505",
          table: "users",
          constraint: "uq_users_email_canonical",
        }),
      ),
    );
    expectAccepted(await register());
    expect(issue).not.toHaveBeenCalled();
  });
  it.each([
    new MailDeliveryUnavailableError(new Error("private SMTP details")),
    new PersistenceUnavailableError(undefined, new Error("private token database details")),
  ])("preserves generic acceptance after known post-commit failure %#", async (failure) => {
    issue.mockRejectedValueOnce(failure);
    expectAccepted(await register());
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(issue).toHaveBeenCalledTimes(1);
  });
  it("keeps account persistence failures as safe 503 without requesting delivery", async () => {
    transaction.mockRejectedValueOnce(Object.assign(new Error("private database details"), { code: "ECONNRESET" }));
    const response: request.Response = await register();
    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      code: ApiCode.SERVICE_UNAVAILABLE,
      message: "Service temporarily unavailable.",
      data: null,
    });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(issue).not.toHaveBeenCalled();
  });
  it("maps unexpected issuance failure through the safe global filter", async () => {
    issue.mockRejectedValueOnce(new Error("private programming failure"));
    const response: request.Response = await register();
    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      code: ApiCode.INTERNAL_ERROR,
      message: "An unexpected error occurred.",
      data: null,
    });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(issue).toHaveBeenCalledTimes(1);
  });
});
