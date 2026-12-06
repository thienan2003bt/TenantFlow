import type { MailMessage } from "../../src/mailer/mail-message.js";

/** Reads synthetic verification proof from the actual plain-text link produced by the mail template. */
export function verificationTokenFromMessage(message: MailMessage): string {
  const link: string | undefined = message.text.match(/https?:\/\/\S+/)?.[0];
  if (link === undefined) {
    throw new Error("Expected a verification navigation link.");
  }
  const url: URL = new URL(link);
  if (url.search !== "") {
    throw new Error("Proof must not be in a query string.");
  }
  const token: string | null = new URLSearchParams(url.hash.slice(1)).get("token");
  if (token === null) {
    throw new Error("Expected verification proof in the fragment.");
  }
  return token;
}
