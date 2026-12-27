import { UserStatus } from "@enums/user-status.enum.ts";
import { describe, expect, it } from "vitest";
import { isUserAccessable } from "./user-status.js";

describe("Shared account eligibility", () => {
  it.each([
    { status: UserStatus.ACTIVE, allowed: true },
    { status: UserStatus.PENDING_VERIFICATION, allowed: true },
    { status: UserStatus.INACTIVE, allowed: false },
    { status: UserStatus.FROZEN, allowed: false },
    { status: UserStatus.DELETED, allowed: false },
  ])("maps $status to $allowed without granting tenant permission", ({ status, allowed }) => {
    expect(isUserAccessable(status)).toBe(allowed);
  });
});
