import { applyDecorators, Header, HttpCode, HttpStatus, type Type } from "@nestjs/common";
import { ApiConsumes, ApiOperation, ApiProduces, ApiResponse } from "@nestjs/swagger";
import {
  ERROR_RESPONSES,
  ErrorResponse,
  NO_STORE_HEADERS,
  RETRY_AFTER_HEADER,
  type ErrorStatus,
  type ErrorDefinition,
} from "../http/error-response.js";
import { apiFailure } from "../http/api-response.js";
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
  rateLimit: RateLimitOptions;
  errors: readonly ErrorStatus[];
}
export type AuthOperation = "register" | "login";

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
    RateLimit(policy.rateLimit),
    ApiOperation({ summary: policy.summary, description: policy.description }),
    ApiConsumes("application/json"),
    ApiProduces("application/json"),
    ApiResponse({
      status: policy.status,
      description: policy.successDescription,
      type: policy.response,
      headers:
        operation === "login"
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
      const definition: ErrorDefinition = ERROR_RESPONSES[status];
      const message: string =
        status === 400 ? policy.invalidInputMessage : status === 429 ? policy.rateLimitMessage : definition.message;
      return ApiResponse({
        status,
        type: ErrorResponse,
        description:
          status === 429
            ? policy.rateLimit.limit +
              " admitted requests per socket IP per " +
              policy.rateLimit.windowMs / 1000 +
              " seconds; DTO-invalid requests also count."
            : definition.description,
        example: apiFailure(definition.code, message, status === 429 ? { retryAfterSeconds: 1 } : undefined),
        headers: status === 429 ? { ...NO_STORE_HEADERS, "Retry-After": RETRY_AFTER_HEADER } : NO_STORE_HEADERS,
      });
    }),
  );
}
