import {
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiBody, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { ApiCode, createSuccessResponse } from "../http/api-response.js";
import { RateLimitGuard } from "../http/rate-limit.guard.js";
import { AuthEndpoint } from "./auth-endpoint.js";
import { AuthWorkDispatcherService } from "./auth-work-dispatcher.service.js";
import { AuthService, type LoginResult } from "./auth.service.js";
import {
  EMAIL_VERIFIED_MESSAGE,
  EmailVerifiedResponse,
  LoginAcceptedResponse,
  PASSWORD_CHANGED_MESSAGE,
  PASSWORD_RESET_MESSAGE,
  PASSWORD_RESET_REQUEST_MESSAGE,
  PasswordChangedResponse,
  PasswordResetRequestResponse,
  PasswordResetResponse,
  REGISTRATION_ACCEPTED_MESSAGE,
  RegistrationAcceptedResponse,
  VERIFICATION_REQUEST_ACCEPTED_MESSAGE,
  VerificationRequestAcceptedResponse,
} from "./dto/auth-response.dto.js";
import { ChangePasswordDto } from "./dto/change-password.dto.js";
import { LoginDto } from "./dto/login.dto.js";
import { PasswordResetDto } from "./dto/password-reset.dto.js";
import { RegisterDto } from "./dto/register.dto.js";
import { RequestPasswordResetDto } from "./dto/request-password-reset.dto.js";
import { VerifyEmailDto } from "./dto/verify-email.dto.js";
import { EmailVerificationService } from "./email-verification.service.js";
import { PasswordChangeService } from "./password-change-service.js";
import { PasswordResetService } from "./password-reset.service.js";
import { SessionCookieService } from "./session-cookie.service.js";
import { SessionGuard, type SessionRequest } from "./session.guard.js";
import { AuthenticatedCaller } from "./session.service.js";

@ApiTags("Authentication")
@Controller("auth")
@UseGuards(RateLimitGuard)
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(SessionCookieService) private readonly sessionCookie: SessionCookieService,
    @Inject(EmailVerificationService) private readonly emailVerificationService: EmailVerificationService,
    @Inject(PasswordResetService) private readonly passwordResetService: PasswordResetService,
    @Inject(AuthWorkDispatcherService) private readonly authWorkDispatcherService: AuthWorkDispatcherService,
    @Inject(PasswordChangeService) private readonly passwordChangeService: PasswordChangeService,
  ) {}

  @Post("register")
  @AuthEndpoint("register")
  async register(@Body() input: RegisterDto): Promise<RegistrationAcceptedResponse> {
    await this.authService.register(input);
    return createSuccessResponse(null, { code: ApiCode.ACCEPTED, message: REGISTRATION_ACCEPTED_MESSAGE });
  }

  @Post("login")
  @AuthEndpoint("login")
  async login(@Body() input: LoginDto, @Res({ passthrough: true }) response: unknown): Promise<LoginAcceptedResponse> {
    const { user, session }: LoginResult = await this.authService.login(input);
    this.sessionCookie.write(response, session);
    return createSuccessResponse({ user });
  }

  @Get("me")
  @AuthEndpoint("me")
  @UseGuards(SessionGuard)
  me(@Req() request: SessionRequest): LoginAcceptedResponse {
    const caller: AuthenticatedCaller | undefined = request.caller;
    if (caller === undefined) {
      throw new UnauthorizedException();
    }
    return createSuccessResponse({ user: caller.user });
  }

  @Post("logout")
  @AuthEndpoint("logout")
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: unknown): Promise<void> {
    const credential: string | undefined = this.sessionCookie.read(request.headers.cookie);

    await this.authService.logout(credential);
    this.sessionCookie.clear(response);
  }

  @Post("logout-all")
  @AuthEndpoint("logoutAll")
  @UseGuards(SessionGuard)
  async logoutAll(@Req() request: SessionRequest, @Res({ passthrough: true }) response: unknown): Promise<void> {
    const caller: AuthenticatedCaller | undefined = request.caller;
    if (caller === undefined) {
      this.sessionCookie.clear(response);
      throw new UnauthorizedException();
    }
    try {
      await this.authService.logoutAll(caller);
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        this.sessionCookie.clear(response);
      }
      throw error;
    }
    this.sessionCookie.clear(response);
  }

  @Post("email-verification/confirm")
  @AuthEndpoint("verifyEmail")
  async verifyEmail(@Body() input: VerifyEmailDto): Promise<EmailVerifiedResponse> {
    await this.authService.verifyEmail(input.token);
    return createSuccessResponse(null, { message: EMAIL_VERIFIED_MESSAGE });
  }

  @Post("email-verification/request")
  @AuthEndpoint("requestVerification")
  @UseGuards(SessionGuard)
  async requestVerification(@Req() request: SessionRequest): Promise<VerificationRequestAcceptedResponse> {
    const caller: AuthenticatedCaller | undefined = request.caller;
    if (caller === undefined) {
      throw new UnauthorizedException();
    }

    await this.emailVerificationService.request(caller.user.id);
    return createSuccessResponse(null, {
      code: ApiCode.ACCEPTED,
      message: VERIFICATION_REQUEST_ACCEPTED_MESSAGE,
    });
  }

  @Post("password-reset/confirm")
  @AuthEndpoint("confirmPasswordReset")
  @ApiBody({ type: PasswordResetDto })
  async confirmPasswordReset(@Body() input: PasswordResetDto): Promise<PasswordResetResponse> {
    const { token, password }: PasswordResetDto = input;
    await this.passwordResetService.confirm(token, password);

    return createSuccessResponse(null, { message: PASSWORD_RESET_MESSAGE });
  }

  @Post("password-reset/request")
  @AuthEndpoint("requestPasswordReset")
  @ApiBody({ type: RequestPasswordResetDto })
  requestPasswordReset(@Body() input: RequestPasswordResetDto): PasswordResetRequestResponse {
    const accepted: boolean = this.authWorkDispatcherService.enqueue(() =>
      this.passwordResetService.request(input.email),
    );
    if (accepted === false) {
      throw new ServiceUnavailableException();
    }

    return createSuccessResponse(null, { code: ApiCode.ACCEPTED, message: PASSWORD_RESET_REQUEST_MESSAGE });
  }

  @Post("password/change")
  @AuthEndpoint("changePassword")
  @UseGuards(SessionGuard)
  @ApiBody({ type: ChangePasswordDto })
  async changePassword(
    @Req() request: SessionRequest,
    @Body() input: ChangePasswordDto,
    @Res({ passthrough: true }) response: unknown,
  ): Promise<PasswordChangedResponse> {
    const caller: AuthenticatedCaller | undefined = request.caller;
    if (caller === undefined) {
      this.sessionCookie.clear(response);
      throw new UnauthorizedException();
    }

    try {
      await this.passwordChangeService.change(caller, input);
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        this.sessionCookie.clear(response);
      }
      throw error;
    }

    this.sessionCookie.clear(response);
    return createSuccessResponse(null, {
      message: PASSWORD_CHANGED_MESSAGE,
    });
  }
}
