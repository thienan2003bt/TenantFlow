import { ApiProperty } from "@nestjs/swagger";
import { ApiCode, ApiResponseBase, type ApiResponseEnvelope } from "../../http/api-response.js";
import { type TenantMembershipStatus } from "../entities/tenant-membership.entity.js";
import { type TenantStatus } from "../entities/tenant.entity.js";
import { MembershipView, TenantAccess, TenantView } from "../tenant-view.js";

export class TenantResponse implements TenantView {
  @ApiProperty({ type: String, format: "uuid" })
  id!: string;

  @ApiProperty({ type: String, minLength: 1, maxLength: 100 })
  name!: string;

  @ApiProperty({ type: String, enum: ["active", "archived"] })
  status!: TenantStatus;

  @ApiProperty({ type: String, format: "date-time" })
  createdAt!: string;

  @ApiProperty({ type: String, format: "date-time" })
  updatedAt!: string;
}

export class MembershipResponse implements MembershipView {
  @ApiProperty({ type: String, format: "uuid" })
  id!: string;

  @ApiProperty({ type: String, enum: ["active", "removed"] })
  status!: TenantMembershipStatus;

  @ApiProperty({ type: Boolean })
  isOwner: boolean;

  @ApiProperty({ type: String, format: "date-time" })
  joinedAt!: string;
}

export class TenantAccessResponse implements TenantAccess {
  @ApiProperty({ type: TenantResponse })
  tenant!: TenantResponse;

  @ApiProperty({ type: MembershipResponse })
  membership!: MembershipResponse;
}

export class CreateTenantResponse
  extends ApiResponseBase
  implements ApiResponseEnvelope<TenantAccessResponse, ApiCode.OK>
{
  @ApiProperty({ type: "integer", enum: [ApiCode.OK], example: ApiCode.OK })
  declare code: ApiCode.OK;

  @ApiProperty({ type: String })
  declare message: string;

  @ApiProperty({ type: TenantAccessResponse })
  data!: TenantAccessResponse;
}

export class TenantListResponseData {
  @ApiProperty({ type: [TenantAccessResponse] })
  items!: TenantAccessResponse[];

  @ApiProperty({ type: String, format: "uuid", nullable: true })
  nextCursor!: string | null;
}

export class ListTenantResponse
  extends ApiResponseBase
  implements ApiResponseEnvelope<TenantListResponseData, ApiCode.OK>
{
  @ApiProperty({ type: "integer", enum: [ApiCode.OK], example: ApiCode.OK })
  declare code: ApiCode.OK;

  @ApiProperty({ type: String, example: "OK" })
  declare message: string;

  @ApiProperty({ type: TenantListResponseData })
  data!: TenantListResponseData;
}

export class GetTenantResponse extends CreateTenantResponse {}
