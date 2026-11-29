import { UserStatus } from "@enums/user-status.enum.ts";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createHash } from "node:crypto";
import "reflect-metadata";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { ApiCode } from "../../src/http/api-response.js";

import { input, password, useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";

describe("Session resolution with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase(false);

  it.each([UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION])(
    "reuses a login cookie and renews current caller state for %s",
    async (status) => {
      await database.service.register(input);
      const user: User = await database.dataSource.getRepository(User).findOneByOrFail({ email: input.email });
      if (status === UserStatus.ACTIVE) {
        await database.dataSource.getRepository(User).update(user.id, { status, emailVerifiedAt: new Date() });
      }
      const app: NestExpressApplication = await database.createHttpApp();
      try {
        const login: request.Response = await request(app.getHttpServer())
          .post("/auth/login")
          .set("Origin", "http://localhost:3000")
          .send({ email: input.email, password })
          .expect(200);
        const cookie: string = login.headers["set-cookie"][0].split(";")[0];
        const credential: string = cookie.slice(cookie.indexOf("=") + 1);
        const digest: string = createHash("sha256").update(credential, "ascii").digest("hex");
        const session: Session = await database.dataSource
          .getRepository(Session)
          .findOneByOrFail({ credentialDigest: digest });
        await database.dataSource.query(
          "UPDATE sessions SET idle_expires_at = clock_timestamp() + interval '2 minutes' WHERE id = $1",
          [session.id],
        );
        const before: Session = await database.dataSource.getRepository(Session).findOneByOrFail({ id: session.id });
        const response: request.Response = await request(app.getHttpServer())
          .get("/auth/me")
          .set("Cookie", cookie)
          .expect(200)
          .expect("Cache-Control", "no-store");
        expect(response.body).toEqual({
          code: ApiCode.OK,
          message: "OK",
          data: { user: { id: user.id, email: user.email, status, emailVerified: status === UserStatus.ACTIVE } },
        });
        expect(response.text).not.toContain(credential);
        expect(response.text).not.toContain(session.id);
        expect(response.headers["set-cookie"][0].split(";")[0]).toBe(cookie);
        const after: Session = await database.dataSource.getRepository(Session).findOneByOrFail({ id: session.id });
        expect(after.lastSeenAt.getTime()).toBeGreaterThanOrEqual(before.lastSeenAt.getTime());
        expect(after.idleExpiresAt.getTime()).toBeGreaterThan(before.idleExpiresAt.getTime());
        expect(after.absoluteExpiresAt).toEqual(before.absoluteExpiresAt);
        expect(after.createdAt).toEqual(before.createdAt);
        expect(after.revokedAt).toBeNull();
        expect(await database.dataSource.getRepository(Session).count()).toBe(1);
      } finally {
        await app.close();
      }
    },
  );

  it("caps the renewed deadline and cookie at the original absolute expiry", async () => {
    const initial: SessionFixture = await database.createSessionFixture();
    await database.dataSource.query(
      "UPDATE sessions SET idle_expires_at = clock_timestamp() + interval '20 seconds', absolute_expires_at = clock_timestamp() + interval '60 seconds' WHERE id = $1",
      [initial.session.id],
    );
    const before: Session = await database.dataSource
      .getRepository(Session)
      .findOneByOrFail({ id: initial.session.id });
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const response: request.Response = await request(app.getHttpServer())
        .get("/auth/me")
        .set("Cookie", `tenantflow_session_dev=${initial.credential}`)
        .expect(200);
      const after: Session = await database.dataSource
        .getRepository(Session)
        .findOneByOrFail({ id: initial.session.id });
      expect(after.idleExpiresAt).toEqual(before.absoluteExpiresAt);
      expect(after.absoluteExpiresAt).toEqual(before.absoluteExpiresAt);
      const maxAge: number = Number(/Max-Age=(\d+)/.exec(response.headers["set-cookie"][0])![1]);
      expect(maxAge).toBeGreaterThan(0);
      expect(maxAge).toBeLessThanOrEqual(60);
    } finally {
      await app.close();
    }
  });

  it.each(["idle-expired", "absolute-expired", "revoked", "inactive", "frozen", "deleted"])(
    "denies %s sessions over HTTP without renewing or recreating them",
    async (state) => {
      const initial: SessionFixture = await database.createSessionFixture();
      if (state === "idle-expired") {
        await database.dataSource.query(
          "UPDATE sessions SET created_at = clock_timestamp() - interval '2 hours', last_seen_at = clock_timestamp() - interval '2 hours', idle_expires_at = clock_timestamp() - interval '1 minute' WHERE id = $1",
          [initial.session.id],
        );
      } else if (state === "absolute-expired") {
        await database.dataSource.query(
          "UPDATE sessions SET created_at = clock_timestamp() - interval '25 hours', last_seen_at = clock_timestamp() - interval '25 hours', idle_expires_at = clock_timestamp() - interval '2 minutes', absolute_expires_at = clock_timestamp() - interval '1 minute' WHERE id = $1",
          [initial.session.id],
        );
      } else if (state === "revoked") {
        await database.dataSource
          .getRepository(Session)
          .update(initial.session.id, { revokedAt: initial.session.createdAt });
      } else {
        const status: UserStatus =
          state === "inactive" ? UserStatus.INACTIVE : state === "frozen" ? UserStatus.FROZEN : UserStatus.DELETED;
        await database.dataSource
          .getRepository(User)
          .update(initial.user.id, { status, deletedAt: status === UserStatus.DELETED ? new Date() : null });
      }
      const before: Session = await database.dataSource
        .getRepository(Session)
        .findOneByOrFail({ id: initial.session.id });
      const app: NestExpressApplication = await database.createHttpApp();
      try {
        const response: request.Response = await request(app.getHttpServer())
          .get("/auth/me")
          .set("Cookie", `tenantflow_session_dev=${initial.credential}`)
          .expect(401);
        expect(response.body).toEqual({
          code: ApiCode.AUTH_REQUIRED,
          message: "Authentication required.",
          data: null,
        });
        expect(response.headers["set-cookie"][0]).toContain("Max-Age=0");
        expect(await database.dataSource.getRepository(Session).findOneByOrFail({ id: initial.session.id })).toEqual(
          before,
        );
        expect(await database.dataSource.getRepository(Session).count()).toBe(1);
      } finally {
        await app.close();
      }
    },
  );

  it("denies an unknown canonical credential without creating a session", async () => {
    await expect(database.service.resolveSession(Buffer.alloc(32).toString("base64url"))).resolves.toBeNull();
    expect(await database.dataSource.getRepository(Session).count()).toBe(0);
  });
});
