import type { NestExpressApplication } from "@nestjs/platform-express";
import "reflect-metadata";
import request from "supertest";
import { type QueryRunner } from "typeorm";
import { describe, expect, it, vi, type MockInstance } from "vitest";
import { AuthService } from "../../src/auth/auth.service.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import { type ResolvedSession } from "../../src/auth/session.service.js";
import { ApiCode } from "../../src/http/api-response.js";

import { useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { ControlledSessionService } from "./support/controlled-session.service.js";

describe("Session renewal races with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase(false);

  it.each([
    { change: "revoked", lock: "user" },
    { change: "revoked", lock: "session" },
    { change: "expired", lock: "session" },
    { change: "ineligible", lock: "user" },
  ])("rechecks $change state after waiting for the $lock row lock", async ({ change, lock }) => {
    const initial: SessionFixture = await database.createSessionFixture();
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();
    let outcome: Promise<PromiseSettledResult<ResolvedSession | null>> | undefined;
    try {
      if (lock === "user") {
        await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [initial.user.id]);
      } else {
        await blocker.query("SELECT id FROM sessions WHERE id = $1 FOR UPDATE", [initial.session.id]);
      }
      outcome = Promise.allSettled([database.service.resolveSession(initial.credential)]).then(([result]) => result);
      await database.waitForBlockedResolution();
      if (change === "ineligible") {
        await blocker.query("UPDATE users SET status = 'frozen' WHERE id = $1", [initial.user.id]);
      } else if (change === "revoked") {
        await blocker.query("UPDATE sessions SET revoked_at = clock_timestamp() WHERE id = $1", [initial.session.id]);
      } else {
        await blocker.query(
          "UPDATE sessions SET idle_expires_at = date_trunc('milliseconds', clock_timestamp()) - interval '1 millisecond' WHERE id = $1",
          [initial.session.id],
        );
      }
      const before: Session = await blocker.manager.getRepository(Session).findOneByOrFail({ id: initial.session.id });
      await blocker.commitTransaction();
      const result: PromiseSettledResult<ResolvedSession | null> = await outcome;
      expect(result).toEqual({ status: "fulfilled", value: null });
      expect(await database.dataSource.getRepository(Session).findOneByOrFail({ id: initial.session.id })).toEqual(
        before,
      );
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await outcome;
      await blocker.release();
    }
  });

  it("serializes overlapping renewals without moving activity or idle expiry backwards", async () => {
    const initial: SessionFixture = await database.createSessionFixture();
    const snapshots: Session[] = [];

    const controlled: AuthService = new AuthService(
      new PasswordBlocklistService(),
      database.passwords,
      new ControlledSessionService({
        afterResolve: async (manager) => {
          snapshots.push(await manager.getRepository(Session).findOneByOrFail({ id: initial.session.id }));
        },
      }),
      database.dataSource,
      database.verification,
    );
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();
    let outcomes: Promise<PromiseSettledResult<ResolvedSession | null>[]> | undefined;
    try {
      await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [initial.user.id]);
      outcomes = Promise.allSettled([
        controlled.resolveSession(initial.credential),
        controlled.resolveSession(initial.credential),
      ]);
      await database.waitForBlockedResolution(2);
      await blocker.commitTransaction();
      const results: PromiseSettledResult<ResolvedSession | null>[] = await outcomes;
      for (const result of results) {
        expect(result.status).toBe("fulfilled");
        if (result.status === "fulfilled") {
          expect(result.value?.cookie.credential).toBe(initial.credential);
        }
      }
      expect(snapshots).toHaveLength(2);
      expect(snapshots[1].lastSeenAt.getTime()).toBeGreaterThanOrEqual(snapshots[0].lastSeenAt.getTime());
      expect(snapshots[1].idleExpiresAt.getTime()).toBeGreaterThanOrEqual(snapshots[0].idleExpiresAt.getTime());
      const after: Session = await database.dataSource
        .getRepository(Session)
        .findOneByOrFail({ id: initial.session.id });
      expect(after).toEqual(snapshots[1]);
      expect(after.absoluteExpiresAt).toEqual(initial.session.absoluteExpiresAt);
      expect(after.revokedAt).toBeNull();
      expect(await database.dataSource.getRepository(Session).count()).toBe(1);
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await outcomes;
      await blocker.release();
    }
  });

  it("rolls renewal back and preserves the cookie when commit fails", async () => {
    const initial: SessionFixture = await database.createSessionFixture();
    const runner: QueryRunner = database.dataSource.createQueryRunner();
    const commit: MockInstance = vi
      .spyOn(runner, "commitTransaction")
      .mockRejectedValue(Object.assign(new Error("synthetic commit connection failure"), { code: "ECONNRESET" }));
    const createRunner: MockInstance = vi.spyOn(database.dataSource, "createQueryRunner").mockReturnValueOnce(runner);
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const response: request.Response = await request(app.getHttpServer())
        .get("/auth/me")
        .set("Cookie", `tenantflow_session_dev=${initial.credential}`)
        .expect(503);
      expect(commit).toHaveBeenCalledTimes(1);
      expect(response.body).toEqual({
        code: ApiCode.SERVICE_UNAVAILABLE,
        message: "Service temporarily unavailable.",
        data: null,
      });
      expect(response.headers["set-cookie"]).toBeUndefined();
      createRunner.mockRestore();
      commit.mockRestore();
      expect(await database.dataSource.getRepository(Session).findOneByOrFail({ id: initial.session.id })).toEqual(
        initial.session,
      );
    } finally {
      createRunner.mockRestore();
      commit.mockRestore();
      await app.close();
    }
  });
});
