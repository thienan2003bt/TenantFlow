// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { subject } from "./support/subject";

const frontend: string = fileURLToPath(new URL("../", import.meta.url));
function read(file: string): string {
  return readFileSync(path.join(frontend, file), "utf8");
}
function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target: string = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(target);
    }
    return /\.[cm]?[jt]sx?$/.test(entry.name) ? [target] : [];
  });
}
describe("Nest is the sole account/session authority after frontend implementation", () => {
  it("has no Stack Auth SDK dependency in the manifest or lockfile", () => {
    const manifest: {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    } = JSON.parse(read("package.json"));
    expect(manifest.dependencies?.["@stackframe/stack"]).toBeUndefined();
    expect(manifest.devDependencies?.["@stackframe/stack"]).toBeUndefined();
    const lock: { packages?: Record<string, unknown> } = JSON.parse(read("package-lock.json"));
    expect(Object.keys(lock.packages ?? {}).filter((key) => /(?:^|\/)node_modules\/@stackframe\//.test(key))).toEqual(
      [],
    );
  });
  it("has no SDK imports, SDK user/team calls or SDK-backed catch-all route in runtime source", () => {
    const files: string[] = ["app", "components", "lib"].flatMap((name) => sourceFiles(path.join(frontend, name)));
    const serverAdapter: string = path.join(frontend, "stack.tsx");
    if (existsSync(serverAdapter)) {
      files.push(serverAdapter);
    }
    const offenders: string[] = files.filter((file) =>
      /@stackframe\/|stackServerApp|useStackApp|StackProvider|StackHandler/.test(readFileSync(file, "utf8")),
    );
    expect(offenders.map((file) => path.relative(frontend, file))).toEqual([]);
  });
  it("needs no provider credentials in public examples or executable build/deployment configuration", () => {
    const files: string[] = [
      ".env.local.example",
      "../.env.example",
      "Dockerfile",
      "../docker-compose.yml",
      "../.github/workflows/ci.yml",
    ];
    const offenders: string[] = files.filter((file) =>
      /NEXT_PUBLIC_STACK_|STACK_SECRET_SERVER_KEY|stack_secret_server_key/.test(read(file)),
    );
    expect(offenders).toEqual([]);
  });
  it("sets a no-referrer response policy on each public auth route", async () => {
    interface HeaderRule {
      source: string;
      headers: { key: string; value: string }[];
    }
    const subjectModule: { default: { headers?: () => Promise<HeaderRule[]> } } = await subject("next.config.mjs");
    expect(subjectModule.default.headers, "Implement the Next auth-route Referrer-Policy headers.").toBeTypeOf(
      "function",
    );
    const rules: HeaderRule[] = await subjectModule.default.headers!();
    for (const route of ["/auth/register", "/auth/login", "/auth/verify-email"]) {
      const applicable: HeaderRule[] = rules.filter((rule) => rule.source === route || rule.source === "/auth/:path*");
      expect(
        applicable
          .flatMap((rule) => rule.headers)
          .some((header) => header.key.toLowerCase() === "referrer-policy" && header.value === "no-referrer"),
        route,
      ).toBe(true);
    }
  });
});
