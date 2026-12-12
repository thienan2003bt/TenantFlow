import { normalizeFrontendPasswordResetUrl } from "../config/frontend-password-reset.config.js";
import { isPasswordResetToken } from "./password-reset-token.js";

/** Builds a navigation link with reset proof confined to its fragment. */
export function buildPasswordResetLink(baseUrl: string, token: string): string {
  if (isPasswordResetToken(token) === false) {
    throw new Error("Invalid password reset proof.");
  }

  const url: URL = new URL(normalizeFrontendPasswordResetUrl(baseUrl));
  url.hash = new URLSearchParams({ token }).toString();
  return url.toString();
}
