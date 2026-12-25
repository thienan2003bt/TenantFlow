import { randomBytes, randomUUID } from "node:crypto";
import { EmailVerificationToken } from "../../../src/auth/entities/email-verification-token.entity.js";
import { getDatabaseTimestamp } from "../../../src/database/database-time.js";
import { createSha256Digest } from "../../../src/utils/hash.utils.js";
import type { AuthDatabase, SessionFixture } from "./auth-database.js";

export interface VerificationFixture extends SessionFixture {
  token: string;
  verification: EmailVerificationToken;
}

/** Creates a pending account, restricted session and digest-only token in the isolated test database. */
export async function createVerificationFixture(database: AuthDatabase): Promise<VerificationFixture> {
  const initial: SessionFixture = await database.createSessionFixture();
  const now: Date = await getDatabaseTimestamp(database.dataSource.manager);
  const token: string = randomBytes(32).toString("base64url");
  const verification: EmailVerificationToken = database.dataSource.getRepository(EmailVerificationToken).create({
    id: randomUUID(),
    userId: initial.user.id,
    emailCanonical: initial.user.emailCanonical,
    tokenDigest: createSha256Digest(token),
    createdAt: new Date(now.getTime() - 60_000),
    expiresAt: new Date(now.getTime() + 3_600_000),
    consumedAt: null,
  });
  await database.dataSource.getRepository(EmailVerificationToken).insert(verification);
  return { ...initial, token, verification };
}
