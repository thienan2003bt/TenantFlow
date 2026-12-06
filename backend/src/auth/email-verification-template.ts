import { readFileSync } from "node:fs";
import { isEmailVerificationToken } from "./email-verification-token.js";

export interface VerificationEmailContent {
  html: string;
  text: string;
}

/** Renders the standalone email assets using validated, HTML-safe token and ISO date values. */
export function renderVerificationEmail(token: string, expiresAt: Date): VerificationEmailContent {
  if (isEmailVerificationToken(token) === false || Number.isFinite(expiresAt.getTime()) === false) {
    throw new Error("Invalid verification email content.");
  }
  const expiry: string = expiresAt.toISOString();

  function render(filename: string): string {
    const template: string = readFileSync(new URL(`./templates/${filename}`, import.meta.url), "utf8");
    if (template.includes("{{token}}") === false || template.includes("{{expiresAt}}") === false) {
      throw new Error("Verification email template is incomplete.");
    }
    const rendered: string = template.replaceAll("{{token}}", token).replaceAll("{{expiresAt}}", expiry);
    if (rendered.includes("{{") || rendered.includes("}}")) {
      throw new Error("Verification email template has an unknown placeholder.");
    }
    return rendered;
  }

  return { html: render("verification-email.html"), text: render("verification-email.txt") };
}
