import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi, type Mock } from "vitest";
import { AddTenantCreation1798285316639 } from "./1798285316639-AddTenantCreation.js";

describe("Tenant migration scope", () => {
  it("changes only new tenant tables and leaves identity/profile schema alone", async () => {
    const statements: string[] = [];
    const query: Mock<(sql: string) => Promise<void>> = vi
      .fn<(sql: string) => Promise<void>>()
      .mockImplementation(async (sql) => {
        statements.push(sql);
      });
    const runner: QueryRunner = { query } as unknown as QueryRunner;
    const migration: AddTenantCreation1798285316639 = new AddTenantCreation1798285316639();
    await migration.up(runner);
    expect(statements.join("\n")).not.toMatch(
      /\b(?:user_profiles|users|sessions|password_credentials)\b.*ALTER|ALTER\s+TABLE\s+"(?:user_profiles|users|sessions|password_credentials)"/i,
    );
    expect(statements.filter((sql) => /CREATE TABLE/.test(sql))).toHaveLength(2);
    statements.length = 0;
    await migration.down(runner);
    expect(statements.join("\n")).not.toMatch(/"(?:user_profiles|users|sessions|password_credentials)"/);
    expect(statements.filter((sql) => /DROP TABLE/.test(sql))).toHaveLength(2);
  });
});
