import { ApiProperty, type HeaderObject } from "@nestjs/swagger";
import {
  ApiCode,
  API_FAILURE_CODES,
  ApiResponseBase,
  type ApiResponseEnvelope,
  type FailureCode,
} from "./api-response.js";

export class ErrorResponse extends ApiResponseBase implements ApiResponseEnvelope<null, FailureCode> {
  @ApiProperty({ type: "integer", enum: API_FAILURE_CODES })
  declare code: FailureCode;

  @ApiProperty({ type: Object, nullable: true, enum: [null], example: null })
  data!: null;
}

export interface ErrorDefinition {
  code: FailureCode;
  message: string;
  description: string;
}

export const AUTH_REQUIRED_RESPONSE: ErrorDefinition = {
  code: ApiCode.AUTH_REQUIRED,
  message: "Authentication required.",
  description: "Missing or invalid session.",
};

export const TENANT_ACCESS_DENIED_RESPONSE: ErrorDefinition = {
  code: ApiCode.FORBIDDEN,
  message: "Verify your email before using organizations.",
  description: "The session is valid, but the account is not eligible for tenant operations.",
};

export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 500 | 503;

export const ERROR_RESPONSES: Record<ErrorStatus, ErrorDefinition> = {
  400: {
    code: ApiCode.INVALID_INPUT,
    message: "Invalid request input.",
    description: "Invalid input or malformed JSON.",
  },
  401: {
    code: ApiCode.INVALID_CREDENTIALS,
    message: "Invalid email or password.",
    description: "Invalid email or password.",
  },
  403: {
    code: ApiCode.CSRF_REJECTED,
    message: "Request origin rejected.",
    description: "Request origin rejected by CSRF protection.",
  },
  404: { code: ApiCode.NOT_FOUND, message: "Resource not found.", description: "Resource not found." },
  409: {
    code: ApiCode.REVISION_CONFLICT,
    message: "Profile changed. Reload it and try again.",
    description: "The supplied profile revision is stale.",
  },
  413: {
    code: ApiCode.PAYLOAD_TOO_LARGE,
    message: "Request body is too large.",
    description: "Request body exceeds 16 KiB.",
  },
  415: {
    code: ApiCode.UNSUPPORTED_MEDIA_TYPE,
    message: "Unsupported request format.",
    description: "Only JSON with identity encoding and a supported charset is accepted.",
  },
  429: { code: ApiCode.RATE_LIMITED, message: "Too many requests.", description: "Request attempt limit reached." },
  500: {
    code: ApiCode.INTERNAL_ERROR,
    message: "An unexpected error occurred.",
    description: "Unexpected server failure.",
  },
  503: {
    code: ApiCode.SERVICE_UNAVAILABLE,
    message: "Service temporarily unavailable.",
    description: "A required dependency is temporarily unavailable.",
  },
};

export const NO_STORE_HEADERS: Record<string, HeaderObject> = {
  "Cache-Control": { schema: { type: "string", enum: ["no-store"] } },
};
export const RETRY_AFTER_HEADER: HeaderObject = {
  description: "Seconds until another attempt is allowed.",
  schema: { type: "integer", minimum: 1 },
};
