import { BadRequestException } from "@nestjs/common";

const DEFAULT_TENANT_LIST_LIMIT: number = 20;

export interface TenantListInput {
  limit: number;
  after?: string;
}

/** Validates and canonicalizes a tenant UUID. */
export function parseTenantId(value: unknown): string {
  const TENANT_ID_REGEX: RegExp = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (typeof value !== "string" || TENANT_ID_REGEX.test(value) === false) {
    throw new BadRequestException();
  }

  return value.toLowerCase();
}

/** Validates bounded pagination without implicit query-value coercion. */
export function parseTenantList(input: unknown): TenantListInput {
  const LIMIT_REGEX: RegExp = /^(?:[1-9]|[1-4][0-9]|50)$/;

  if (input === null || typeof input !== "object" || Array.isArray(input) === true) {
    throw new BadRequestException();
  }

  if (Reflect.ownKeys(input).some((key) => key !== "limit" && key !== "after") === true) {
    throw new BadRequestException();
  }

  const limit: unknown = Object.hasOwn(input, "limit") ? Reflect.get(input, "limit") : undefined;
  const after: unknown = Object.hasOwn(input, "after") ? Reflect.get(input, "after") : undefined;
  if (limit !== undefined && (typeof limit !== "string" || LIMIT_REGEX.test(limit) === false)) {
    throw new BadRequestException();
  }

  return {
    limit: limit === undefined ? DEFAULT_TENANT_LIST_LIMIT : Number(limit),
    ...(after === undefined ? {} : { after: parseTenantId(after) }),
  };
}
