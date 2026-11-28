import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { randomUUID, type UUID } from "node:crypto";
import { DataSource, type EntityManager, QueryFailedError } from "typeorm";
import { isPersistenceUnavailable } from "../database/is-persistence-unavailable.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { PasswordService } from "./password/password.service.js";
import { PasswordCredential } from "./entities/password-credential.entity.js";
import { User } from "./entities/user.entity.js";
import type { RegisterDto } from "./dto/register.dto.js";
import type { LoginDto } from "./dto/login.dto.js";
import { UserStatus } from "@enums/user-status.enum.ts";

export interface AuthUser {
  id: string;
  email: string;
  status: string;
  emailVerified: boolean;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(PasswordBlocklistService) private readonly passwordBlocklistService: PasswordBlocklistService,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /**
   * Creates a pending local account atomically; existing canonical emails resolve normally.
   * Accepts validated input; checks the blocklist and hashes before the transaction. Other failures propagate.
   */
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
  }

  /** Checks validated credentials and returns safe caller fields; session issuance is the next increment. */
  async login(input: LoginDto): Promise<AuthUser> {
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
      isPasswordValid === false ||
      [UserStatus.ACTIVE, UserStatus.PENDING_VERIFICATION].includes(foundUser.status) === false
    ) {
      throw new UnauthorizedException("Invalid email or password.");
    }

    // Next increment: lock/recheck current eligibility and credentials while creating a PostgreSQL-backed
    // opaque session, then issue its HttpOnly cookie after commit. JWTs are not part of the accepted design.
    return {
      id: foundUser.id,
      email: foundUser.email,
      status: foundUser.status,
      emailVerified: foundUser.emailVerifiedAt !== null,
    };
  }
}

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
