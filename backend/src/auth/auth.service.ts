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

  /**
   * Handles the login process for a user based on the provided email and password.
   * @param input - The login input data transfer object containing email and password.
   * @returns Safe caller information when the supplied credentials match.
   * @throws UnauthorizedException if the email or password is invalid.
   */
  async login(input: LoginDto): Promise<AuthUser> {
    const { email, password }: LoginDto = input;
    this.passwordBlocklistService.assertAllowed(password);

    const foundUser: User | null = await this.dataSource
      .getRepository(User)
      .createQueryBuilder("user")
      .where("user.email = :email", { email })
      .getOne();
    if (foundUser === null) {
      throw new UnauthorizedException("Invalid email or password.");
    }

    const credential: PasswordCredential | null = await this.dataSource
      .getRepository(PasswordCredential)
      .createQueryBuilder("credential")
      .addSelect("credential.passwordHash")
      .where("credential.userId = :userId", { userId: foundUser.id })
      .getOne();
    if (credential === null) {
      throw new UnauthorizedException("Invalid email or password.");
    }

    const isPasswordValid: boolean = await this.passwordService.verify(password, credential.passwordHash);
    if (!isPasswordValid) {
      throw new UnauthorizedException("Invalid email or password.");
    }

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
