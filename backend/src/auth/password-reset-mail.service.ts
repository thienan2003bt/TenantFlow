import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DEFAULT_FRONTEND_PASSWORD_RESET_URL } from "../config/frontend-password-reset.config.js";
import { MailContent } from "../mailer/mail-message.js";
import { MailTemplateService } from "../mailer/mail-template.service.js";
import { MailerService } from "../mailer/mailer.service.js";
import { buildPasswordResetLink } from "./password-reset-links.js";

@Injectable()
export class PasswordResetMailService {
  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(MailerService) private readonly mailerService: MailerService,
    @Inject(MailTemplateService) private readonly mailTemplateService: MailTemplateService,
  ) {}

  /** Sends committed reset proof to the stored account recipient. */
  async sendReset(recipient: string, token: string): Promise<void> {
    const baseUrl: string = this.configService.get<string>(
      "FRONTEND_PASSWORD_RESET_URL",
      DEFAULT_FRONTEND_PASSWORD_RESET_URL,
    );
    const resetUrl: string = buildPasswordResetLink(baseUrl, token);
    const content: MailContent = this.mailTemplateService.passwordReset(resetUrl);

    await this.mailerService.send({
      to: recipient,
      subject: "Reset your TenantFlow password",
      ...content,
    });
  }

  /** Sends a password-change notice containing no reset proof. */
  async sendChanged(recipient: string): Promise<void> {
    const content: MailContent = this.mailTemplateService.passwordChanged();

    await this.mailerService.send({
      to: recipient,
      subject: "Your TenantFlow password changed",
      ...content,
    });
  }
}
