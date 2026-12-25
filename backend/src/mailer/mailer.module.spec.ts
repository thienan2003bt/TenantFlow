import { Inject, Injectable, Module } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import { describe, expect, it } from "vitest";
import { HelpersModule } from "../helpers/helpers.module.js";
import { TemplateRendererService } from "../helpers/template-renderer.service.js";
import { MailTemplateService } from "./mail-template.service.js";
import { MailerModule } from "./mailer.module.js";
import { MailerService } from "./mailer.service.js";

@Injectable()
class ConsumerService {
  constructor(
    @Inject(MailerService) readonly mailer: MailerService,
    @Inject(MailTemplateService) readonly templates: MailTemplateService,
    @Inject(TemplateRendererService) readonly renderer: TemplateRendererService,
  ) {}
}
@Module({ imports: [MailerModule, HelpersModule], providers: [ConsumerService] })
class ConsumerModule {}

describe("Shared module exports", () => {
  it("makes mail and helper services injectable into an unrelated consumer module", async () => {
    const module: TestingModule = await Test.createTestingModule({ imports: [ConsumerModule] }).compile();
    try {
      const consumer: ConsumerService = module.get(ConsumerService);
      expect(consumer.mailer).toBeInstanceOf(MailerService);
      expect(consumer.templates).toBeInstanceOf(MailTemplateService);
      expect(consumer.renderer.renderHtml("{{name}}", { name: "<name>" })).toBe("&lt;name&gt;");
    } finally {
      await module.close();
    }
  });
});
