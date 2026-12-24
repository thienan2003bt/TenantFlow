import { findAuthEndpointPolicy } from "../auth/auth-endpoint.js";
import { PROFILE_ENDPOINTS } from "../profile/profile-endpoint.js";
import type { ApiEndpointPolicy } from "./api-endpoint.js";

/** Selects a declared API policy for shared error mapping. */
export function findApiEndpointPolicy(path: string): ApiEndpointPolicy | undefined {
  const normalized: string = path.toLowerCase().replace(/\/$/, "");
  return (
    findAuthEndpointPolicy(normalized) ?? Object.values(PROFILE_ENDPOINTS).find((policy) => policy.path === normalized)
  );
}
