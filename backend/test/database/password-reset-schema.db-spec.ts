import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { PasswordResetToken } from "../../src/auth/entities/password-reset-token.entity.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { createSha256Digest } from "../../src/utils/hash.utils.js";
import { useAuthDatabase, type AuthDatabase } from "./support/auth-database.js";
import { createPasswordResetFixture, type PasswordResetFixture } from "./support/password-reset.js";

describe("Password reset schema with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();

  it("stores only digest proof and excludes it from default selection", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const stored: PasswordResetToken = await database.dataSource
      .getRepository(PasswordResetToken)
      .findOneByOrFail({ id: fixture.reset.id });
    expect(stored.tokenDigest).toBeUndefined();
    const rows: { token_digest: string }[] = await database.dataSource.query<{ token_digest: string }[]>(
      "SELECT token_digest FROM password_reset_token WHERE id = $1",
      [fixture.reset.id],
    );
    expect(rows[0].token_digest).toBe(createSha256Digest(fixture.token));
    expect(rows[0].token_digest).not.toContain(fixture.token);
  });

  it("rejects duplicate proof digests using the named unique constraint", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    await expect(
      database.dataSource.getRepository(PasswordResetToken).insert({ ...fixture.reset, id: randomUUID() }),
    ).rejects.toMatchObject({ driverError: { code: "23505", constraint: "uq_password_reset_tokens_digest" } });
  });

  it.each([
    { sql: "token_digest = 'invalid'", constraint: "ck_password_reset_tokens_digest" },
    { sql: "expires_at = created_at", constraint: "ck_password_reset_tokens_expiry" },
    { sql: "consumed_at = created_at - interval '1 millisecond'", constraint: "ck_password_reset_tokens_consumption" },
    { sql: "consumed_at = expires_at", constraint: "ck_password_reset_tokens_consumption" },
    {
      sql: "invalidated_at = created_at - interval '1 millisecond'",
      constraint: "ck_password_reset_tokens_invalidation",
    },
    {
      sql: "consumed_at = created_at, invalidated_at = created_at",
      constraint: "ck_password_reset_tokens_invalidation",
    },
    { sql: "created_at = '-infinity'", constraint: "ck_password_reset_tokens_finite" },
    { sql: "expires_at = 'infinity'", constraint: "ck_password_reset_tokens_finite" },
    { sql: "invalidated_at = 'infinity'", constraint: "ck_password_reset_tokens_finite" },
  ])("rejects invalid persisted proof %#", async ({ sql, constraint }) => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    await expect(
      database.dataSource.query(`UPDATE password_reset_token SET ${sql} WHERE id = $1`, [fixture.reset.id]),
    ).rejects.toMatchObject({ driverError: { code: "23514", constraint } });
  });

  it("permits retirement after expiry without claiming successful consumption", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    await database.dataSource
      .getRepository(PasswordResetToken)
      .update(fixture.reset.id, { invalidatedAt: new Date(fixture.reset.expiresAt.getTime() + 1) });
    const stored: PasswordResetToken = await database.dataSource
      .getRepository(PasswordResetToken)
      .findOneByOrFail({ id: fixture.reset.id });
    expect(stored.consumedAt).toBeNull();
    expect(stored.invalidatedAt).not.toBeNull();
  });

  it("rejects orphaned references and restricts parent identity changes/deletion", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    await expect(
      database.dataSource.getRepository(PasswordResetToken).update(fixture.reset.id, { userId: randomUUID() }),
    ).rejects.toMatchObject({ driverError: { code: "23503" } });
    await database.dataSource.getRepository(Session).delete({ userId: fixture.user.id });
    await database.dataSource.getRepository(PasswordCredential).delete({ userId: fixture.user.id });
    await expect(database.dataSource.getRepository(User).delete(fixture.user.id)).rejects.toMatchObject({
      driverError: { code: "23503", constraint: "fk_password_reset_tokens_user_id" },
    });
    await expect(
      database.dataSource.getRepository(User).update(fixture.user.id, { id: randomUUID() }),
    ).rejects.toMatchObject({ driverError: { code: "23503", constraint: "fk_password_reset_tokens_user_id" } });
  });
});
