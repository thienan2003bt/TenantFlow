import { UserStatus } from "@enums/user-status.enum.ts";
import { ConflictException, UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import type { QueryRunner } from "typeorm";
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { mapAuthUser } from "../../src/auth/auth-user.js";
import { RegisterDto } from "../../src/auth/dto/register.dto.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { PasswordResetToken } from "../../src/auth/entities/password-reset-token.entity.js";
import { EmailVerificationToken } from "../../src/auth/entities/email-verification-token.entity.js";
import type { AuthenticatedCaller } from "../../src/auth/session.service.js";
import * as databaseTime from "../../src/database/database-time.js";
import { Profile } from "../../src/profile/entities/profile.entity.js";
import { ProfileService } from "../../src/profile/profile.service.js";
import { password, useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { createPasswordResetFixture, type PasswordResetFixture } from "./support/password-reset.js";

function caller(fixture: SessionFixture): AuthenticatedCaller {
  return { sessionId: fixture.session.id, user: mapAuthUser(fixture.user) };
}
describe("Profile partial updates with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();
  afterEach(() => {
    vi.restoreAllMocks();
  });
  function service(): ProfileService {
    return new ProfileService(database.dataSource);
  }
  it("creates through HTTP, reads canonical text and preserves other accounts, credentials, sessions and proof", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    await database.verification.request(fixture.user.id);
    const other: User = await database.createPendingUser(
      RegisterDto.fromUnknown({ email: "other-profile-update@example.com", password }),
    );
    await database.dataSource.getRepository(Profile).insert({ userId: other.id, firstName: "Other" });
    const otherProfile: Profile = await database.dataSource
      .getRepository(Profile)
      .findOneByOrFail({ userId: other.id });
    const credential: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
    const reset: PasswordResetToken[] = await database.dataSource.getRepository(PasswordResetToken).find();
    const verification: EmailVerificationToken[] = await database.dataSource
      .getRepository(EmailVerificationToken)
      .find();
    database.sendVerification.mockClear();
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const response: request.Response = await request(app.getHttpServer())
        .patch("/profile")
        .set("Cookie", "tenantflow_session_dev=" + fixture.credential)
        .send({ expectedRevision: 0, firstName: "  Án 😀  ", bio: " First\r\nSecond " })
        .expect(200)
        .expect("Cache-Control", "no-store");
      expect(response.body).toMatchObject({
        code: 1001,
        message: "Profile updated.",
        data: { profile: { firstName: "Án 😀", lastName: null, bio: "First\nSecond", revision: 1 } },
      });
      expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
      const read: request.Response = await request(app.getHttpServer())
        .get("/profile")
        .set("Cookie", "tenantflow_session_dev=" + fixture.credential)
        .expect(200);
      expect(read.body.data.profile).toEqual(response.body.data.profile);
    } finally {
      await app.close();
    }
    expect(await database.dataSource.getRepository(Profile).findOneByOrFail({ userId: other.id })).toEqual(
      otherProfile,
    );
    expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).toEqual(
      fixture.user,
    );
    expect(await database.getPasswordCredential(fixture.user.id)).toEqual(credential);
    expect(await database.dataSource.getRepository(PasswordResetToken).find()).toEqual(reset);
    expect(await database.dataSource.getRepository(EmailVerificationToken).find()).toEqual(verification);
    expect(database.sendVerification).not.toHaveBeenCalled();
    await expect(database.service.resolveSession(fixture.credential)).resolves.not.toBeNull();
  });
  it.each([UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION])(
    "partially edits %s profiles without changing account state",
    async (status) => {
      const fixture: SessionFixture = await database.createSessionFixture();
      if (status === UserStatus.ACTIVE) {
        await database.dataSource
          .getRepository(User)
          .update(fixture.user.id, { status, emailVerifiedAt: fixture.user.createdAt });
      }
      const beforeUser: User = await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id });
      await service().updateProfile(caller(fixture), {
        expectedRevision: 0,
        firstName: "First",
        lastName: "Last",
        bio: "Original",
      });
      const before: Profile = await database.dataSource
        .getRepository(Profile)
        .findOneByOrFail({ userId: fixture.user.id });
      await expect(
        service().updateProfile(caller(fixture), { expectedRevision: 1, bio: "Changed" }),
      ).resolves.toMatchObject({
        firstName: "First",
        lastName: "Last",
        bio: "Changed",
        revision: 2,
        createdAt: before.createdAt.toISOString(),
      });
      expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id })).toEqual(
        beforeUser,
      );
    },
  );
  it.each([null, "", " \u00a0 "])("does not persist initial empty saves %#", async (firstName) => {
    const fixture: SessionFixture = await database.createSessionFixture();
    await expect(service().updateProfile(caller(fixture), { expectedRevision: 0, firstName })).resolves.toMatchObject({
      firstName: null,
      revision: 0,
      createdAt: null,
    });
    expect(await database.dataSource.getRepository(Profile).count()).toBe(0);
  });
  it("retains an existing row when clearing every field and prevents stale revision-zero writes", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    await service().updateProfile(caller(fixture), {
      expectedRevision: 0,
      firstName: "First",
      lastName: "Last",
      bio: "Bio",
    });
    const before: Profile = await database.dataSource
      .getRepository(Profile)
      .findOneByOrFail({ userId: fixture.user.id });
    await expect(
      service().updateProfile(caller(fixture), { expectedRevision: 1, firstName: null, lastName: "", bio: " " }),
    ).resolves.toMatchObject({
      firstName: null,
      lastName: null,
      bio: null,
      revision: 2,
      createdAt: before.createdAt.toISOString(),
    });
    expect(await database.dataSource.getRepository(Profile).count()).toBe(1);
    await expect(
      service().updateProfile(caller(fixture), { expectedRevision: 0, firstName: "Stale" }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
  it("preserves canonical no-op revision/time but rejects stale no-ops", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    await service().updateProfile(caller(fixture), { expectedRevision: 0, firstName: "First", bio: "One\nTwo" });
    const before: Profile = await database.dataSource
      .getRepository(Profile)
      .findOneByOrFail({ userId: fixture.user.id });
    await expect(
      service().updateProfile(caller(fixture), { expectedRevision: 1, firstName: " First ", bio: "One\r\nTwo" }),
    ).resolves.toMatchObject({ revision: 1, updatedAt: before.updatedAt.toISOString() });
    expect(await database.dataSource.getRepository(Profile).findOneByOrFail({ userId: fixture.user.id })).toEqual(
      before,
    );
    await expect(
      service().updateProfile(caller(fixture), { expectedRevision: 0, firstName: "First" }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
  it("rejects a nonzero initial revision without creating a row", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    await expect(service().updateProfile(caller(fixture), { expectedRevision: 1, bio: "New" })).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(await database.dataSource.getRepository(Profile).count()).toBe(0);
  });
  it("handles Unicode limits, clock regression and revision exhaustion without wrapping", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    await service().updateProfile(caller(fixture), {
      expectedRevision: 0,
      firstName: "😀".repeat(100),
      bio: "😀".repeat(500),
    });
    const future: Date = new Date(fixture.session.createdAt.getTime() + 60_000);
    await database.dataSource.getRepository(Profile).update(fixture.user.id, { updatedAt: future });
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(new Date(fixture.session.createdAt.getTime() + 1));
    await expect(
      service().updateProfile(caller(fixture), { expectedRevision: 1, lastName: "Name" }),
    ).resolves.toMatchObject({ revision: 2, updatedAt: future.toISOString() });
    await database.dataSource.getRepository(Profile).update(fixture.user.id, { revision: 2147483647 });
    const before: Profile = await database.dataSource
      .getRepository(Profile)
      .findOneByOrFail({ userId: fixture.user.id });
    await expect(
      service().updateProfile(caller(fixture), { expectedRevision: 2147483647, lastName: "New" }),
    ).rejects.toThrow("revision is exhausted");
    expect(await database.dataSource.getRepository(Profile).findOneByOrFail({ userId: fixture.user.id })).toEqual(
      before,
    );
  });
  it.each(["insert", "update"])(
    "rolls back an actual %s after commit failure, then permits an explicit retry",
    async (kind) => {
      const fixture: SessionFixture = await database.createSessionFixture();
      if (kind === "update") {
        await service().updateProfile(caller(fixture), { expectedRevision: 0, firstName: "Before" });
      }
      const before: Profile[] = await database.dataSource.getRepository(Profile).find();
      const original: typeof database.dataSource.createQueryRunner = database.dataSource.createQueryRunner.bind(
        database.dataSource,
      );
      const failure: Error = new Error("synthetic profile commit failure");
      const createRunner: MockInstance = vi
        .spyOn(database.dataSource, "createQueryRunner")
        .mockImplementation((mode) => {
          const runner: QueryRunner = original(mode);
          vi.spyOn(runner, "commitTransaction").mockRejectedValueOnce(failure);
          return runner;
        });
      try {
        await expect(
          service().updateProfile(caller(fixture), { expectedRevision: kind === "insert" ? 0 : 1, firstName: "After" }),
        ).rejects.toBe(failure);
      } finally {
        createRunner.mockRestore();
      }
      expect(await database.dataSource.getRepository(Profile).find()).toEqual(before);
      await expect(
        service().updateProfile(caller(fixture), { expectedRevision: kind === "insert" ? 0 : 1, firstName: "After" }),
      ).resolves.toMatchObject({ firstName: "After", revision: kind === "insert" ? 1 : 2 });
    },
  );
  describe.each(["idle", "absolute"])("%s write deadline", (kind) => {
    it.each([-1, 0, 1])("checks exact offset %i ms before mutation", async (offset) => {
      const fixture: SessionFixture = await database.createSessionFixture();
      if (kind === "absolute") {
        await database.dataSource
          .getRepository(Session)
          .update(fixture.session.id, { idleExpiresAt: fixture.session.absoluteExpiresAt });
      }
      const deadline: Date = kind === "idle" ? fixture.session.idleExpiresAt : fixture.session.absoluteExpiresAt;
      vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(new Date(deadline.getTime() + offset));
      if (offset < 0) {
        await expect(
          service().updateProfile(caller(fixture), { expectedRevision: 0, firstName: "Allowed" }),
        ).resolves.toMatchObject({ revision: 1 });
      } else {
        await expect(
          service().updateProfile(caller(fixture), { expectedRevision: 0, firstName: "Denied" }),
        ).rejects.toBeInstanceOf(UnauthorizedException);
        expect(await database.dataSource.getRepository(Profile).count()).toBe(0);
      }
    });
  });
});
