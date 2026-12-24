import { ApiProperty } from "@nestjs/swagger";
import { ApiCode, ApiResponseBase, type ApiResponseEnvelope } from "../../http/api-response.js";
import type { AuthProfile } from "../profile.service.js";

export class AuthProfileResponse implements AuthProfile {
  @ApiProperty({ type: String, nullable: true, maxLength: 100, example: "An" })
  firstName!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 100, example: "Trieu" })
  lastName!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 500, example: "Building TenantFlow." })
  bio!: string | null;
  @ApiProperty({ type: "integer", minimum: 0, maximum: 2147483647, example: 0 })
  revision!: number;
  @ApiProperty({ type: String, format: "date-time", nullable: true, example: null })
  createdAt!: string | null;
  @ApiProperty({ type: String, format: "date-time", nullable: true, example: null })
  updatedAt!: string | null;
}
export class ProfileResponseData {
  @ApiProperty({ type: AuthProfileResponse })
  profile!: AuthProfileResponse;
}
export class GetProfileResponse
  extends ApiResponseBase
  implements ApiResponseEnvelope<ProfileResponseData, ApiCode.OK>
{
  @ApiProperty({ type: "integer", enum: [ApiCode.OK], example: ApiCode.OK })
  declare code: ApiCode.OK;
  @ApiProperty({ example: "OK" })
  declare message: string;
  @ApiProperty({ type: ProfileResponseData })
  data!: ProfileResponseData;
}

export const PROFILE_UPDATED_MESSAGE: string = "Profile updated.";
export class UpdateProfileResponse extends GetProfileResponse {
  @ApiProperty({ example: PROFILE_UPDATED_MESSAGE })
  declare message: string;
}
