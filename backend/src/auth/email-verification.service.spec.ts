import { UserStatus } from "@enums/user-status.enum.ts";
import { Test, type TestingModule } from "@nestjs/testing";
import { getDataSourceToken } from "@nestjs/typeorm";
import type { EntityManager, FindOperator } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { MailDeliveryUnavailableError } from "../errors/mail-delivery-unavailable.error.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { createSha256Digest } from "../utils/hash.utils.js";
import { EmailVerificationService } from "./email-verification.service.js";
import { EmailVerificationToken } from "./entities/email-verification-token.entity.js";
import { User } from "./entities/user.entity.js";
import { MailerService } from "../mailer/mailer.service.js";
import { MailerModule } from "../mailer/mailer.module.js";
import type { MailMessage } from "../mailer/mail-message.js";
import { ConfigService } from "@nestjs/config";
import { verificationTokenFromMessage } from "../../test/support/verification-message.js";

const now: Date = new Date("2026-12-06T10:00:00.123Z");
interface RecentQuery {
  where: { userId: string; createdAt: FindOperator<Date> };
  order: { createdAt: "ASC" | "DESC" };
  take: number;
}

describe("Verification issuance policy (persistence doubled)", () => {
  let module: TestingModule;
  let service: EmailVerificationService;
  let manager: EntityManager;
  let user: User;
  let recent: Date[];
  let findUser: ReturnType<typeof vi.fn>;
  let findRecent: Mock<(options: RecentQuery) => Promise<Pick<EmailVerificationToken, "createdAt">[]>>;
  let insert: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let send: Mock<MailerService["send"]>;

  beforeEach(async () => {
    user = Object.assign(new User(), {
      id: "user-id",
      email: "Caller@Example.com",
      emailCanonical: "caller@example.com",
      status: UserStatus.PENDING_VERIFICATION,
      emailVerifiedAt: null,
      deletedAt: null,
    });
    recent = [];
    findUser = vi.fn().mockImplementation(async () => user);
    findRecent = vi.fn().mockImplementation(async (options: RecentQuery) =>
      recent
        .filter((date) => date.getTime() > options.where.createdAt.value.getTime())
        .sort((left, right) => (options.order.createdAt === "DESC" ? -1 : 1) * (left.getTime() - right.getTime()))
        .slice(0, options.take)
        .map((createdAt) => ({ createdAt })),
    );
    insert = vi.fn().mockResolvedValue({});
    manager = {
      getRepository: (entity: typeof User | typeof EmailVerificationToken) =>
        entity === User ? { findOne: findUser } : { find: findRecent },
      query: vi.fn().mockResolvedValue([{ now }]),
      insert,
    } as unknown as EntityManager;
    transaction = vi.fn(async (_isolation: string, work: (m: EntityManager) => Promise<unknown>) => work(manager));
    send = vi.fn<MailerService["send"]>().mockResolvedValue(undefined);
    module = await Test.createTestingModule({
      imports: [MailerModule],
      providers: [
        EmailVerificationService,
        { provide: getDataSourceToken(), useValue: { transaction } },
        { provide: ConfigService, useValue: new ConfigService({ NODE_ENV: "test" }) },
      ],
    })
      .overrideProvider(MailerService)
      .useValue({ send })
      .compile();
    service = module.get(EmailVerificationService);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await module?.close();
  });

  it("stores only the digest and sends to the stored recipient with a one-hour database deadline", async () => {
    await service.request(user.id);
    expect(findUser).toHaveBeenCalledWith({ where: { id: user.id }, lock: { mode: "pessimistic_write" } });
    const message: MailMessage = send.mock.calls[0][0];
    const raw: string = verificationTokenFromMessage(message);
    const expiresAt: Date = new Date(now.getTime() + 3_600_000);
    expect(message.to).toBe(user.email);
    expect(raw).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(insert).toHaveBeenCalledWith(
      EmailVerificationToken,
      expect.objectContaining({
        userId: user.id,
        emailCanonical: user.emailCanonical,
        tokenDigest: createSha256Digest(raw),
        createdAt: now,
        expiresAt,
        consumedAt: null,
      }),
    );
    expect(JSON.stringify(insert.mock.calls)).not.toContain(raw);
    expect(findRecent.mock.calls[0][0].where.userId).toBe(user.id);
  });

  it("uses the configured frontend path and keeps proof out of the request target", async () => {
    module.get(ConfigService).set("FRONTEND_VERIFICATION_URL", "https://app.example.com/account/verify");
    await service.request(user.id);
    const message: MailMessage = send.mock.calls[0][0];
    const token: string = verificationTokenFromMessage(message);
    expect(message.html).toContain('href="https://app.example.com/account/verify#token=' + token + '"');
    expect(message.text).not.toContain("localhost");
  });

  it("uses the most recent issuance for cooldown even when an older token exists", async () => {
    recent = [new Date(now.getTime() - 600_000), new Date(now.getTime() - 1_000)];
    await service.request(user.id);
    expect(insert).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([59_999, 60_000])("enforces cooldown at %i milliseconds", async (elapsed) => {
    recent = [new Date(now.getTime() - elapsed)];
    await service.request(user.id);
    expect(insert).toHaveBeenCalledTimes(elapsed < 60_000 ? 0 : 1);
    expect(send).toHaveBeenCalledTimes(elapsed < 60_000 ? 0 : 1);
  });

  it.each([0, 1])("enforces the rolling-hour boundary at offset %i", async (offset) => {
    recent = [3_600_000 - offset, 3_000_000, 2_400_000, 1_800_000, 1_200_000].map(
      (age) => new Date(now.getTime() - age),
    );
    await service.request(user.id);
    expect(insert).toHaveBeenCalledTimes(offset === 0 ? 1 : 0);
  });

  it("suppresses issuance when the clock is behind the latest issuance", async () => {
    recent = [new Date(now.getTime() + 1)];
    await service.request(user.id);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([UserStatus.ACTIVE, UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED])(
    "does nothing for a locked account currently %s",
    async (status) => {
      user.status = status;
      await expect(service.request(user.id)).resolves.toBeUndefined();
      expect(insert).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    },
  );

  it.each(["missing", "verified", "deleted"])("does nothing for an inconsistent or %s account", async (state) => {
    if (state === "missing") {
      findUser.mockResolvedValueOnce(null);
    } else if (state === "verified") {
      user.emailVerifiedAt = now;
    } else {
      user.deletedAt = now;
    }
    await service.request(user.id);
    expect(insert).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("does not send until the transaction has finished committing", async () => {
    let finish!: () => void;
    let announce!: () => void;
    const entered: Promise<void> = new Promise<void>((resolve) => {
      announce = resolve;
    });
    const commit: Promise<void> = new Promise<void>((resolve) => {
      finish = resolve;
    });
    transaction.mockImplementationOnce(async (_isolation: string, work: (m: EntityManager) => Promise<unknown>) => {
      const result: unknown = await work(manager);
      announce();
      await commit;
      return result;
    });
    const pending: Promise<void> = service.request(user.id);
    try {
      await entered;
      expect(send).not.toHaveBeenCalled();
    } finally {
      finish();
      await pending;
    }
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(["lookup", "insert", "commit"])(
    "preserves persistence failure cause at %s and sends nothing",
    async (stage) => {
      const failure: Error = Object.assign(new Error("private database failure"), { code: "ECONNRESET" });
      if (stage === "lookup") {
        findUser.mockRejectedValueOnce(failure);
      } else if (stage === "insert") {
        insert.mockRejectedValueOnce(failure);
      } else {
        transaction.mockImplementationOnce(async (_isolation: string, work: (m: EntityManager) => Promise<unknown>) => {
          await work(manager);
          throw failure;
        });
      }
      await expect(service.request(user.id)).rejects.toMatchObject({ cause: failure });
      expect(send).not.toHaveBeenCalled();
    },
  );

  it("classifies known database failures and propagates unexpected failures", async () => {
    transaction.mockRejectedValueOnce(Object.assign(new Error("unavailable"), { code: "ECONNREFUSED" }));
    await expect(service.request(user.id)).rejects.toBeInstanceOf(PersistenceUnavailableError);
    const failure: Error = new Error("unexpected");
    transaction.mockRejectedValueOnce(failure);
    await expect(service.request(user.id)).rejects.toBe(failure);
  });

  it("awaits SMTP acceptance and propagates delivery failure without retrying", async () => {
    const failure: MailDeliveryUnavailableError = new MailDeliveryUnavailableError(new Error("SMTP failure"));
    send.mockRejectedValueOnce(failure);
    await expect(service.request(user.id)).rejects.toBe(failure);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
