import { ApiProperty } from "@nestjs/swagger";
import { Validate } from "class-validator";
import { PASSWORD_INPUT_SCHEMA } from "./auth-credentials.dto.js";
import { AuthPasswordConstraint } from "./auth-input.constraints.js";

export class ChangePasswordDto {
  @ApiProperty(PASSWORD_INPUT_SCHEMA)
  @Validate(AuthPasswordConstraint)
  readonly currentPassword!: string;

  @ApiProperty(PASSWORD_INPUT_SCHEMA)
  @Validate(AuthPasswordConstraint)
  readonly newPassword!: string;
}
