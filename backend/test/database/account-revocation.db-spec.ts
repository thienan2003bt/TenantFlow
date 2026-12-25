import { UserStatus } from "@enums/user-status.enum.ts";
import { UnauthorizedException } from "@nestjs/common";
import "reflect-metadata";
import { describe, expect, it } from "vitest";
import { AuthService, type LoginResult } from "../../src/auth/auth.service.js";
import { LoginDto } from "../../src/auth/dto/login.dto.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { PasswordBlocklistService } from "../../src/auth/password/password-blocklist.service.js";
import { input, password, useAuthDatabase, type AuthDatabase, type SessionFixture } from "./support/auth-database.js";
import { ControlledSessionService } from "./support/controlled-session.service.js";
import { TransactionBarrier } from "./support/transaction-barrier.js";

describe("Account ineligibility and revocation with isolated PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();

  it.each([UserStatus.INACTIVE, UserStatus.FROZEN, UserStatus.DELETED] as const)(
    "revokes every session when the account becomes %s without changing prior revocation",
    async (status) => {
      const initial: SessionFixture = await database.createSessionFixture();
      await database.service.logout(initial.credential);
      const previous: Session = await database.dataSource
        .getRepository(Session)
        .findOneByOrFail({ id: initial.session.id });
      const second: LoginResult = await database.service.login(LoginDto.fromUnknown({ email: input.email, password }));
      const third: LoginResult = await database.service.login(LoginDto.fromUnknown({ email: input.email, password }));
      const future: Date = new Date(initial.user.updatedAt.getTime() + 60_000);
      await database.dataSource.getRepository(User).update(initial.user.id, { updatedAt: future });

      await database.service.makeAccountIneligible(initial.user.id, status);

      const stored: User = await database.dataSource.getRepository(User).findOneByOrFail({ id: initial.user.id });
      expect(stored.status).toBe(status);
      expect(stored.updatedAt.getTime()).toBeGreaterThanOrEqual(future.getTime());
      expect(stored.deletedAt === null).toBe(status !== UserStatus.DELETED);
      const sessions: Session[] = await database.dataSource.getRepository(Session).findBy({ userId: stored.id });
      expect(sessions).toHaveLength(3);
      expect(sessions.every((session) => session.revokedAt !== null)).toBe(true);
      expect(sessions.find((session) => session.id === previous.id)?.revokedAt).toEqual(previous.revokedAt);
      await expect(database.service.resolveSession(second.session.credential)).resolves.toBeNull();
      await expect(database.service.resolveSession(third.session.credential)).resolves.toBeNull();
    },
  );

  it("rolls back account status and all revocations when revocation fails", async () => {
    const initial: SessionFixture = await database.createSessionFixture();
    const failure: Error = new Error("Synthetic account revocation failure");
    const controlled: AuthService = new AuthService(
      new PasswordBlocklistService(),
      database.passwords,
      new ControlledSessionService({
        afterRevokeAll: async () => {
          throw failure;
        },
      }),
      database.dataSource,
      database.verification,
    );
    await expect(controlled.makeAccountIneligible(initial.user.id, UserStatus.FROZEN)).rejects.toBe(failure);
    expect(await database.dataSource.getRepository(User).findOneByOrFail({ id: initial.user.id })).toEqual(
      initial.user,
    );
    expect(await database.dataSource.getRepository(Session).findOneByOrFail({ id: initial.session.id })).toEqual(
      initial.session,
    );
  });

  it("keeps deletion terminal", async () => {
    const initial: SessionFixture = await database.createSessionFixture();
    await database.service.makeAccountIneligible(initial.user.id, UserStatus.DELETED);
    await expect(database.service.makeAccountIneligible(initial.user.id, UserStatus.FROZEN)).rejects.toThrow(
      "Deleted accounts cannot change state.",
    );
    const stored: User = await database.dataSource.getRepository(User).findOneByOrFail({ id: initial.user.id });
    expect(stored.status).toBe(UserStatus.DELETED);
    expect(stored.deletedAt).not.toBeNull();
  });

  it.each(["login", "ineligibility"] as const)(
    "prevents a usable session when %s holds the user lock first",
    async (firstOperation) => {
      const initial: SessionFixture = await database.createSessionFixture();
      const barrier: TransactionBarrier = new TransactionBarrier();
      const controlled: AuthService = new AuthService(
        new PasswordBlocklistService(),
        database.passwords,
        new ControlledSessionService({
          afterCreate: async () => {
            if (firstOperation === "login") {
              await barrier.pause();
            }
          },
          afterRevokeAll: async () => {
            if (firstOperation === "ineligibility") {
              await barrier.pause();
            }
          },
        }),
        database.dataSource,
        database.verification,
      );
      const signIn: () => Promise<LoginResult> = () =>
        controlled.login(LoginDto.fromUnknown({ email: input.email, password }));
      const freeze: () => Promise<void> = () => controlled.makeAccountIneligible(initial.user.id, UserStatus.FROZEN);
      const first: Promise<PromiseSettledResult<unknown>[]> = Promise.allSettled([
        firstOperation === "login" ? signIn() : freeze(),
      ]);
      let second: Promise<PromiseSettledResult<unknown>[]> | undefined;
      try {
        await barrier.waitForEntry();
        second = Promise.allSettled([firstOperation === "login" ? freeze() : signIn()]);
        await database.waitForBlockedResolution();
      } finally {
        barrier.release();
        await first;
        await second;
      }
      expect((await first)[0].status).toBe("fulfilled");
      if (second === undefined) {
        throw new Error("Competing operation did not start.");
      }
      const competing: PromiseSettledResult<unknown> = (await second)[0];
      if (firstOperation === "login") {
        expect(competing.status).toBe("fulfilled");
      } else {
        expect(competing.status).toBe("rejected");
        if (competing.status === "rejected") {
          expect(competing.reason).toBeInstanceOf(UnauthorizedException);
        }
      }
      const sessions: Session[] = await database.dataSource.getRepository(Session).findBy({ userId: initial.user.id });
      expect(sessions).toHaveLength(firstOperation === "login" ? 2 : 1);
      expect(sessions.every((session) => session.revokedAt !== null)).toBe(true);
      // Restoring this isolated fixture must not bring either session back.
      await database.dataSource.getRepository(User).update(initial.user.id, { status: initial.user.status });
      const restored: Session[] = await database.dataSource.getRepository(Session).findBy({ userId: initial.user.id });
      expect(restored.every((session) => session.revokedAt !== null)).toBe(true);
      await expect(database.service.resolveSession(initial.credential)).resolves.toBeNull();
    },
  );
});
