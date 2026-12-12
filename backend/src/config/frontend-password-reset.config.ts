import { parseSafeWebUrl } from "../helpers/web-url.js";

export const DEFAULT_FRONTEND_PASSWORD_RESET_URL: string = "http://localhost:3000/auth/reset-password";

/** Validates the configured reset-page destination without exposing its value. */
export function normalizeFrontendPasswordResetUrl(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Invalid FRONTEND_PASSWORD_RESET_URL.");
  }

  let url: URL;

  try {
    url = parseSafeWebUrl(value);
  } catch {
    throw new Error("Invalid FRONTEND_PASSWORD_RESET_URL.");
  }

  if (url.href.includes("?") || url.href.includes("#")) {
    throw new Error("FRONTEND_PASSWORD_RESET_URL must not contain a query or fragment.");
  }

  return url.toString();
}
