import { applyDecorators, HttpStatus } from "@nestjs/common";
import { ApiBody, ApiConsumes } from "@nestjs/swagger";
import { ApiEndpoint } from "../http/api-endpoint.documentation.js";
import type { ApiEndpointPolicy } from "../http/api-endpoint.js";
import { AUTH_REQUIRED_RESPONSE, TENANT_ACCESS_DENIED_RESPONSE } from "../http/error-response.js";
import { CreateTenantDto } from "./dto/create-tenant.dto.js";
import { CreateTenantResponse } from "./dto/tenant-response.dto.js";

export type TenantOperation = "createTenant";

export const TENANT_ENDPOINTS: Record<TenantOperation, ApiEndpointPolicy> = {
  createTenant: {
    path: "/tenants",
    method: "POST",
    status: HttpStatus.CREATED,
    summary: "Create an organization",
    description:
      "Requires an active verified account. Creates the organization and its active owner membership atomically. Duplicate display names are allowed.",
    successDescription: "Organization and owner membership committed; session remains valid.",
    cookie: "issue",
    response: CreateTenantResponse,
    unauthorizedResponse: AUTH_REQUIRED_RESPONSE,
    additionalForbiddenResponse: TENANT_ACCESS_DENIED_RESPONSE,
    invalidInputMessage: "Invalid tenant input.",
    rateLimitMessage: "Too many organization creation attempts.",
    rateLimit: { key: "tenants:create", limit: 5, windowMs: 60_000 },
    errors: [400, 401, 403, 413, 415, 429, 500, 503],
  },
};

/** Apply tenant admission and shared API documentation. */
export function TenantsEndpoint(operation: TenantOperation): MethodDecorator & ClassDecorator {
  return applyDecorators(
    ApiEndpoint(TENANT_ENDPOINTS[operation], true),
    ApiConsumes("application/json"),
    ApiBody({ type: CreateTenantDto, required: true }),
  );
}
