import {
  ApiBody,
  ApiConsumes,
  ApiProduces,
  ApiResponse,
  type ApiResponseOptions,
  type HeaderObject,
} from "@nestjs/swagger";
import { createFailureResponse } from "../http/api-response.js";
import {
  ERROR_RESPONSES,
  ErrorResponse,
  NO_STORE_HEADERS,
  RETRY_AFTER_HEADER,
  type ErrorDefinition,
  type ErrorStatus,
} from "../http/error-response.js";
import type { AuthEndpointPolicy } from "./auth-endpoint.js";

export type AuthEndpointDecorator = MethodDecorator | ClassDecorator;

/** Describes the request body and the endpoint's successful response media type. */
export function buildAuthRequestDocumentation(policy: AuthEndpointPolicy): AuthEndpointDecorator[] {
  const decorators: AuthEndpointDecorator[] = [];
  if (policy.requestBody !== "none") {
    decorators.push(ApiConsumes("application/json"));
  }
  if (policy.requestBody === "empty") {
    decorators.push(
      ApiBody({
        required: false,
        description: "Omit the body or send an empty JSON object.",
        schema: { type: "object", additionalProperties: false, maxProperties: 0 },
      }),
    );
  }
  if (policy.response !== undefined) {
    decorators.push(ApiProduces("application/json"));
  }
  return decorators;
}

/** Describes the endpoint's success body and cookie behavior. */
export function buildAuthSuccessDocumentation(policy: AuthEndpointPolicy): AuthEndpointDecorator {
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
export function getAuthErrorDefinition(policy: AuthEndpointPolicy | undefined, status: ErrorStatus): ErrorDefinition {
  if (status === 401 && policy?.unauthorizedResponse !== undefined) {
    return policy.unauthorizedResponse;
  }
  return ERROR_RESPONSES[status];
}

/** Describes one safe error response and its applicable retry headers. */
export function buildAuthErrorDocumentation(policy: AuthEndpointPolicy, status: ErrorStatus): AuthEndpointDecorator {
  const definition: ErrorDefinition = getAuthErrorDefinition(policy, status);
  const message: string =
    status === 400 ? policy.invalidInputMessage : status === 429 ? policy.rateLimitMessage : definition.message;
  const description: string =
    status === 429 && policy.rateLimit !== undefined
      ? `${policy.rateLimit.limit} admitted requests per socket IP per ${policy.rateLimit.windowMs / 1000} seconds; DTO-invalid requests also count.`
      : definition.description;
  return ApiResponse({
    status,
    type: ErrorResponse,
    description,
    example: createFailureResponse(definition.code, message, status === 429 ? { retryAfterSeconds: 1 } : undefined),
    headers: status === 429 ? { ...NO_STORE_HEADERS, "Retry-After": RETRY_AFTER_HEADER } : NO_STORE_HEADERS,
  });
}
