import { describe, expect, it } from "vitest";
import type { ProfileDraft, ProfileFields } from "../lib/auth/types";
import { buildProfilePatch, mapProfileDraft, normalizeProfileDraft } from "../lib/profile-field";
import { emptyProfile, savedProfile } from "./support/profiles";

describe("Profile draft normalization and partial writes", () => {
  it("maps null fields to editable blanks without mutating the saved profile", () => {
    const draft: ProfileDraft = mapProfileDraft(emptyProfile);
    expect(draft).toEqual({ firstName: "", lastName: "", bio: "" });
    draft.firstName = "Changed";
    expect(emptyProfile.firstName).toBeNull();
  });

  it("trims boundaries, preserves Unicode spelling/interior spaces and normalizes bio line endings", () => {
    expect(
      normalizeProfileDraft({
        firstName: "  A\u0301n  😀  ",
        lastName: "  Trieu  Nguyen  ",
        bio: " \r\nHello\r\n\tworld\rAgain\n ",
      }),
    ).toEqual({
      ok: true,
      fields: { firstName: "A\u0301n  😀", lastName: "Trieu  Nguyen", bio: "Hello\n\tworld\nAgain" },
    });
  });

  it("turns allowed whitespace-only values into explicit clears", () => {
    expect(normalizeProfileDraft({ firstName: " \u00a0 ", lastName: "", bio: "\t\r\n " })).toEqual({
      ok: true,
      fields: { firstName: null, lastName: null, bio: null },
    });
  });

  it.each(["😀", "\u07ec", "\u07ed", "\ue000", "𠀀"])("accepts valid Unicode text %j", (text: string) => {
    expect(normalizeProfileDraft({ firstName: text, lastName: "", bio: text })).toEqual({
      ok: true,
      fields: { firstName: text, lastName: null, bio: text },
    });
  });

  it.each(["firstName", "lastName", "bio"] as const)("counts code points at the %s limit after trimming", (field) => {
    const limit: number = field === "bio" ? 500 : 100;
    const draft: ProfileDraft = { firstName: "", lastName: "", bio: "", [field]: "  " + "😀".repeat(limit) + "  " };
    const result: ReturnType<typeof normalizeProfileDraft> = normalizeProfileDraft(draft);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Array.from(result.fields[field]!).length).toBe(limit);
    }
    expect(normalizeProfileDraft({ ...draft, [field]: "😀".repeat(limit + 1) })).toMatchObject({ ok: false });
  });

  it.each([
    ["firstName", "\tAn"],
    ["lastName", "An\nTrieu"],
    ["firstName", "An\rTrieu"],
    ["firstName", "An\u2028Trieu"],
    ["lastName", "An\u2029Trieu"],
    ["firstName", "\u2028An"],
    ["firstName", "\u0000An"],
    ["bio", "\u0000Hello"],
    ["bio", "\u000bHello"],
    ["bio", "Hello\u007f"],
    ["bio", "Hello\u0085"],
    ["firstName", "\u009fAn"],
    ["firstName", "\ud800"],
    ["lastName", "\udfff"],
    ["bio", "Hello\ud800"],
  ] as const)("rejects forbidden text in %s before trimming %#", (field, text) => {
    const result: ReturnType<typeof normalizeProfileDraft> = normalizeProfileDraft({
      firstName: "",
      lastName: "",
      bio: "",
      [field]: text,
    });
    expect(result).toMatchObject({ ok: false });
  });

  it("allows LF, tab and line separators inside a plain-text bio", () => {
    expect(normalizeProfileDraft({ firstName: "", lastName: "", bio: "Hello\tworld\nNext\u2028line" })).toEqual({
      ok: true,
      fields: { firstName: null, lastName: null, bio: "Hello\tworld\nNext\u2028line" },
    });
  });

  it("uses a correct field label in validation feedback", () => {
    expect(normalizeProfileDraft({ firstName: "a".repeat(101), lastName: "", bio: "" })).toEqual({
      ok: false,
      message: "First name must contain at most 100 characters.",
    });
  });

  it("does not submit a canonical no-op or create an empty profile", () => {
    expect(buildProfilePatch(savedProfile, savedProfile)).toBeNull();
    expect(buildProfilePatch(emptyProfile, emptyProfile)).toBeNull();
  });

  it("sends only changed fields and retains the loaded revision", () => {
    const next: ProfileFields = { firstName: "Updated", lastName: savedProfile.lastName, bio: null };
    expect(buildProfilePatch(savedProfile, next)).toEqual({ expectedRevision: 3, firstName: "Updated", bio: null });
    expect(savedProfile.bio).toBe("Hello 👋");
    expect(buildProfilePatch(emptyProfile, { ...emptyProfile, firstName: "First" })).toEqual({
      expectedRevision: 0,
      firstName: "First",
    });
  });
});
