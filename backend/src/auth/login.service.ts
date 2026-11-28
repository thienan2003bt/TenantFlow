import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";
import { PasswordBlocklistService } from "./password-blocklist.service.js";
import { PasswordService } from "./password.service.js";
import { PasswordCredential } from "./password-credential.entity.js";
import { LoginDto } from "./login.dto.js";
import { User } from "./user.entity.js";

export interface LoginDraftResponse {
  message: string;
  user: {
    id: string;
    email: string;
    status: string;
    emailVerified: boolean;
  };
}

@Injectable()
export class LoginService {
  constructor(
    @Inject(PasswordBlocklistService)
    private readonly passwordBlocklistService: PasswordBlocklistService,
    @Inject(PasswordService)
    private readonly passwordService: PasswordService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Handles the login process for a user based on the provided email and password.
   * @param input - The login input data transfer object containing email and password.
   * @returns LoginDraftResponse object containing a message and user information if login is successful.
   * @throws UnauthorizedException if the email or password is invalid.
   */
  async login(input: LoginDto): Promise<LoginDraftResponse> {
    const { email, password }: LoginDto = input;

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
      message: "Login successful.",
      user: {
        id: foundUser.id,
        email: foundUser.email,
        status: foundUser.status,
        emailVerified: foundUser.emailVerifiedAt !== null,
      },
    };
  }
}
