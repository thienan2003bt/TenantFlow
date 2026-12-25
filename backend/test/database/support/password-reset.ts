import { randomUUID } from "node:crypto";
import { PasswordResetToken } from "../../../src/auth/entities/password-reset-token.entity.js";
import type { User } from "../../../src/auth/entities/user.entity.js";
import { createPasswordResetToken } from "../../../src/auth/password-reset-token.js";
import { getDatabaseTimestamp } from "../../../src/database/database-time.js";
import { createSha256Digest } from "../../../src/utils/hash.utils.js";
import type { AuthDatabase, SessionFixture } from "./auth-database.js";

export interface ResetProof {
  token: string;
  reset: PasswordResetToken;
}

export interface PasswordResetFixture extends SessionFixture, ResetProof {}

/** Inserts digest-only reset proof for a synthetic account in the guarded database fixture. */
export async function issueResetProof(database: AuthDatabase, user: User): Promise<ResetProof> {
  const now: Date = await getDatabaseTimestamp(database.dataSource.manager);
  const token: string = createPasswordResetToken();
  const reset: PasswordResetToken = database.dataSource.getRepository(PasswordResetToken).create({
    id: randomUUID(),
    userId: user.id,
    emailCanonical: user.emailCanonical,
    tokenDigest: createSha256Digest(token),
    createdAt: new Date(now.getTime() - 60_000),
    expiresAt: new Date(now.getTime() + 30 * 60_000),
    consumedAt: null,
    invalidatedAt: null,
  });
  await database.dataSource.getRepository(PasswordResetToken).insert(reset);
  return { token, reset };
}

/** Creates a pending account, session and reset proof without adding a public issuance route. */
export async function createPasswordResetFixture(database: AuthDatabase): Promise<PasswordResetFixture> {
  const session: SessionFixture = await database.createSessionFixture();
  const proof: ResetProof = await issueResetProof(database, session.user);
  return { ...session, ...proof };
}
