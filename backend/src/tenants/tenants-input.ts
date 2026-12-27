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
