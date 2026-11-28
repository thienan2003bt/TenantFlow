import { ApiProperty } from "@nestjs/swagger";
import type { AuthUser } from "../auth.service.js";

export const REGISTRATION_ACCEPTED_MESSAGE: string = "Registration request accepted.";
export const LOGIN_ACCEPTED_MESSAGE: string = "Login request accepted.";

export class AuthUserResponse implements AuthUser {
  @ApiProperty({ format: "uuid" })
  id!: string;
  @ApiProperty({ example: "person@example.com" })
  email!: string;
  @ApiProperty({ example: "pending_verification" })
  status!: string;
  @ApiProperty({ example: false })
  emailVerified!: boolean;
}

export class RegistrationAcceptedResponse {
  @ApiProperty({ example: REGISTRATION_ACCEPTED_MESSAGE })
  message!: string;
}

export class LoginAcceptedResponse {
  @ApiProperty({ example: LOGIN_ACCEPTED_MESSAGE })
  message!: string;
  @ApiProperty({ type: AuthUserResponse })
  user!: AuthUserResponse;
}
