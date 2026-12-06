import { Environment } from "@enums/environment.enum.ts";
import { Inject, Injectable, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Transporter } from "nodemailer";
import nodemailer from "nodemailer";
import { MailDeliveryUnavailableError } from "../errors/mail-delivery-unavailable.error.js";
import { renderVerificationEmail, type VerificationEmailContent } from "./email-verification-template.js";

@Injectable()
export class LocalVerificationMailerService implements OnModuleDestroy {
  private readonly transport: Transporter;

  constructor(@Inject(ConfigService) private readonly config: ConfigService) {
    this.transport = nodemailer.createTransport({
      host: "127.0.0.1",
      port: 1025,
      secure: false,
      ignoreTLS: true,
      connectionTimeout: 3_000,
      greetingTimeout: 3_000,
      socketTimeout: 5_000,
      logger: false,
      debug: false,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  /** Delivers a verification token to the local development mailbox. */
  async send(recipient: string, token: string, expiresAt: Date): Promise<void> {
    const environment: Environment = this.config.getOrThrow<Environment>("NODE_ENV");
    if ([Environment.DEVELOPMENT, Environment.TEST].includes(environment) === false) {
      throw new MailDeliveryUnavailableError();
    }

    try {
      const content: VerificationEmailContent = renderVerificationEmail(token, expiresAt);
      await this.transport.sendMail({
        from: { name: "TenantFlow", address: "no-reply@tenantflow.test" },
        to: { name: "", address: recipient },
        subject: "Verify your TenantFlow email",
        html: content.html,
        text: content.text,
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error: unknown) {
      throw new MailDeliveryUnavailableError(error);
    }
  }

  onModuleDestroy(): void {
    this.transport.close();
  }
}
