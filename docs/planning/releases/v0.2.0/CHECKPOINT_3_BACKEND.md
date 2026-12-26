# Checkpoint 3 - Scoped tenant reads

Status: implemented and reviewed; the missing detail controller route was repaired. The full backend offline gate passes
818 unit/281 HTTP cases. The retained examples explain the implementation order; source files own exact names and signatures.
Run npm.cmd run test:db from backend/ with Docker available for the 34 prepared tenant SQL cases and migration checks.
SQL acceptance remains pending. Confirm disposable container/storage cleanup; preserve retained databases and migration history.

Objective: GET /tenants returns a bounded caller-owned list; GET /tenants/:tenantId returns one accessible organization.
Follow controller → service → helpers → database. All paths below are relative to backend/.

## 1. Controller and response contracts

In src/tenants/dto/tenant-response.dto.ts, retain existing classes and append:

```typescript
export class GetTenantResponse extends CreateTenantResponse {}

export class TenantListResponseData {
  @ApiProperty({ type: [TenantAccessResponse] })
  items!: TenantAccessResponse[];
  @ApiProperty({ type: String, format: "uuid", nullable: true })
  nextCursor!: string | null;
}

export class ListTenantsResponse extends ApiResponseBase
  implements ApiResponseEnvelope<TenantListResponseData, ApiCode.OK> {
  @ApiProperty({ type: "integer", enum: [ApiCode.OK], example: ApiCode.OK })
  declare code: ApiCode.OK;
  @ApiProperty({ example: "OK" })
  declare message: string;
  @ApiProperty({ type: TenantListResponseData })
  data!: TenantListResponseData;
}
```

In tenants.controller.ts, add Get, Param and Query to Nest imports; import ListTenantsDto,
GetTenantResponse and ListTenantsResponse. Import ApiCode and type ApiResponseEnvelope with createSuccessResponse.
Keep POST unchanged; add these methods inside the controller:

```typescript
@Get()
@TenantsEndpoint("listTenants")
@UseGuards(SessionGuard)
async listTenants(
  @Req() request: SessionRequest,
  @Query() input: ListTenantsDto,
  @Res({ passthrough: true }) response: unknown,
): Promise<ListTenantsResponse> {
  return this.readResponse(request, response, (caller) => this.tenantService.listTenants(caller, input));
}

@Get(":tenantId")
@TenantsEndpoint("getTenant")
@UseGuards(SessionGuard)
async getTenant(
  @Req() request: SessionRequest,
  @Param("tenantId") tenantId: string,
  @Res({ passthrough: true }) response: unknown,
): Promise<GetTenantResponse> {
  return this.readResponse(request, response, (caller) => this.tenantService.getTenant(caller, tenantId));
}

private async readResponse<T>(
  request: SessionRequest,
  response: unknown,
  work: (caller: AuthenticatedCaller) => Promise<T>,
): Promise<ApiResponseEnvelope<T, ApiCode.OK>> {
  const caller: AuthenticatedCaller | undefined = request.caller;
  if (caller === undefined) {
    this.sessionCookieService.clear(response);
    throw new UnauthorizedException();
  }
  try {
    const data: T = await work(caller);
    return createSuccessResponse(data);
  } catch (error: unknown) {
    if (error instanceof UnauthorizedException) {
      this.sessionCookieService.clear(response);
    }
    throw error;
  }
}
```

Check: all three operations keep the class rate guard. Only 401 clears authentication; 403/404/operational failures preserve it.

## 2. Service

Implement [the service and projection instructions](CHECKPOINT_3_SERVICE.md) before compiling.
They reuse lockCaller, query by membership and return a final fresh authorization check after tenant lock waits.

## 3. Input helpers and query DTO

Create src/tenants/tenants-list-input.ts:

```typescript
import { BadRequestException } from "@nestjs/common";

export interface TenantListInput { limit: number; after?: string; }

export function parseTenantId(value: unknown): string {
  if (typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new BadRequestException();
  }
  return value.toLowerCase();
}

export function parseTenantList(input: unknown): TenantListInput {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new BadRequestException();
  }
  if (Reflect.ownKeys(input).some((key) => key !== "limit" && key !== "after")) {
    throw new BadRequestException();
  }
  const limit: unknown = Object.hasOwn(input, "limit") ? Reflect.get(input, "limit") : undefined;
  const after: unknown = Object.hasOwn(input, "after") ? Reflect.get(input, "after") : undefined;
  if (limit !== undefined && (typeof limit !== "string" || !/^(?:[1-9]|[1-4][0-9]|50)$/.test(limit))) {
    throw new BadRequestException();
  }
  return { limit: limit === undefined ? 20 : Number(limit),
    ...(after === undefined ? {} : { after: parseTenantId(after) }) };
}
```

Repeated query keys become arrays and fail these rules. Limits use canonical decimal digits 1–50, without leading zeros.
Cursor UUIDs are normalized to lowercase; a cursor does not grant access to its corresponding tenant.
Create src/tenants/dto/list-tenants.dto.ts:

```typescript
import { BadRequestException } from "@nestjs/common";
import { Allow, Validate, ValidatorConstraint,
  type ValidationArguments, type ValidatorConstraintInterface } from "class-validator";
import { parseTenantList } from "../tenants-list-input.js";

@ValidatorConstraint({ name: "tenantList", async: false })
export class TenantListConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, arguments_: ValidationArguments): boolean {
    try { parseTenantList(arguments_.object); return true; }
    catch (error: unknown) {
      if (error instanceof BadRequestException) {
        return false;
      }
      throw error;
    }
  }
}

export class ListTenantsDto {
  @Validate(TenantListConstraint)
  declare readonly limit?: string;
  @Allow()
  declare readonly after?: string;
}
```

Do not add IsOptional to limit: its object-level constraint must also validate an after-only query.

In src/validation/request-validation.pipe.ts, extend the existing pre-transformation check to query DTOs:

```typescript
if ((metadata.type === "body" || metadata.type === "query") && this.toValidate(metadata)) {
  // Keep the existing object-shape and reserved-key checks here.
}
```

Keep the existing checks and super.transform call. This rejects reserved query keys before class-transformer can
discard constructor/__proto__ or skip inherited methods. A preview using the real pipe reproduced the omission
and verified reserved/unknown-key rejection plus valid empty, bounded and cursor-only queries after this correction.

## 4. Endpoint policies and matching

In tenant-endpoint.ts, extend TenantOperation to "createTenant" | "listTenants" | "getTenant".
Import the two response classes. Add these entries to TENANT_ENDPOINTS, keeping creation unchanged:

```typescript
listTenants: {
  path: "/tenants", method: "GET", status: HttpStatus.OK,
  summary: "List accessible organizations",
  description: "Returns a bounded list through the caller's active memberships. UUID ordering is not a snapshot.",
  successDescription: "Accessible organizations returned.", cookie: "issue", response: ListTenantsResponse,
  unauthorizedResponse: AUTH_REQUIRED_RESPONSE, additionalForbiddenResponse: TENANT_ACCESS_DENIED_RESPONSE,
  invalidInputMessage: "Invalid tenant input.", rateLimitMessage: "Too many organization list requests.",
  rateLimit: { key: "tenants:list", limit: 30, windowMs: 60_000 }, errors: [400, 401, 403, 429, 500, 503],
},
getTenant: {
  path: "/tenants/:tenantId", method: "GET", status: HttpStatus.OK,
  summary: "Read an accessible organization",
  description: "Missing, unavailable and foreign organizations share the same safe 404 response.",
  successDescription: "Accessible organization returned.", cookie: "issue", response: GetTenantResponse,
  unauthorizedResponse: AUTH_REQUIRED_RESPONSE, additionalForbiddenResponse: TENANT_ACCESS_DENIED_RESPONSE,
  invalidInputMessage: "Invalid tenant input.", rateLimitMessage: "Too many organization reads.",
  rateLimit: { key: "tenants:read", limit: 30, windowMs: 60_000 }, errors: [400, 401, 403, 404, 429, 500, 503],
},
```

Import ApiQuery and ApiParam. Replace TenantsEndpoint with:

```typescript
export function TenantsEndpoint(operation: TenantOperation): MethodDecorator & ClassDecorator {
  const shared: MethodDecorator & ClassDecorator = ApiEndpoint(TENANT_ENDPOINTS[operation], true);
  if (operation === "createTenant") {
    return applyDecorators(shared, ApiConsumes("application/json"),
      ApiBody({ type: CreateTenantDto, required: true }));
  }
  if (operation === "listTenants") {
    return applyDecorators(shared,
      ApiQuery({ name: "limit", required: false,
        schema: { type: "integer", minimum: 1, maximum: 50, default: 20 } }),
      ApiQuery({ name: "after", required: false, type: String, format: "uuid" }));
  }
  return applyDecorators(shared, ApiParam({ name: "tenantId", type: String, format: "uuid" }));
}
```

In api-endpoint.registry.ts, replace only the TENANT_ENDPOINTS matching expression with:

```typescript
Object.values(TENANT_ENDPOINTS).find((policy) =>
  policy.method === requestMethod && (
    policy.path === normalized ||
    (policy.path === "/tenants/:tenantId" && /^\/tenants\/[^/]+$/.test(normalized))
  ),
)
```

Keep the existing HEAD→GET normalization. Match the single-segment route shape even for malformed IDs,
so auth/validation errors get the correct policy; UUID validity belongs to parseTenantId. Do not match deeper paths.
The same read bucket covers every tenant ID. Keep 403/2010 separate from CSRF 403/2004.

## 5. Database and handoff

This checkpoint uses existing entities, foreign keys and indexes; no new migration is needed.
Keep synchronize/migrationsRun false. Input/service/HTTP regressions are added, and the OpenAPI/creation-only expectations
are updated for both GET operations. The full npm.cmd run check gate passes, including 75 new unit and 30 new HTTP cases.
The 17 new PostgreSQL read/race cases are prepared but unexecuted; offline doubles cannot establish real SQL isolation.
Next is the agent-owned [frontend checkpoint plan](CHECKPOINT_4_FRONTEND_PLAN.md), with no frontend implementation yet.
Run the isolated SQL acceptance before beginning that implementation; no additional migration is needed for these reads.
