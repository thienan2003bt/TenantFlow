import { ConfigModule } from "@nestjs/config";
import { SessionCookieService } from "./session-cookie.service.js";
import { Module } from "@nestjs/common";
import { RateLimitGuard } from "../http/rate-limit.guard.js";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { PasswordService } from "./password/password.service.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { SessionService } from "./session.service.js";

@Module({
  imports: [ConfigModule],
  providers: [
    AuthService,
    PasswordService,
    PasswordBlocklistService,
    RateLimitGuard,
    SessionService,
    SessionCookieService,
  ],
  controllers: [AuthController],
})
export class AuthModule {}
