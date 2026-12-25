import { ApiProperty } from "@nestjs/swagger";
import { IsString, Length, Matches, Validate } from "class-validator";
import { PASSWORD_RESET_TOKEN_PATTERN } from "../password-reset-token.js";
import { PASSWORD_INPUT_SCHEMA } from "./auth-credentials.dto.js";
import { AuthPasswordConstraint } from "./auth-input.constraints.js";

export class PasswordResetDto {
  @ApiProperty({
    description: "The exact token received in the password-reset message.",
    minLength: 43,
    maxLength: 43,
    pattern: PASSWORD_RESET_TOKEN_PATTERN.source,
  })
  @IsString()
  @Length(43, 43)
  @Matches(PASSWORD_RESET_TOKEN_PATTERN)
  readonly token!: string;

  @ApiProperty(PASSWORD_INPUT_SCHEMA)
  @Validate(AuthPasswordConstraint)
  readonly password!: string;
}
