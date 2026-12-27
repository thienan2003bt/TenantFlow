import { NotFoundException, UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { TenantMembership } from "../../src/tenants/entities/tenant-membership.entity.js";
import { Tenant } from "../../src/tenants/entities/tenant.entity.js";
import type { TenantAccess, TenantListPage } from "../../src/tenants/tenant-view.js";
import { TenantsService } from "../../src/tenants/tenants.service.js";
import { useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { addReadMembership, createReadActor, readCaller } from "./support/tenant-read-fixture.js";

describe("Tenant reads on the ownership-checked disposable PostgreSQL database", () => {
  const database: AuthDatabase = useAuthDatabase();
  function service(): TenantsService {
    return new TenantsService(database.dataSource);
  }
  it("returns an empty page for an actor with no membership even when foreign tenants exist", async () => {
    const actor: SessionFixture = await createReadActor(database);
    const other: SessionFixture = await createReadActor(database, "other-reader@example.com");
    const foreign: TenantAccess = await service().createTenant(readCaller(other), { name: "Foreign" });
    await expect(service().listTenants(readCaller(actor), {})).resolves.toEqual({ items: [], nextCursor: null });
    await expect(service().getTenants(readCaller(actor), foreign.tenant.id)).rejects.toBeInstanceOf(NotFoundException);
  });
  it("paginates eligible UUIDs, includes non-owner membership and treats foreign cursors only as boundaries", async () => {
    const actor: SessionFixture = await createReadActor(database);
    const other: SessionFixture = await createReadActor(database, "page-owner@example.com");
    const first: TenantAccess = await service().createTenant(readCaller(actor), { name: "Repeated" });
    const second: TenantAccess = await service().createTenant(readCaller(actor), { name: "Repeated" });
    const shared: TenantAccess = await service().createTenant(readCaller(other), { name: "Shared" });
    const foreign: TenantAccess = await service().createTenant(readCaller(other), { name: "Hidden" });
    await addReadMembership(database, actor, shared);
    const expected: string[] = [first.tenant.id, second.tenant.id, shared.tenant.id].sort();
    const page: TenantListPage = await service().listTenants(readCaller(actor), { limit: "2" });
    expect(page.items.map((item) => item.tenant.id)).toEqual(expected.slice(0, 2));
    expect(page.nextCursor).toBe(expected[1]);
    const last: TenantListPage = await service().listTenants(readCaller(actor), {
      limit: "2",
      after: page.nextCursor!.toUpperCase(),
    });
    expect(last.items.map((item) => item.tenant.id)).toEqual(expected.slice(2));
    expect(last.nextCursor).toBeNull();
    const all: TenantListPage = await service().listTenants(readCaller(actor), {});
    expect(all.items.find((item) => item.tenant.id === shared.tenant.id)?.membership.isOwner).toBe(false);
    const boundary: TenantListPage = await service().listTenants(readCaller(actor), { after: foreign.tenant.id });
    expect(boundary.items.map((item) => item.tenant.id)).toEqual(expected.filter((id) => id > foreign.tenant.id));
    expect(JSON.stringify(all)).not.toContain(other.user.email);
  });
  it.each(["archived", "deleted", "removed-owner"])(
    "filters %s organizations from both read operations",
    async (mode) => {
      const actor: SessionFixture = await createReadActor(database);
      const access: TenantAccess = await service().createTenant(readCaller(actor), { name: "Unavailable" });
      if (mode === "archived") {
        await database.dataSource.getRepository(Tenant).update(access.tenant.id, { status: "archived" });
      }
      if (mode === "deleted") {
        await database.dataSource
          .getRepository(Tenant)
          .update(access.tenant.id, { deletedAt: new Date(access.tenant.createdAt) });
      }
      if (mode === "removed-owner") {
        await database.dataSource
          .getRepository(TenantMembership)
          .update(access.membership.id, { status: "removed", removedAt: new Date(access.membership.joinedAt) });
      }
      await expect(service().listTenants(readCaller(actor), {})).resolves.toEqual({ items: [], nextCursor: null });
      await expect(service().getTenants(readCaller(actor), access.tenant.id)).rejects.toBeInstanceOf(NotFoundException);
    },
  );
  it("returns an identical real-HTTP 404 for missing and foreign organizations", async () => {
    const actor: SessionFixture = await createReadActor(database);
    const other: SessionFixture = await createReadActor(database, "http-owner@example.com");
    const foreign: TenantAccess = await service().createTenant(readCaller(other), { name: "Foreign" });
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      for (const id of [randomUUID(), foreign.tenant.id]) {
        const response: request.Response = await request(app.getHttpServer())
          .get("/tenants/" + id)
          .set("Cookie", "tenantflow_session_dev=" + actor.credential)
          .expect(404)
          .expect("Cache-Control", "no-store");
        expect(response.body).toEqual({ code: 2005, message: "Resource not found.", data: null });
        expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
      }
    } finally {
      await app.close();
    }
  });
  it("serves real list/detail/HEAD requests using the existing cookie lifecycle", async () => {
    const actor: SessionFixture = await createReadActor(database);
    const access: TenantAccess = await service().createTenant(readCaller(actor), { name: "Visible" });
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const response: request.Response = await request(app.getHttpServer())
        .get("/tenants?limit=1")
        .set("Cookie", "tenantflow_session_dev=" + actor.credential)
        .expect(200)
        .expect("Cache-Control", "no-store");
      expect(response.body.data).toEqual({ items: [access], nextCursor: null });
      const read: request.Response = await request(app.getHttpServer())
        .get("/tenants/" + access.tenant.id)
        .set("Cookie", "tenantflow_session_dev=" + actor.credential)
        .expect(200);
      expect(read.body.data).toEqual(access);
      await request(app.getHttpServer())
        .head("/tenants/" + access.tenant.id)
        .set("Cookie", "tenantflow_session_dev=" + actor.credential)
        .expect(200)
        .expect("Cache-Control", "no-store");
    } finally {
      await app.close();
    }
  });
  it("performs no persistent writes during direct service reads", async () => {
    const actor: SessionFixture = await createReadActor(database);
    const access: TenantAccess = await service().createTenant(readCaller(actor), { name: "Unchanged" });
    const beforeUser: User = await database.dataSource.getRepository(User).findOneByOrFail({ id: actor.user.id });
    const beforeSession: Session = await database.dataSource
      .getRepository(Session)
      .findOneByOrFail({ id: actor.session.id });
    const beforeTenant: Tenant = await database.dataSource
      .getRepository(Tenant)
      .findOneByOrFail({ id: access.tenant.id });
    const beforeMember: TenantMembership = await database.dataSource
      .getRepository(TenantMembership)
      .findOneByOrFail({ id: access.membership.id });
    await service().listTenants(readCaller(actor), {});
    await service().getTenants(readCaller(actor), access.tenant.id);
    expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: actor.user.id })).toEqual(beforeUser);
    expect(await database.dataSource.getRepository(Session).findOneByOrFail({ id: actor.session.id })).toEqual(
      beforeSession,
    );
    expect(await database.dataSource.getRepository(Tenant).findOneByOrFail({ id: access.tenant.id })).toEqual(
      beforeTenant,
    );
    expect(
      await database.dataSource.getRepository(TenantMembership).findOneByOrFail({ id: access.membership.id }),
    ).toEqual(beforeMember);
  });
  it("rejects a foreign session at the real persistence boundary", async () => {
    const actor: SessionFixture = await createReadActor(database);
    const other: SessionFixture = await createReadActor(database, "foreign-session-reader@example.com");
    await expect(
      service().listTenants({ ...readCaller(actor), sessionId: other.session.id }, {}),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
