import { RateLimitGuard } from "../http/rate-limit.guard.js";
import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { ProfileController } from "./profile.controller.js";
import { ProfileService } from "./profile.service.js";

@Module({
  imports: [AuthModule],
  controllers: [ProfileController],
  providers: [ProfileService, RateLimitGuard],
})
export class ProfileModule {}
