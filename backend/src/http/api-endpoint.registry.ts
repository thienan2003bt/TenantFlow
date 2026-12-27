import { findAuthEndpointPolicy } from "../auth/auth-endpoint.js";
import { PROFILE_ENDPOINTS } from "../profile/profile-endpoint.js";
import { TENANT_ENDPOINTS } from "../tenants/tenant-endpoint.js";
import type { ApiEndpointPolicy } from "./api-endpoint.js";

/** Selects a declared API policy for shared error mapping. */
export function findApiEndpointPolicy(path: string, method: string = "GET"): ApiEndpointPolicy | undefined {
  const normalized: string = path.toLowerCase().replace(/\/$/, "");
  const requestMethod: string = method.toUpperCase() === "HEAD" ? "GET" : method.toUpperCase();

  return (
    findAuthEndpointPolicy(normalized) ??
    Object.values(PROFILE_ENDPOINTS).find((policy) => policy.path === normalized && policy.method === requestMethod) ??
    Object.values(TENANT_ENDPOINTS).find(
      (policy) =>
        policy.method === requestMethod &&
        (policy.path === normalized || (policy.path === "/tenants/:tenantId" && /^\/tenants\/[^/]+$/.test(normalized))),
    )
  );
}
