import { Body, Controller, Inject, Post, Req, Res, UnauthorizedException, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SessionCookieService } from "../auth/session-cookie.service.js";
import { SessionGuard, type SessionRequest } from "../auth/session.guard.js";
import { AuthenticatedCaller } from "../auth/session.service.js";
import { createSuccessResponse } from "../http/api-response.js";
import { RateLimitGuard } from "../http/rate-limit.guard.js";
import { CreateTenantDto } from "./dto/create-tenant.dto.js";
import { CreateTenantResponse } from "./dto/tenant-response.dto.js";
import { TenantsEndpoint } from "./tenant-endpoint.js";
import { TenantAccess } from "./tenant-view.js";
import { TenantsService } from "./tenants.service.js";

@ApiTags("Tenants")
@Controller("tenants")
@UseGuards(RateLimitGuard)
export class TenantsController {
  constructor(
    @Inject(TenantsService) private readonly tenantService: TenantsService,
    @Inject(SessionCookieService) private readonly sessionCookieService: SessionCookieService,
  ) {}

  @Post()
  @TenantsEndpoint("createTenant")
  @UseGuards(SessionGuard)
  async createTenant(
    @Req() request: SessionRequest,
    @Body() input: CreateTenantDto,
    @Res({ passthrough: true }) response: unknown,
  ): Promise<CreateTenantResponse> {
    const caller: AuthenticatedCaller | undefined = request.caller;
    if (caller === undefined) {
      this.sessionCookieService.clear(response);
      throw new UnauthorizedException();
    }

    try {
      const tenantAccess: TenantAccess = await this.tenantService.createTenant(caller, input);
      return createSuccessResponse(tenantAccess);
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        this.sessionCookieService.clear(response);
      }
      throw error;
    }
  }
}
