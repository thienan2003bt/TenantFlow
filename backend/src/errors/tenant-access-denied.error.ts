import { ForbiddenException } from "@nestjs/common";

export class TenantAccessDeniedError extends ForbiddenException {
  constructor() {
    super();
    this.name = "TenantAccessDeniedError";
  }
}
