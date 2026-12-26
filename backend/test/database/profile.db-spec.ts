import { UserStatus } from "@enums/user-status.enum.ts";
import { UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomUUID } from "node:crypto";
import request from "supertest";
import type { QueryRunner } from "typeorm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mapAuthUser } from "../../src/auth/auth-user.js";
import { RegisterDto } from "../../src/auth/dto/register.dto.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import type { AuthenticatedCaller } from "../../src/auth/session.service.js";
import * as databaseTime from "../../src/database/database-time.js";
import { Profile } from "../../src/profile/entities/profile.entity.js";
import { ProfileService } from "../../src/profile/profile.service.js";
import { password, useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";

function caller(fixture: SessionFixture): AuthenticatedCaller {
  return { sessionId: fixture.session.id, user: mapAuthUser(fixture.user) };
}
describe("Private profile reads and migration with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();
  afterEach(() => {
    vi.restoreAllMocks();
  });
  function service(): ProfileService {
    return new ProfileService(database.dataSource);
  }
  it("returns an empty 200 over HTTP for an existing account without inserting a row", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const response: request.Response = await request(app.getHttpServer())
        .get("/profile")
        .set("Cookie", "tenantflow_session_dev=" + fixture.credential)
        .expect(200)
        .expect("Cache-Control", "no-store");
      expect(response.body).toEqual({
        code: 1001,
        message: "OK",
        data: {
          profile: { firstName: null, lastName: null, bio: null, revision: 0, createdAt: null, updatedAt: null },
        },
      });
      expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
      expect(await database.dataSource.getRepository(Profile).count()).toBe(0);
    } finally {
      await app.close();
    }
  });
  it.each([UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION])(
    "reads only the caller's %s profile without mutating identity, credentials or session",
    async (status) => {
      const fixture: SessionFixture = await database.createSessionFixture();
      if (status === UserStatus.ACTIVE) {
        await database.dataSource
          .getRepository(User)
          .update(fixture.user.id, { status, emailVerifiedAt: fixture.user.createdAt });
      }
      const other: User = await database.createPendingUser(
        RegisterDto.fromUnknown({ email: "other-profile@example.com", password }),
      );
      await database.dataSource.getRepository(Profile).insert([
        { userId: fixture.user.id, firstName: "Án 😀", lastName: null, bio: "Line one\nLine two", revision: 2 },
        { userId: other.id, firstName: "Other account" },
      ]);
      const original: Profile = await database.dataSource
        .getRepository(Profile)
        .findOneByOrFail({ userId: fixture.user.id });
      const user: User = await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id });
      const credential: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
      const result: Awaited<ReturnType<ProfileService["getProfile"]>> = await service().getProfile(caller(fixture));
      expect(result).toEqual({
        firstName: "Án 😀",
        lastName: null,
        bio: "Line one\nLine two",
        revision: 2,
        createdAt: original.createdAt.toISOString(),
        updatedAt: original.updatedAt.toISOString(),
      });
      expect(await database.dataSource.getRepository(Profile).findOneByOrFail({ userId: fixture.user.id })).toEqual(
        original,
      );
      expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).toEqual(user);
      expect(await database.getPasswordCredential(fixture.user.id)).toEqual(credential);
      expect(await database.dataSource.getRepository(Session).findOneByOrFail({ id: fixture.session.id })).toEqual(
        fixture.session,
      );
    },
  );
  it.each([UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED])(
    "denies a currently %s account",
    async (status) => {
      const fixture: SessionFixture = await database.createSessionFixture();
      await database.dataSource
        .getRepository(User)
        .update(fixture.user.id, { status, deletedAt: status === UserStatus.DELETED ? fixture.user.createdAt : null });
      await expect(service().getProfile(caller(fixture))).rejects.toBeInstanceOf(UnauthorizedException);
    },
  );
  it.each(["missing", "foreign", "revoked", "future"])("denies %s requesting authorization", async (mode) => {
    const fixture: SessionFixture = await database.createSessionFixture();
    if (mode === "missing") {
      await database.dataSource.getRepository(Session).delete(fixture.session.id);
    } else if (mode === "foreign") {
      const other: User = await database.createPendingUser(
        RegisterDto.fromUnknown({ email: "foreign-profile@example.com", password }),
      );
      await database.dataSource.getRepository(Session).update(fixture.session.id, { userId: other.id });
    } else if (mode === "revoked") {
      await database.service.logout(fixture.credential);
    } else {
      vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(
        new Date(fixture.session.createdAt.getTime() - 1),
      );
    }
    await expect(service().getProfile(caller(fixture))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(await database.dataSource.getRepository(Profile).count()).toBe(0);
  });
  describe.each(["idle", "absolute"])("%s expiry", (kind) => {
    it.each([-1, 0, 1])("checks deadline offset %i ms using real SQL and a controlled clock", async (offset) => {
      const fixture: SessionFixture = await database.createSessionFixture();
      if (kind === "absolute") {
        await database.dataSource
          .getRepository(Session)
          .update(fixture.session.id, { idleExpiresAt: fixture.session.absoluteExpiresAt });
      }
      const deadline: Date = kind === "idle" ? fixture.session.idleExpiresAt : fixture.session.absoluteExpiresAt;
      vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(new Date(deadline.getTime() + offset));
      if (offset < 0) {
        await expect(service().getProfile(caller(fixture))).resolves.toMatchObject({ revision: 0 });
      } else {
        await expect(service().getProfile(caller(fixture))).rejects.toBeInstanceOf(UnauthorizedException);
      }
    });
  });
  it.each([
    { sql: "first_name = ''", constraint: "ck_user_profiles_first_name" },
    { sql: "last_name = ''", constraint: "ck_user_profiles_last_name" },
    { sql: "bio = ''", constraint: "ck_user_profiles_bio" },
    { sql: "revision = 0", constraint: "ck_user_profiles_revision" },
    { sql: "revision = -1", constraint: "ck_user_profiles_revision" },
    { sql: "created_at = '-infinity'", constraint: "ck_user_profiles_timestamps" },
    { sql: "updated_at = 'infinity'", constraint: "ck_user_profiles_timestamps" },
    { sql: "updated_at = created_at - interval '1 millisecond'", constraint: "ck_user_profiles_timestamps" },
  ])("rejects invalid persisted values %#", async ({ sql, constraint }) => {
    const fixture: SessionFixture = await database.createSessionFixture();
    await database.dataSource.getRepository(Profile).insert({ userId: fixture.user.id });
    await expect(
      database.dataSource.query("UPDATE user_profiles SET " + sql + " WHERE user_id = $1", [fixture.user.id]),
    ).rejects.toMatchObject({ driverError: { code: "23514", constraint } });
  });
  it("allows Unicode limits/null defaults and rejects overflow, duplicate owners and orphaned owners", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    await database.dataSource
      .getRepository(Profile)
      .insert({ userId: fixture.user.id, firstName: "😀".repeat(100), bio: "😀".repeat(500) });
    const profile: Profile = await database.dataSource
      .getRepository(Profile)
      .findOneByOrFail({ userId: fixture.user.id });
    expect(profile.lastName).toBeNull();
    expect(profile.revision).toBe(1);
    for (const change of [{ firstName: "😀".repeat(101) }, { lastName: "A".repeat(101) }, { bio: "x".repeat(501) }]) {
      await expect(database.dataSource.getRepository(Profile).update(fixture.user.id, change)).rejects.toMatchObject({
        driverError: { code: "22001" },
      });
    }
    await expect(database.dataSource.getRepository(Profile).insert({ userId: fixture.user.id })).rejects.toMatchObject({
      driverError: { code: "23505", constraint: "pk_user_profiles" },
    });
    await expect(database.dataSource.getRepository(Profile).insert({ userId: randomUUID() })).rejects.toMatchObject({
      driverError: { code: "23503", constraint: "fk_user_profiles_user_id" },
    });
  });
  it("restricts parent deletion and identity changes without depending on other auth children", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    await database.dataSource.getRepository(Profile).insert({ userId: fixture.user.id });
    await database.dataSource.getRepository(Session).delete({ userId: fixture.user.id });
    await database.dataSource.getRepository(PasswordCredential).delete({ userId: fixture.user.id });
    await expect(database.dataSource.getRepository(User).delete(fixture.user.id)).rejects.toMatchObject({
      driverError: { code: "23503", constraint: "fk_user_profiles_user_id" },
    });
    await expect(
      database.dataSource.getRepository(User).update(fixture.user.id, { id: randomUUID() }),
    ).rejects.toMatchObject({ driverError: { code: "23503", constraint: "fk_user_profiles_user_id" } });
  });
  it("reverts through the profile migration, preserves accounts/sessions and reapplies cleanly", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    await database.dataSource.getRepository(Profile).insert({ userId: fixture.user.id });
    try {
      const executed: { name: string }[] = await database.dataSource.query<{ name: string }[]>(
        "SELECT name FROM migrations ORDER BY timestamp DESC, id DESC",
      );
      const target: number = executed.findIndex((migration) => migration.name === "AddUserProfile1798129539873");
      if (target === -1) {
        throw new Error("Expected applied profile migration was not found.");
      }
      for (let index: number = 0; index <= target; index += 1) {
        await database.dataSource.undoLastMigration();
      }
      const tables: { name: string | null }[] = await database.dataSource.query(
        "SELECT to_regclass('public.user_profiles')::text AS name",
      );
      expect(tables[0].name).toBeNull();
      expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).toEqual(
        fixture.user,
      );
      expect(await database.dataSource.getRepository(Session).count()).toBe(1);
    } finally {
      await database.dataSource.runMigrations();
    }
    expect(await database.dataSource.getRepository(Profile).count()).toBe(0);
  });
  it.each(["account", "revoked", "expired"])("rechecks %s after a real user row-lock wait", async (mode) => {
    const fixture: SessionFixture = await database.createSessionFixture();
    await database.dataSource.getRepository(Profile).insert({ userId: fixture.user.id, firstName: "Private name" });
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    let outcome: Promise<PromiseSettledResult<unknown>[]> | undefined;
    await blocker.connect();
    await blocker.startTransaction();
    try {
      await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [fixture.user.id]);
      outcome = Promise.allSettled([service().getProfile(caller(fixture))]);
      await database.waitForBlockedResolution();
      if (mode === "account") {
        await blocker.query("UPDATE users SET status = 'frozen' WHERE id = $1", [fixture.user.id]);
      } else if (mode === "revoked") {
        await blocker.query(
          "UPDATE sessions SET revoked_at = date_trunc('milliseconds',clock_timestamp()) WHERE id = $1",
          [fixture.session.id],
        );
      } else {
        await blocker.query(
          "UPDATE sessions SET idle_expires_at = date_trunc('milliseconds',clock_timestamp()) - interval '1 millisecond' WHERE id = $1",
          [fixture.session.id],
        );
      }
      await blocker.commitTransaction();
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await outcome;
      await blocker.release();
    }
    expect((await outcome!)[0]).toMatchObject({ status: "rejected", reason: expect.any(UnauthorizedException) });
  });
});
