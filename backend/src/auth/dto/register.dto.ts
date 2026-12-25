import { ApiProperty } from "@nestjs/swagger";
import { AuthCredentialsDto, PASSWORD_INPUT_SCHEMA } from "./auth-credentials.dto.js";

export class RegisterDto extends AuthCredentialsDto {
  @ApiProperty({
    ...PASSWORD_INPUT_SCHEMA,
    description: PASSWORD_INPUT_SCHEMA.description + " Registration also rejects blocklisted passwords.",
  })
  declare readonly password: string;
}
