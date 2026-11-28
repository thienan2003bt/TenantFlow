import { Module } from "@nestjs/common";
import { RateLimitGuard } from "../http/rate-limit.guard.js";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { PasswordService } from "./password/password.service.js";
import { PasswordBlocklistService } from "./password/password-blocklist.service.js";

@Module({
  providers: [AuthService, PasswordService, PasswordBlocklistService, RateLimitGuard],
  controllers: [AuthController],
})
export class AuthModule {}
