import type { ProfileDraft, ProfileFields, ProfilePatch, UserProfile } from "./auth/types";

const fields: readonly (keyof ProfileFields)[] = ["firstName", "lastName", "bio"];
const labels: Record<keyof ProfileFields, string> = {
  firstName: "First name",
  lastName: "Last name",
  bio: "Bio",
};

type NormalizedProfile = { ok: true; fields: ProfileFields } | { ok: false; message: string };

/** Maps nullable saved fields to editable text. */
export function mapProfileDraft(profile: ProfileFields): ProfileDraft {
  return {
    firstName: profile.firstName ?? "",
    lastName: profile.lastName ?? "",
    bio: profile.bio ?? "",
  };
}

/** Matches the API's text normalization without changing Unicode spelling. */
export function normalizeProfileDraft(draft: ProfileDraft): NormalizedProfile {
  const result: ProfileFields = {
    firstName: null,
    lastName: null,
    bio: null,
  };

  for (const field of fields) {
    const text: string = field === "bio" ? draft[field].replace(/\r\n?/g, "\n") : draft[field];
    for (const character of text) {
      const point: number = character.codePointAt(0) ?? 0;
      const allowedControl: boolean = field === "bio" && [9, 10].includes(point) === true;

      if (
        (point >= 0xd800 && point <= 0xdfff) ||
        (allowedControl === false && (point <= 31 || (point >= 127 && point <= 159))) ||
        (field !== "bio" && [0x2028, 0x2029].includes(point) === true)
      ) {
        return { ok: false, message: `${labels[field]} contains unsupported characters.` };
      }
    }

    const value: string = text.trim();
    const limit: number = field === "bio" ? 500 : 100;
    if (Array.from(value).length > limit) {
      return { ok: false, message: `${labels[field]} must contain at most ${limit} characters.` };
    }

    result[field] = value === "" ? null : value;
  }
  return { ok: true, fields: result };
}

/** Sends only canonical changes, preserving omitted server fields. */
export function buildProfilePatch(profile: UserProfile, next: ProfileFields): ProfilePatch | null {
  const patch: ProfilePatch = { expectedRevision: profile.revision };

  let changed: boolean = false;
  for (const field of fields) {
    if (next[field] !== profile[field]) {
      patch[field] = next[field];
      changed = true;
    }
  }

  return changed === true ? patch : null;
}
