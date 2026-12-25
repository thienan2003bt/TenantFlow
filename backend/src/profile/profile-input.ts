import { BadRequestException } from "@nestjs/common";

export const MAX_PROFILE_REVISION: number = 2147483647;
export const PROFILE_FIELDS: readonly ["firstName", "lastName", "bio"] = ["firstName", "lastName", "bio"];
export type ProfileField = (typeof PROFILE_FIELDS)[number];
export interface ProfileUpdateInput {
  expectedRevision: number;
  firstName?: string | null;
  lastName?: string | null;
  bio?: string | null;
}

/** Validates canonical profile text while preserving explicit clears and omitted fields. */
function parseProfileText(value: unknown, field: ProfileField): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new BadRequestException();
  }
  const text: string = field === "bio" ? value.replace(/\r\n?/g, "\n") : value;
  // Check Unicode validity and controls before trimming can hide invalid input.
  for (const character of text) {
    const unit: number = character.charCodeAt(0);
    const control: boolean = unit <= 0x1f || (unit >= 0x7f && unit <= 0x9f);
    const bioWhitespace: boolean = field === "bio" && (unit === 0x09 || unit === 0x0a);
    const nameSeparator: boolean = field !== "bio" && (unit === 0x2028 || unit === 0x2029);
    const unpairedSurrogate: boolean = character.length === 1 && unit >= 0xd800 && unit <= 0xdfff;
    if ((control && !bioWhitespace) || nameSeparator || unpairedSurrogate) {
      throw new BadRequestException();
    }
  }
  const canonical: string = text.trim();
  const limit: number = field === "bio" ? 500 : 100;
  if (Array.from(canonical).length > limit) {
    throw new BadRequestException();
  }
  return canonical === "" ? null : canonical;
}

/** Parses a strict partial update without coercion or implicit field clearing. */
export function parseProfileUpdate(input: unknown): ProfileUpdateInput {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new BadRequestException();
  }
  const values: Record<string, unknown> = input as Record<string, unknown>;
  const allowed: readonly string[] = ["expectedRevision", ...PROFILE_FIELDS];
  if (
    Reflect.ownKeys(values).some((key) => typeof key !== "string" || !allowed.includes(key)) ||
    !Object.hasOwn(values, "expectedRevision") ||
    !PROFILE_FIELDS.some((field) => Object.hasOwn(values, field))
  ) {
    throw new BadRequestException();
  }
  const expectedRevision: unknown = values.expectedRevision;
  if (
    typeof expectedRevision !== "number" ||
    !Number.isInteger(expectedRevision) ||
    expectedRevision < 0 ||
    expectedRevision > MAX_PROFILE_REVISION
  ) {
    throw new BadRequestException();
  }
  const patch: ProfileUpdateInput = { expectedRevision };
  for (const field of PROFILE_FIELDS) {
    if (Object.hasOwn(values, field)) {
      patch[field] = parseProfileText(values[field], field);
    }
  }
  return patch;
}
