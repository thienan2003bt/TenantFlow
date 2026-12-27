import { Catch, HttpException, HttpStatus, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import type { Request, Response } from "express";
import { AuthInputError } from "../errors/auth-input.error.js";
import { MailDeliveryUnavailableError } from "../errors/mail-delivery-unavailable.error.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { RateLimitError } from "../errors/rate-limit.error.js";
import { TenantAccessDeniedError } from "../errors/tenant-access-denied.error.js";
import { getApiErrorDefinition } from "./api-endpoint.documentation.js";
import type { ApiEndpointPolicy } from "./api-endpoint.js";
import { findApiEndpointPolicy } from "./api-endpoint.registry.js";
import { createFailureResponse, type ApiMeta } from "./api-response.js";
import {
  TENANT_ACCESS_DENIED_RESPONSE,
  type ErrorDefinition,
  type ErrorResponse,
  type ErrorStatus,
} from "./error-response.js";

@Catch()
export class RequestExceptionFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const request: Request = host.switchToHttp().getRequest<Request>();
    const response: Response = host.switchToHttp().getResponse<Response>();
    const endpoint: ApiEndpointPolicy | undefined = findApiEndpointPolicy(request.path, request.method);
    let statusCode: ErrorStatus = HttpStatus.INTERNAL_SERVER_ERROR;
    let status: number | undefined;

    if (error instanceof RateLimitError) {
      status = HttpStatus.TOO_MANY_REQUESTS;
      response.setHeader("Retry-After", String(error.retryAfterSeconds));
    } else if (error instanceof PersistenceUnavailableError || error instanceof MailDeliveryUnavailableError) {
      status = HttpStatus.SERVICE_UNAVAILABLE;
    } else if (error instanceof AuthInputError) {
      status = HttpStatus.BAD_REQUEST;
    } else if (error instanceof HttpException) {
      status = error.getStatus();
    } else if (error instanceof Error && "type" in error) {
      if (error.type === "entity.too.large") {
        status = HttpStatus.PAYLOAD_TOO_LARGE;
      } else if (error.type === "encoding.unsupported" || error.type === "charset.unsupported") {
        status = HttpStatus.UNSUPPORTED_MEDIA_TYPE;
      } else if (
        error.type === "entity.parse.failed" ||
        error.type === "request.aborted" ||
        error.type === "request.size.invalid"
      ) {
        status = HttpStatus.BAD_REQUEST;
      }
    }

    switch (status) {
      case 400:
      case 403:
      case 404:
      case 413:
      case 415:
      case 429:
      case 503:
        statusCode = status;
        break;
      case 409:
      case 401:
        if (endpoint?.errors.includes(status)) {
          statusCode = status;
        }
        break;
    }
    const definition: ErrorDefinition =
      error instanceof TenantAccessDeniedError
        ? TENANT_ACCESS_DENIED_RESPONSE
        : getApiErrorDefinition(endpoint, statusCode);

    const message: string =
      statusCode === 400
        ? (endpoint?.invalidInputMessage ?? definition.message)
        : statusCode === 429
          ? (endpoint?.rateLimitMessage ?? definition.message)
          : definition.message;
    const meta: ApiMeta | undefined =
      error instanceof RateLimitError ? { retryAfterSeconds: error.retryAfterSeconds } : undefined;
    const body: ErrorResponse = createFailureResponse(definition.code, message, meta);
    // Never serialize or log dependency/parser failures; they may contain credentials or raw request bodies.
    response.setHeader("Cache-Control", "no-store");
    response.status(statusCode).json(body);
  }
}
