import { parseSafeWebUrl } from "../helpers/web-url.js";

export const DEFAULT_FRONTEND_VERIFICATION_URL: string = "http://localhost:3000/auth/verify-email";

/** Validates the server-owned frontend page base before a verification secret is attached. */
export function normalizeFrontendVerificationUrl(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("FRONTEND_VERIFICATION_URL must be an absolute web URL.");
  }
  let url: URL;
  try {
    url = parseSafeWebUrl(value);
  } catch {
    throw new Error("FRONTEND_VERIFICATION_URL requires absolute HTTPS or loopback HTTP without credentials.");
  }
  if (url.href.includes("?") || url.href.includes("#")) {
    throw new Error("FRONTEND_VERIFICATION_URL must not contain a query or fragment.");
  }
  return url.toString();
}
