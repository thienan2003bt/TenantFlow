import { UserStatus } from "@enums/user-status.enum.ts";

/** Determines whether user account's status is accessable, which means they can be: ACTIVE or PENDING_VERIFICATION. */
export function isUserAccessable(status: UserStatus): boolean {
  return [UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION].includes(status) === true;
}
