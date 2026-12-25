import { describe, expect, it } from "vitest";
import { TemplateRendererService } from "./template-renderer.service.js";

describe("Reusable template rendering", () => {
  const renderer: TemplateRendererService = new TemplateRendererService();
  it("escapes data for HTML text and attribute contexts", () => {
    expect(renderer.renderHtml('<a title="{{value}}">{{value}}</a>', { value: "<script>\"A\" & 'B'</script>" })).toBe(
      '<a title="&lt;script&gt;&quot;A&quot; &amp; &#39;B&#39;&lt;/script&gt;">&lt;script&gt;&quot;A&quot; &amp; &#39;B&#39;&lt;/script&gt;</a>',
    );
  });
  it("preserves text content and never evaluates interpolated placeholders", () => {
    expect(renderer.renderText("{{value}}", { value: "{{another}} & text" })).toBe("{{another}} & text");
    expect(renderer.renderHtml("{{value}}", { value: "{{another}} & text" })).toBe("{{another}} &amp; text");
  });
  it("supports repeated and whitespace-padded placeholders", () => {
    expect(renderer.renderText("{{name}} / {{ name }}", { name: "Alice" })).toBe("Alice / Alice");
  });
  it.each(["{{unknown}}", "{{constructor}}", "{{toString}}"])("rejects missing or inherited values %s", (template) => {
    expect(() => renderer.renderHtml(template, {})).toThrow("Missing template value");
  });
  it.each(["{{", "}}", "{{}}", "{{bad-key}}"])("rejects malformed placeholder %s", (template) => {
    expect(() => renderer.renderText(template, {})).toThrow("Malformed template placeholder");
  });
});
