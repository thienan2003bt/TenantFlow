import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const buildRoot = new URL("../.next/", import.meta.url);
assert.ok(existsSync(new URL("standalone/server.js", buildRoot)), "Missing standalone Docker entry point.");

const routes = JSON.parse(readFileSync(new URL("server/app-paths-manifest.json", buildRoot), "utf8"));
const prerendered = JSON.parse(readFileSync(new URL("prerender-manifest.json", buildRoot), "utf8"));

const ROUTES = [
  "/auth/register",
  "/auth/login",
  "/auth/verify-email",
  "/auth/forgot-password",
  "/auth/reset-password",
  "/account",
  "/organizations",
  "/organizations/[tenantId]",
];

for (const route of ROUTES) {
  assert.ok(Object.hasOwn(routes, `${route}/page`), `Missing built route: ${route}`);
  assert.equal(Object.hasOwn(prerendered.routes, route), false, `${route} must remain dynamic.`);
}
assert.ok(existsSync(new URL("../public/robots.txt", import.meta.url)), "Missing CI smoke-check asset.");
console.log(
  "Compiled frontend smoke passed: account/organization routes, dynamic rendering and standalone Docker entry point.",
);
