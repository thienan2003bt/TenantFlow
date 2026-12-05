import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { RateLimitGuard } from "../http/rate-limit.guard.js";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionCookieService } from "./session-cookie.service.js";
import { SessionGuard } from "./session.guard.js";
import { SessionService } from "./session.service.js";

@Module({
  imports: [ConfigModule],
  providers: [
    AuthService,
    PasswordService,
    PasswordBlocklistService,
    RateLimitGuard,
    SessionGuard,
    SessionService,
    SessionCookieService,
  ],
  controllers: [AuthController],
})
export class AuthModule {}
