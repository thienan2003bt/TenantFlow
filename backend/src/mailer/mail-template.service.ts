import { Inject, Injectable } from "@nestjs/common";
import { readFileSync } from "node:fs";
import { TemplateRendererService } from "../helpers/template-renderer.service.js";
import { parseSafeWebUrl } from "../helpers/web-url.js";
import type { MailContent } from "./mail-message.js";
import { MailDeliveryUnavailableError } from "../errors/mail-delivery-unavailable.error.js";

@Injectable()
export class MailTemplateService {
  constructor(@Inject(TemplateRendererService) private readonly renderer: TemplateRendererService) {}

  /** Renders the verification button and plain-text navigation link from standalone assets. */
  verification(verificationUrl: string): MailContent {
    const url: URL = parseSafeWebUrl(verificationUrl);
    const values: Readonly<Record<string, string>> = { verificationUrl: url.toString() };
    try {
      const html: string = readFileSync(new URL("./templates/verification-email.html", import.meta.url), "utf8");
      const text: string = readFileSync(new URL("./templates/verification-email.txt", import.meta.url), "utf8");
      if (html.includes("{{verificationUrl}}") === false || text.includes("{{verificationUrl}}") === false) {
        throw new Error("Verification email template is incomplete.");
      }
      return {
        html: this.renderer.renderHtml(html, values),
        text: this.renderer.renderText(text, values),
      };
    } catch (cause: unknown) {
      throw new MailDeliveryUnavailableError(cause);
    }
  }
}
