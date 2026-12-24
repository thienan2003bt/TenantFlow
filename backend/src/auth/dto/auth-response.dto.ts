import { ApiProperty } from "@nestjs/swagger";
import { ApiCode, ApiResponseBase, type ApiResponseEnvelope } from "../../http/api-response.js";
import type { AuthUser } from "../auth.service.js";

export const REGISTRATION_ACCEPTED_MESSAGE: string = "Registration request accepted.";
export const EMAIL_VERIFIED_MESSAGE: string = "Email verified. Sign in to continue";
export const VERIFICATION_REQUEST_ACCEPTED_MESSAGE: string = "Verification request accepted.";
export const PASSWORD_RESET_MESSAGE: string = "Password reset. Sign in to continue.";
export const PASSWORD_RESET_REQUEST_MESSAGE: string =
  "If the account is eligible, password reset instructions will be sent.";
export const PASSWORD_CHANGED_MESSAGE: string = "Password changed. Sign in to continue.";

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

export class LoginResponseData {
  @ApiProperty({ type: AuthUserResponse })
  user!: AuthUserResponse;
}

export class RegistrationAcceptedResponse extends ApiResponseBase implements ApiResponseEnvelope<null> {
  @ApiProperty({ enum: [ApiCode.ACCEPTED], example: ApiCode.ACCEPTED })
  declare code: ApiCode.ACCEPTED;

  @ApiProperty({ example: REGISTRATION_ACCEPTED_MESSAGE })
  declare message: string;

  @ApiProperty({ type: Object, nullable: true, enum: [null], example: null })
  data!: null;
}

export class LoginAcceptedResponse extends ApiResponseBase implements ApiResponseEnvelope<LoginResponseData> {
  @ApiProperty({ enum: [ApiCode.OK], example: ApiCode.OK })
  declare code: ApiCode.OK;

  @ApiProperty({ type: LoginResponseData })
  data!: LoginResponseData;
}

export class EmailVerifiedResponse extends ApiResponseBase implements ApiResponseEnvelope<null, ApiCode.OK> {
  @ApiProperty({ enum: [ApiCode.OK], example: ApiCode.OK })
  declare code: ApiCode.OK;

  @ApiProperty({ example: EMAIL_VERIFIED_MESSAGE })
  declare message: string;

  @ApiProperty({ type: Object, nullable: true, enum: [null], example: null })
  data: null;
}

export class VerificationRequestAcceptedResponse
  extends ApiResponseBase
  implements ApiResponseEnvelope<null, ApiCode.ACCEPTED>
{
  @ApiProperty({ enum: [ApiCode.ACCEPTED], example: ApiCode.ACCEPTED })
  declare code: ApiCode.ACCEPTED;

  @ApiProperty({ example: VERIFICATION_REQUEST_ACCEPTED_MESSAGE })
  declare message: string;

  @ApiProperty({ type: Object, nullable: true, enum: [null], example: null })
  data!: null;
}

export class PasswordResetResponse extends ApiResponseBase implements ApiResponseEnvelope<null, ApiCode.OK> {
  @ApiProperty({ enum: [ApiCode.OK], example: ApiCode.OK })
  declare code: ApiCode.OK;

  @ApiProperty({ example: PASSWORD_RESET_MESSAGE })
  declare message: string;

  @ApiProperty({ type: Object, nullable: true, enum: [null], example: null })
  data!: null;
}

export class PasswordResetRequestResponse
  extends ApiResponseBase
  implements ApiResponseEnvelope<null, ApiCode.ACCEPTED>
{
  @ApiProperty({
    enum: [ApiCode.ACCEPTED],
    example: ApiCode.ACCEPTED,
  })
  declare code: ApiCode.ACCEPTED;

  @ApiProperty({ example: PASSWORD_RESET_REQUEST_MESSAGE })
  declare message: string;

  @ApiProperty({
    type: Object,
    nullable: true,
    enum: [null],
    example: null,
  })
  data!: null;
}

export class PasswordChangedResponse extends ApiResponseBase implements ApiResponseEnvelope<null, ApiCode.OK> {
  @ApiProperty({ enum: [ApiCode.OK], example: ApiCode.OK })
  declare code: ApiCode.OK;

  @ApiProperty({ example: PASSWORD_CHANGED_MESSAGE })
  declare message: string;

  @ApiProperty({ type: Object, nullable: true, enum: [null], example: null })
  data!: null;
}
