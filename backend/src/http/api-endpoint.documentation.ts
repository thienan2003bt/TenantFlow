import { applyDecorators, Header, HttpCode } from "@nestjs/common";
import {
  ApiCookieAuth,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  type ApiResponseOptions,
  type HeaderObject,
} from "@nestjs/swagger";
import type { ApiEndpointDecorator, ApiEndpointPolicy } from "./api-endpoint.js";
import { createFailureResponse } from "./api-response.js";
import {
  ERROR_RESPONSES,
  ErrorResponse,
  NO_STORE_HEADERS,
  RETRY_AFTER_HEADER,
  type ErrorDefinition,
  type ErrorStatus,
} from "./error-response.js";
import { RateLimit } from "./rate-limit.guard.js";

/** Applies shared runtime and OpenAPI response policies to an API endpoint. */
export function ApiEndpoint(
  policy: ApiEndpointPolicy,
  authenticated: boolean = false,
): MethodDecorator & ClassDecorator {
  const decorators: ApiEndpointDecorator[] = [
    HttpCode(policy.status),
    Header("Cache-Control", "no-store"),
    ApiOperation({ summary: policy.summary, description: policy.description }),
    buildApiSuccessDocumentation(policy),
    ...policy.errors.map((status) => buildApiErrorDocumentation(policy, status)),
  ];
  if (policy.response !== undefined) {
    decorators.push(ApiProduces("application/json"));
  }
  if (authenticated) {
    decorators.push(ApiCookieAuth("session"));
  }
  if (policy.rateLimit !== undefined) {
    decorators.push(RateLimit(policy.rateLimit));
  }
  return applyDecorators(...decorators);
}

/** Describes the endpoint's success body and cookie behavior. */
export function buildApiSuccessDocumentation(policy: ApiEndpointPolicy): ApiEndpointDecorator {
  const headers: Record<string, HeaderObject> = { ...NO_STORE_HEADERS };
  if (policy.cookie !== "none") {
    headers["Set-Cookie"] = {
      description:
        policy.cookie === "clear"
          ? "Expires the session cookie using its existing name and scope."
          : "Opaque session credential; tenantflow_session_dev locally, __Host-tenantflow_session with Secure in production. No Domain attribute. Max-Age is remaining lifetime in seconds.",
      schema: { type: "string" },
    };
  }
  const response: ApiResponseOptions = {
    status: policy.status,
    description: policy.successDescription,
    headers,
  };
  if (policy.response !== undefined) {
    response.type = policy.response;
  }
  return ApiResponse(response);
}

/** Selects the safe error definition shared by runtime responses and OpenAPI. */
export function getApiErrorDefinition(policy: ApiEndpointPolicy | undefined, status: ErrorStatus): ErrorDefinition {
  if (status === 401 && policy?.unauthorizedResponse !== undefined) {
    return policy.unauthorizedResponse;
  }
  return ERROR_RESPONSES[status];
}

/** Describes one safe error response and its applicable retry headers. */
export function buildApiErrorDocumentation(policy: ApiEndpointPolicy, status: ErrorStatus): ApiEndpointDecorator {
  const definition: ErrorDefinition = getApiErrorDefinition(policy, status);
  const message: string =
    status === 400 ? policy.invalidInputMessage : status === 429 ? policy.rateLimitMessage : definition.message;
  const description: string =
    status === 429 && policy.rateLimit !== undefined
      ? `${policy.rateLimit.limit} admitted requests per socket IP per ${policy.rateLimit.windowMs / 1000} seconds; DTO-invalid requests also count.`
      : definition.description;

  const additional: ErrorDefinition | undefined = policy.additionalForbiddenResponse;

  if (status === 403 && additional !== undefined) {
    return ApiResponse({
      status,
      type: ErrorResponse,
      description: `${definition.description} ${additional.description}`,
      examples: {
        csrfRejected: {
          summary: definition.description,
          value: createFailureResponse(definition.code, definition.message),
        },
        accessDenied: {
          summary: additional.description,
          value: createFailureResponse(additional.code, additional.message),
        },
      },
      headers: NO_STORE_HEADERS,
    });
  }

  return ApiResponse({
    status,
    type: ErrorResponse,
    description,
    example: createFailureResponse(definition.code, message, status === 429 ? { retryAfterSeconds: 1 } : undefined),
    headers: status === 429 ? { ...NO_STORE_HEADERS, "Retry-After": RETRY_AFTER_HEADER } : NO_STORE_HEADERS,
  });
}
