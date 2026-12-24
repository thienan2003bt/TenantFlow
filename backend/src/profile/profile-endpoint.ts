import { HttpStatus } from "@nestjs/common";
import type { ApiEndpointPolicy } from "../http/api-endpoint.js";
import { ApiEndpoint } from "../http/api-endpoint.documentation.js";
import { AUTH_REQUIRED_RESPONSE } from "../http/error-response.js";
import { GetProfileResponse } from "./dto/profile-response.dto.js";

export type ProfileOperation = "getProfile";
export const PROFILE_ENDPOINTS: Record<ProfileOperation, ApiEndpointPolicy> = {
  getProfile: {
    path: "/profile",
    status: HttpStatus.OK,
    summary: "Read the authenticated account profile",
    description:
      "Rechecks the caller and session, then returns private profile fields, revision and timestamps. An account without a profile receives null fields and revision zero without inserting a row.",
    successDescription: "Current profile returned; session cookie refreshed after guard resolution.",
    cookie: "issue",
    response: GetProfileResponse,
    unauthorizedResponse: AUTH_REQUIRED_RESPONSE,
    invalidInputMessage: "Invalid profile input.",
    rateLimitMessage: "Too many profile reads.",
    rateLimit: { key: "profile:read", limit: 30, windowMs: 60_000 },
    errors: [401, 429, 500, 503],
  },
};

/** Applies profile admission and the shared API response documentation. */
export function ProfileEndpoint(operation: ProfileOperation): MethodDecorator & ClassDecorator {
  return ApiEndpoint(PROFILE_ENDPOINTS[operation], true);
}
