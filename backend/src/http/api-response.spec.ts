import { describe, expect, it } from "vitest";
import { ApiCode, createSuccessResponse, createFailureResponse, type ApiResponseEnvelope } from "./api-response.js";

describe("public JSON response envelope", () => {
  it("supports caller metadata and stable success codes without a body-level HTTP status", () => {
    const response: ApiResponseEnvelope<{ items: string[] }> = createSuccessResponse(
      { items: ["example"] },
      { meta: { nextCursor: "cursor-2" } },
    );
    expect(JSON.parse(JSON.stringify(response))).toEqual({
      code: 1001,
      message: "OK",
      data: { items: ["example"] },
      meta: { nextCursor: "cursor-2" },
    });
    expect(response).not.toHaveProperty("statusCode");
  });
  it("represents an accepted empty result explicitly", () => {
    expect(createSuccessResponse(null, { code: ApiCode.ACCEPTED, message: "Accepted." })).toEqual({
      code: 1002,
      message: "Accepted.",
      data: null,
    });
  });
  it("rejects omitted payloads rather than producing a malformed envelope", () => {
    expect(() => createSuccessResponse(undefined)).toThrow("data must be explicit");
  });
  it("keeps semantic failures distinct even when they share HTTP 401", () => {
    expect(createFailureResponse(ApiCode.INVALID_CREDENTIALS, "Invalid email or password.")).toEqual({
      code: 2002,
      message: "Invalid email or password.",
      data: null,
    });
    expect(createFailureResponse(ApiCode.AUTH_REQUIRED, "Authentication required.").code).toBe(2003);
  });
});
