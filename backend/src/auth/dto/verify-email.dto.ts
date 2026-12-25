import { ApiProperty } from "@nestjs/swagger";
import { IsString, Matches } from "class-validator";
import { EMAIL_VERIFICATION_TOKEN_PATTERN } from "../email-verification-token.js";

export class VerifyEmailDto {
  @ApiProperty({
    description: "The exact token received in the verification message.",
    minLength: 43,
    maxLength: 43,
    pattern: EMAIL_VERIFICATION_TOKEN_PATTERN.source,
  })
  @IsString()
  @Matches(EMAIL_VERIFICATION_TOKEN_PATTERN)
  token!: string;
}
