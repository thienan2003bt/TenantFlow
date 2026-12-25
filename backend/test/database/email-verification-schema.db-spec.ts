import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EmailVerificationToken } from "../../src/auth/entities/email-verification-token.entity.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { createSha256Digest } from "../../src/utils/hash.utils.js";
import { useAuthDatabase, type AuthDatabase } from "./support/auth-database.js";
import { createVerificationFixture, type VerificationFixture } from "./support/email-verification.js";

describe("Email verification schema with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();

  /** Reverts the applied chain through the named migration on the owned disposable database. */
  async function revertThroughMigration(name: string): Promise<void> {
    const executed: { name: string }[] = await database.dataSource.query<{ name: string }[]>(
      "SELECT name FROM migrations ORDER BY timestamp DESC, id DESC",
    );
    const targetIndex: number = executed.findIndex((migration) => migration.name === name);
    if (targetIndex === -1) {
      throw new Error("Expected applied migration was not found.");
    }

    for (let index: number = 0; index <= targetIndex; index += 1) {
      await database.dataSource.undoLastMigration();
    }
  }

  it("stores only the digest and excludes it from default entity selection", async () => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    const selected: EmailVerificationToken = await database.dataSource
      .getRepository(EmailVerificationToken)
      .findOneByOrFail({ id: fixture.verification.id });
    expect(selected.tokenDigest).toBeUndefined();
    const rows: { token_digest: string }[] = await database.dataSource.query<{ token_digest: string }[]>(
      "SELECT token_digest FROM email_verification_token WHERE id = $1",
      [fixture.verification.id],
    );
    expect(rows[0].token_digest).toBe(createSha256Digest(fixture.token));
    expect(rows[0].token_digest).not.toContain(fixture.token);
  });

  it("rejects duplicate token digests", async () => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    await expect(
      database.dataSource.getRepository(EmailVerificationToken).insert({
        ...fixture.verification,
        id: randomUUID(),
      }),
    ).rejects.toMatchObject({ driverError: { code: "23505", constraint: "uq_email_verification_tokens_digest" } });
  });

  it.each([
    { change: "digest", sql: "token_digest = 'invalid'", constraint: "ck_email_verification_tokens_digest" },
    {
      change: "uppercase digest",
      sql: "token_digest = repeat('A', 64)",
      constraint: "ck_email_verification_tokens_digest",
    },
    { change: "expiry equality", sql: "expires_at = created_at", constraint: "ck_email_verification_tokens_expiry" },
    {
      change: "early consumption",
      sql: "consumed_at = created_at - interval '1 millisecond'",
      constraint: "ck_email_verification_tokens_consumption",
    },
    {
      change: "expired consumption",
      sql: "consumed_at = expires_at",
      constraint: "ck_email_verification_tokens_consumption",
    },
    { change: "infinite creation", sql: "created_at = '-infinity'", constraint: "ck_email_verification_tokens_finite" },
    { change: "infinite expiry", sql: "expires_at = 'infinity'", constraint: "ck_email_verification_tokens_finite" },
  ])("rejects $change at the database boundary", async ({ sql, constraint }) => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    await expect(
      database.dataSource.query(`UPDATE email_verification_token SET ${sql} WHERE id = $1`, [fixture.verification.id]),
    ).rejects.toMatchObject({ driverError: { code: "23514", constraint } });
  });

  it("rejects orphaned user references", async () => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    await expect(
      database.dataSource
        .getRepository(EmailVerificationToken)
        .update(fixture.verification.id, { userId: randomUUID() }),
    ).rejects.toMatchObject({ driverError: { code: "23503", constraint: "fk_email_verification_tokens_user_id" } });
  });

  it("restricts parent deletion and identity updates even without other auth children", async () => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    await database.dataSource.getRepository(Session).delete({ userId: fixture.user.id });
    await database.dataSource.getRepository(PasswordCredential).delete({ userId: fixture.user.id });
    await expect(database.dataSource.getRepository(User).delete(fixture.user.id)).rejects.toMatchObject({
      driverError: { code: "23503", constraint: "fk_email_verification_tokens_user_id" },
    });
    await expect(
      database.dataSource.getRepository(User).update(fixture.user.id, { id: randomUUID() }),
    ).rejects.toMatchObject({ driverError: { code: "23503", constraint: "fk_email_verification_tokens_user_id" } });
  });

  it("reverts through the verification constraint migration without dropping verification data", async () => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    try {
      await revertThroughMigration("AddEmailVerificationConstraints1796515200000");
      const constraints: { conname: string }[] = await database.dataSource.query<{ conname: string }[]>(
        "SELECT conname FROM pg_constraint WHERE conrelid = 'public.email_verification_token'::regclass AND conname = 'ck_email_verification_tokens_finite'",
      );
      expect(constraints).toEqual([]);
      expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(1);
      expect(await database.dataSource.getRepository(User).count()).toBe(1);
    } finally {
      await database.dataSource.runMigrations();
    }
    await expect(
      database.dataSource.getRepository(EmailVerificationToken).insert({ ...fixture.verification, id: randomUUID() }),
    ).rejects.toMatchObject({ driverError: { code: "23505" } });
  });

  it("reverts the token-table migration while preserving the original auth tables and their rows", async () => {
    const fixture: VerificationFixture = await createVerificationFixture(database);
    try {
      await revertThroughMigration("AddEmailVerification1796495622156");
      expect(await database.dataSource.getRepository(User).count()).toBe(1);
      expect(await database.dataSource.getRepository(PasswordCredential).count()).toBe(1);
      expect(await database.dataSource.getRepository(Session).count()).toBe(1);
      const rows: { name: string | null }[] = await database.dataSource.query<{ name: string | null }[]>(
        "SELECT to_regclass('public.email_verification_token')::text AS name",
      );
      expect(rows[0].name).toBeNull();
    } finally {
      await database.dataSource.runMigrations();
    }
    expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).toEqual(
      fixture.user,
    );
    expect(await database.dataSource.getRepository(EmailVerificationToken).count()).toBe(0);
  });
});
