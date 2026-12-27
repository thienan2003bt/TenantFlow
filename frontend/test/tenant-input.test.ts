import { describe, expect, it } from "vitest";
import { isTenantId, normalizeTenantName } from "../lib/tenants/tenant-input";
import { tenantAccess } from "./support/tenants";

describe("Organization name and path validation", () => {
  it.each([
    "Cedar Studio",
    "漢字",
    "😀".repeat(100),
    "A".repeat(100),
    "a  b",
    "<script>alert(1)</script>",
    "e\u0301",
    "é",
  ])("preserves valid plain-text name %s", (name) => {
    expect(normalizeTenantName(name)).toBe(name);
  });
  it("trims surrounding whitespace without normalization", () => {
    expect(normalizeTenantName("  Cedar  Studio  ")).toBe("Cedar  Studio");
  });
  it.each([
    null,
    undefined,
    42,
    [],
    {},
    "",
    "   ",
    "A".repeat(101),
    "😀".repeat(101),
    "\ud800",
    "\udfff",
    "a\u0000b",
    "a\u001fb",
    "\tb",
    "b\n",
    "b\r",
    "a\u007fb",
    "a\u009fb",
    "a\u2028b",
    "a\u2029b",
  ])("rejects invalid input %#", (value) => {
    expect(normalizeTenantName(value)).toBeNull();
  });
  it("recognizes upper and lower case UUID v4 IDs", () => {
    expect(isTenantId(tenantAccess().tenant.id)).toBe(true);
    expect(isTenantId("ABCDEFAB-ABCD-4ABC-8ABC-ABCDEFABCDEF")).toBe(true);
  });
  it.each([
    null,
    42,
    "",
    "../account",
    "00000000-0000-3000-8000-000000000001",
    "00000000-0000-4000-7000-000000000001",
    " 00000000-0000-4000-8000-000000000001",
  ])("rejects malformed IDs %#", (value) => {
    expect(isTenantId(value)).toBe(false);
  });
});
