import { applyDecorators, Header, HttpCode, HttpStatus, type Type } from "@nestjs/common";
import { ApiConsumes, ApiProduces, ApiResponse, ApiOperation } from "@nestjs/swagger";
import { apiFailure } from "../http/api-response.js";
import {
  AUTH_REQUIRED_RESPONSE,
  ERROR_RESPONSES,
  ErrorResponse,
  NO_STORE_HEADERS,
  RETRY_AFTER_HEADER,
  type ErrorDefinition,
  type ErrorStatus,
} from "../http/error-response.js";
import { RateLimit, type RateLimitOptions } from "../http/rate-limit.guard.js";
import { LoginAcceptedResponse, RegistrationAcceptedResponse } from "./dto/auth-response.dto.js";

export interface AuthEndpointPolicy {
  path: string;
  status: HttpStatus;
  summary: string;
  description: string;
  successDescription: string;
  response: Type<unknown>;
  invalidInputMessage: string;
  rateLimitMessage: string;
  rateLimit?: RateLimitOptions;
  errors: readonly ErrorStatus[];
}
export type AuthOperation = "register" | "login" | "me";

export const AUTH_ENDPOINTS: Record<AuthOperation, AuthEndpointPolicy> = {
  register: {
    path: "/auth/register",
    status: HttpStatus.ACCEPTED,
    summary: "Request local account registration",
    description:
      "Creates a pending account atomically. New and duplicate canonical emails receive the same response; duplicates preserve credentials. No session or email is issued. Only email and password fields are accepted.",
    successDescription: "Registration accepted, including an existing canonical email.",
    response: RegistrationAcceptedResponse,
    invalidInputMessage: "Invalid registration input.",
    rateLimitMessage: "Too many registration attempts.",
    rateLimit: { key: "auth:register", limit: 5, windowMs: 3_600_000 },
    errors: [400, 403, 413, 415, 429, 500, 503],
  },
  login: {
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
};

export function authEndpointForPath(path: string): AuthEndpointPolicy | undefined {
  const normalized: string = path.toLowerCase().replace(/\/$/, "");
  return Object.values(AUTH_ENDPOINTS).find((policy) => policy.path === normalized);
}

/** Keep runtime admission policy and its OpenAPI description together. */
export function AuthEndpoint(operation: AuthOperation): MethodDecorator & ClassDecorator {
  const policy: AuthEndpointPolicy = AUTH_ENDPOINTS[operation];
  return applyDecorators(
    HttpCode(policy.status),
    Header("Cache-Control", "no-store"),
    ...(policy.rateLimit === undefined ? [] : [RateLimit(policy.rateLimit)]),
    ...(operation === "me" ? [] : [ApiConsumes("application/json")]),
    ApiOperation({ summary: policy.summary, description: policy.description }),
    ApiProduces("application/json"),
    ApiResponse({
      status: policy.status,
      description: policy.successDescription,
      type: policy.response,
      headers: ["login", "me"].includes(operation)
        ? {
            ...NO_STORE_HEADERS,
            "Set-Cookie": {
              description:
                "Opaque session credential; tenantflow_session_dev locally, __Host-tenantflow_session with Secure in production. No Domain attribute. Max-Age is remaining lifetime in seconds.",
              schema: { type: "string" },
            },
          }
        : NO_STORE_HEADERS,
    }),
    ...policy.errors.map((status) => {
      const definition: ErrorDefinition = authErrorDefinition(policy, status);

      const message: string =
        status === 400 ? policy.invalidInputMessage : status === 429 ? policy.rateLimitMessage : definition.message;

      const description: string =
        status === 429 && policy.rateLimit !== undefined
          ? `${policy.rateLimit.limit} admitted requests per socket IP per ${
              policy.rateLimit.windowMs / 1000
            } seconds; DTO-invalid requests also count.`
          : definition.description;

      return ApiResponse({
        status,
        type: ErrorResponse,
        description,
        example: apiFailure(definition.code, message, status === 429 ? { retryAfterSeconds: 1 } : undefined),
        headers: status === 429 ? { ...NO_STORE_HEADERS, "Retry-After": RETRY_AFTER_HEADER } : NO_STORE_HEADERS,
      });
    }),
  );
}

export function authErrorDefinition(policy: AuthEndpointPolicy | undefined, status: ErrorStatus): ErrorDefinition {
  if (status === 401 && policy?.path === AUTH_ENDPOINTS.me.path) {
    return AUTH_REQUIRED_RESPONSE;
  }
  return ERROR_RESPONSES[status];
}
