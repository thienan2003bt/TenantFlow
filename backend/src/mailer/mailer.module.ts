import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { HelpersModule } from "../helpers/helpers.module.js";
import { MailerService } from "./mailer.service.js";
import { MailTemplateService } from "./mail-template.service.js";

@Module({
  imports: [ConfigModule, HelpersModule],
  providers: [MailerService, MailTemplateService],
  exports: [MailerService, MailTemplateService],
})
export class MailerModule {}
