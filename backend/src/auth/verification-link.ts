import { normalizeFrontendVerificationUrl } from "../config/frontend-verification.config.js";
import { isEmailVerificationToken } from "./email-verification-token.js";

/** Builds a frontend navigation link while keeping proof out of the HTTP request URL. */
export function buildVerificationLink(baseUrl: string, token: string): string {
  if (isEmailVerificationToken(token) === false) {
    throw new Error("Invalid verification proof.");
  }
  const url: URL = new URL(normalizeFrontendVerificationUrl(baseUrl));
  url.hash = new URLSearchParams({ token }).toString();
  return url.toString();
}
