import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource, EntityManager, UpdateResult } from "typeorm";
import { isPersistenceUnavailable } from "../database/is-persistence-unavailable.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { createSha256Digest } from "../utils/hash.utils.js";
import { parseAuthPassword } from "./dto/auth-input.js";
import { PasswordResetToken } from "./entities/password-reset-token.entity.js";
import { isPasswordResetToken } from "./password-reset-token.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionService } from "./session.service.js";
import { User } from "./entities/user.entity.js";
import { UserStatus } from "@enums/user-status.enum.ts";
import { PasswordCredential } from "./entities/password-credential.entity.js";
import { getDatabaseTimestamp } from "../database/database-time.js";
import { getLatestDate } from "../utils/date.utils.js";

@Injectable()
export class PasswordResetService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(PasswordBlocklistService) private readonly blocklistService: PasswordBlocklistService,
    @Inject(SessionService) private readonly sessionService: SessionService,
  ) {}

  /** Replaces a password and retires reset proof and sessions atomically. */
  async confirm(token: string, rawPassword: string): Promise<void> {
    if (isPasswordResetToken(token) === false) {
      throw new BadRequestException();
    }

    const password: string = parseAuthPassword(rawPassword);
    this.blocklistService.assertAllowed(password);

    const passwordHash: string = await this.passwordService.hash(password);
    const tokenDigest: string = createSha256Digest(token);

    try {
      await this.dataSource.transaction("READ COMMITTED", async (manager: EntityManager): Promise<void> => {
        const candidate: PasswordResetToken | null = await manager.getRepository(PasswordResetToken).findOne({
          select: { id: true, userId: true },
          where: { tokenDigest },
        });
        if (candidate === null) {
          throw new BadRequestException();
        }

        const user: User | null = await manager.getRepository(User).findOne({
          where: { id: candidate.userId },
          lock: { mode: "pessimistic_write" },
        });
        if (
          user === null ||
          user.deletedAt !== null ||
          [UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION].includes(user.status) === false
        ) {
          throw new BadRequestException();
        }

        const credential: PasswordCredential | null = await manager.getRepository(PasswordCredential).findOne({
          where: { userId: user.id },
          lock: { mode: "pessimistic_write" },
        });
        if (credential === null) {
          throw new BadRequestException();
        }

        const reset: PasswordResetToken | null = await manager.getRepository(PasswordResetToken).findOne({
          where: { id: candidate.id, userId: user.id, tokenDigest },
          lock: { mode: "pessimistic_write" },
        });
        if (
          reset === null ||
          reset.consumedAt !== null ||
          reset.invalidatedAt !== null ||
          reset.emailCanonical !== user.emailCanonical
        ) {
          throw new BadRequestException();
        }

        const now: Date = await getDatabaseTimestamp(manager);
        const nowMs: number = now.getTime();

        if (nowMs < reset.createdAt.getTime() || nowMs >= reset.expiresAt.getTime()) {
          throw new BadRequestException();
        }

        const consumed: UpdateResult = await manager
          .createQueryBuilder()
          .update(PasswordResetToken)
          .set({ consumedAt: now })
          .where("id= :id", { id: reset.id })
          .andWhere("user_id= :userId", { userId: user.id })
          .andWhere("token_digest= :tokenDigest", { tokenDigest })
          .andWhere("consumed_at IS NULL")
          .andWhere("invalidated_at IS NULL")
          .andWhere("created_at <= :now", { now })
          .andWhere("expires_at > :now", { now })
          .execute();
        if (consumed.affected !== 1) {
          throw new BadRequestException();
        }

        const passwordChangedAt: Date = getLatestDate(
          now,
          credential.createdAt,
          credential.passwordChangedAt ?? credential.createdAt,
        );

        const replaced: UpdateResult = await manager.update(
          PasswordCredential,
          { userId: user.id },
          { passwordHash, passwordChangedAt },
        );
        if (replaced.affected !== 1) {
          throw new Error("Password replacement did not update its credential.");
        }

        await manager
          .createQueryBuilder()
          .update(PasswordResetToken)
          .set({ invalidatedAt: () => "GREATEST(:invalidatedAt, created_at)" })
          .where("user_id = :userId", { userId: user.id })
          .andWhere("id <> :id", { id: reset.id })
          .andWhere("consumed_at IS NULL")
          .andWhere("invalidated_at IS NULL")
          .setParameter("invalidatedAt", now)
          .execute();

        await this.sessionService.revokeAllForUser(manager, user.id, now);
      });
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error) === true) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }
  }
}
