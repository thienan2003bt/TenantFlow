import { BadRequestException, type ArgumentMetadata } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RequestValidationPipe } from "../../validation/request-validation.pipe.js";
import * as input from "../tenant-list-input.js";
import { ListTenantDto } from "./list-tenant.dto.js";

const pipe: RequestValidationPipe = new RequestValidationPipe();
const metadata: ArgumentMetadata = { type: "query", metatype: ListTenantDto };
afterEach(() => {
  vi.restoreAllMocks();
});
describe("ListTenantDto through the real application pipe", () => {
  it.each([{}, { limit: "1" }, { limit: "50" }, { after: "abcdefab-1234-4567-89ab-123456abcdef" }])(
    "accepts optional valid query input %#",
    async (value) => {
      const result: unknown = await pipe.transform(value, metadata);
      expect(result).toBeInstanceOf(ListTenantDto);
      expect(input.parseTenantList(result)).toEqual(input.parseTenantList(value));
    },
  );
  it.each([{}, { limit: "20" }])("keeps query normalization in the parser %#", async (value) => {
    const result: unknown = await pipe.transform(value, metadata);
    expect(result).toEqual(value);
  });
  it.each([
    null,
    [],
    "query",
    { limit: 2 },
    { limit: ["1", "2"] },
    { after: ["id", "id"] },
    { limit: "0" },
    { limit: "51" },
    { limit: "01" },
    { after: "bad" },
    { unknown: "value" },
  ])("returns a safe invalid-input error %#", async (value) => {
    await expect(pipe.transform(value, metadata)).rejects.toHaveProperty("response", {
      statusCode: 400,
      code: "INVALID_INPUT",
      message: "Invalid request input.",
    });
  });
  it.each(["constructor", "__proto__", "prototype", "toString", "hasOwnProperty"])(
    "rejects reserved key %s before transformation",
    async (key) => {
      const value: object = { limit: "20", [key]: "extra" };
      await expect(pipe.transform(value, metadata)).rejects.toBeInstanceOf(BadRequestException);
    },
  );
  it("rejects symbol keys and propagates unexpected parser errors", async () => {
    await expect(pipe.transform({ [Symbol("hidden")]: 1 }, metadata)).rejects.toBeInstanceOf(BadRequestException);
    const failure: Error = new Error("Synthetic parser error.");
    vi.spyOn(input, "parseTenantList").mockImplementation(() => {
      throw failure;
    });
    await expect(pipe.transform({}, metadata)).rejects.toBe(failure);
  });
});
