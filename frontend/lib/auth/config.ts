import { normalizeApiOrigin } from "./auth-client";

/** Returns the public origin baked into the frontend build. */
export function getApiOrigin(): string {
  return normalizeApiOrigin(process.env.NEXT_PUBLIC_API_ORIGIN ?? "http://localhost:14400");
}
