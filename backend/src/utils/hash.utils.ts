import { createHash } from "node:crypto";

/** Creates a lowercase hexadecimal SHA-256 digest of a UTF-8 string. */
export function createSha256Digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
