import { UserStatus } from "@enums/user-status.enum.ts";
import { UnauthorizedException } from "@nestjs/common";
import { setTimeout as delay } from "node:timers/promises";
import "reflect-metadata";
import { type QueryRunner } from "typeorm";
import { describe, expect, it } from "vitest";
import { AuthService, type LoginResult } from "../../src/auth/auth.service.js";
import { LoginDto } from "../../src/auth/dto/login.dto.js";
import { PasswordCredential } from "../../src/auth/entities/password-credential.entity.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import { PasswordService } from "../../src/auth/password/password.service.js";
import { SessionService } from "../../src/auth/session.service.js";

import { input, password, useAuthDatabase, type AuthDatabase } from "./support/auth-database.js";

describe("Login credential and eligibility races with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();

  it.each(["frozen", "password", "credential-time", "email", "activated"])(
    "rechecks %s state changed after real password verification",
    async (change) => {
      await database.service.register(input);
      const user: User = await database.dataSource.getRepository(User).findOneByOrFail({ email: input.email });
      let announce!: () => void;
      let proceed!: () => void;
      const verified: Promise<void> = new Promise<void>((resolve) => {
        announce = resolve;
      });
      const continuation: Promise<void> = new Promise<void>((resolve) => {
        proceed = resolve;
      });
      const controlledPasswords: PasswordService = new PasswordService();
      controlledPasswords.verify = async (raw: string, encoded: string): Promise<boolean> => {
        const matches: boolean = await database.passwords.verify(raw, encoded);
        announce();
        await continuation;
        return matches;
      };
      const controlled: AuthService = new AuthService(
        new PasswordBlocklistService(),
        controlledPasswords,
        new SessionService(),
        database.dataSource,
        database.verification,
      );
      const outcome: Promise<PromiseSettledResult<LoginResult>> = Promise.allSettled([
        controlled.login(LoginDto.fromUnknown({ email: input.email, password })),
      ]).then(([result]) => result);
      try {
        await Promise.race([
          verified,
          outcome.then(() => {
            throw new Error("Login ended before the verification barrier.");
          }),
        ]);
        if (change === "frozen") {
          await database.dataSource.getRepository(User).update(user.id, { status: UserStatus.FROZEN });
        } else if (change === "password") {
          await database.dataSource
            .getRepository(PasswordCredential)
            .update(user.id, { passwordHash: await database.passwords.hash("Different-Allowed-8329!") });
        } else if (change === "credential-time") {
          await database.dataSource
            .getRepository(PasswordCredential)
            .update(user.id, { passwordChangedAt: new Date() });
        } else if (change === "email") {
          await database.dataSource
            .getRepository(User)
            .update(user.id, { email: "changed@example.com", emailCanonical: "changed@example.com" });
        } else {
          await database.dataSource
            .getRepository(User)
            .update(user.id, { status: UserStatus.ACTIVE, emailVerifiedAt: new Date() });
        }
        proceed();
        const result: PromiseSettledResult<LoginResult> = await outcome;
        if (change === "activated") {
          expect(result.status).toBe("fulfilled");
          if (result.status === "fulfilled") {
            expect(result.value.user).toMatchObject({ status: UserStatus.ACTIVE, emailVerified: true });
          }
        } else {
          expect(result.status).toBe("rejected");
          if (result.status === "rejected") {
            expect(result.reason).toBeInstanceOf(UnauthorizedException);
          }
        }
      } finally {
        proceed();
        await outcome;
      }
    },
  );

  it.each(["user", "credential"])("rechecks %s changes committed while the row lock is awaited", async (target) => {
    await database.service.register(input);
    const user: User = await database.dataSource.getRepository(User).findOneByOrFail({ email: input.email });
    const changedHash: string = await database.passwords.hash("Different-Allowed-8329!");
    const blocker: QueryRunner = database.dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();
    let outcome: Promise<PromiseSettledResult<LoginResult>> | undefined;
    try {
      if (target === "user") {
        await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [user.id]);
      } else {
        await blocker.query("SELECT user_id FROM password_credentials WHERE user_id = $1 FOR UPDATE", [user.id]);
      }
      outcome = Promise.allSettled([
        database.service.login(LoginDto.fromUnknown({ email: input.email, password })),
      ]).then(([result]) => result);
      const deadline: number = Date.now() + 5000;
      let waiting: boolean = false;
      while (Date.now() < deadline) {
        const rows: { waiting: number }[] = await database.dataSource.query<{ waiting: number }[]>(
          "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FOR %'",
        );
        if (rows[0].waiting > 0) {
          waiting = true;
          break;
        }
        await delay(10);
      }
      expect(waiting).toBe(true);
      if (target === "user") {
        await blocker.query("UPDATE users SET status = 'frozen' WHERE id = $1", [user.id]);
      } else {
        await blocker.query("UPDATE password_credentials SET password_hash = $1 WHERE user_id = $2", [
          changedHash,
          user.id,
        ]);
      }
      await blocker.commitTransaction();
      const result: PromiseSettledResult<LoginResult> = await outcome;
      expect(result.status).toBe("rejected");
      if (result.status === "rejected") {
        expect(result.reason).toBeInstanceOf(UnauthorizedException);
      }
      expect(await database.dataSource.getRepository(Session).count()).toBe(0);
    } finally {
      if (blocker.isTransactionActive) {
        await blocker.rollbackTransaction();
      }
      await outcome;
      await blocker.release();
    }
  });
});
