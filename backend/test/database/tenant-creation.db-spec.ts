import { UserStatus } from "@enums/user-status.enum.ts";
import { UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomUUID } from "node:crypto";
import request from "supertest";
import type { QueryRunner } from "typeorm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mapAuthUser } from "../../src/auth/auth-user.js";
import { RegisterDto } from "../../src/auth/dto/register.dto.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import type { AuthenticatedCaller } from "../../src/auth/session.service.js";
import * as databaseTime from "../../src/database/database-time.js";
import { TenantAccessDeniedError } from "../../src/errors/tenant-access-denied.error.js";
import { Profile } from "../../src/profile/entities/profile.entity.js";
import { TenantMembership } from "../../src/tenants/entities/tenant-membership.entity.js";
import { Tenant } from "../../src/tenants/entities/tenant.entity.js";
import type { TenantAccess } from "../../src/tenants/tenant-view.js";
import { TenantsService } from "../../src/tenants/tenants.service.js";
import { password, useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";

describe("Tenant creation with ownership-checked disposable PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();
  afterEach(() => {
    vi.restoreAllMocks();
  });
  function caller(fixture: SessionFixture): AuthenticatedCaller {
    return { sessionId: fixture.session.id, user: mapAuthUser(fixture.user) };
  }
  function service(): TenantsService {
    return new TenantsService(database.dataSource);
  }
  async function active(): Promise<SessionFixture> {
    const fixture: SessionFixture = await database.createSessionFixture();
    await database.dataSource
      .getRepository(User)
      .update(fixture.user.id, { status: UserStatus.ACTIVE, emailVerifiedAt: fixture.user.createdAt });
    return fixture;
  }
  async function empty(): Promise<void> {
    expect(await database.dataSource.getRepository(Tenant).count()).toBe(0);
    expect(await database.dataSource.getRepository(TenantMembership).count()).toBe(0);
  }
  it("reverts and reapplies only tenant schema while preserving profile rows/defaults", async () => {
    const fixture: SessionFixture = await active();
    await database.dataSource.getRepository(Profile).insert({ userId: fixture.user.id, firstName: "Preserved" });
    const profile: Profile = await database.dataSource
      .getRepository(Profile)
      .findOneByOrFail({ userId: fixture.user.id });
    await database.dataSource.undoLastMigration();
    try {
      const defaults: unknown = await database.dataSource.query(
        "SELECT column_name, column_default FROM information_schema.columns WHERE table_name = 'user_profiles' AND column_name IN ('created_at','updated_at') ORDER BY column_name",
      );
      expect(
        await database.dataSource.query(
          "SELECT to_regclass('public.tenants') AS tenants, to_regclass('public.tenant_memberships') AS memberships",
        ),
      ).toEqual([{ tenants: null, memberships: null }]);
      await database.dataSource.runMigrations();
      expect(
        await database.dataSource.query(
          "SELECT column_name, column_default FROM information_schema.columns WHERE table_name = 'user_profiles' AND column_name IN ('created_at','updated_at') ORDER BY column_name",
        ),
      ).toEqual(defaults);
      expect(await database.dataSource.getRepository(Profile).findOneByOrFail({ userId: fixture.user.id })).toEqual(
        profile,
      );
    } finally {
      await database.dataSource.runMigrations();
    }
  });
  it("creates real rows through HTTP while preserving identity and other accounts", async () => {
    const fixture: SessionFixture = await active();
    const before: User = await database.dataSource.getRepository(User).findOneByOrFail({ id: fixture.user.id });
    const other: User = await database.createPendingUser(
      RegisterDto.fromUnknown({ email: "other-tenant@example.com", password }),
    );
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const response: request.Response = await request(app.getHttpServer())
        .post("/tenants")
        .set("Cookie", "tenantflow_session_dev=" + fixture.credential)
        .send({ name: "  Tổ chức 🚀  " })
        .expect(201)
        .expect("Cache-Control", "no-store");
      const access: TenantAccess = response.body.data;
      expect(response.body.code).toBe(1001);
      expect(access.tenant.name).toBe("Tổ chức 🚀");
      const tenant: Tenant = await database.dataSource.getRepository(Tenant).findOneByOrFail({ id: access.tenant.id });
      const membership: TenantMembership = await database.dataSource
        .getRepository(TenantMembership)
        .findOneByOrFail({ id: access.membership.id });
      expect(tenant.ownerUserId).toBe(fixture.user.id);
      expect(membership).toMatchObject({
        tenantId: tenant.id,
        userId: fixture.user.id,
        status: "active",
        removedAt: null,
      });
      expect(tenant.createdAt).toEqual(membership.joinedAt);
      expect(tenant.createdAt).toEqual(tenant.updatedAt);
      expect(access.membership.isOwner).toBe(true);
      expect(await database.dataSource.getRepository(TenantMembership).countBy({ userId: other.id })).toBe(0);
    } finally {
      await app.close();
    }
    expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: before.id })).toEqual(before);
    expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: other.id })).toEqual(other);
  });
  it("permits overlapping independent creations with duplicate display names", async () => {
    const fixture: SessionFixture = await active();
    const results: TenantAccess[] = await Promise.all([
      service().createTenant(caller(fixture), { name: "Studio" }),
      service().createTenant(caller(fixture), { name: "Studio" }),
    ]);
    expect(results[0].tenant.id).not.toBe(results[1].tenant.id);
    expect(await database.dataSource.getRepository(Tenant).count()).toBe(2);
    expect(await database.dataSource.getRepository(TenantMembership).count()).toBe(2);
  });
  it("rejects pending callers and foreign sessions without creating rows", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    await expect(service().createTenant(caller(fixture), { name: "Studio" })).rejects.toBeInstanceOf(
      TenantAccessDeniedError,
    );
    const other: User = await database.createPendingUser(
      RegisterDto.fromUnknown({ email: "foreign-session@example.com", password }),
    );
    await expect(
      service().createTenant({ ...caller(fixture), user: mapAuthUser(other) }, { name: "Studio" }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await empty();
  });
  it.each(["idleExpiresAt", "absoluteExpiresAt"] as const)("denies exact %s equality", async (field) => {
    const fixture: SessionFixture = await active();
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockResolvedValue(fixture.session[field]);
    await expect(service().createTenant(caller(fixture), { name: "Studio" })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await empty();
  });
  it("rolls back the tenant if real membership insertion fails", async () => {
    const fixture: SessionFixture = await active();
    await database.dataSource.query(
      "CREATE FUNCTION tenant_test_reject() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic membership failure'; END $$",
    );
    await database.dataSource.query(
      "CREATE TRIGGER tenant_test_failure BEFORE INSERT ON tenant_memberships FOR EACH ROW EXECUTE FUNCTION tenant_test_reject()",
    );
    try {
      await expect(service().createTenant(caller(fixture), { name: "Studio" })).rejects.toThrow();
      await empty();
    } finally {
      await database.dataSource.query("DROP TRIGGER tenant_test_failure ON tenant_memberships");
      await database.dataSource.query("DROP FUNCTION tenant_test_reject()");
    }
  });
  it("rolls back real inserts when commit is rejected before completion", async () => {
    const fixture: SessionFixture = await active();
    const runner: QueryRunner = database.dataSource.createQueryRunner();
    const failure: Error = new Error("Synthetic commit failure.");
    vi.spyOn(database.dataSource, "createQueryRunner").mockReturnValueOnce(runner);
    vi.spyOn(runner, "commitTransaction").mockRejectedValueOnce(failure);
    await expect(service().createTenant(caller(fixture), { name: "Studio" })).rejects.toBe(failure);
    expect(runner.isReleased).toBe(true);
    await empty();
  });
  it("enforces membership uniqueness and restrictive ownership foreign keys", async () => {
    const fixture: SessionFixture = await active();
    const access: TenantAccess = await service().createTenant(caller(fixture), { name: "Studio" });
    await expect(
      database.dataSource.getRepository(TenantMembership).insert({
        id: randomUUID(),
        tenantId: access.tenant.id,
        userId: fixture.user.id,
        createdAt: new Date(access.membership.joinedAt),
        updatedAt: new Date(access.membership.joinedAt),
        joinedAt: new Date(access.membership.joinedAt),
      }),
    ).rejects.toMatchObject({
      driverError: { code: "23505", constraint: "uq_tenant_memberships_tenant_user" },
    });
    await expect(
      database.dataSource.getRepository(Tenant).update(access.tenant.id, { ownerUserId: randomUUID() }),
    ).rejects.toMatchObject({
      driverError: { code: "23503", constraint: "fk_tenants_owner_user_id" },
    });
    await expect(
      database.dataSource.getRepository(TenantMembership).update(access.membership.id, { userId: randomUUID() }),
    ).rejects.toMatchObject({
      driverError: { code: "23503", constraint: "fk_tenant_memberships_user_id" },
    });
    await expect(database.dataSource.getRepository(User).delete(fixture.user.id)).rejects.toMatchObject({
      driverError: { code: "23503" },
    });
    await expect(database.dataSource.getRepository(Tenant).delete(access.tenant.id)).rejects.toMatchObject({
      driverError: { code: "23503" },
    });
  });
  it.each([
    "UPDATE tenant_memberships SET status = 'removed'",
    "UPDATE tenant_memberships SET joined_at = 'infinity'",
    "UPDATE tenants SET name = ''",
    "UPDATE tenants SET status = 'unsupported'",
    "UPDATE tenants SET deleted_at = '-infinity'",
  ])("enforces introduced checks: %s", async (sql) => {
    const fixture: SessionFixture = await active();
    await service().createTenant(caller(fixture), { name: "Studio" });
    await expect(database.dataSource.query(sql)).rejects.toMatchObject({ driverError: { code: "23514" } });
  });
  it("rechecks eligibility after waiting for the account lock", async () => {
    const fixture: SessionFixture = await active();
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();
    await blocker.manager
      .getRepository(User)
      .findOne({ where: { id: fixture.user.id }, lock: { mode: "pessimistic_write" } });
    const attempt: Promise<unknown> = service()
      .createTenant(caller(fixture), { name: "Studio" })
      .catch((error: unknown) => error);
    try {
      await database.waitForBlockedResolution();
      await blocker.manager.getRepository(User).update(fixture.user.id, { status: UserStatus.FROZEN });
      await blocker.commitTransaction();
      expect(await attempt).toBeInstanceOf(UnauthorizedException);
      await empty();
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await blocker.release();
      await attempt;
    }
  });
  it.each(["revoked", "expired"])("rechecks %s proof after a session lock wait", async (mode) => {
    const fixture: SessionFixture = await active();
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();
    await blocker.manager
      .getRepository(Session)
      .findOne({ where: { id: fixture.session.id }, lock: { mode: "pessimistic_write" } });
    let sampled: Date = new Date(fixture.session.createdAt.getTime() + 1);
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockImplementation(async () => sampled);
    const attempt: Promise<unknown> = service()
      .createTenant(caller(fixture), { name: "Studio" })
      .catch((error: unknown) => error);
    try {
      await database.waitForBlockedResolution();
      if (mode === "revoked") {
        await blocker.manager
          .getRepository(Session)
          .update(fixture.session.id, { revokedAt: fixture.session.createdAt });
      } else {
        sampled = fixture.session.idleExpiresAt;
      }
      await blocker.commitTransaction();
      expect(await attempt).toBeInstanceOf(UnauthorizedException);
      await empty();
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await blocker.release();
      await attempt;
    }
  });
});
