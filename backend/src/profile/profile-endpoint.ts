import { applyDecorators, HttpStatus } from "@nestjs/common";
import { ApiBody, ApiConsumes } from "@nestjs/swagger";
import type { ApiEndpointPolicy } from "../http/api-endpoint.js";
import { ApiEndpoint } from "../http/api-endpoint.documentation.js";
import { AUTH_REQUIRED_RESPONSE } from "../http/error-response.js";
import { UpdateProfileDto } from "./dto/update-profile.dto.js";
import { GetProfileResponse, UpdateProfileResponse } from "./dto/profile-response.dto.js";

export type ProfileOperation = "getProfile" | "updateProfile";
export const PROFILE_ENDPOINTS: Record<ProfileOperation, ApiEndpointPolicy> = {
  getProfile: {
    path: "/profile",
    method: "GET",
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
  updateProfile: {
    path: "/profile",
    method: "PATCH",
    status: HttpStatus.OK,
    summary: "Update the authenticated account profile",
    description:
      "Partially updates firstName, lastName and bio using expectedRevision. Omitted fields stay unchanged; null or valid empty text clears. Stale revisions conflict, and current no-ops preserve revision/timestamps. Rechecks authorization and commits atomically without ending sessions.",
    successDescription: "Committed profile returned; session remains valid.",
    cookie: "issue",
    response: UpdateProfileResponse,
    unauthorizedResponse: AUTH_REQUIRED_RESPONSE,
    invalidInputMessage: "Invalid profile input.",
    rateLimitMessage: "Too many profile updates.",
    rateLimit: { key: "profile:update", limit: 10, windowMs: 60_000 },
    errors: [400, 401, 403, 409, 413, 415, 429, 500, 503],
  },
};

/** Applies profile admission and the shared API response documentation. */
export function ProfileEndpoint(operation: ProfileOperation): MethodDecorator & ClassDecorator {
  const shared: MethodDecorator & ClassDecorator = ApiEndpoint(PROFILE_ENDPOINTS[operation], true);
  return operation === "updateProfile"
    ? applyDecorators(shared, ApiConsumes("application/json"), ApiBody({ type: UpdateProfileDto, required: true }))
    : shared;
}
