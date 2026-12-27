import { BadRequestException } from "@nestjs/common";
import { ApiProperty } from "@nestjs/swagger";
import {
  Validate,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from "class-validator";
import { parseCreateTenant } from "../tenants-input.js";

@ValidatorConstraint({ name: "createTenant", async: false })
export class CreateTenantConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, arguments_: ValidationArguments): boolean {
    try {
      parseCreateTenant(arguments_.object);
      return true;
    } catch (error: unknown) {
      if (error instanceof BadRequestException) {
        return false;
      }
      throw error;
    }
  }
}

export class CreateTenantDto {
  @ApiProperty({
    type: String,
    example: "Acme Studio",
    description: "Single-line name, 1-100 Unicode code points after surrounding whitespace trimming.",
  })
  @Validate(CreateTenantConstraint)
  declare readonly name: string;
}
