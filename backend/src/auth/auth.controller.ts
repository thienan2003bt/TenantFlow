import { Body, Controller, Inject, Post, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { ApiCode, apiSuccess } from "../http/api-response.js";
import { RateLimitGuard } from "../http/rate-limit.guard.js";
import { AuthEndpoint } from "./auth-endpoint.js";
import { AuthService, type AuthUser } from "./auth.service.js";
import { LoginDto } from "./dto/login.dto.js";
import { RegisterDto } from "./dto/register.dto.js";
import {
  REGISTRATION_ACCEPTED_MESSAGE,
  LoginAcceptedResponse,
  RegistrationAcceptedResponse,
} from "./dto/auth-response.dto.js";

@ApiTags("Authentication")
@Controller("auth")
@UseGuards(RateLimitGuard)
export class AuthController {
  constructor(@Inject(AuthService) private readonly authService: AuthService) {}

  @Post("register")
  @AuthEndpoint("register")
  async register(@Body() input: RegisterDto): Promise<RegistrationAcceptedResponse> {
    await this.authService.register(input);
    return apiSuccess(null, { code: ApiCode.ACCEPTED, message: REGISTRATION_ACCEPTED_MESSAGE });
  }

  @Post("login")
  @AuthEndpoint("login")
  async login(@Body() input: LoginDto): Promise<LoginAcceptedResponse> {
    const user: AuthUser = await this.authService.login(input);
    return apiSuccess({ user });
  }
}
