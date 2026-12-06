import { PickType } from "@nestjs/swagger";
import { AuthCredentialsDto } from "./auth-credentials.dto.js";

export class RequestPasswordResetDto extends PickType(AuthCredentialsDto, ["email"] as const) {}
