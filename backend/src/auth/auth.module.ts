import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { RateLimitGuard } from "../http/rate-limit.guard.js";
import { MailerModule } from "../mailer/mailer.module.js";
import { AuthWorkDispatcherService } from "./auth-work-dispatcher.service.js";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { EmailVerificationService } from "./email-verification.service.js";
import { PasswordChangeService } from "./password-change-service.js";
import { PasswordResetMailService } from "./password-reset-mail.service.js";
import { PasswordResetService } from "./password-reset.service.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionCookieService } from "./session-cookie.service.js";
import { SessionGuard } from "./session.guard.js";
import { SessionService } from "./session.service.js";

@Module({
  imports: [ConfigModule, MailerModule],
  providers: [
    AuthService,
    PasswordService,
    PasswordBlocklistService,
    RateLimitGuard,
    SessionGuard,
    SessionService,
    SessionCookieService,
    EmailVerificationService,
    PasswordResetService,
    AuthWorkDispatcherService,
    PasswordResetMailService,
    PasswordChangeService,
  ],
  controllers: [AuthController],
  exports: [AuthService, SessionGuard, SessionCookieService],
})
export class AuthModule {}
