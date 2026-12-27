import { BadRequestException, type ArgumentMetadata } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RequestValidationPipe } from "../../validation/request-validation.pipe.js";
import * as tenantInput from "../tenants-input.js";
import { CreateTenantDto } from "./create-tenant.dto.js";

const metadata: ArgumentMetadata = { type: "body", metatype: CreateTenantDto };
const pipe: RequestValidationPipe = new RequestValidationPipe();

async function transform(input: unknown): Promise<CreateTenantDto> {
  const dto: unknown = await pipe.transform(input, metadata);
  expect(dto).toBeInstanceOf(CreateTenantDto);
  if (!(dto instanceof CreateTenantDto)) {
    throw new Error("Expected a validated tenant DTO.");
  }
  return dto;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CreateTenantDto through the application validation pipe", () => {
  it("preserves raw input until the service parser canonicalizes it", async () => {
    const input: Readonly<{ name: string }> = Object.freeze({ name: "  Acme  Studio  " });
    const dto: CreateTenantDto = await transform(input);
    expect(dto.name).toBe(input.name);
    expect(tenantInput.parseCreateTenant(dto)).toEqual({ name: "Acme  Studio" });
    expect(input.name).toBe("  Acme  Studio  ");
  });

  it("accepts supplementary characters and limits canonical rather than raw length", async () => {
    const name: string = " ".repeat(100) + "🚀".repeat(100) + " ";
    const dto: CreateTenantDto = await transform({ name });
    expect(tenantInput.parseCreateTenant(dto)).toEqual({ name: "🚀".repeat(100) });
  });

  it.each([
    { input: null },
    { input: [] },
    { input: "Studio" },
    { input: {} },
    { input: { name: undefined } },
    { input: { name: null } },
    { input: { name: 123 } },
    { input: { name: false } },
    { input: { name: ["Studio"] } },
    { input: { name: {} } },
    { input: { name: "" } },
    { input: { name: "  " } },
    { input: { name: "A".repeat(101) } },
    { input: { name: "🚀".repeat(101) } },
    { input: { name: "\nStudio" } },
    { input: { name: "Studio\t" } },
    { input: { name: "Studio\ud800" } },
    { input: { name: "Studio", tenantId: "forged" } },
    { input: { name: "Studio", ownerUserId: "forged" } },
  ])("rejects invalid input through real DTO registration without leaking values %#", async ({ input }) => {
    await expect(transform(input)).rejects.toHaveProperty("response", {
      statusCode: 400,
      code: "INVALID_INPUT",
      message: "Invalid request input.",
    });
  });

  it.each(["__proto__", "constructor", "prototype", "toString"])(
    "rejects reserved field %s before transformation",
    async (key) => {
      await expect(transform({ name: "Studio", [key]: "forged" })).rejects.toBeInstanceOf(BadRequestException);
    },
  );

  it("rejects symbol keys before transformation can strip them", async () => {
    await expect(transform({ name: "Studio", [Symbol("hidden")]: true })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rethrows unexpected parser failures instead of converting them to invalid input", async () => {
    const failure: Error = new Error("Synthetic parser failure.");
    vi.spyOn(tenantInput, "parseCreateTenant").mockImplementation(() => {
      throw failure;
    });
    await expect(transform({ name: "Studio" })).rejects.toBe(failure);
  });
});
