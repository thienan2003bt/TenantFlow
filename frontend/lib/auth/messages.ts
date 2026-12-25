import type { AuthFailure } from "./types";

/** Maps stable outcomes to UI copy without exposing server messages or dependency details. */
export function failureMessage(failure: AuthFailure): string {
  switch (failure.reason) {
    case "invalid-link":
      return "This verification link is invalid or expired. Request a new email below.";
    case "invalid-input":
      return "Check your email and password. Use 8–128 characters with uppercase, lowercase, a number and a symbol.";
    case "invalid-credentials":
      return "The email or password is incorrect.";
    case "auth-required":
      return "Your session is missing or expired. Sign in to continue.";
    case "forbidden":
      return "This request was blocked. Reload the page and try again.";
    case "rate-limited":
      return `Too many requests. Please wait ${failure.retryAfterSeconds ?? 1} seconds before trying again.`;
    case "unavailable":
      return "The service is temporarily unavailable. Please try again.";
    case "network":
      return "Unable to connect. Check your connection and try again.";
    case "revision-conflict":
      return "Profile changed. Reload it and try again.";
    default:
      return "We could not confirm the result. Please try again or sign in.";
  }
}
