import { UserStatus } from "@enums/user-status.enum.ts";
import { BadRequestException, Inject, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { randomUUID, type UUID } from "node:crypto";
import { DataSource, type EntityManager, QueryFailedError, UpdateResult } from "typeorm";
import { getDatabaseTimestamp } from "../database/database-time.js";
import { isPersistenceUnavailable } from "../database/is-persistence-unavailable.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { getLatestDate } from "../utils/date.utils.js";
import { createSha256Digest } from "../utils/hash.utils.js";
import { mapAuthUser } from "./auth-user.js";
import type { LoginDto } from "./dto/login.dto.js";
import type { RegisterDto } from "./dto/register.dto.js";
import { isEmailVerificationToken } from "./email-verification-token.js";
import { EmailVerificationToken } from "./entities/email-verification-token.entity.js";
import { Session } from "./entities/session.entity.js";
import { PasswordCredential } from "./entities/password-credential.entity.js";
import { User } from "./entities/user.entity.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { PasswordService } from "./password/password.service.js";
import { type AuthenticatedCaller, type IssuedSession, ResolvedSession, SessionService } from "./session.service.js";
import { EmailVerificationService } from "./email-verification.service.js";
import { MailDeliveryUnavailableError } from "../errors/mail-delivery-unavailable.error.js";

export interface AuthUser {
  id: string;
  email: string;
  status: string;
  emailVerified: boolean;
}

export interface LoginResult {
  user: AuthUser;
  session: IssuedSession;
}

export type IneligibleUserStatus = UserStatus.INACTIVE | UserStatus.FROZEN | UserStatus.DELETED;

@Injectable()
export class AuthService {
  private readonly logger: Logger = new Logger(AuthService.name);

  constructor(
    @Inject(PasswordBlocklistService) private readonly passwordBlocklistService: PasswordBlocklistService,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(SessionService) private readonly sessionService: SessionService,
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(EmailVerificationService) private readonly emailVerificationService: EmailVerificationService,
  ) {}

  /** Creates a pending account and attempts initial verification delivery after commit. */
  async register(input: RegisterDto): Promise<void> {
    const { email, password }: RegisterDto = input;
    const emailCanonical: string = email.toLowerCase();

    this.passwordBlocklistService.assertAllowed(password);
    const passwordHash: string = await this.passwordService.hash(password);
    const userId: UUID = randomUUID();

    try {
      await this.dataSource.transaction(async (manager: EntityManager): Promise<void> => {
        await manager.insert(User, { id: userId, email, emailCanonical });
        await manager.insert(PasswordCredential, { userId, passwordHash });
      });
    } catch (error: unknown) {
      if (isCanonicalEmailConflict(error)) {
        return;
      }
      if (isPersistenceUnavailable(error)) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }

    try {
      await this.emailVerificationService.request(userId);
    } catch (error: unknown) {
      if (error instanceof MailDeliveryUnavailableError || error instanceof PersistenceUnavailableError) {
        this.logger.warn("Initial verification could not be completed; authenticated resend remains available.");
        return;
      }
      throw error;
    }
  }

  /** Rechecks validated credentials and returns an internal session handoff only after transaction commit. */
  async login(input: LoginDto): Promise<LoginResult> {
    const { email, password }: LoginDto = input;
    const emailCanonical: string = email.toLowerCase();
    let foundUser: User | null;
    let credential: PasswordCredential | null = null;

    // Classify failures only around database operations, including the credential lookup.
    try {
      foundUser = await this.dataSource
        .getRepository(User)
        .createQueryBuilder("user")
        .where("user.emailCanonical = :emailCanonical", { emailCanonical })
        .getOne();
      if (foundUser !== null) {
        credential = await this.dataSource
          .getRepository(PasswordCredential)
          .createQueryBuilder("credential")
          .addSelect("credential.passwordHash")
          .where("credential.userId = :userId", { userId: foundUser.id })
          .getOne();
      }
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error)) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }

    let isPasswordValid: boolean = false;
    if (credential !== null) {
      isPasswordValid = await this.passwordService.verify(password, credential.passwordHash);
    } else {
      await this.passwordService.verifyDummy(password);
    }
    if (
      foundUser === null ||
      credential === null ||
      isPasswordValid === false ||
      [UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION].includes(foundUser.status) === false
    ) {
      throw new UnauthorizedException("Invalid email or password.");
    }

    // The user and credential are verified; lock them in a transaction to check for concurrent changes before returning.
    const verifiedUserId: string = foundUser.id;
    const verifiedHash: string = credential.passwordHash;
    const verifiedCreatedAt: number = credential.createdAt.getTime();
    const verifiedChangedAt: number | undefined = credential.passwordChangedAt?.getTime();
    try {
      return await this.dataSource.transaction(async (manager: EntityManager): Promise<LoginResult> => {
        // Always lock the user before its credential; password verification stays outside these locks.
        const currentUser: User | null = await manager
          .getRepository(User)
          .createQueryBuilder("user")
          .setLock("pessimistic_write")
          .where("user.id = :id", { id: verifiedUserId })
          .getOne();
        if (
          currentUser === null ||
          currentUser.emailCanonical !== emailCanonical ||
          [UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION].includes(currentUser.status) === false
        ) {
          throw new UnauthorizedException("Invalid email or password.");
        }
        const currentCredential: PasswordCredential | null = await manager
          .getRepository(PasswordCredential)
          .createQueryBuilder("credential")
          .addSelect("credential.passwordHash")
          .setLock("pessimistic_read")
          .where("credential.userId = :userId", { userId: verifiedUserId })
          .getOne();
        if (
          currentCredential === null ||
          currentCredential.passwordHash !== verifiedHash ||
          currentCredential.createdAt.getTime() !== verifiedCreatedAt ||
          currentCredential.passwordChangedAt?.getTime() !== verifiedChangedAt
        ) {
          throw new UnauthorizedException("Invalid email or password.");
        }

        const session: IssuedSession = await this.sessionService.create(manager, currentUser.id);

        return {
          user: mapAuthUser(currentUser),
          session,
        };
      });
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error)) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }
  }

  /** Resolves and renews a session in one transaction, returning only after commit. */
  async resolveSession(credential: string): Promise<ResolvedSession | null> {
    try {
      return await this.dataSource.transaction(async (manager: EntityManager): Promise<ResolvedSession | null> =>
        this.sessionService.resolve(manager, credential),
      );
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error)) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }
  }

  /** Commits current-session revocation before logout can clear the cookie. */
  async logout(credential: string | undefined): Promise<void> {
    if (credential === undefined) {
      return;
    }

    try {
      await this.dataSource.transaction(async (manager: EntityManager): Promise<void> => {
        await this.sessionService.revoke(manager, credential);
      });
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error)) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }
  }

  /** Revokes all account sessions after rechecking the requesting session under locks. */
  async logoutAll(caller: AuthenticatedCaller): Promise<void> {
    try {
      await this.dataSource.transaction("READ COMMITTED", async (manager: EntityManager): Promise<void> => {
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

        await this.sessionService.revokeAllForUser(manager, user.id, now);
      });
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error)) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }
  }

  /** Changes account eligibility and revokes its sessions in one transaction. */
  async makeAccountIneligible(userId: string, status: IneligibleUserStatus): Promise<void> {
    try {
      await this.dataSource.transaction(async (manager: EntityManager): Promise<void> => {
        const foundUser: User | null = await manager.getRepository(User).findOne({
          where: { id: userId },
          lock: { mode: "pessimistic_write" },
        });
        if (foundUser === null) {
          return;
        }
        if (foundUser.status === UserStatus.DELETED && status !== UserStatus.DELETED) {
          throw new Error("Deleted accounts cannot change state.");
        }

        const now: Date = await getDatabaseTimestamp(manager);

        const updatedAt: Date = getLatestDate(now, foundUser.updatedAt);
        const deletedAt: Date | null =
          status === UserStatus.DELETED ? (foundUser.deletedAt ?? getLatestDate(now, foundUser.createdAt)) : null;

        await manager.update(User, foundUser.id, {
          status,
          updatedAt,
          deletedAt,
        });
        await this.sessionService.revokeAllForUser(manager, foundUser.id, now);
      });
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error)) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }
  }

  /** Consumes a verification token and activates its pending account atomically. */
  async verifyEmail(token: string): Promise<void> {
    if (isEmailVerificationToken(token) === false) {
      throw new BadRequestException();
    }
    const tokenDigest: string = createSha256Digest(token);

    try {
      await this.dataSource.transaction("READ COMMITTED", async (manager: EntityManager): Promise<void> => {
        const candidate: EmailVerificationToken | null = await manager.getRepository(EmailVerificationToken).findOne({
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
          user.status !== UserStatus.PENDING_VERIFICATION ||
          user.emailVerifiedAt !== null ||
          user.deletedAt !== null
        ) {
          throw new BadRequestException();
        }

        const verification: EmailVerificationToken | null = await manager
          .getRepository(EmailVerificationToken)
          .findOne({
            where: { id: candidate.id, userId: user.id, tokenDigest },
            lock: { mode: "pessimistic_write" },
          });
        if (
          verification === null ||
          verification.consumedAt !== null ||
          verification.emailCanonical !== user.emailCanonical
        ) {
          throw new BadRequestException();
        }

        const now: Date = await getDatabaseTimestamp(manager);
        const nowMs: number = now.getTime();
        if (nowMs < verification.createdAt.getTime() || nowMs >= verification.expiresAt.getTime()) {
          throw new BadRequestException();
        }

        const consumed: UpdateResult = await manager
          .createQueryBuilder()
          .update(EmailVerificationToken)
          .set({ consumedAt: now })
          .where("id= :id", { id: verification.id })
          .andWhere("user_id= :userId", { userId: user.id })
          .andWhere("token_digest= :tokenDigest", { tokenDigest })
          .andWhere("consumed_at IS NULL")
          .andWhere("expires_at > :now", { now })
          .execute();
        if (consumed.affected !== 1) {
          throw new BadRequestException();
        }

        const activated: UpdateResult = await manager.update(User, user.id, {
          status: UserStatus.ACTIVE,
          emailVerifiedAt: now,
          updatedAt: getLatestDate(now, user.updatedAt),
        });
        if (activated.affected !== 1) {
          throw new Error("Verification did not update the locked account.");
        }

        await this.sessionService.revokeAllForUser(manager, user.id, now);
      });
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error)) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }
  }
}

/**
 * Identifies the users table's canonical-email unique conflict for duplicate registration.
 * Other constraint violations and errors remain failures rather than accepted duplicates.
 */
function isCanonicalEmailConflict(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError: unknown = error.driverError;
  return (
    driverError !== null &&
    typeof driverError === "object" &&
    "code" in driverError &&
    driverError.code === "23505" &&
    "constraint" in driverError &&
    driverError.constraint === "uq_users_email_canonical" &&
    "table" in driverError &&
    driverError.table === "users"
  );
}
