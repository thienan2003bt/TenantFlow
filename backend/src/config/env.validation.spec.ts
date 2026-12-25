import "reflect-metadata";
import { DEFAULT_FRONTEND_VERIFICATION_URL } from "./frontend-verification.config.js";
import { validateEnvironment } from "./env.validation.js";
import { validateDatabaseEnvironment } from "../database/database.validation.js";

const databaseConfig = {
  DB_HOST: "localhost",
  DB_PORT: "5432",
  DB_USERNAME: "tenantflow",
  DB_PASSWORD: "test-password-marker",
  DB_NAME: "tenantflow_test",
};

describe("environment validation", () => {
  it("converts ports and includes inherited database validation", () => {
    const config = validateEnvironment({ ...databaseConfig, NODE_ENV: "test", PORT: "14400" });

    expect(config.PORT).toBe(14400);
    expect(config.DB_PORT).toBe(5432);
    expect(() => validateEnvironment({ NODE_ENV: "test", PORT: "14400" })).toThrow(/DB_HOST/);
  });

  it("defaults and accepts a server-configured frontend destination", () => {
    const config: Record<string, unknown> = { ...databaseConfig, NODE_ENV: "test", PORT: "14400" };
    expect(validateEnvironment(config).FRONTEND_VERIFICATION_URL).toBe(DEFAULT_FRONTEND_VERIFICATION_URL);
    expect(
      validateEnvironment({ ...config, FRONTEND_VERIFICATION_URL: "https://app.example.com/account/verify" })
        .FRONTEND_VERIFICATION_URL,
    ).toBe("https://app.example.com/account/verify");
  });

  it.each([
    "javascript:secret-marker",
    "https://user:secret-marker@example.com/verify",
    "https://app.example.com/verify?secret-marker",
    "https://app.example.com/verify#secret-marker",
    "http://app.example.com/verify",
    "",
    123,
  ])("rejects unsafe destinations without echoing them %#", (FRONTEND_VERIFICATION_URL) => {
    const validate: () => unknown = () =>
      validateEnvironment({ ...databaseConfig, NODE_ENV: "test", PORT: "14400", FRONTEND_VERIFICATION_URL });
    expect(validate).toThrow(/FRONTEND_VERIFICATION_URL/);
    expect(validate).not.toThrow(/secret-marker/);
  });

  it("allows the CLI to validate database settings without HTTP settings", () => {
    expect(validateDatabaseEnvironment(databaseConfig).DB_PORT).toBe(5432);
  });

  it.each([undefined, "", "0", "65536", "5432.5", "invalid"])("rejects invalid database port %s", (DB_PORT) => {
    expect(() => validateDatabaseEnvironment({ ...databaseConfig, DB_PORT })).toThrow(/DB_PORT/);
  });

  it.each(["DB_HOST", "DB_USERNAME", "DB_PASSWORD", "DB_NAME"])("requires nonempty %s", (field) => {
    expect(() => validateDatabaseEnvironment({ ...databaseConfig, [field]: "" })).toThrow(field);
  });

  it("reports configuration errors without leaking the supplied password", () => {
    const validate = () => validateEnvironment({ ...databaseConfig, NODE_ENV: "test", PORT: "invalid" });

    expect(validate).toThrow(/PORT/);
    expect(validate).not.toThrow(/test-password-marker/);
  });
});
