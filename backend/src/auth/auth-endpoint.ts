import { applyDecorators, Header, HttpCode, HttpStatus, type Type } from "@nestjs/common";
import { ApiCookieAuth, ApiOperation } from "@nestjs/swagger";
import { AUTH_REQUIRED_RESPONSE, type ErrorDefinition, type ErrorStatus } from "../http/error-response.js";
import { RateLimit, type RateLimitOptions } from "../http/rate-limit.guard.js";
import {
  buildAuthErrorDocumentation,
  buildAuthRequestDocumentation,
  buildAuthSuccessDocumentation,
  type AuthEndpointDecorator,
} from "./auth-endpoint.documentation.js";
import {
  EmailVerifiedResponse,
  LoginAcceptedResponse,
  PasswordChangedResponse,
  PasswordResetRequestResponse,
  PasswordResetResponse,
  RegistrationAcceptedResponse,
  VerificationRequestAcceptedResponse,
} from "./dto/auth-response.dto.js";

export interface AuthEndpointPolicy {
  path: string;
  status: HttpStatus;
  summary: string;
  description: string;
  successDescription: string;
  requestBody: "credentials" | "token" | "empty" | "none" | "passwordReset" | "email" | "passwordChange";
  cookie: "issue" | "clear" | "none";
  response?: Type<unknown>;
  unauthorizedResponse?: ErrorDefinition;
  invalidInputMessage: string;
  rateLimitMessage: string;
  rateLimit?: RateLimitOptions;
  errors: readonly ErrorStatus[];
}
export type AuthOperation =
  | "register"
  | "login"
  | "me"
  | "logout"
  | "logoutAll"
  | "verifyEmail"
  | "requestVerification"
  | "confirmPasswordReset"
  | "requestPasswordReset"
  | "changePassword";

export const AUTH_ENDPOINTS: Record<AuthOperation, AuthEndpointPolicy> = {
  register: {
    requestBody: "credentials",
    cookie: "none",
    path: "/auth/register",
    status: HttpStatus.ACCEPTED,
    summary: "Request local account registration",
    description:
      "Creates a pending account atomically. New and duplicate canonical emails receive the same response; duplicates preserve credentials. No session is issued. New accounts attempt verification delivery after commit; duplicates send no email. Acceptance does not promise delivery. Only email and password fields are accepted.",
    successDescription: "Registration accepted, including an existing canonical email.",
    response: RegistrationAcceptedResponse,
    invalidInputMessage: "Invalid registration input.",
    rateLimitMessage: "Too many registration attempts.",
    rateLimit: { key: "auth:register", limit: 5, windowMs: 3_600_000 },
    errors: [400, 403, 413, 415, 429, 500, 503],
  },
  login: {
    requestBody: "credentials",
    cookie: "issue",
    path: "/auth/login",
    status: HttpStatus.OK,
    summary: "Sign in with local account credentials",
    description:
      "Checks the supplied credentials and rechecks current eligibility and credential state transactionally. Persists an opaque session and sets an HttpOnly cookie only after commit. Returns safe caller fields in data.user.",
    successDescription: "Login accepted; session issued through an HttpOnly, SameSite=Lax cookie with Path=/.",
    response: LoginAcceptedResponse,
    invalidInputMessage: "Invalid request input.",
    rateLimitMessage: "Too many login attempts.",
    rateLimit: { key: "auth:login", limit: 10, windowMs: 60_000 },
    errors: [400, 401, 403, 413, 415, 429, 500, 503],
  },
  me: {
    unauthorizedResponse: AUTH_REQUIRED_RESPONSE,
    requestBody: "none",
    cookie: "issue",
    path: "/auth/me",
    status: HttpStatus.OK,
    summary: "Read the current authenticated user",
    description: "Resolves the session, renews idle expiry and returns current caller data.",
    successDescription: "Current caller returned; session cookie refreshed.",
    response: LoginAcceptedResponse,
    invalidInputMessage: "Invalid request input.",
    rateLimitMessage: "Too many requests.",
    errors: [401, 500, 503],
  },
  logout: {
    requestBody: "empty",
    cookie: "clear",
    path: "/auth/logout",
    status: HttpStatus.NO_CONTENT,
    summary: "Sign out of the current session",
    description:
      "Accepts an empty body or empty JSON object. Revokes the matching session before clearing its cookie. Missing or invalid credentials also succeed.",
    successDescription: "Current session signed out; session cookie cleared.",
    invalidInputMessage: "Invalid request input.",
    rateLimitMessage: "Too many requests.",
    errors: [400, 403, 413, 415, 500, 503],
  },
  logoutAll: {
    unauthorizedResponse: AUTH_REQUIRED_RESPONSE,
    requestBody: "empty",
    cookie: "clear",
    path: "/auth/logout-all",
    status: HttpStatus.NO_CONTENT,
    summary: "Sign out of every account session",
    description:
      "Requires a valid session. Rechecks the account and requesting session, revokes all account sessions atomically and clears the browser cookie after commit. Accepts no body or an empty JSON object. Fresh login remains possible.",
    successDescription: "All current account sessions revoked; requesting session cookie cleared.",
    invalidInputMessage: "Invalid sign-out-everywhere request.",
    rateLimitMessage: "Too many sign-out-everywhere attempts.",
    rateLimit: { key: "auth:logout-all", limit: 10, windowMs: 60_000 },
    errors: [400, 401, 403, 413, 415, 429, 500, 503],
  },
  verifyEmail: {
    requestBody: "token",
    cookie: "none",
    path: "/auth/email-verification/confirm",
    status: HttpStatus.OK,
    summary: "Confirm ownership of an account email",
    description:
      "Consumes a valid verification token and activates its pending account atomically. Revokes existing sessions. No session is required or issued.",
    successDescription: "Email verified. Sign in again to continue.",
    response: EmailVerifiedResponse,
    invalidInputMessage: "Invalid or expired verification link.",
    rateLimitMessage: "Too many verification attempts.",
    rateLimit: {
      key: "auth:email-verification:confirm",
      limit: 10,
      windowMs: 60_000,
    },
    errors: [400, 403, 413, 415, 429, 500, 503],
  },
  requestVerification: {
    unauthorizedResponse: AUTH_REQUIRED_RESPONSE,
    requestBody: "empty",
    cookie: "issue",
    path: "/auth/email-verification/request",
    status: HttpStatus.ACCEPTED,
    summary: "Request an email verification message",
    description:
      "Uses the authenticated account's stored email. Issues a verification token for an eligible pending account, subject to account limits. Repeated or unnecessary requests receive the same accepted response.",
    successDescription: "Verification request accepted.",
    response: VerificationRequestAcceptedResponse,
    invalidInputMessage: "Invalid verification request.",
    rateLimitMessage: "Too many verification requests.",
    rateLimit: {
      key: "auth:email-verification:request",
      limit: 10,
      windowMs: 60_000,
    },
    errors: [400, 401, 403, 413, 415, 429, 500, 503],
  },
  confirmPasswordReset: {
    requestBody: "passwordReset",
    cookie: "none",
    path: "/auth/password-reset/confirm",
    status: HttpStatus.OK,
    summary: "Replace a forgotten password.",
    description:
      "Consumes valid reset proof, replaces the password, invalidates other reset links and revokes every session atomically. Account status and email verification are preserved.",
    successDescription: "Password replaced. Sign in again to continue.",
    response: PasswordResetResponse,
    invalidInputMessage: "Invalid password reset input or link.",
    rateLimitMessage: "Too many password reset attempts.",
    rateLimit: {
      key: "auth:password-reset:confirm",
      limit: 10,
      windowMs: 60_000,
    },
    errors: [400, 403, 413, 415, 429, 500, 503],
  },
  requestPasswordReset: {
    requestBody: "email",
    cookie: "none",
    path: "/auth/password-reset/request",
    status: HttpStatus.ACCEPTED,
    summary: "Request password reset instructions",
    description:
      "Admits background recovery work. Unknown, ineligible and quota-suppressed accounts receive the same accepted response. Acceptance does not guarantee delivery.",
    successDescription: "Password reset request accepted.",
    response: PasswordResetRequestResponse,
    invalidInputMessage: "Invalid password reset request.",
    rateLimitMessage: "Too many password reset requests.",
    rateLimit: {
      key: "auth:password-reset:request",
      limit: 10,
      windowMs: 60_000,
    },
    errors: [400, 403, 413, 415, 429, 500, 503],
  },
  changePassword: {
    unauthorizedResponse: AUTH_REQUIRED_RESPONSE,
    requestBody: "passwordChange",
    cookie: "clear",
    path: "/auth/password/change",
    status: HttpStatus.OK,
    summary: "Change the authenticated account password",
    description: `Requires the current password and a valid session.
      Replaces the password, invalidates outstanding reset links and revokes every session atomically.
      Preserves account status and verification.
      Requires fresh login afterward.`,
    successDescription: "Password changed; session cookie cleared.",
    response: PasswordChangedResponse,
    invalidInputMessage: "Invalid password change input or current password.",
    rateLimitMessage: "Too many password change attempts.",
    rateLimit: {
      key: "auth:password:change",
      limit: 10,
      windowMs: 60_000,
    },
    errors: [400, 401, 403, 413, 415, 429, 500, 503],
  },
};

export function findAuthEndpointPolicy(path: string): AuthEndpointPolicy | undefined {
  const normalized: string = path.toLowerCase().replace(/\/$/, "");
  return Object.values(AUTH_ENDPOINTS).find((policy) => policy.path === normalized);
}

/** Composes the selected endpoint's admission and response documentation. */
export function AuthEndpoint(operation: AuthOperation): MethodDecorator & ClassDecorator {
  const AUTHENTICATED_COOKIE_OPERATIONS: string[] = ["me", "requestVerification", "changePassword", "logoutAll"];

  const policy: AuthEndpointPolicy = AUTH_ENDPOINTS[operation];
  const decorators: AuthEndpointDecorator[] = [
    HttpCode(policy.status),
    Header("Cache-Control", "no-store"),
    ApiOperation({ summary: policy.summary, description: policy.description }),
    ...buildAuthRequestDocumentation(policy),
    buildAuthSuccessDocumentation(policy),
    ...policy.errors.map((status) => buildAuthErrorDocumentation(policy, status)),
  ];

  if (AUTHENTICATED_COOKIE_OPERATIONS.includes(operation) === true) {
    decorators.push(ApiCookieAuth("session"));
  }

  if (policy.rateLimit !== undefined) {
    decorators.push(RateLimit(policy.rateLimit));
  }

  return applyDecorators(...decorators);
}

export { getAuthErrorDefinition } from "./auth-endpoint.documentation.js";
