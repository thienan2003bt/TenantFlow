// @vitest-environment node
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config.mjs";
import { tenantAccess } from "./support/tenants";

interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
}

describe("Organization route response policy", () => {
  it.each(["/organizations", "/organizations/" + tenantAccess().tenant.id])(
    "protects %s with no-store and no-referrer",
    async (route) => {
      const rules: HeaderRule[] = await nextConfig.headers!();
      const headers: Map<string, string> = new Map(
        rules
          .filter((rule) => rule.source === route || rule.source === "/organizations/:path*")
          .flatMap((rule) => rule.headers.map((header): [string, string] => [header.key.toLowerCase(), header.value])),
      );
      expect(headers.get("cache-control")).toBe("no-store");
      expect(headers.get("referrer-policy")).toBe("no-referrer");
      expect(headers.get("x-content-type-options")).toBe("nosniff");
    },
  );
});
