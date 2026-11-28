import { Module } from "@nestjs/common";
import { LoginService } from "./login.service.js";
import { LoginRateLimitGuard } from "./login-rate-limit.guard.js";
import { PasswordService } from "./password.service.js";
import { PasswordBlocklistService } from "./password-blocklist.service.js";
import { RegistrationService } from "./registration.service.js";
import { AuthController } from "./auth.controller.js";
import { RegistrationRateLimitGuard } from "./registration-rate-limit.guard.js";
import { RegistrationExceptionFilter } from "./registration-exception.filter.js";

@Module({
  providers: [
    PasswordService,
    PasswordBlocklistService,
    RegistrationService,
    RegistrationExceptionFilter,
    RegistrationRateLimitGuard,
    LoginService,
    LoginRateLimitGuard,
  ],
  controllers: [AuthController],
})
export class AuthModule {}
