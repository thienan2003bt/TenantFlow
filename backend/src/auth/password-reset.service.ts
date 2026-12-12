import { UserStatus } from "@enums/user-status.enum.ts";
import { BadRequestException, Inject, Injectable, Logger } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { randomUUID } from "node:crypto";
import { DataSource, EntityManager, MoreThan, UpdateResult } from "typeorm";
import { getDatabaseTimestamp } from "../database/database-time.js";
import { isPersistenceUnavailable } from "../database/is-persistence-unavailable.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { getLatestDate } from "../utils/date.utils.js";
import { createSha256Digest } from "../utils/hash.utils.js";
import { AuthWorkDispatcherService } from "./auth-work-dispatcher.service.js";
import { parseAuthEmail, parseAuthPassword, ParsedAuthEmail } from "./dto/auth-input.js";
import { PasswordCredential } from "./entities/password-credential.entity.js";
import { PasswordResetToken } from "./entities/password-reset-token.entity.js";
import { User } from "./entities/user.entity.js";
import { PasswordResetMailService } from "./password-reset-mail.service.js";
import {
  createPasswordResetToken,
  isPasswordResetToken,
  PASSWORD_RESET_TOKEN_LIFETIME_MS,
} from "./password-reset-token.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionService } from "./session.service.js";

interface ResetDelivery {
  recipient: string;
  token: string;
}

@Injectable()
export class PasswordResetService {
  private readonly logger: Logger = new Logger(PasswordResetService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(PasswordBlocklistService) private readonly blocklistService: PasswordBlocklistService,
    @Inject(SessionService) private readonly sessionService: SessionService,
    @Inject(AuthWorkDispatcherService) private readonly authWorkDispatcherService: AuthWorkDispatcherService,
    @Inject(PasswordResetMailService) private readonly passwordResetMailService: PasswordResetMailService,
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

    let recipient: string;

    try {
      recipient = await this.dataSource.transaction(
        "READ COMMITTED",
        async (manager: EntityManager): Promise<string> => {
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
          return user.email;
        },
      );
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error) === true) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }

    try {
      const accepted: boolean = this.authWorkDispatcherService.enqueue(() =>
        this.passwordResetMailService.sendChanged(recipient),
      );
      if (accepted === false) {
        this.logger.warn("Password change notice could not be admitted.");
      }
    } catch {
      this.logger.warn("Password change notice could not be admitted.");
    }
  }

  /** Issues eligible reset proof and sends it only after commit. */
  async request(rawEmail: string): Promise<void> {
    const { emailCanonical }: ParsedAuthEmail = parseAuthEmail(rawEmail);
    let delivery: ResetDelivery | null;

    try {
      delivery = await this.dataSource.transaction(
        "READ COMMITTED",
        async (manager: EntityManager): Promise<ResetDelivery | null> => {
          const user: User | null = await manager.getRepository(User).findOne({
            where: { emailCanonical },
            lock: { mode: "pessimistic_write" },
          });
          if (
            user === null ||
            user.emailCanonical !== emailCanonical ||
            user.deletedAt !== null ||
            [UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION].includes(user.status) === false
          ) {
            return null;
          }

          const credential: PasswordCredential | null = await manager.getRepository(PasswordCredential).findOne({
            where: { userId: user.id },
            lock: { mode: "pessimistic_write" },
          });
          if (credential === null) {
            return null;
          }

          const now: Date = await getDatabaseTimestamp(manager);
          const hourAgo: Date = new Date(now.getTime() - 3_600_000);

          const recent: Pick<PasswordResetToken, "createdAt">[] = await manager.getRepository(PasswordResetToken).find({
            select: { createdAt: true },
            where: { userId: user.id, createdAt: MoreThan(hourAgo) },
            order: { createdAt: "DESC" },
            take: 5,
          });
          const latest: Pick<PasswordResetToken, "createdAt"> | undefined = recent[0];
          if (recent.length >= 5 || (latest !== undefined && now.getTime() - latest.createdAt.getTime() < 60_000)) {
            return null;
          }

          const token: string = createPasswordResetToken();
          await manager.insert(PasswordResetToken, {
            id: randomUUID(),
            userId: user.id,
            emailCanonical: user.emailCanonical,
            tokenDigest: createSha256Digest(token),
            createdAt: now,
            expiresAt: new Date(now.getTime() + PASSWORD_RESET_TOKEN_LIFETIME_MS),
            consumedAt: null,
            invalidatedAt: null,
          });

          return {
            recipient: user.email,
            token,
          };
        },
      );
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error) === true) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }

    if (delivery !== null) {
      await this.passwordResetMailService.sendReset(delivery.recipient, delivery.token);
    }
  }
}
