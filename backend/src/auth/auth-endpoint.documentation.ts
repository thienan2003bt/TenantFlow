import { ApiBody, ApiConsumes } from "@nestjs/swagger";
import type { AuthEndpointPolicy } from "./auth-endpoint.js";
import type { ApiEndpointDecorator } from "../http/api-endpoint.js";

/** Describes the auth-specific request body without duplicating common responses. */
export function buildAuthRequestDocumentation(policy: AuthEndpointPolicy): ApiEndpointDecorator[] {
  const decorators: ApiEndpointDecorator[] = [];
  if (policy.requestBody !== "none") {
    decorators.push(ApiConsumes("application/json"));
  }
  if (policy.requestBody === "empty") {
    decorators.push(
      ApiBody({
        required: false,
        description: "Omit the body or send an empty JSON object.",
        schema: { type: "object", additionalProperties: false, maxProperties: 0 },
      }),
    );
  }
  return decorators;
}
