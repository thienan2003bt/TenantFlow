import type { HttpStatus, Type } from "@nestjs/common";
import type { ErrorDefinition, ErrorStatus } from "./error-response.js";
import type { RateLimitOptions } from "./rate-limit.guard.js";

export interface ApiEndpointPolicy {
  path: string;
  method?: "GET" | "POST" | "PATCH";
  status: HttpStatus;
  summary: string;
  description: string;
  successDescription: string;
  cookie: "issue" | "clear" | "none";
  response?: Type<unknown>;
  unauthorizedResponse?: ErrorDefinition;
  additionalForbiddenResponse?: ErrorDefinition;
  invalidInputMessage: string;
  rateLimitMessage: string;
  rateLimit?: RateLimitOptions;
  errors: readonly ErrorStatus[];
}
export type ApiEndpointDecorator = MethodDecorator | ClassDecorator;
