import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { parseTenantId, parseTenantList } from "./tenant-list-input.js";

const cursor: string = "abcdefab-1234-4567-89ab-123456abcdef";
describe("Tenant list and identifier input", () => {
  it("defaults to a bounded empty query and preserves caller input", () => {
    const input: Readonly<{ limit: string; after: string }> = Object.freeze({
      limit: "50",
      after: cursor.toUpperCase(),
    });
    expect(parseTenantList({})).toEqual({ limit: 20 });
    expect(parseTenantList(input)).toEqual({ limit: 50, after: cursor });
    expect(input.after).toBe(cursor.toUpperCase());
    expect(parseTenantList({ after: cursor })).toEqual({ limit: 20, after: cursor });
  });
  it.each(["1", "9", "10", "20", "49", "50"])("accepts canonical limit %s", (limit) => {
    expect(parseTenantList({ limit })).toEqual({ limit: Number(limit) });
  });
  it.each(["", "0", "51", "01", "1.0", "1e1", "-1", " 2", "2 ", null, 2, true, ["1", "2"]])(
    "rejects malformed limit %#",
    (limit) => {
      expect(() => parseTenantList({ limit })).toThrow(BadRequestException);
    },
  );
  it.each([null, [], "query", { unknown: "x" }, { userId: "forged" }, { limit: "2", [Symbol("hidden")]: 1 }])(
    "rejects invalid query shapes %#",
    (input) => {
      expect(() => parseTenantList(input)).toThrow(BadRequestException);
    },
  );
  it.each([
    "",
    "not-uuid",
    "abcdefab-1234-1567-89ab-123456abcdef",
    "abcdefab-1234-4567-79ab-123456abcdef",
    " " + cursor,
    cursor + " ",
    null,
    [cursor, cursor],
  ])("rejects invalid or repeated identifiers %#", (value) => {
    expect(() => parseTenantId(value)).toThrow(BadRequestException);
    expect(() => parseTenantList({ after: value })).toThrow(BadRequestException);
  });
});
