import { UserStatus } from "@enums/user-status.enum.ts";
import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import type { QueryRunner } from "typeorm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthService, type LoginResult } from "../../src/auth/auth.service.js";
import { LoginDto } from "../../src/auth/dto/login.dto.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { PasswordResetToken } from "../../src/auth/entities/password-reset-token.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { PasswordChangeService } from "../../src/auth/password-change-service.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import type { PasswordService } from "../../src/auth/password/password.service.js";
import type { AuthenticatedCaller } from "../../src/auth/session.service.js";
import { input, password, useAuthDatabase, type AuthDatabase } from "./support/auth-database.js";
import { ControlledSessionService } from "./support/controlled-session.service.js";
import { createPasswordResetFixture, type PasswordResetFixture } from "./support/password-reset.js";
import { TransactionBarrier } from "./support/transaction-barrier.js";

const replacement: string = "Allowed-Change-8426!";
function caller(fixture: PasswordResetFixture): AuthenticatedCaller {
  return {
    sessionId: fixture.session.id,
    user: { id: fixture.user.id, email: fixture.user.email, status: fixture.user.status, emailVerified: false },
  };
}

describe("Password change authorization and row-lock races", () => {
  const database: AuthDatabase = useAuthDatabase();
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["logout", "reset", "freeze"])(
    "rejects HTTP authorization lost to %s during password verification",
    async (operation) => {
      const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
      const app: NestExpressApplication = await database.createHttpApp();
      const barrier: TransactionBarrier = new TransactionBarrier();
      const verify: PasswordService["verify"] = database.passwords.verify.bind(database.passwords);
      vi.spyOn(database.passwords, "verify").mockImplementationOnce(
        async (raw: string, hash: string): Promise<boolean> => {
          const valid: boolean = await verify(raw, hash);
          await barrier.pause();
          return valid;
        },
      );
      let response: Promise<request.Response> | undefined;
      let credentialAfter: PasswordCredential;
      try {
        response = request(app.getHttpServer())
          .post("/auth/password/change")
          .set("Cookie", "tenantflow_session_dev=" + fixture.credential)
          .send({ currentPassword: password, newPassword: replacement })
          .then((result) => result);
        await barrier.waitForEntry();
        if (operation === "logout") {
          await database.service.logout(fixture.credential);
        } else if (operation === "reset") {
          await database.reset.confirm(fixture.token, "Allowed-Recovery-5913!");
        } else {
          await database.dataSource.getRepository(User).update(fixture.user.id, { status: UserStatus.FROZEN });
        }
        credentialAfter = await database.getPasswordCredential(fixture.user.id);
      } finally {
        barrier.release();
        await response;
        await app.close();
      }
      const result: request.Response = await response!;
      expect(result.status).toBe(401);
      expect(result.body).toEqual({ code: 2003, message: "Authentication required.", data: null });
      expect(result.headers["set-cookie"].at(-1)).toContain("Max-Age=0");
      expect(await database.getPasswordCredential(fixture.user.id)).toEqual(credentialAfter!);
    },
  );

  it.each(["hash", "createdAt", "changedAt", "missing"])(
    "rejects a credential %s change after current-password verification",
    async (field) => {
      const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
      const original: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
      const barrier: TransactionBarrier = new TransactionBarrier();
      const verify: PasswordService["verify"] = database.passwords.verify.bind(database.passwords);
      vi.spyOn(database.passwords, "verify").mockImplementationOnce(
        async (raw: string, hash: string): Promise<boolean> => {
          const valid: boolean = await verify(raw, hash);
          await barrier.pause();
          return valid;
        },
      );
      const result: Promise<PromiseSettledResult<void>[]> = Promise.allSettled([
        database.change.change(caller(fixture), { currentPassword: password, newPassword: replacement }),
      ]);
      let after: PasswordCredential | undefined;
      try {
        await barrier.waitForEntry();
        if (field === "missing") {
          await database.dataSource.getRepository(PasswordCredential).delete({ userId: fixture.user.id });
        } else {
          await database.dataSource
            .getRepository(PasswordCredential)
            .update(
              { userId: fixture.user.id },
              field === "hash"
                ? { passwordHash: await database.passwords.hash("Allowed-External-9137!") }
                : field === "createdAt"
                  ? { createdAt: new Date(original.createdAt.getTime() - 1) }
                  : { passwordChangedAt: original.createdAt },
            );
          after = await database.getPasswordCredential(fixture.user.id);
        }
      } finally {
        barrier.release();
        await result;
      }
      expect((await result)[0]).toMatchObject({
        status: "rejected",
        reason: field === "missing" ? expect.any(UnauthorizedException) : expect.any(BadRequestException),
      });
      if (after !== undefined) {
        expect(await database.getPasswordCredential(fixture.user.id)).toEqual(after);
      }
      expect(
        (await database.dataSource.getRepository(PasswordResetToken).findOneByOrFail({ id: fixture.reset.id }))
          .invalidatedAt,
      ).toBeNull();
      await expect(database.service.resolveSession(fixture.credential)).resolves.not.toBeNull();
      expect(database.sendVerification).not.toHaveBeenCalled();
    },
  );

  it.each(["account", "revoked", "expired"])("rechecks %s after an actual row-lock wait", async (mode) => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const original: PasswordCredential = await database.getPasswordCredential(fixture.user.id);
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    let outcome: Promise<PromiseSettledResult<void>[]> | undefined;
    await blocker.connect();
    await blocker.startTransaction();
    try {
      await blocker.query(
        mode === "account"
          ? "SELECT id FROM users WHERE id = $1 FOR UPDATE"
          : "SELECT id FROM sessions WHERE id = $1 FOR UPDATE",
        [mode === "account" ? fixture.user.id : fixture.session.id],
      );
      outcome = Promise.allSettled([
        database.change.change(caller(fixture), { currentPassword: password, newPassword: replacement }),
      ]);
      await database.waitForBlockedResolution();
      if (mode === "account") {
        await blocker.query("UPDATE users SET status = 'frozen' WHERE id = $1", [fixture.user.id]);
      } else if (mode === "revoked") {
        await blocker.query(
          "UPDATE sessions SET revoked_at = date_trunc('milliseconds', clock_timestamp()) WHERE id = $1",
          [fixture.session.id],
        );
      } else {
        await blocker.query(
          "UPDATE sessions SET idle_expires_at = date_trunc('milliseconds', clock_timestamp()) - interval '1 millisecond' WHERE id = $1",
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
    expect(await database.getPasswordCredential(fixture.user.id)).toEqual(original);
  });

  it("allows only one of two overlapping changes from the verified credential", async () => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const barrier: TransactionBarrier = new TransactionBarrier();
    const controlled: PasswordChangeService = new PasswordChangeService(
      database.dataSource,
      database.passwords,
      new PasswordBlocklistService(),
      new ControlledSessionService({ afterRevokeAll: () => barrier.pause() }),
      database.dispatcher,
      database.resetMail,
    );
    const first: Promise<PromiseSettledResult<void>[]> = Promise.allSettled([
      controlled.change(caller(fixture), { currentPassword: password, newPassword: replacement }),
    ]);
    let second: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      await barrier.waitForEntry();
      second = Promise.allSettled([
        database.change.change(caller(fixture), { currentPassword: password, newPassword: "Allowed-Second-5913!" }),
      ]);
      await database.waitForBlockedResolution();
    } finally {
      barrier.release();
      await first;
      await second;
    }
    expect((await first)[0].status).toBe("fulfilled");
    expect((await second!)[0]).toMatchObject({ status: "rejected", reason: expect.any(UnauthorizedException) });
    expect(
      await database.passwords.verify(
        replacement,
        (await database.getPasswordCredential(fixture.user.id)).passwordHash,
      ),
    ).toBe(true);
  });

  it.each(["change", "login"])("serializes login when %s holds the user lock first", async (firstOperation) => {
    const fixture: PasswordResetFixture = await createPasswordResetFixture(database);
    const barrier: TransactionBarrier = new TransactionBarrier();
    const sessions: ControlledSessionService = new ControlledSessionService(
      firstOperation === "change" ? { afterRevokeAll: () => barrier.pause() } : { afterCreate: () => barrier.pause() },
    );
    const controlledChange: PasswordChangeService = new PasswordChangeService(
      database.dataSource,
      database.passwords,
      new PasswordBlocklistService(),
      sessions,
      database.dispatcher,
      database.resetMail,
    );
    const controlledAuth: AuthService = new AuthService(
      new PasswordBlocklistService(),
      database.passwords,
      sessions,
      database.dataSource,
      database.verification,
    );
    const loginInput: LoginDto = LoginDto.fromUnknown({ email: input.email, password });
    let changed: Promise<PromiseSettledResult<void>[]> | undefined;
    let login: Promise<PromiseSettledResult<LoginResult>[]> | undefined;
    try {
      if (firstOperation === "change") {
        changed = Promise.allSettled([
          controlledChange.change(caller(fixture), { currentPassword: password, newPassword: replacement }),
        ]);
        await barrier.waitForEntry();
        login = Promise.allSettled([database.service.login(loginInput)]);
      } else {
        login = Promise.allSettled([controlledAuth.login(loginInput)]);
        await barrier.waitForEntry();
        changed = Promise.allSettled([
          database.change.change(caller(fixture), { currentPassword: password, newPassword: replacement }),
        ]);
      }
      await database.waitForBlockedResolution();
    } finally {
      barrier.release();
      await changed;
      await login;
    }
    expect((await changed!)[0].status).toBe("fulfilled");
    const result: PromiseSettledResult<LoginResult> = (await login!)[0];
    if (firstOperation === "change") {
      expect(result).toMatchObject({ status: "rejected", reason: expect.any(UnauthorizedException) });
    } else {
      expect(result.status).toBe("fulfilled");
      if (result.status === "fulfilled") {
        await expect(database.service.resolveSession(result.value.session.credential)).resolves.toBeNull();
      }
    }
  });
});
