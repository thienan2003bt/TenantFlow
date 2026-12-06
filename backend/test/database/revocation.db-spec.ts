import { UserStatus } from "@enums/user-status.enum.ts";
import type { NestExpressApplication } from "@nestjs/platform-express";
import "reflect-metadata";
import request from "supertest";
import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi, type MockInstance } from "vitest";
import { AuthService, type LoginResult } from "../../src/auth/auth.service.js";
import { LoginDto } from "../../src/auth/dto/login.dto.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import { ApiCode } from "../../src/http/api-response.js";
import { TransactionBarrier } from "./support/transaction-barrier.js";

import { input, password, useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { ControlledSessionService } from "./support/controlled-session.service.js";

describe("Logout and account revocation with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase(false);

  it("revokes only the current session and preserves repeated logout", async () => {
    const initial: SessionFixture = await database.createSessionFixture();

    const second: LoginResult = await database.service.login(LoginDto.fromUnknown({ email: input.email, password }));

    await database.service.logout(initial.credential);

    const revoked: Session = await database.dataSource
      .getRepository(Session)
      .findOneByOrFail({ id: initial.session.id });

    expect(revoked.revokedAt).not.toBeNull();
    await expect(database.service.resolveSession(initial.credential)).resolves.toBeNull();
    await expect(database.service.resolveSession(second.session.credential)).resolves.not.toBeNull();

    await database.service.logout(initial.credential);

    const repeated: Session = await database.dataSource
      .getRepository(Session)
      .findOneByOrFail({ id: initial.session.id });

    expect(repeated.revokedAt).toEqual(revoked.revokedAt);
  });

  it("does not restore old sessions after fixture reactivation", async () => {
    const initial: SessionFixture = await database.createSessionFixture();

    await database.service.makeAccountIneligible(initial.user.id, UserStatus.FROZEN);

    const frozen: User = await database.dataSource.getRepository(User).findOneByOrFail({ id: initial.user.id });

    expect(frozen.status).toBe(UserStatus.FROZEN);

    // Isolated fixture restoration; no application reactivation route is added.
    await database.dataSource.getRepository(User).update(initial.user.id, {
      status: initial.user.status,
      updatedAt: new Date(),
    });

    await expect(database.service.resolveSession(initial.credential)).resolves.toBeNull();

    const fresh: LoginResult = await database.service.login(LoginDto.fromUnknown({ email: input.email, password }));

    await expect(database.service.resolveSession(fresh.session.credential)).resolves.not.toBeNull();
  });

  it.each(["renewal", "logout"] as const)(
    "keeps the session revoked when %s acquires the lock first",
    async (firstOperation) => {
      const initial: SessionFixture = await database.createSessionFixture();

      const barrier: TransactionBarrier = new TransactionBarrier();

      const controlled: AuthService = new AuthService(
        new PasswordBlocklistService(),
        database.passwords,
        new ControlledSessionService({
          afterResolve: async () => {
            if (firstOperation === "renewal") {
              await barrier.pause();
            }
          },
          afterRevoke: async () => {
            if (firstOperation === "logout") {
              await barrier.pause();
            }
          },
        }),
        database.dataSource,
        database.verification,
      );

      const first: Promise<PromiseSettledResult<unknown>[]> = Promise.allSettled([
        firstOperation === "renewal"
          ? controlled.resolveSession(initial.credential)
          : controlled.logout(initial.credential),
      ]);

      let second: Promise<PromiseSettledResult<unknown>[]> | undefined;

      try {
        await barrier.waitForEntry();

        second = Promise.allSettled([
          firstOperation === "renewal"
            ? controlled.logout(initial.credential)
            : controlled.resolveSession(initial.credential),
        ]);

        await database.waitForBlockedResolution();
      } finally {
        barrier.release();
        await first;
        await second;
      }

      const firstResults: PromiseSettledResult<unknown>[] = await first;
      expect(firstResults[0].status).toBe("fulfilled");

      if (second === undefined) {
        throw new Error("Competing operation did not start.");
      }
      const secondResults: PromiseSettledResult<unknown>[] = await second;
      expect(secondResults[0].status).toBe("fulfilled");

      if (firstOperation === "logout" && secondResults[0].status === "fulfilled") {
        expect(secondResults[0].value).toBeNull();
      }

      const stored: Session = await database.dataSource
        .getRepository(Session)
        .findOneByOrFail({ id: initial.session.id });

      expect(stored.revokedAt).not.toBeNull();
      await expect(database.service.resolveSession(initial.credential)).resolves.toBeNull();
    },
  );

  it.each(["revocation", "commit"] as const)(
    "rolls logout back and preserves the cookie on %s failure",
    async (step) => {
      const initial: SessionFixture = await database.createSessionFixture();
      const failure: Error = Object.assign(new Error("Sensitive synthetic logout failure"), { code: "ECONNRESET" });
      const controlled: AuthService = new AuthService(
        new PasswordBlocklistService(),
        database.passwords,
        new ControlledSessionService({
          afterRevoke: async () => {
            if (step === "revocation") {
              throw failure;
            }
          },
        }),
        database.dataSource,
        database.verification,
      );
      const app: NestExpressApplication = await database.createHttpApp(controlled);
      let commit: MockInstance | undefined;
      let createRunner: MockInstance | undefined;
      if (step === "commit") {
        const runner: QueryRunner = database.dataSource.createQueryRunner();
        commit = vi.spyOn(runner, "commitTransaction").mockRejectedValue(failure);
        createRunner = vi.spyOn(database.dataSource, "createQueryRunner").mockReturnValueOnce(runner);
      }
      try {
        const response: request.Response = await request(app.getHttpServer())
          .post("/auth/logout")
          .set("Cookie", "tenantflow_session_dev=" + initial.credential)
          .expect(503);
        expect(response.body.code).toBe(ApiCode.SERVICE_UNAVAILABLE);
        expect(response.headers["set-cookie"]).toBeUndefined();
        expect(response.text).not.toContain("Sensitive");
      } finally {
        createRunner?.mockRestore();
        commit?.mockRestore();
        await app.close();
      }
      expect(await database.dataSource.getRepository(Session).findOneByOrFail({ id: initial.session.id })).toEqual(
        initial.session,
      );
    },
  );

  it("rejects the old cookie after durable HTTP logout and permits anonymous repetition", async () => {
    const initial: SessionFixture = await database.createSessionFixture();
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const cookie: string = "tenantflow_session_dev=" + initial.credential;
      await request(app.getHttpServer()).get("/auth/me").set("Cookie", cookie).expect(200);
      const response: request.Response = await request(app.getHttpServer())
        .post("/auth/logout")
        .set("Cookie", cookie)
        .expect(204);
      expect(response.text).toBe("");
      expect(response.headers["set-cookie"]?.[0]).toContain("Max-Age=0");
      await request(app.getHttpServer()).get("/auth/me").set("Cookie", cookie).expect(401);
      await request(app.getHttpServer()).post("/auth/logout").set("Cookie", cookie).expect(204);
      await request(app.getHttpServer()).post("/auth/logout").expect(204);
    } finally {
      await app.close();
    }
  });
});
