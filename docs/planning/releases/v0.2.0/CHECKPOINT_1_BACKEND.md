# Checkpoint 1 - Tenant feature, input and schema foundation

Objective: create the backend feature and define valid creation input plus the two-table persistence model.
Status: complete for the backend foundation. Developer implementation, agent review and 68 parser/DTO regressions are complete.
The full backend offline gate passes; see the [coverage summary](../../VALIDATION.md#current-evidence).
This checkpoint introduces no usable endpoint, migration or database verification.

Prerequisites: branch feat/tenant-creation, existing backend dependencies, and the inspected Node/Nest toolchain.
Use the [feature contract](TENANT_CREATION_PLAN.md) for field and authorization decisions.
Keep the existing explicit variable annotations, ESM imports and multiline guards.

## 1. Generate the feature

Working directory: C:\Workspace\AnTrieu\TenantFlow\backend.
Run the installed CLI, module first, then controller and service:

```powershell
.\node_modules\.bin\nest.cmd generate module tenants --format
.\node_modules\.bin\nest.cmd generate controller tenants --flat --no-spec --format
.\node_modules\.bin\nest.cmd generate service tenants --flat --no-spec --format
```

Expected files: src/tenants/tenants.module.ts, tenants.controller.ts and tenants.service.ts.
The CLI should import TenantsModule into AppModule and register the controller/service in TenantsModule.
Check these changes explicitly; generation creates scaffolding, not transactions, authentication or working routes.
The repository already disables generated specs; the agent will add meaningful Vitest cases after implementation.

## 2. Controller/module boundary

Keep the generated controller without route methods for now. Its eventual prefix is @Controller("tenants").
Do not publish a placeholder POST that returns a generated object or bypasses session/transport policy.

In src/tenants/tenants.module.ts, import AuthModule so the next checkpoint can use its exported guard/cookie service:

```typescript
// backend/src/tenants/tenants.module.ts - TenantsModule
import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { TenantsController } from "./tenants.controller.js";
import { TenantsService } from "./tenants.service.js";

@Module({
  imports: [AuthModule],
  controllers: [TenantsController],
  providers: [TenantsService],
})
export class TenantsModule {}
```

Check: only one TenantsModule registration, no duplicated auth providers, and no new public route methods.
RateLimitGuard and route decorators are added when the actual operations arrive in checkpoint 2.

## 3. Pure input helper

Add src/tenants/tenants-input.ts. Keep this helper independent from HTTP requests and persistence.
BadRequestException follows the existing profile parser convention and will receive safe tenant-specific HTTP mapping later.

```typescript
// backend/src/tenants/tenants-input.ts - parseCreateTenant
import { BadRequestException } from "@nestjs/common";

export const MAX_TENANT_NAME_LENGTH: number = 100;

export interface CreateTenantInput {
  name: string;
}

/** Validates and canonicalizes the organization creation input. */
export function parseCreateTenant(input: unknown): CreateTenantInput {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new BadRequestException();
  }

  const keys: (string | symbol)[] = Reflect.ownKeys(input);
  if (keys.length !== 1 || keys[0] !== "name" || !("name" in input)) {
    throw new BadRequestException();
  }

  const value: unknown = input.name;
  if (typeof value !== "string") {
    throw new BadRequestException();
  }

  // For-of preserves valid supplementary code points; isolated surrogates remain detectable.
  for (const character of value) {
    const codePoint: number = character.codePointAt(0)!;
    if (
      codePoint <= 0x1f ||
      (codePoint >= 0x7f && codePoint <= 0x9f) ||
      (codePoint >= 0xd800 && codePoint <= 0xdfff) ||
      codePoint === 0x2028 ||
      codePoint === 0x2029
    ) {
      throw new BadRequestException();
    }
  }

  const name: string = value.trim();
  const length: number = Array.from(name).length;
  if (length < 1 || length > MAX_TENANT_NAME_LENGTH) {
    throw new BadRequestException();
  }

  return { name };
}
```

Check: plain Unicode names and surrounding spaces work; empty/null/extra fields, control characters and malformed
surrogates fail. A valid supplementary character counts once. Different casing and duplicate labels remain allowed.
The parser also accepts a real DTO instance; do not require Object.getPrototypeOf(input) === Object.prototype.

## 4. Runtime DTO

Add src/tenants/dto/create-tenant.dto.ts, mirroring the existing profile DTO's parser-backed validation pattern:

```typescript
// backend/src/tenants/dto/create-tenant.dto.ts - CreateTenantConstraint/CreateTenantDto
import { BadRequestException } from "@nestjs/common";
import { ApiProperty } from "@nestjs/swagger";
import {
  Validate,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from "class-validator";
import { parseCreateTenant } from "../tenants-input.js";

@ValidatorConstraint({ name: "createTenant", async: false })
export class CreateTenantConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, arguments_: ValidationArguments): boolean {
    try {
      parseCreateTenant(arguments_.object);
      return true;
    } catch (error: unknown) {
      if (error instanceof BadRequestException) {
        return false;
      }
      throw error;
    }
  }
}

export class CreateTenantDto {
  @ApiProperty({
    type: String,
    example: "Acme Studio",
    description: "Single-line name, 1–100 Unicode code points after surrounding whitespace trimming.",
  })
  @Validate(CreateTenantConstraint)
  declare readonly name: string;
}
```

Do not add @IsOptional, string coercion or a default name. The service will call parseCreateTenant again before writing.
Check: concrete class exported as a runtime value; one helper defines the canonical input rules.
Strict OpenAPI input registration and the actual @Body route integration arrive with POST in checkpoint 2.

## 5. Entities and database registration

Create src/tenants/entities/tenant.entity.ts and tenant-membership.entity.ts.
Implement the exact columns, constraints and indexes in the feature plan's [persistence section](TENANT_CREATION_PLAN.md#persistence).

Use the existing Profile/User entity style: named @Entity, @PrimaryColumn, @Column, @Check, @Unique/@Index and
restrictive @ForeignKey declarations supported by installed TypeORM 1.1.2. Relative source imports end in .js.
Use explicit class-property types; no initializer should generate IDs when loading rows.
Both IDs will be assigned with randomUUID in checkpoint 2.

Use local string-union types for the introduced states:

```typescript
// backend/src/tenants/entities/tenant.entity.ts - entity property type
export type TenantStatus = "active" | "archived";

// backend/src/tenants/entities/tenant-membership.entity.ts - entity property type
export type TenantMembershipStatus = "active" | "removed";
```

Match database checks to these types; use checked varchar storage as the existing users table does.
Do not import the broad root model enums or create future invitation/settings/role tables.
Store ownerUserId on Tenant; membership stores tenantId and userId. isOwner is a future response projection,
not a second stored ownership flag. Name uniqueness and owner-membership transaction logic are not entity prechecks.

Add Tenant and TenantMembership to the explicit entities array in src/database/database.options.ts.
Keep the existing entities/migrations, synchronize: false and migrationsRun: false.
Do not generate/apply a migration or start PostgreSQL during this checkpoint.
Checkpoint 2 pairs the reviewed forward migration with the usable creation workflow.

## 6. Handoff and evidence

Working directory: backend/. Run these non-database checks after implementation:

```powershell
npm.cmd run format
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
```

Check: formatting/typecheck/lint/build succeed and the existing unit suite stays green.
These checks do not prove foreign-key SQL or migration behavior; PostgreSQL verification follows the forward migration.
Do not run test:db, migration commands or browser servers for this checkpoint.

The foundation has been reviewed and its parser/DTO regressions pass through the real application validation pipe.
Next is checkpoint 2: protected atomic creation, shared HTTP/error policy and one reviewed forward migration.
Frontend work starts after the scoped API is ready.
Do not stage or commit on the agent's behalf.

Technical references and inspected versions are in the [feature plan](TENANT_CREATION_PLAN.md#technical-basis-and-limits).
The generator commands were checked against installed CLI help; they have not been executed by the agent.
