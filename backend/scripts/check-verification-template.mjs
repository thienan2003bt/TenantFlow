import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { TemplateRendererService } from "../dist/helpers/template-renderer.service.js";
import { MailTemplateService } from "../dist/mailer/mail-template.service.js";

for (const filename of [
  "verification-email.html",
  "verification-email.txt",
  "password-reset-email.html",
  "password-reset-email.txt",
  "password-changed-email.html",
  "password-changed-email.txt",
  "LICENSE",
  "README.md",
]) {
  assert.deepEqual(
    readFileSync(new URL(`../dist/mailer/templates/${filename}`, import.meta.url)),
    readFileSync(new URL(`../src/mailer/templates/${filename}`, import.meta.url)),
    `${filename}: build asset mismatch`,
  );
}
const previousDirectory = process.cwd();
try {
  process.chdir(tmpdir());
  const token = Buffer.alloc(32, 7).toString("base64url");
  const link = `http://localhost:3000/auth/verify-email#token=${token}`;
  const content = new MailTemplateService(new TemplateRendererService()).verification(link);
  assert.ok(content.html.includes(`href="${link}"`));
  assert.ok(content.text.includes(link));
  assert.ok(!content.html.includes("{{"));
  assert.ok(!content.text.includes("{{"));
  assert.ok(!content.html.replace(/<[^>]*>/g, "").includes(token));
  const templates = new MailTemplateService(new TemplateRendererService());
  const resetLink = "http://localhost:3000/auth/reset-password#token=" + token;
  const reset = templates.passwordReset(resetLink);
  const changed = templates.passwordChanged();
  assert.ok(reset.html.includes('href="' + resetLink + '"'));
  assert.ok(reset.text.includes(resetLink));
  assert.ok(!reset.html.replace(/<[^>]*>/g, "").includes(token));
  assert.ok(!reset.html.includes("{{") && !reset.text.includes("{{"));
  assert.ok(changed.text.includes("previous sessions"));
  assert.ok(!changed.html.includes(token) && !changed.text.includes(token));
  assert.ok(!changed.html.includes("{{") && !changed.text.includes("{{"));
} finally {
  process.chdir(previousDirectory);
}
console.log("Compiled verification template smoke passed: exact assets and module-relative button/link rendering.");
