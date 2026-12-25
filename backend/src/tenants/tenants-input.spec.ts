import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { parseCreateTenant, type CreateTenantInput } from "./tenants-input.js";

describe("Tenant creation input", () => {
  it("accepts a plain object and trims without mutating its input", () => {
    const input: Readonly<CreateTenantInput> = Object.freeze({ name: " \u00a0Acme  Studio\u2003 " });
    expect(parseCreateTenant(input)).toEqual({ name: "Acme  Studio" });
    expect(input.name).toBe(" \u00a0Acme  Studio\u2003 ");
  });

  it("preserves Unicode spelling, case and text without interpreting markup", () => {
    const name: string = "Tổ chức e\u0301 <Studio> 🚀";
    expect(parseCreateTenant({ name })).toEqual({ name });
  });

  it.each(["A", "A".repeat(100), "🚀".repeat(100)])("accepts canonical length boundaries %#", (name) => {
    expect(parseCreateTenant({ name: " ".repeat(100) + name + " " })).toEqual({ name });
  });

  it("accepts class instances with an own name property", () => {
    class Input {
      name: string = " Studio ";
    }
    expect(parseCreateTenant(new Input())).toEqual({ name: "Studio" });
  });

  it.each([
    { input: undefined },
    { input: null },
    { input: true },
    { input: 1 },
    { input: "Studio" },
    { input: [] },
    { input: ["Studio"] },
    { input: {} },
    { input: { name: undefined } },
    { input: { name: null } },
    { input: { name: 123 } },
    { input: { name: false } },
    { input: { name: ["Studio"] } },
    { input: { name: { toString: () => "Studio" } } },
    { input: { name: "" } },
    { input: { name: " \u00a0\u2003 " } },
    { input: { name: "A".repeat(101) } },
    { input: { name: "🚀".repeat(101) } },
    { input: { name: "Studio", ownerUserId: "forged" } },
    { input: { name: "Studio", status: "active" } },
    { input: { name: "Studio", roles: ["owner"] } },
  ])("rejects malformed or unsupported input %#", ({ input }) => {
    expect(() => parseCreateTenant(input)).toThrow(BadRequestException);
  });

  it.each([
    "\u0000",
    "\u001f",
    "\t",
    "\n",
    "\r",
    "\u007f",
    "\u0080",
    "\u0085",
    "\u009f",
    "\u2028",
    "\u2029",
    "\ud800",
    "\udfff",
  ])("rejects forbidden characters before trimming %#", (character) => {
    expect(() => parseCreateTenant({ name: character + "Studio" })).toThrow(BadRequestException);
    expect(() => parseCreateTenant({ name: "Studio" + character })).toThrow(BadRequestException);
  });

  it("rejects inherited names, reserved keys and symbol keys", () => {
    const inherited: object = Object.create({ name: "Studio" });
    const reserved: unknown = JSON.parse('{"name":"Studio","__proto__":{}}');
    const symbol: object = { name: "Studio", [Symbol("extra")]: true };
    expect(() => parseCreateTenant(inherited)).toThrow(BadRequestException);
    expect(() => parseCreateTenant(reserved)).toThrow(BadRequestException);
    expect(() => parseCreateTenant(symbol)).toThrow(BadRequestException);
  });
});
