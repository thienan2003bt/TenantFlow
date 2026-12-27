import {
  Allow,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  type ValidationArguments,
} from "class-validator";
import { parseTenantList } from "../tenant-list-input.js";
import { BadRequestException } from "@nestjs/common";

@ValidatorConstraint({ name: "tenantList", async: false })
export class TenantListConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, arguments_: ValidationArguments): boolean {
    try {
      parseTenantList(arguments_.object);
      return true;
    } catch (error: unknown) {
      if (error instanceof BadRequestException) {
        return false;
      }
      throw error;
    }
  }
}

export class ListTenantDto {
  @Validate(TenantListConstraint)
  declare readonly limit?: string;

  @Allow()
  declare readonly after?: string;
}
