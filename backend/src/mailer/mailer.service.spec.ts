import { Environment } from "@enums/environment.enum.ts";
import { ConfigService } from "@nestjs/config";
import nodemailer, { type Transporter } from "nodemailer";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { MailDeliveryUnavailableError } from "../errors/mail-delivery-unavailable.error.js";
import type { MailMessage } from "./mail-message.js";
import { MailerService } from "./mailer.service.js";

const message: MailMessage = {
  to: "Caller@Example.com",
  subject: "An application message",
  html: "<p>Hello</p>",
  text: "Hello",
};
describe("Reusable local mail transport (SMTP doubled)", () => {
  let transport: Transporter;
  let sendMail: MockInstance<Transporter["sendMail"]>;
  let createTransport: MockInstance<typeof nodemailer.createTransport>;
  let service: MailerService;
  beforeEach(() => {
    transport = nodemailer.createTransport({ jsonTransport: true });
    sendMail = vi.spyOn(transport, "sendMail").mockResolvedValue(undefined);
    createTransport = vi.spyOn(nodemailer, "createTransport").mockReturnValue(transport);
    service = new MailerService(new ConfigService({ NODE_ENV: Environment.DEVELOPMENT }));
  });
  afterEach(() => {
    service?.onApplicationShutdown();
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
  it("sends prepared content without depending on auth data or template policy", async () => {
    await service.send(message);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: { name: "TenantFlow", address: "no-reply@tenantflow.test" },
        to: { name: "", address: message.to },
        subject: message.subject,
        html: message.html,
        text: message.text,
        signal: expect.any(AbortSignal),
      }),
    );
  });
  it.each([Environment.PRODUCTION, Environment.PROVISIONING])(
    "rejects local transport use in %s",
    async (environment) => {
      const restricted: MailerService = new MailerService(new ConfigService({ NODE_ENV: environment }));
      try {
        await expect(restricted.send(message)).rejects.toBeInstanceOf(MailDeliveryUnavailableError);
        expect(sendMail).not.toHaveBeenCalled();
      } finally {
        restricted.onApplicationShutdown();
      }
    },
  );
  it("caps a send at ten seconds", async () => {
    const deadline: MockInstance<typeof AbortSignal.timeout> = vi.spyOn(AbortSignal, "timeout");
    await service.send(message);
    expect(deadline).toHaveBeenCalledExactlyOnceWith(10_000);
  });
  it("waits for SMTP completion", async () => {
    let finish!: (value: unknown) => void;
    sendMail.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    let completed: boolean = false;
    const pending: Promise<void> = service.send(message).then(() => {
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
  it("wraps delivery failures once without retrying", async () => {
    const failure: Error = new Error("private SMTP response");
    sendMail.mockRejectedValueOnce(failure);
    await expect(service.send(message)).rejects.toMatchObject({ name: "MailDeliveryUnavailableError", cause: failure });
    expect(sendMail).toHaveBeenCalledTimes(1);
  });
  it("closes the transport on module destruction", () => {
    const close: MockInstance<Transporter["close"]> = vi.spyOn(transport, "close");
    service.onApplicationShutdown();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
