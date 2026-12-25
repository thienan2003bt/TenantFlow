import type { AuthUser } from "./auth.service.js";
import type { User } from "./entities/user.entity.js";

/** Projects a persisted user into the public authentication response fields. */
export function mapAuthUser(user: User): AuthUser {
  const { id, email, status, emailVerifiedAt }: User = user;
  return { id, email, status, emailVerified: emailVerifiedAt !== null };
}
