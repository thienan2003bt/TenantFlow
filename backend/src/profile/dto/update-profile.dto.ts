import { BadRequestException } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  Allow,
  Validate,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from "class-validator";
import { MAX_PROFILE_REVISION, parseProfileUpdate } from "../profile-input.js";

@ValidatorConstraint({ name: "profileUpdate", async: false })
export class ProfileUpdateConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, arguments_: ValidationArguments): boolean {
    try {
      parseProfileUpdate(arguments_.object);
      return true;
    } catch (error: unknown) {
      if (error instanceof BadRequestException) {
        return false;
      }
      throw error;
    }
  }
}

export class UpdateProfileDto {
  @ApiProperty({
    type: "integer",
    minimum: 0,
    maximum: MAX_PROFILE_REVISION,
    example: 0,
    description: "Last observed profile revision; at least one editable field is also required.",
  })
  @Validate(ProfileUpdateConstraint)
  declare readonly expectedRevision: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: "Omit to retain; null or valid empty text clears. At most 100 Unicode code points after trimming.",
  })
  @Allow()
  declare readonly firstName?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      "Omit to retain; null or valid empty text clears. Single-line Unicode name, at most 100 code points after trimming.",
  })
  @Allow()
  declare readonly lastName?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      "Plain text; CRLF/CR normalize to LF before trimming. At most 500 Unicode code points after normalization. Omit to retain; null or valid empty text clears.",
  })
  @Allow()
  declare readonly bio?: string | null;
}
