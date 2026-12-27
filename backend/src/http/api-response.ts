import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

/** Public outcome families: 1xxx success, 2xxx request/auth failure, 3xxx service failure.
 * The last three digits identify an assigned outcome, not an HTTP status or physical infrastructure layer.
 * These values are API contracts; never renumber/reuse them or expose native dependency error codes. */
export enum ApiCode {
  OK = 1001,
  ACCEPTED = 1002,
  INVALID_INPUT = 2001,
  INVALID_CREDENTIALS = 2002,
  AUTH_REQUIRED = 2003,
  CSRF_REJECTED = 2004,
  NOT_FOUND = 2005,
  PAYLOAD_TOO_LARGE = 2006,
  UNSUPPORTED_MEDIA_TYPE = 2007,
  RATE_LIMITED = 2008,
  REVISION_CONFLICT = 2009,
  FORBIDDEN = 2010,
  INTERNAL_ERROR = 3001,
  SERVICE_UNAVAILABLE = 3002,
}
export type ApiMeta = Readonly<Record<string, unknown>>;
export type SuccessCode = ApiCode.OK | ApiCode.ACCEPTED;
export type FailureCode = Exclude<ApiCode, SuccessCode>;
export const API_FAILURE_CODES: FailureCode[] = Object.values(ApiCode).filter(
  (code): code is FailureCode => typeof code === "number" && code >= 2000,
);

export interface ApiResponseEnvelope<T, C extends ApiCode = ApiCode> {
  code: C;
  message: string;
  data: T;
  meta?: ApiMeta;
}

/** Shared OpenAPI envelope fields; concrete DTOs declare their own data schema. */
export class ApiResponseBase {
  @ApiProperty({ type: "integer", enum: ApiCode, example: ApiCode.OK })
  code!: ApiCode;

  @ApiProperty({ example: "OK" })
  message!: string;

  @ApiPropertyOptional({ type: "object", additionalProperties: true })
  meta?: ApiMeta;
}

export function createSuccessResponse<T>(
  data: T,
  options?: { code?: ApiCode.OK; message?: string; meta?: ApiMeta },
): ApiResponseEnvelope<T, ApiCode.OK>;
export function createSuccessResponse<T>(
  data: T,
  options: { code: ApiCode.ACCEPTED; message?: string; meta?: ApiMeta },
): ApiResponseEnvelope<T, ApiCode.ACCEPTED>;
export function createSuccessResponse<T>(
  data: T,
  options: { code?: SuccessCode; message?: string; meta?: ApiMeta } = {},
): ApiResponseEnvelope<T> {
  if (data === undefined) {
    throw new Error("API response data must be explicit; use null for an empty result.");
  }
  return {
    code: options.code ?? ApiCode.OK,
    message: options.message ?? "OK",
    data,
    ...(options.meta === undefined ? {} : { meta: options.meta }),
  };
}

export function createFailureResponse(
  code: FailureCode,
  message: string,
  meta?: ApiMeta,
): ApiResponseEnvelope<null, FailureCode> {
  return { code, message, data: null, ...(meta === undefined ? {} : { meta }) };
}
