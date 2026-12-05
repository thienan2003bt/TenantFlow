import { ApiProperty } from "@nestjs/swagger";
import { AuthCredentialsDto, PASSWORD_INPUT_SCHEMA } from "./auth-credentials.dto.js";

export class LoginDto extends AuthCredentialsDto {
  @ApiProperty({
    ...PASSWORD_INPUT_SCHEMA,
    description: PASSWORD_INPUT_SCHEMA.description + " Login does not check the password blocklist.",
  })
  declare readonly password: string;
}
