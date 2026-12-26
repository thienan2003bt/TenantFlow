import { applyDecorators, HttpStatus } from "@nestjs/common";
import { ApiBody, ApiConsumes, ApiParam, ApiQuery } from "@nestjs/swagger";
import { ApiEndpoint } from "../http/api-endpoint.documentation.js";
import type { ApiEndpointPolicy } from "../http/api-endpoint.js";
import { AUTH_REQUIRED_RESPONSE, TENANT_ACCESS_DENIED_RESPONSE } from "../http/error-response.js";
import { CreateTenantDto } from "./dto/create-tenant.dto.js";
import { CreateTenantResponse, GetTenantResponse, ListTenantResponse } from "./dto/tenant-response.dto.js";

export type TenantOperation = "createTenant" | "listTenants" | "getTenant";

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
  listTenants: {
    path: "/tenants",
    method: "GET",
    status: HttpStatus.OK,
    summary: "List accessible organizations",
    description: "Returns a bounded list through the caller's active memberships. UUID ordering is not a snapshot.",
    successDescription: "Accessible organizations returned.",
    cookie: "issue",
    response: ListTenantResponse,
    unauthorizedResponse: AUTH_REQUIRED_RESPONSE,
    additionalForbiddenResponse: TENANT_ACCESS_DENIED_RESPONSE,
    invalidInputMessage: "Invalid tenant input.",
    rateLimitMessage: "Too many organization list requests.",
    rateLimit: {
      key: "tenants:list",
      limit: 30,
      windowMs: 60_000,
    },
    errors: [400, 401, 403, 429, 500, 503],
  },
  getTenant: {
    path: "/tenants/:tenantId",
    method: "GET",
    status: HttpStatus.OK,
    summary: "Read an accessible organization",
    description: "Missing, unavailable and foreign organizations share the same safe 404 response.",
    successDescription: "Accessible organization returned.",
    cookie: "issue",
    response: GetTenantResponse,
    unauthorizedResponse: AUTH_REQUIRED_RESPONSE,
    additionalForbiddenResponse: TENANT_ACCESS_DENIED_RESPONSE,
    invalidInputMessage: "Invalid tenant input.",
    rateLimitMessage: "Too many organization reads.",
    rateLimit: {
      key: "tenants:read",
      limit: 30,
      windowMs: 60_000,
    },
    errors: [400, 401, 403, 404, 429, 500, 503],
  },
};

/** Apply tenant admission and shared API documentation. */
export function TenantsEndpoint(operation: TenantOperation): MethodDecorator & ClassDecorator {
  const shared: MethodDecorator & ClassDecorator = ApiEndpoint(TENANT_ENDPOINTS[operation], true);

  if (operation === "createTenant") {
    return applyDecorators(shared, ApiConsumes("application/json"), ApiBody({ type: CreateTenantDto, required: true }));
  }

  if (operation === "listTenants") {
    return applyDecorators(
      shared,
      ApiQuery({
        name: "limit",
        required: false,
        schema: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 20,
        },
      }),
      ApiQuery({
        name: "after",
        required: false,
        type: String,
        format: "uuid",
      }),
    );
  }

  return applyDecorators(
    shared,
    ApiParam({
      name: "tenantId",
      type: String,
      format: "uuid",
    }),
  );
}
