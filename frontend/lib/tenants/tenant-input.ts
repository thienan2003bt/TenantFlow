const tenantIdPattern: RegExp = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const forbiddenNameCharacters: RegExp = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;

/** Recognizes application-generated tenant and membership IDs. */
export function isTenantId(value: unknown): value is string {
  return typeof value === "string" && tenantIdPattern.test(value);
}

/** Validates the complete untrimmed name before returning its canonical display label. */
export function normalizeTenantName(value: unknown): string | null {
  if (typeof value !== "string" || !value.isWellFormed() || forbiddenNameCharacters.test(value)) {
    return null;
  }
  const name: string = value.trim();
  const length: number = Array.from(name).length;
  return length >= 1 && length <= 100 ? name : null;
}
