import { describe, expect, it, vi } from "vitest";
import { MailDeliveryUnavailableError } from "../errors/mail-delivery-unavailable.error.js";
import { TemplateRendererService } from "../helpers/template-renderer.service.js";
import { MailTemplateService } from "./mail-template.service.js";
import type { MailContent } from "./mail-message.js";

const token: string = Buffer.alloc(32, 7).toString("base64url");
const link: string = `http://localhost:3000/auth/verify-email#token=${token}`;
describe("Verification navigation email", () => {
  const templates: MailTemplateService = new MailTemplateService(new TemplateRendererService());
  it("maps rendering failures to safe delivery unavailability", () => {
    const renderer: TemplateRendererService = new TemplateRendererService();
    const cause: Error = new Error("private template details");
    vi.spyOn(renderer, "renderHtml").mockImplementation(() => {
      throw cause;
    });
    const failing: MailTemplateService = new MailTemplateService(renderer);
    try {
      expect(() => failing.verification(link)).toThrow(MailDeliveryUnavailableError);
      expect(() => failing.verification(link)).toThrow("Email delivery is temporarily unavailable.");
    } finally {
      vi.restoreAllMocks();
    }
  });
  it("renders a button instead of visible credential/debug details", () => {
    const content: MailContent = templates.verification(link);
    expect(content.html).toContain(`href="${link}"`);
    expect(content.html).toContain("Verify email");
    const visible: string = content.html.replace(/<[^>]*>/g, "");
    expect(visible).not.toContain(token);
    expect(visible).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(visible).toContain("one hour");
    expect(content.text).toContain(link);
    expect(content.html).not.toMatch(/\{\{|\}\}/);
    expect(content.html).toContain('lang="en"');
    expect(content.html).toContain('rel="noreferrer"');
  });
  it("keeps inline styling and avoids remote content", () => {
    const { html }: MailContent = templates.verification(link);
    expect(html).not.toMatch(/<(script|style|link|img|iframe)\b/i);
    expect(html).not.toMatch(/\bsrc\s*=/i);
    expect(html).toContain("CC0-1.0");
  });
  it("escapes link attribute characters", () => {
    const { html }: MailContent = templates.verification("https://app.example.com/verify#first=one&second=two");
    expect(html).toContain("#first=one&amp;second=two");
  });
  it.each(["javascript:alert(1)", "https://user:password@example.com/verify", "http://external.example.com/verify"])(
    "rejects unsafe web links %#",
    (value) => {
      expect(() => templates.verification(value)).toThrow();
    },
  );
});
