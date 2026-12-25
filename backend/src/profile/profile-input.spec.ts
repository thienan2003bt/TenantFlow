import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { parseProfileUpdate } from "./profile-input.js";

describe("Profile partial-update input", () => {
  it("keeps omitted fields absent and canonicalizes only supplied text", () => {
    expect(parseProfileUpdate({ expectedRevision: 0, firstName: "  Án  😀  " })).toEqual({
      expectedRevision: 0,
      firstName: "Án  😀",
    });
    expect(parseProfileUpdate({ expectedRevision: 2, bio: "  First\r\nSecond\rThird\ttext  " })).toEqual({
      expectedRevision: 2,
      bio: "First\nSecond\nThird\ttext",
    });
  });
  it.each([null, "", " \u00a0\u2003 "])("treats explicit valid empty values as clears %#", (firstName) => {
    expect(parseProfileUpdate({ expectedRevision: 1, firstName })).toEqual({ expectedRevision: 1, firstName: null });
  });
  it("counts Unicode code points after trimming without normalizing their spelling", () => {
    const name: string = "😀".repeat(100);
    const bio: string = "😀".repeat(500);
    expect(parseProfileUpdate({ expectedRevision: 0, firstName: " " + name + " ", bio }).firstName).toBe(name);
    expect(parseProfileUpdate({ expectedRevision: 0, firstName: "e\u0301" }).firstName).toBe("e\u0301");
  });
  it.each([
    { input: null },
    { input: [] },
    { input: "text" },
    { input: {} },
    { input: { expectedRevision: 0 } },
    { input: { firstName: "An" } },
    { input: { expectedRevision: "0", firstName: "An" } },
    { input: { expectedRevision: null, firstName: "An" } },
    { input: { expectedRevision: true, firstName: "An" } },
    { input: { expectedRevision: -1, firstName: "An" } },
    { input: { expectedRevision: 0.5, firstName: "An" } },
    { input: { expectedRevision: 2147483648, firstName: "An" } },
    { input: { expectedRevision: NaN, firstName: "An" } },
    { input: { expectedRevision: Infinity, firstName: "An" } },
    { input: { expectedRevision: 0, firstName: undefined } },
    { input: { expectedRevision: 0, bio: {} } },
    { input: { expectedRevision: 0, lastName: false } },
    { input: { expectedRevision: 0, firstName: "A".repeat(101) } },
    { input: { expectedRevision: 0, lastName: "😀".repeat(101) } },
    { input: { expectedRevision: 0, bio: "😀".repeat(501) } },
    { input: { expectedRevision: 0, firstName: "An", userId: "forged" } },
    { input: { expectedRevision: 0, firstName: "An", status: "active" } },
    { input: { expectedRevision: 0, firstName: "An", avatarUrl: "https://example.com/image" } },
  ])("rejects malformed, unbounded or unsupported input %#", ({ input }) => {
    expect(() => parseProfileUpdate(input)).toThrow(BadRequestException);
  });
  it.each(["\n", "\r", "\t", "\u0000", "\u007f", "\u0085", "\u2028", "\u2029", "\ud800", "\udc00"])(
    "rejects invalid name characters even when trimming would hide them %#",
    (character) => {
      expect(() => parseProfileUpdate({ expectedRevision: 0, firstName: character + "An" })).toThrow(
        BadRequestException,
      );
    },
  );
  it.each(["\u0000", "\u000b", "\u009f", "\ud800"])("rejects invalid bio text %#", (character) => {
    expect(() => parseProfileUpdate({ expectedRevision: 0, bio: "text" + character })).toThrow(BadRequestException);
  });
  it("rejects reserved/symbol keys and inherited revision proof", () => {
    expect(() => parseProfileUpdate(JSON.parse('{"expectedRevision":0,"firstName":"An","__proto__":{}}'))).toThrow(
      BadRequestException,
    );
    expect(() => parseProfileUpdate({ expectedRevision: 0, firstName: "An", [Symbol("hidden")]: 1 })).toThrow(
      BadRequestException,
    );
    expect(() =>
      parseProfileUpdate(Object.assign(Object.create({ expectedRevision: 0 }), { firstName: "An" })),
    ).toThrow(BadRequestException);
  });
});
