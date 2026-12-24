import { UserStatus } from "@enums/user-status.enum.ts";
import { BadRequestException, Inject, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource, type EntityManager, type UpdateResult } from "typeorm";
import { getDatabaseTimestamp } from "../database/database-time.js";
import { isPersistenceUnavailable } from "../database/is-persistence-unavailable.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { getLatestDate } from "../utils/date.utils.js";
import { AuthWorkDispatcherService } from "./auth-work-dispatcher.service.js";
import { parseAuthPassword } from "./dto/auth-input.js";
import { ChangePasswordDto } from "./dto/change-password.dto.js";
import { PasswordCredential } from "./entities/password-credential.entity.js";
import { PasswordResetToken } from "./entities/password-reset-token.entity.js";
import { Session } from "./entities/session.entity.js";
import { User } from "./entities/user.entity.js";
import { PasswordResetMailService } from "./password-reset-mail.service.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { PasswordService } from "./password/password.service.js";
import { AuthenticatedCaller, SessionService } from "./session.service.js";

@Injectable()
export class PasswordChangeService {
  private readonly logger: Logger = new Logger(PasswordChangeService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(PasswordBlocklistService) private readonly passwordBlocklistService: PasswordBlocklistService,
    @Inject(SessionService) private readonly sessionService: SessionService,
    @Inject(AuthWorkDispatcherService) private readonly dispatcherService: AuthWorkDispatcherService,
    @Inject(PasswordResetMailService) private readonly mailService: PasswordResetMailService,
  ) {}

  /** Replaces an authenticated account's password and retires existing access. */
  async change(caller: AuthenticatedCaller, input: ChangePasswordDto): Promise<void> {
    const currentPassword: string = parseAuthPassword(input.currentPassword);
    const newPassword: string = parseAuthPassword(input.newPassword);
    if (currentPassword === newPassword) {
      throw new BadRequestException();
    }
    this.passwordBlocklistService.assertAllowed(newPassword);

    let snapShot: PasswordCredential | null;
    try {
      snapShot = await this.dataSource
        .getRepository(PasswordCredential)
        .createQueryBuilder("credential")
        .addSelect("credential.passwordHash")
        .where("credential.userId = :userId", { userId: caller.user.id })
        .getOne();
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error) === true) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }
    if (snapShot === null) {
      throw new UnauthorizedException();
    }

    const verified: boolean = await this.passwordService.verify(currentPassword, snapShot.passwordHash);
    if (verified === false) {
      throw new BadRequestException();
    }

    const passwordHash: string = await this.passwordService.hash(newPassword);
    const verifiedCredential: PasswordCredential = snapShot;
    let recipient: string;

    try {
      recipient = await this.dataSource.transaction(
        "READ COMMITTED",
        async (manager: EntityManager): Promise<string> => {
          const user: User | null = await manager.getRepository(User).findOne({
            where: { id: caller.user.id },
            lock: { mode: "pessimistic_write" },
          });
          if (
            user === null ||
            user.deletedAt !== null ||
            [UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION].includes(user.status) === false
          ) {
            throw new UnauthorizedException();
          }

          const credential: PasswordCredential | null = await manager
            .getRepository(PasswordCredential)
            .createQueryBuilder("credential")
            .addSelect("credential.passwordHash")
            .where("credential.userId= :userId", { userId: user.id })
            .setLock("pessimistic_write")
            .getOne();
          if (credential === null) {
            throw new UnauthorizedException();
          }

          const session: Session | null = await manager.getRepository(Session).findOne({
            where: { id: caller.sessionId, userId: user.id },
            lock: { mode: "pessimistic_write" },
          });
          const now: Date = await getDatabaseTimestamp(manager);
          const nowMs: number = now.getTime();
          if (
            session === null ||
            session.revokedAt !== null ||
            nowMs < session.createdAt.getTime() ||
            nowMs >= session.idleExpiresAt.getTime() ||
            nowMs >= session.absoluteExpiresAt.getTime()
          ) {
            throw new UnauthorizedException();
          }

          if (
            credential.passwordHash !== verifiedCredential.passwordHash ||
            credential.createdAt.getTime() !== verifiedCredential.createdAt.getTime() ||
            credential.passwordChangedAt?.getTime() !== verifiedCredential.passwordChangedAt?.getTime()
          ) {
            throw new BadRequestException();
          }

          const passwordChangedAt: Date = getLatestDate(
            now,
            credential.createdAt,
            credential.passwordChangedAt ?? credential.createdAt,
          );

          const updated: UpdateResult = await manager.update(
            PasswordCredential,
            { userId: user.id },
            { passwordHash, passwordChangedAt },
          );
          if (updated.affected !== 1) {
            throw new Error("Password change did not update its credential.");
          }

          await manager
            .createQueryBuilder()
            .update(PasswordResetToken)
            .set({ invalidatedAt: () => "GREATEST(:invalidatedAt, created_at)" })
            .where("user_id = :userId", { userId: user.id })
            .andWhere("consumed_at IS NULL")
            .andWhere("invalidated_at IS NULL")
            .setParameter("invalidatedAt", now)
            .execute();

          await this.sessionService.revokeAllForUser(manager, user.id, now);
          return user.email;
        },
      );
    } catch (error) {
      if (isPersistenceUnavailable(error) === true) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }

    try {
      const accepted: boolean = this.dispatcherService.enqueue(() => this.mailService.sendChanged(recipient));
      if (accepted === false) {
        this.logger.warn("Password change notice could not be admitted.");
      }
    } catch {
      this.logger.warn("Password change notice could not be admitted.");
    }
  }
}
