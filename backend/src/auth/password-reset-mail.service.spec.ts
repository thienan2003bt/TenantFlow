import { ConfigService } from "@nestjs/config";
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { MailDeliveryUnavailableError } from "../errors/mail-delivery-unavailable.error.js";
import { TemplateRendererService } from "../helpers/template-renderer.service.js";
import type { MailMessage } from "../mailer/mail-message.js";
import { MailTemplateService } from "../mailer/mail-template.service.js";
import { MailerService } from "../mailer/mailer.service.js";
import { PasswordResetMailService } from "./password-reset-mail.service.js";

describe("Password reset mail presentation and delivery", () => {
  const token: string = Buffer.alloc(32, 7).toString("base64url");
  const config: ConfigService = new ConfigService({ NODE_ENV: "test" });
  const mailer: MailerService = new MailerService(config);
  const templates: MailTemplateService = new MailTemplateService(new TemplateRendererService());
  const delivery: PasswordResetMailService = new PasswordResetMailService(config, mailer, templates);

  afterEach(() => {
    vi.restoreAllMocks();
    mailer.onApplicationShutdown();
  });

  it("sends reset proof only in a safe navigation link to the supplied stored recipient", async () => {
    const send: MockInstance<MailerService["send"]> = vi.spyOn(mailer, "send").mockResolvedValue(undefined);
    await delivery.sendReset("Stored+mail@example.com", token);
    const message: MailMessage = send.mock.calls[0][0];
    expect(message.to).toBe("Stored+mail@example.com");
    expect(message.subject).toBe("Reset your TenantFlow password");
    expect(message.text).toContain(`http://localhost:3000/auth/reset-password#token=${token}`);
    expect(message.html).toContain("30 minutes");
    expect(message.html.replace(/<[^>]*>/g, "")).not.toContain(token);
    expect(message.html).not.toMatch(/<(script|img|iframe|link)\b/i);
    expect(message.html).not.toContain("{{");
  });

  it("renders a proof-free password-change notice", async () => {
    const send: MockInstance<MailerService["send"]> = vi.spyOn(mailer, "send").mockResolvedValue(undefined);
    await delivery.sendChanged("stored@example.com");
    const message: MailMessage = send.mock.calls[0][0];
    expect(message.subject).toBe("Your TenantFlow password changed");
    expect(message.text).toContain("previous sessions");
    expect(JSON.stringify(message)).not.toContain(token);
    expect(message.html).not.toContain("{{");
    expect(message.text).not.toContain("{{");
  });

  it("propagates uncertain delivery failure without retrying", async () => {
    const failure: MailDeliveryUnavailableError = new MailDeliveryUnavailableError(new Error("private SMTP data"));
    const send: MockInstance<MailerService["send"]> = vi.spyOn(mailer, "send").mockRejectedValue(failure);
    await expect(delivery.sendReset("stored@example.com", token)).rejects.toBe(failure);
    expect(send).toHaveBeenCalledOnce();
  });

  it("escapes URL attribute characters in the HTML reset template", () => {
    expect(templates.passwordReset("https://app.example/reset#one=1&two=2").html).toContain("#one=1&amp;two=2");
  });
});
