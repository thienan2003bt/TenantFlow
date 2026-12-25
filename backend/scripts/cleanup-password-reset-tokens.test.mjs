import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const command = new URL("./cleanup-password-reset-tokens.mjs", import.meta.url);
const privateMarker = "password-reset-cleanup-private-marker";

// These compiled boundary doubles cannot open PostgreSQL or load backend/.env.
function runFixture(scenario = "success", args = []) {
  const prefix = join(tmpdir(), "tenantflow-password-reset-cleanup-");
  const root = mkdtempSync(prefix);
  const ownedRoot = realpathSync(root);
  assert.ok(ownedRoot.startsWith(prefix));
  const trace = join(root, "trace.jsonl");
  try {
    mkdirSync(join(root, "scripts"), { recursive: true });
    mkdirSync(join(root, "dist/database"), { recursive: true });
    mkdirSync(join(root, "dist/auth"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
    copyFileSync(command, join(root, "scripts/cleanup-password-reset-tokens.mjs"));
    writeFileSync(
      join(root, "dist/database/data-source.js"),
      `
      import { appendFileSync } from "node:fs";
      const mode = process.env.CLEANUP_TEST_SCENARIO;
      const mark = (event) => appendFileSync(process.env.CLEANUP_TEST_TRACE, JSON.stringify(event) + "\\n");
      let initialized = false;
      export default {
        get isInitialized() { return initialized; },
        async initialize() {
          mark("initialize");
          if (mode === "initialize-failure") { throw new Error("${privateMarker}"); }
          initialized = true;
          if (mode === "partial-initialize-failure") { throw new Error("${privateMarker}"); }
        },
        async transaction(isolation, work) {
          if (isolation !== "READ COMMITTED") { throw new Error("Wrong cleanup isolation"); }
          mark("begin");
          try {
            const result = await work({ fixtureManager: true });
            if (mode === "commit-failure") { throw new Error("${privateMarker}"); }
            mark("commit"); return result;
          } catch (error) { mark("rollback"); throw error; }
        },
        async destroy() {
          mark("destroy"); initialized = false;
          if (mode === "destroy-failure") { throw new Error("${privateMarker}"); }
        }
      };
    `,
    );
    writeFileSync(
      join(root, "dist/auth/password-reset-token-retention.service.js"),
      `
      import { appendFileSync } from "node:fs";
      export class PasswordResetTokenRetentionService {
        async cleanup(manager) {
          if (manager.fixtureManager !== true) { throw new Error("Wrong transaction manager"); }
          appendFileSync(process.env.CLEANUP_TEST_TRACE, JSON.stringify("cleanup") + "\\n");
          if (process.env.CLEANUP_TEST_SCENARIO === "cleanup-failure") { throw new Error("${privateMarker}"); }
          return process.env.CLEANUP_TEST_SCENARIO === "zero" ? 0 : 3;
        }
      }
    `,
    );
    const result = spawnSync(process.execPath, [join(root, "scripts/cleanup-password-reset-tokens.mjs"), ...args], {
      cwd: tmpdir(),
      windowsHide: true,
      encoding: "utf8",
      timeout: 5000,
      env: { ...process.env, CLEANUP_TEST_TRACE: trace, CLEANUP_TEST_SCENARIO: scenario, DB_PASSWORD: privateMarker },
    });
    assert.equal(result.error, undefined);
    const events = existsSync(trace)
      ? readFileSync(trace, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];
    return { ...result, events };
  } finally {
    assert.equal(realpathSync(root), ownedRoot);
    assert.ok(ownedRoot.startsWith(prefix));
    rmSync(ownedRoot, { recursive: true, force: true });
  }
}

test("compiled CLI commits one batch, closes its connection and reports the count", () => {
  const result = runFixture();
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "Deleted 3 password reset token(s) beyond the seven-day retention period.\n");
  assert.equal(result.stderr, "");
  assert.deepEqual(result.events, ["initialize", "begin", "cleanup", "commit", "destroy"]);
});
test("zero eligible rows is a successful bounded invocation", () => {
  const result = runFixture("zero");
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "Deleted 0 password reset token(s) beyond the seven-day retention period.\n");
  assert.deepEqual(result.events, ["initialize", "begin", "cleanup", "commit", "destroy"]);
});
for (const [scenario, events] of [
  ["initialize-failure", ["initialize"]],
  ["partial-initialize-failure", ["initialize", "destroy"]],
  ["cleanup-failure", ["initialize", "begin", "cleanup", "rollback", "destroy"]],
  ["commit-failure", ["initialize", "begin", "cleanup", "rollback", "destroy"]],
  ["destroy-failure", ["initialize", "begin", "cleanup", "commit", "destroy"]],
]) {
  test(`compiled CLI fails safely without retrying after ${scenario}`, () => {
    const result = runFixture(scenario);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(
      result.stderr,
      "Password reset token cleanup command failed. Check the database configuration and availability.\n",
    );
    assert.ok(!result.stderr.includes(privateMarker));
    assert.deepEqual(result.events, events);
  });
}
test("unexpected arguments fail before database initialization", () => {
  const result = runFixture("success", ["--all"]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "Usage: node scripts/cleanup-password-reset-tokens.mjs\n");
  assert.deepEqual(result.events, []);
});

test("npm cleanup command points to the real maintenance entry point", () => {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(
    manifest.scripts["auth:password-reset:cleanup"],
    "npm run build && node --env-file=.env scripts/cleanup-password-reset-tokens.mjs",
  );
  assert.ok(existsSync(command));
});
