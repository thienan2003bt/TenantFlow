import { Environment } from "@enums/environment.enum.ts";
import { ConfigService } from "@nestjs/config";
import nodemailer, { type Transporter } from "nodemailer";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { MailDeliveryUnavailableError } from "../errors/mail-delivery-unavailable.error.js";
import * as template from "./email-verification-template.js";
import { LocalVerificationMailerService } from "./local-verification-mailer.service.js";

const token: string = Buffer.alloc(32, 7).toString("base64url");
const expiresAt: Date = new Date("2026-12-06T12:00:00.123Z");

describe("Local verification mail adapter (SMTP doubled)", () => {
  let transport: Transporter;
  let sendMail: MockInstance<Transporter["sendMail"]>;
  let createTransport: MockInstance<typeof nodemailer.createTransport>;
  let service: LocalVerificationMailerService;

  beforeEach(() => {
    transport = nodemailer.createTransport({ jsonTransport: true });
    sendMail = vi.spyOn(transport, "sendMail").mockResolvedValue(undefined);
    createTransport = vi.spyOn(nodemailer, "createTransport").mockReturnValue(transport);
    service = new LocalVerificationMailerService(new ConfigService({ NODE_ENV: Environment.DEVELOPMENT }));
  });
  afterEach(() => {
    service?.onModuleDestroy();
    vi.restoreAllMocks();
  });

  it("uses bounded loopback SMTP with message logging and external content disabled", () => {
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "127.0.0.1",
        port: 1025,
        secure: false,
        ignoreTLS: true,
        logger: false,
        debug: false,
        connectionTimeout: 3_000,
        greetingTimeout: 3_000,
        socketTimeout: 5_000,
        disableFileAccess: true,
        disableUrlAccess: true,
      }),
    );
  });

  it("reads NODE_ENV and sends the standalone HTML and text to the stored recipient", async () => {
    await service.send("Caller@Example.com", token, expiresAt);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: { name: "TenantFlow", address: "no-reply@tenantflow.test" },
        to: { name: "", address: "Caller@Example.com" },
        subject: "Verify your TenantFlow email",
        html: expect.stringContaining(token),
        text: expect.stringContaining(token),
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it.each([Environment.PRODUCTION, Environment.PROVISIONING])(
    "rejects delivery in %s before touching SMTP",
    async (environment) => {
      const restricted: LocalVerificationMailerService = new LocalVerificationMailerService(
        new ConfigService({ NODE_ENV: environment }),
      );
      try {
        await expect(restricted.send("caller@example.com", token, expiresAt)).rejects.toBeInstanceOf(
          MailDeliveryUnavailableError,
        );
        expect(sendMail).not.toHaveBeenCalled();
      } finally {
        restricted.onModuleDestroy();
      }
    },
  );

  it("caps a send at ten seconds", async () => {
    const deadline: MockInstance<typeof AbortSignal.timeout> = vi.spyOn(AbortSignal, "timeout");
    await service.send("caller@example.com", token, expiresAt);
    expect(deadline).toHaveBeenCalledExactlyOnceWith(10_000);
  });

  it("keeps the operation pending until the SMTP promise settles", async () => {
    let finish!: (value: unknown) => void;
    sendMail.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    let completed: boolean = false;
    const pending: Promise<void> = service.send("caller@example.com", token, expiresAt).then(() => {
      completed = true;
    });
    try {
      expect(completed).toBe(false);
    } finally {
      finish({});
      await pending;
    }
    expect(completed).toBe(true);
  });

  it("wraps SMTP failures once without retrying or exposing them as success", async () => {
    const failure: Error = new Error("private SMTP response");
    sendMail.mockRejectedValueOnce(failure);
    await expect(service.send("caller@example.com", token, expiresAt)).rejects.toMatchObject({
      name: "MailDeliveryUnavailableError",
      cause: failure,
    });
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("fails closed if an email asset cannot be rendered", async () => {
    const failure: Error = new Error("missing template asset");
    vi.spyOn(template, "renderVerificationEmail").mockImplementationOnce(() => {
      throw failure;
    });
    await expect(service.send("caller@example.com", token, expiresAt)).rejects.toMatchObject({ cause: failure });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("closes the transport on module destruction", () => {
    const close: MockInstance<Transporter["close"]> = vi.spyOn(transport, "close");
    service.onModuleDestroy();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
