import { ConfigService } from "@nestjs/config";
import { AuthWorkDispatcherService } from "./auth-work-dispatcher.service.js";
import { PasswordResetMailService } from "./password-reset-mail.service.js";
import { MailerService } from "../mailer/mailer.service.js";
import { MailTemplateService } from "../mailer/mail-template.service.js";
import { TemplateRendererService } from "../helpers/template-renderer.service.js";
import { BadRequestException, Logger } from "@nestjs/common";
import { DataSource } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { AuthInputError } from "../errors/auth-input.error.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { PasswordResetService } from "./password-reset.service.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionService } from "./session.service.js";

describe("Password reset admission and failure boundaries", () => {
  const token: string = Buffer.alloc(32, 7).toString("base64url");
  const password: string = "  Allowed-Reset-9137!  ";
  let dataSource: DataSource;
  let passwords: PasswordService;
  let service: PasswordResetService;
  let dispatcher: AuthWorkDispatcherService;
  let mailer: MailerService;

  beforeEach(() => {
    dataSource = new DataSource({ type: "postgres" });
    passwords = new PasswordService();
    dispatcher = new AuthWorkDispatcherService();
    mailer = new MailerService(new ConfigService({ NODE_ENV: "test" }));
    const delivery: PasswordResetMailService = new PasswordResetMailService(
      new ConfigService({}),
      mailer,
      new MailTemplateService(new TemplateRendererService()),
    );
    vi.spyOn(dispatcher, "enqueue").mockReturnValue(true);
    service = new PasswordResetService(
      dataSource,
      passwords,
      new PasswordBlocklistService(),
      new SessionService(),
      dispatcher,
      delivery,
    );
  });

  afterEach(() => {
    mailer.onApplicationShutdown();
    vi.restoreAllMocks();
  });

  it.each(["", "A".repeat(42), "A".repeat(44), `${token}\n`, ` ${token}`, `${"A".repeat(42)}B`])(
    "rejects malformed proof before hashing or persistence %#",
    async (proof) => {
      const hash: MockInstance<PasswordService["hash"]> = vi.spyOn(passwords, "hash");
      const transaction: MockInstance<DataSource["transaction"]> = vi.spyOn(dataSource, "transaction");
      await expect(service.confirm(proof, password)).rejects.toBeInstanceOf(BadRequestException);
      expect(hash).not.toHaveBeenCalled();
      expect(transaction).not.toHaveBeenCalled();
    },
  );

  it.each(["weak", "A1!a".repeat(33), "Allowed-Reset-9137!\ud800", "Password1!"])(
    "rejects invalid or blocked replacement before hashing %#",
    async (replacement) => {
      const hash: MockInstance<PasswordService["hash"]> = vi.spyOn(passwords, "hash");
      const transaction: MockInstance<DataSource["transaction"]> = vi.spyOn(dataSource, "transaction");
      await expect(service.confirm(token, replacement)).rejects.toBeInstanceOf(AuthInputError);
      expect(hash).not.toHaveBeenCalled();
      expect(transaction).not.toHaveBeenCalled();
    },
  );

  it("hashes the exact password before entering the transaction", async () => {
    const failure: Error = new Error("stop before database work");
    let hashed: boolean = false;
    vi.spyOn(passwords, "hash").mockImplementation(async (value: string): Promise<string> => {
      expect(value).toBe(password);
      hashed = true;
      return "replacement-hash";
    });
    vi.spyOn(dataSource, "transaction").mockImplementation(async (): Promise<never> => {
      expect(hashed).toBe(true);
      throw failure;
    });
    await expect(service.confirm(token, password)).rejects.toBe(failure);
  });

  it("does not open a transaction when hashing fails", async () => {
    const failure: Error = new Error("hash unavailable");
    vi.spyOn(passwords, "hash").mockRejectedValue(failure);
    const transaction: MockInstance<DataSource["transaction"]> = vi.spyOn(dataSource, "transaction");
    await expect(service.confirm(token, password)).rejects.toBe(failure);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("classifies a persistence failure while retaining its internal cause", async () => {
    const failure: Error = Object.assign(new Error("private dependency details"), { code: "ECONNRESET" });
    vi.spyOn(passwords, "hash").mockResolvedValue("replacement-hash");
    vi.spyOn(dataSource, "transaction").mockRejectedValue(failure);
    await expect(service.confirm(token, password)).rejects.toMatchObject({
      name: PersistenceUnavailableError.name,
      cause: failure,
    });
  });

  it.each(["capacity", "exception"])(
    "preserves committed confirmation after notice admission %s failure",
    async (mode) => {
      const warn: MockInstance = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      vi.spyOn(passwords, "hash").mockResolvedValue("replacement-hash");
      vi.spyOn(dataSource, "transaction").mockResolvedValue("stored@example.com");
      if (mode === "capacity") {
        vi.spyOn(dispatcher, "enqueue").mockReturnValue(false);
      } else {
        vi.spyOn(dispatcher, "enqueue").mockImplementation(() => {
          throw new Error("private notice details");
        });
      }
      await expect(service.confirm(token, password)).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledExactlyOnceWith("Password change notice could not be admitted.");
    },
  );

  it("does not enqueue a notice when the transaction rejects", async () => {
    vi.spyOn(passwords, "hash").mockResolvedValue("replacement-hash");
    vi.spyOn(dataSource, "transaction").mockRejectedValue(new Error("commit failed"));
    await expect(service.confirm(token, password)).rejects.toThrow("commit failed");
    expect(dispatcher.enqueue).not.toHaveBeenCalled();
  });
});
