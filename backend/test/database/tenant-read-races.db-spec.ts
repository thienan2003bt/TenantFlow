import { NotFoundException, UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import type { QueryRunner } from "typeorm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthService } from "../../src/auth/auth.service.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import * as databaseTime from "../../src/database/database-time.js";
import { TenantMembership } from "../../src/tenants/entities/tenant-membership.entity.js";
import { Tenant } from "../../src/tenants/entities/tenant.entity.js";
import type { TenantAccess } from "../../src/tenants/tenant-view.js";
import { TenantsService } from "../../src/tenants/tenants.service.js";
import { useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { createReadActor, readCaller } from "./support/tenant-read-fixture.js";

describe("Tenant read lock-wait and authorization races on disposable PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();
  afterEach(() => {
    vi.restoreAllMocks();
  });
  function service(): TenantsService {
    return new TenantsService(database.dataSource);
  }
  it.each(["archived", "deleted", "removed"])("rechecks %s state after resource-lock waits", async (mode) => {
    const actor: SessionFixture = await createReadActor(database);
    const access: TenantAccess = await service().createTenant(readCaller(actor), { name: "Waiting" });
    const runner: QueryRunner = database.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    if (mode === "removed") {
      await runner.manager
        .getRepository(TenantMembership)
        .findOne({ where: { id: access.membership.id }, lock: { mode: "pessimistic_write" } });
    } else {
      await runner.manager
        .getRepository(Tenant)
        .findOne({ where: { id: access.tenant.id }, lock: { mode: "pessimistic_write" } });
    }
    const outcome: Promise<unknown> = service()
      .getTenants(readCaller(actor), access.tenant.id)
      .catch((error: unknown) => error);
    try {
      await database.waitForBlockedResolution();
      if (mode === "removed") {
        await runner.manager
          .getRepository(TenantMembership)
          .update(access.membership.id, { status: "removed", removedAt: new Date(access.membership.joinedAt) });
      } else if (mode === "archived") {
        await runner.manager.getRepository(Tenant).update(access.tenant.id, { status: "archived" });
      } else {
        await runner.manager
          .getRepository(Tenant)
          .update(access.tenant.id, { deletedAt: new Date(access.tenant.createdAt) });
      }
      await runner.commitTransaction();
      expect(await outcome).toBeInstanceOf(NotFoundException);
    } finally {
      if (runner.isTransactionActive) {
        await runner.rollbackTransaction();
      }
      await runner.release();
      await outcome;
    }
  });
  it.each(["tenant", "membership", "not-found"])("rechecks exact expiry after %s lock waits", async (mode) => {
    const actor: SessionFixture = await createReadActor(database);
    const access: TenantAccess = await service().createTenant(readCaller(actor), { name: "Deadline" });
    const runner: QueryRunner = database.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    if (mode === "membership") {
      await runner.manager
        .getRepository(TenantMembership)
        .findOne({ where: { id: access.membership.id }, lock: { mode: "pessimistic_write" } });
    } else {
      await runner.manager
        .getRepository(Tenant)
        .findOne({ where: { id: access.tenant.id }, lock: { mode: "pessimistic_write" } });
    }
    let sampled: Date = new Date(actor.session.createdAt.getTime() + 1);
    vi.spyOn(databaseTime, "getDatabaseTimestamp").mockImplementation(async () => sampled);
    const outcome: Promise<unknown> = service()
      .getTenants(readCaller(actor), access.tenant.id)
      .catch((error: unknown) => error);
    try {
      await database.waitForBlockedResolution();
      sampled = actor.session.idleExpiresAt;
      if (mode === "not-found") {
        await runner.manager.getRepository(Tenant).update(access.tenant.id, { status: "archived" });
      }
      await runner.commitTransaction();
      expect(await outcome).toBeInstanceOf(UnauthorizedException);
    } finally {
      if (runner.isTransactionActive) {
        await runner.rollbackTransaction();
      }
      await runner.release();
      await outcome;
    }
  });
  it("rejects revocation after the real HTTP guard resolves", async () => {
    const actor: SessionFixture = await createReadActor(database);
    const access: TenantAccess = await service().createTenant(readCaller(actor), { name: "Guard race" });
    const resolve: AuthService["resolveSession"] = database.service.resolveSession.bind(database.service);
    vi.spyOn(database.service, "resolveSession").mockImplementation(async (credential) => {
      const result: Awaited<ReturnType<AuthService["resolveSession"]>> = await resolve(credential);
      await database.dataSource.getRepository(Session).update(actor.session.id, { revokedAt: actor.session.createdAt });
      return result;
    });
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const response: request.Response = await request(app.getHttpServer())
        .get("/tenants/" + access.tenant.id)
        .set("Cookie", "tenantflow_session_dev=" + actor.credential)
        .expect(401);
      expect(response.body).toEqual({ code: 2003, message: "Authentication required.", data: null });
      expect(response.headers["set-cookie"].at(-1)).toContain("Max-Age=0");
    } finally {
      await app.close();
    }
  });
  it("does not publish a read result when commit is rejected", async () => {
    const actor: SessionFixture = await createReadActor(database);
    const access: TenantAccess = await service().createTenant(readCaller(actor), { name: "Commit race" });
    const runner: QueryRunner = database.dataSource.createQueryRunner();
    const failure: Error = new Error("Synthetic read commit failure.");
    vi.spyOn(database.dataSource, "createQueryRunner").mockReturnValueOnce(runner);
    vi.spyOn(runner, "commitTransaction").mockRejectedValueOnce(failure);
    await expect(service().getTenants(readCaller(actor), access.tenant.id)).rejects.toBe(failure);
    expect(runner.isReleased).toBe(true);
    expect(await database.dataSource.getRepository(Tenant).count()).toBe(1);
    expect(await database.dataSource.getRepository(TenantMembership).count()).toBe(1);
  });
});
