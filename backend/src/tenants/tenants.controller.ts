import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SessionCookieService } from "../auth/session-cookie.service.js";
import { SessionGuard, type SessionRequest } from "../auth/session.guard.js";
import { AuthenticatedCaller } from "../auth/session.service.js";
import { ApiCode, createSuccessResponse, type ApiResponseEnvelope } from "../http/api-response.js";
import { RateLimitGuard } from "../http/rate-limit.guard.js";
import { CreateTenantDto } from "./dto/create-tenant.dto.js";
import { ListTenantDto } from "./dto/list-tenant.dto.js";
import { CreateTenantResponse, GetTenantResponse, ListTenantResponse } from "./dto/tenant-response.dto.js";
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

  /** Builds read response and clears credentials only when authentication is lost. */
  private async readResponse<T>(
    request: SessionRequest,
    response: unknown,
    work: (caller: AuthenticatedCaller) => Promise<T>,
  ): Promise<ApiResponseEnvelope<T, ApiCode.OK>> {
    const caller: AuthenticatedCaller | undefined = request.caller;
    if (caller === undefined) {
      this.sessionCookieService.clear(response);
      throw new UnauthorizedException();
    }

    try {
      const data: T = await work(caller);
      return createSuccessResponse(data);
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        this.sessionCookieService.clear(response);
      }

      throw error;
    }
  }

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

  @Get()
  @TenantsEndpoint("listTenants")
  @UseGuards(SessionGuard)
  async listTenants(
    @Req() request: SessionRequest,
    @Query() input: ListTenantDto,
    @Res({ passthrough: true }) response: unknown,
  ): Promise<ListTenantResponse> {
    return this.readResponse(request, response, (caller) => this.tenantService.listTenants(caller, input));
  }

  @Get(":tenantId")
  @TenantsEndpoint("getTenant")
  @UseGuards(SessionGuard)
  async getTenant(
    @Req() request: SessionRequest,
    @Param("tenantId") tenantId: string,
    @Res({ passthrough: true }) response: unknown,
  ): Promise<GetTenantResponse> {
    return this.readResponse(request, response, (caller) => this.tenantService.getTenants(caller, tenantId));
  }
}
