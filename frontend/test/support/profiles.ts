import type { UserProfile } from "../../lib/auth/types";

export const emptyProfile: UserProfile = {
  firstName: null,
  lastName: null,
  bio: null,
  revision: 0,
  createdAt: null,
  updatedAt: null,
};

export const savedProfile: UserProfile = {
  firstName: "An",
  lastName: "Trieu",
  bio: "Hello 👋",
  revision: 3,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
};
