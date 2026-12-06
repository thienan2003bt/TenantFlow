import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { renderVerificationEmail } from "../dist/auth/email-verification-template.js";

for (const filename of ["verification-email.html", "verification-email.txt", "LICENSE", "README.md"]) {
  assert.deepEqual(
    readFileSync(new URL(`../dist/auth/templates/${filename}`, import.meta.url)),
    readFileSync(new URL(`../src/auth/templates/${filename}`, import.meta.url)),
    `${filename}: build asset mismatch`,
  );
}
const previousDirectory = process.cwd();
try {
  process.chdir(tmpdir());
  const token = Buffer.alloc(32, 7).toString("base64url");
  const expiry = new Date("2026-12-06T12:00:00.123Z");
  const content = renderVerificationEmail(token, expiry);
  for (const body of [content.html, content.text]) {
    assert.ok(body.includes(token));
    assert.ok(body.includes(expiry.toISOString()));
    assert.ok(!body.includes("{{"));
  }
} finally {
  process.chdir(previousDirectory);
}
console.log("Compiled verification template smoke passed: exact assets and module-relative HTML/text rendering.");
