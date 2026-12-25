import { BadRequestException, Logger, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource, type ObjectLiteral, type Repository } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from "vitest";
import { AuthInputError } from "../errors/auth-input.error.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { MailTemplateService } from "../mailer/mail-template.service.js";
import { MailerService } from "../mailer/mailer.service.js";
import { TemplateRendererService } from "../helpers/template-renderer.service.js";
import { AuthWorkDispatcherService } from "./auth-work-dispatcher.service.js";
import { PasswordCredential } from "./entities/password-credential.entity.js";
import { PasswordChangeService } from "./password-change-service.js";
import { PasswordResetMailService } from "./password-reset-mail.service.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionService, type AuthenticatedCaller } from "./session.service.js";

const currentPassword: string = "  Allowed-Current-7391!  ";
const newPassword: string = "  Allowed-Change-8426!  ";
const caller: AuthenticatedCaller = {
  sessionId: "internal-session",
  user: { id: "account-id", email: "stored@example.com", status: "active", emailVerified: true },
};

describe("Password change admission and failure boundaries", () => {
  let dataSource: DataSource;
  let passwords: PasswordService;
  let blocklist: PasswordBlocklistService;
  let dispatcher: AuthWorkDispatcherService;
  let mailer: MailerService;
  let delivery: PasswordResetMailService;
  let service: PasswordChangeService;
  let lookup: Mock<() => Promise<PasswordCredential | null>>;

  beforeEach(() => {
    dataSource = new DataSource({ type: "postgres" });
    passwords = new PasswordService();
    blocklist = new PasswordBlocklistService();
    dispatcher = new AuthWorkDispatcherService();
    mailer = new MailerService(new ConfigService({ NODE_ENV: "test" }));
    delivery = new PasswordResetMailService(
      new ConfigService({}),
      mailer,
      new MailTemplateService(new TemplateRendererService()),
    );
    lookup = vi.fn<() => Promise<PasswordCredential | null>>().mockResolvedValue(
      Object.assign(new PasswordCredential(), {
        userId: caller.user.id,
        passwordHash: "stored-encoded-hash",
        createdAt: new Date("2026-12-01T00:00:00Z"),
        passwordChangedAt: null,
      }),
    );
    const query: { addSelect: Mock; where: Mock; getOne: typeof lookup } = {
      addSelect: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      getOne: lookup,
    };
    vi.spyOn(dataSource, "getRepository").mockReturnValue({
      createQueryBuilder: () => query,
    } as unknown as Repository<ObjectLiteral>);
    vi.spyOn(passwords, "verify").mockResolvedValue(true);
    vi.spyOn(passwords, "hash").mockResolvedValue("replacement-encoded-hash");
    vi.spyOn(dispatcher, "enqueue").mockReturnValue(true);
    service = new PasswordChangeService(dataSource, passwords, blocklist, new SessionService(), dispatcher, delivery);
  });

  afterEach(() => {
    mailer.onApplicationShutdown();
    vi.restoreAllMocks();
  });

  it.each([
    { currentPassword: "weak", newPassword },
    { currentPassword, newPassword: "weak" },
    { currentPassword, newPassword: "Password1!" },
    { currentPassword, newPassword: "A1!a".repeat(33) },
    { currentPassword, newPassword: "Allowed-Change-8426!\ud800" },
  ])("rejects invalid or blocked inputs before lookup and Argon2 %#", async (input) => {
    await expect(service.change(caller, input)).rejects.toBeInstanceOf(AuthInputError);
    expect(lookup).not.toHaveBeenCalled();
    expect(passwords.verify).not.toHaveBeenCalled();
    expect(passwords.hash).not.toHaveBeenCalled();
  });

  it("rejects an unchanged replacement without side effects", async () => {
    await expect(service.change(caller, { currentPassword, newPassword: currentPassword })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(lookup).not.toHaveBeenCalled();
    expect(dispatcher.enqueue).not.toHaveBeenCalled();
  });

  it("preserves exact inputs and performs Argon2 before the transaction", async () => {
    const failure: Error = new Error("stop before SQL");
    vi.spyOn(dataSource, "transaction").mockImplementation(async (): Promise<never> => {
      expect(passwords.verify).toHaveBeenCalledExactlyOnceWith(currentPassword, "stored-encoded-hash");
      expect(passwords.hash).toHaveBeenCalledExactlyOnceWith(newPassword);
      throw failure;
    });
    await expect(service.change(caller, { currentPassword, newPassword })).rejects.toBe(failure);
  });

  it("allows a correct current password that is now blocklisted", async () => {
    const assertAllowed: MockInstance<PasswordBlocklistService["assertAllowed"]> = vi.spyOn(blocklist, "assertAllowed");
    vi.spyOn(dataSource, "transaction").mockResolvedValue("stored@example.com");
    await service.change(caller, { currentPassword: "Password1!", newPassword });
    expect(passwords.verify).toHaveBeenCalledWith("Password1!", "stored-encoded-hash");
    expect(assertAllowed).toHaveBeenCalledExactlyOnceWith(newPassword);
  });

  it("rejects missing credentials without verification or a transaction", async () => {
    lookup.mockResolvedValue(null);
    const transaction: MockInstance<DataSource["transaction"]> = vi.spyOn(dataSource, "transaction");
    await expect(service.change(caller, { currentPassword, newPassword })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(passwords.verify).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("rejects a wrong current password without hashing, writes or notice", async () => {
    vi.spyOn(passwords, "verify").mockResolvedValue(false);
    const transaction: MockInstance<DataSource["transaction"]> = vi.spyOn(dataSource, "transaction");
    await expect(service.change(caller, { currentPassword, newPassword })).rejects.toBeInstanceOf(BadRequestException);
    expect(passwords.hash).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
    expect(dispatcher.enqueue).not.toHaveBeenCalled();
  });

  it.each(["verify", "hash"] as const)("does not begin SQL when password %s fails", async (method) => {
    const failure: Error = new Error("private Argon2 failure");
    vi.spyOn(passwords, method).mockRejectedValue(failure);
    const transaction: MockInstance<DataSource["transaction"]> = vi.spyOn(dataSource, "transaction");
    await expect(service.change(caller, { currentPassword, newPassword })).rejects.toBe(failure);
    expect(transaction).not.toHaveBeenCalled();
    expect(dispatcher.enqueue).not.toHaveBeenCalled();
  });

  it.each(["lookup", "transaction"])(
    "preserves unexpected %s errors instead of reporting authentication loss",
    async (stage) => {
      const failure: Error = new Error("private query failure");
      if (stage === "lookup") {
        lookup.mockRejectedValue(failure);
      } else {
        vi.spyOn(dataSource, "transaction").mockRejectedValue(failure);
      }
      await expect(service.change(caller, { currentPassword, newPassword })).rejects.toBe(failure);
      expect(dispatcher.enqueue).not.toHaveBeenCalled();
    },
  );

  it.each(["lookup", "transaction"])("classifies an unavailable dependency at %s", async (stage) => {
    const failure: Error = Object.assign(new Error("private connection failure"), { code: "ECONNRESET" });
    if (stage === "lookup") {
      lookup.mockRejectedValue(failure);
    } else {
      vi.spyOn(dataSource, "transaction").mockRejectedValue(failure);
    }
    await expect(service.change(caller, { currentPassword, newPassword })).rejects.toMatchObject({
      name: PersistenceUnavailableError.name,
      cause: failure,
    });
    expect(dispatcher.enqueue).not.toHaveBeenCalled();
  });

  it("admits a notice only after commit using the transaction's stored recipient", async () => {
    const enqueue: MockInstance<AuthWorkDispatcherService["enqueue"]> = vi.spyOn(dispatcher, "enqueue");
    vi.spyOn(dataSource, "transaction").mockImplementation(async () => {
      expect(enqueue).not.toHaveBeenCalled();
      return "current-stored@example.com";
    });
    const send: MockInstance<PasswordResetMailService["sendChanged"]> = vi
      .spyOn(delivery, "sendChanged")
      .mockResolvedValue(undefined);
    await service.change(caller, { currentPassword, newPassword });
    expect(enqueue).toHaveBeenCalledTimes(1);
    const task: () => Promise<void> = enqueue.mock.calls[0][0];
    await task();
    expect(send).toHaveBeenCalledExactlyOnceWith("current-stored@example.com");
  });

  it.each(["full", "throw"])("preserves committed success when notice admission is %s", async (mode) => {
    const warn: MockInstance = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    vi.spyOn(dataSource, "transaction").mockResolvedValue("stored@example.com");
    if (mode === "full") {
      vi.spyOn(dispatcher, "enqueue").mockReturnValue(false);
    } else {
      vi.spyOn(dispatcher, "enqueue").mockImplementation(() => {
        throw new Error("private notice failure");
      });
    }
    await expect(service.change(caller, { currentPassword, newPassword })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledExactlyOnceWith("Password change notice could not be admitted.");
  });
});
