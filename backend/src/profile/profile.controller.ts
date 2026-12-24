import { Body, Controller, Get, Inject, Patch, Req, Res, UnauthorizedException, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SessionGuard, type SessionRequest } from "../auth/session.guard.js";
import type { AuthenticatedCaller } from "../auth/session.service.js";
import { SessionCookieService } from "../auth/session-cookie.service.js";
import { createSuccessResponse } from "../http/api-response.js";
import { RateLimitGuard } from "../http/rate-limit.guard.js";
import { UpdateProfileDto } from "./dto/update-profile.dto.js";
import { GetProfileResponse, UpdateProfileResponse, PROFILE_UPDATED_MESSAGE } from "./dto/profile-response.dto.js";
import { ProfileEndpoint } from "./profile-endpoint.js";
import { type AuthProfile, ProfileService } from "./profile.service.js";

@ApiTags("User Profile")
@Controller("profile")
@UseGuards(RateLimitGuard)
export class ProfileController {
  constructor(
    @Inject(ProfileService) private readonly profileService: ProfileService,
    @Inject(SessionCookieService) private readonly sessionCookie: SessionCookieService,
  ) {}

  @Get()
  @ProfileEndpoint("getProfile")
  @UseGuards(SessionGuard)
  async getProfile(
    @Req() request: SessionRequest,
    @Res({ passthrough: true }) response: unknown,
  ): Promise<GetProfileResponse> {
    const caller: AuthenticatedCaller | undefined = request.caller;
    if (caller === undefined) {
      this.sessionCookie.clear(response);
      throw new UnauthorizedException();
    }
    try {
      const profile: AuthProfile = await this.profileService.getProfile(caller);
      return createSuccessResponse({ profile });
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        this.sessionCookie.clear(response);
      }
      throw error;
    }
  }
  @Patch()
  @ProfileEndpoint("updateProfile")
  @UseGuards(SessionGuard)
  async updateProfile(
    @Req() request: SessionRequest,
    @Body() input: UpdateProfileDto,
    @Res({ passthrough: true }) response: unknown,
  ): Promise<UpdateProfileResponse> {
    const caller: AuthenticatedCaller | undefined = request.caller;
    if (caller === undefined) {
      this.sessionCookie.clear(response);
      throw new UnauthorizedException();
    }
    try {
      const profile: AuthProfile = await this.profileService.updateProfile(caller, input);
      return createSuccessResponse({ profile }, { message: PROFILE_UPDATED_MESSAGE });
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        this.sessionCookie.clear(response);
      }
      throw error;
    }
  }
}
