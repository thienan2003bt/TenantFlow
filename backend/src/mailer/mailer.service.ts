import { Environment } from "@enums/environment.enum.ts";
import { Inject, Injectable, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import nodemailer, { type Transporter } from "nodemailer";
import { MailDeliveryUnavailableError } from "../errors/mail-delivery-unavailable.error.js";
import type { MailMessage } from "./mail-message.js";

@Injectable()
export class MailerService implements OnApplicationShutdown {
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

  /** Sends a prepared message through the local development/test SMTP adapter. */
  async send(message: MailMessage): Promise<void> {
    const environment: Environment = this.config.getOrThrow<Environment>("NODE_ENV");
    if ([Environment.DEVELOPMENT, Environment.TEST].includes(environment) === false) {
      throw new MailDeliveryUnavailableError();
    }

    try {
      await this.transport.sendMail({
        from: { name: "TenantFlow", address: "no-reply@tenantflow.test" },
        to: { name: "", address: message.to },
        subject: message.subject,
        html: message.html,
        text: message.text,
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error: unknown) {
      throw new MailDeliveryUnavailableError(error);
    }
  }

  onApplicationShutdown(): void {
    this.transport.close();
  }
}
