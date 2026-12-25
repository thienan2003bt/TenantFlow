import { Logger } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import { getDataSourceToken } from "@nestjs/typeorm";
import { QueryFailedError, type EntityManager } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from "vitest";
import { MailDeliveryUnavailableError } from "../errors/mail-delivery-unavailable.error.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { AuthService } from "./auth.service.js";
import { RegisterDto } from "./dto/register.dto.js";
import { EmailVerificationService } from "./email-verification.service.js";
import { User } from "./entities/user.entity.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionService } from "./session.service.js";
import { TransactionBarrier } from "../../test/database/support/transaction-barrier.js";

const input: RegisterDto = RegisterDto.fromUnknown({ email: "Caller@Example.com", password: "Allowed-Reg-7391!" });
type RegistrationWork = (manager: EntityManager) => Promise<void>;

describe("Initial verification during registration (persistence and issuance doubled)", () => {
  let module: TestingModule;
  let service: AuthService;
  let insert: ReturnType<typeof vi.fn>;
  let manager: EntityManager;
  let transaction: Mock<(work: RegistrationWork) => Promise<void>>;
  let requestVerification: Mock<EmailVerificationService["request"]>;
  let warning: MockInstance<Logger["warn"]>;
  let assertAllowed: Mock<PasswordBlocklistService["assertAllowed"]>;

  beforeEach(async () => {
    warning = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    insert = vi.fn().mockResolvedValue({});
    manager = { insert } as unknown as EntityManager;
    transaction = vi.fn(async (work: RegistrationWork): Promise<void> => work(manager));
    requestVerification = vi.fn<EmailVerificationService["request"]>().mockResolvedValue(undefined);
    assertAllowed = vi.fn<PasswordBlocklistService["assertAllowed"]>();
    module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: getDataSourceToken(), useValue: { transaction } },
        { provide: PasswordBlocklistService, useValue: { assertAllowed } },
        { provide: PasswordService, useValue: { hash: vi.fn().mockResolvedValue("encoded-hash") } },
        { provide: SessionService, useValue: {} },
        { provide: EmailVerificationService, useValue: { request: requestVerification } },
      ],
    }).compile();
    service = module.get(AuthService);
  });
  afterEach(async () => {
    await module?.close();
    vi.restoreAllMocks();
  });

  it("does not issue before the account transaction promise resolves", async () => {
    const beforeCommit: TransactionBarrier = new TransactionBarrier();
    transaction.mockImplementationOnce(async (work: RegistrationWork): Promise<void> => {
      await work(manager);
      await beforeCommit.pause();
    });
    const pending: Promise<void> = service.register(input);
    try {
      await beforeCommit.waitForEntry();
      expect(insert).toHaveBeenCalledTimes(2);
      expect(requestVerification).not.toHaveBeenCalled();
    } finally {
      beforeCommit.release();
      await pending;
    }
    const user: Pick<User, "id"> = insert.mock.calls[0][1];
    expect(requestVerification).toHaveBeenCalledExactlyOnceWith(user.id);
  });

  it("awaits initial issuance instead of detaching its promise", async () => {
    const delivery: TransactionBarrier = new TransactionBarrier();
    requestVerification.mockImplementationOnce(async () => delivery.pause());
    let finished: boolean = false;
    const pending: Promise<void> = service.register(input).then(() => {
      finished = true;
    });
    try {
      await delivery.waitForEntry();
      expect(finished).toBe(false);
    } finally {
      delivery.release();
      await pending;
    }
    expect(finished).toBe(true);
  });

  it("does not issue for the exact canonical-email conflict", async () => {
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
    await expect(service.register(input)).resolves.toBeUndefined();
    expect(requestVerification).not.toHaveBeenCalled();
  });

  it("does not issue after a credential insertion failure", async () => {
    const failure: Error = new Error("credential insert failed");
    insert.mockResolvedValueOnce({}).mockRejectedValueOnce(failure);
    await expect(service.register(input)).rejects.toBe(failure);
    expect(requestVerification).not.toHaveBeenCalled();
  });

  it("does not issue after account commit fails", async () => {
    transaction.mockImplementationOnce(async (work: RegistrationWork): Promise<void> => {
      await work(manager);
      throw Object.assign(new Error("commit failure"), { code: "ECONNRESET" });
    });
    await expect(service.register(input)).rejects.toBeInstanceOf(PersistenceUnavailableError);
    expect(requestVerification).not.toHaveBeenCalled();
  });

  it("rejects blocked input without issuing or persisting", async () => {
    const failure: Error = new Error("blocked input");
    assertAllowed.mockImplementationOnce(() => {
      throw failure;
    });
    await expect(service.register(input)).rejects.toBe(failure);
    expect(transaction).not.toHaveBeenCalled();
    expect(requestVerification).not.toHaveBeenCalled();
  });

  it.each([
    new MailDeliveryUnavailableError(new Error("private SMTP details")),
    new PersistenceUnavailableError(undefined, new Error("private database details")),
  ])("preserves acceptance after known post-commit failure %#", async (failure) => {
    requestVerification.mockRejectedValueOnce(failure);
    await expect(service.register(input)).resolves.toBeUndefined();
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(requestVerification).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalledExactlyOnceWith(
      "Initial verification could not be completed; authenticated resend remains available.",
    );
    expect(JSON.stringify(warning.mock.calls)).not.toMatch(/private|Caller@|Allowed-Reg|encoded-hash/);
  });

  it("propagates unexpected issuance failures without reclassifying or retrying", async () => {
    const failure: Error = new Error("unexpected bug");
    requestVerification.mockRejectedValueOnce(failure);
    await expect(service.register(input)).rejects.toBe(failure);
    expect(requestVerification).toHaveBeenCalledTimes(1);
    expect(warning).not.toHaveBeenCalled();
  });
});
