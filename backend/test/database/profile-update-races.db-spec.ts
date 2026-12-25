import { UnauthorizedException, ConflictException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import type { QueryRunner } from "typeorm";
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { mapAuthUser } from "../../src/auth/auth-user.js";
import type { AuthenticatedCaller } from "../../src/auth/session.service.js";
import { Profile } from "../../src/profile/entities/profile.entity.js";
import { ProfileService, type AuthProfile } from "../../src/profile/profile.service.js";
import { useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { TransactionBarrier } from "./support/transaction-barrier.js";

function caller(fixture: SessionFixture): AuthenticatedCaller {
  return { sessionId: fixture.session.id, user: mapAuthUser(fixture.user) };
}
describe("Profile conditional-write races with real PostgreSQL locks", () => {
  const database: AuthDatabase = useAuthDatabase();
  afterEach(() => {
    vi.restoreAllMocks();
  });
  it.each(["first save", "existing edit"])("permits only one overlapping %s for the same revision", async (kind) => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const service: ProfileService = new ProfileService(database.dataSource);
    if (kind === "existing edit") {
      await service.updateProfile(caller(fixture), { expectedRevision: 0, firstName: "Before", bio: "Preserve" });
    }
    const expectedRevision: number = kind === "first save" ? 0 : 1;
    const barrier: TransactionBarrier = new TransactionBarrier();
    const original: typeof database.dataSource.createQueryRunner = database.dataSource.createQueryRunner.bind(
      database.dataSource,
    );
    const createRunner: MockInstance = vi
      .spyOn(database.dataSource, "createQueryRunner")
      .mockImplementationOnce((mode) => {
        const runner: QueryRunner = original(mode);
        const commit: QueryRunner["commitTransaction"] = runner.commitTransaction.bind(runner);
        vi.spyOn(runner, "commitTransaction").mockImplementationOnce(async () => {
          await barrier.pause();
          await commit();
        });
        return runner;
      });
    let first: Promise<PromiseSettledResult<AuthProfile>[]> | undefined;
    let second: Promise<PromiseSettledResult<AuthProfile>[]> | undefined;
    try {
      first = Promise.allSettled([service.updateProfile(caller(fixture), { expectedRevision, firstName: "Winner" })]);
      await barrier.waitForEntry();
      second = Promise.allSettled([service.updateProfile(caller(fixture), { expectedRevision, bio: "Loser" })]);
      await database.waitForBlockedResolution();
    } finally {
      barrier.release();
      await first;
      await second;
      createRunner.mockRestore();
    }
    expect((await first!)[0].status).toBe("fulfilled");
    expect((await second!)[0]).toMatchObject({ status: "rejected", reason: expect.any(ConflictException) });
    const stored: Profile = await database.dataSource
      .getRepository(Profile)
      .findOneByOrFail({ userId: fixture.user.id });
    expect(stored).toMatchObject({
      firstName: "Winner",
      bio: kind === "first save" ? null : "Preserve",
      revision: expectedRevision + 1,
    });
  });
  it.each(["account", "revoked", "expired"])(
    "denies a fresh %s state after the user-lock wait without changing the profile",
    async (mode) => {
      const fixture: SessionFixture = await database.createSessionFixture();
      const service: ProfileService = new ProfileService(database.dataSource);
      await service.updateProfile(caller(fixture), { expectedRevision: 0, firstName: "Before" });
      const before: Profile = await database.dataSource
        .getRepository(Profile)
        .findOneByOrFail({ userId: fixture.user.id });
      const blocker: QueryRunner = database.dataSource.createQueryRunner();
      let result: Promise<PromiseSettledResult<AuthProfile>[]> | undefined;
      await blocker.connect();
      await blocker.startTransaction();
      try {
        await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [fixture.user.id]);
        result = Promise.allSettled([
          service.updateProfile(caller(fixture), { expectedRevision: 1, firstName: "Denied" }),
        ]);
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
        await result;
        await blocker.release();
      }
      expect((await result!)[0]).toMatchObject({ status: "rejected", reason: expect.any(UnauthorizedException) });
      expect(await database.dataSource.getRepository(Profile).findOneByOrFail({ userId: fixture.user.id })).toEqual(
        before,
      );
    },
  );
  it("rejects HTTP proof revoked after the guard and clears its stale cookie", async () => {
    const fixture: SessionFixture = await database.createSessionFixture();
    const app: NestExpressApplication = await database.createHttpApp();
    const service: ProfileService = app.get(ProfileService);
    const original: ProfileService["updateProfile"] = service.updateProfile.bind(service);
    const barrier: TransactionBarrier = new TransactionBarrier();
    vi.spyOn(service, "updateProfile").mockImplementationOnce(async (actor, input) => {
      await barrier.pause();
      return original(actor, input);
    });
    let response: Promise<request.Response> | undefined;
    try {
      response = request(app.getHttpServer())
        .patch("/profile")
        .set("Cookie", "tenantflow_session_dev=" + fixture.credential)
        .send({ expectedRevision: 0, firstName: "Denied" })
        .then((result) => result);
      await barrier.waitForEntry();
      await database.service.logout(fixture.credential);
    } finally {
      barrier.release();
      await response;
      await app.close();
    }
    expect((await response!).status).toBe(401);
    expect((await response!).body.code).toBe(2003);
    expect((await response!).headers["set-cookie"].at(-1)).toContain("Max-Age=0");
    expect(await database.dataSource.getRepository(Profile).count()).toBe(0);
  });
});
