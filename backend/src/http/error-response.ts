import { ApiProperty, type HeaderObject } from "@nestjs/swagger";

export class ErrorResponse {
  @ApiProperty()
  statusCode!: number;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;
}

export interface ErrorDefinition {
  code: string;
  message: string;
  description: string;
}

export type ErrorStatus = 400 | 401 | 403 | 404 | 413 | 415 | 429 | 500 | 503;

export const ERROR_RESPONSES: Record<ErrorStatus, ErrorDefinition> = {
  400: { code: "INVALID_INPUT", message: "Invalid request input.", description: "Invalid input or malformed JSON." },
  401: {
    code: "INVALID_CREDENTIALS",
    message: "Invalid email or password.",
    description: "Invalid email or password.",
  },
  403: {
    code: "CSRF_REJECTED",
    message: "Request origin rejected.",
    description: "Request origin rejected by CSRF protection.",
  },
  404: { code: "NOT_FOUND", message: "Resource not found.", description: "Resource not found." },
  413: {
    code: "PAYLOAD_TOO_LARGE",
    message: "Request body is too large.",
    description: "Request body exceeds 16 KiB.",
  },
  415: {
    code: "UNSUPPORTED_MEDIA_TYPE",
    message: "Unsupported request format.",
    description: "Only JSON with identity encoding and a supported charset is accepted.",
  },
  429: { code: "RATE_LIMITED", message: "Too many requests.", description: "Request attempt limit reached." },
  500: { code: "INTERNAL_ERROR", message: "An unexpected error occurred.", description: "Unexpected server failure." },
  503: {
    code: "SERVICE_UNAVAILABLE",
    message: "Service temporarily unavailable.",
    description: "Recognized persistence connection failure.",
  },
};

export const NO_STORE_HEADERS: Record<string, HeaderObject> = {
  "Cache-Control": { schema: { type: "string", enum: ["no-store"] } },
};
export const RETRY_AFTER_HEADER: HeaderObject = {
  description: "Seconds until another attempt is allowed.",
  schema: { type: "integer", minimum: 1 },
};
