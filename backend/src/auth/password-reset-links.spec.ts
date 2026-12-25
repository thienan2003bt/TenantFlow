import "reflect-metadata";
import { describe, expect, it } from "vitest";
import { validateEnvironment } from "../config/env.validation.js";
import {
  DEFAULT_FRONTEND_PASSWORD_RESET_URL,
  normalizeFrontendPasswordResetUrl,
} from "../config/frontend-password-reset.config.js";
import { buildPasswordResetLink } from "./password-reset-links.js";

describe("Server-owned password reset destination", () => {
  const token: string = Buffer.alloc(32, 7).toString("base64url");
  it("uses a fragment without changing the request target or normalizing proof", () => {
    const url: URL = new URL(buildPasswordResetLink(DEFAULT_FRONTEND_PASSWORD_RESET_URL, token));
    expect(url.pathname).toBe("/auth/reset-password");
    expect(url.search).toBe("");
    expect(new URLSearchParams(url.hash.slice(1)).get("token")).toBe(token);
  });

  it("normalizes the environment destination and supplies its default", () => {
    const base: Record<string, unknown> = {
      NODE_ENV: "test",
      PORT: "14400",
      DB_HOST: "localhost",
      DB_PORT: "5432",
      DB_USERNAME: "fixture",
      DB_PASSWORD: "fixture-password",
      DB_NAME: "fixture",
    };
    expect(validateEnvironment(base).FRONTEND_PASSWORD_RESET_URL).toBe(DEFAULT_FRONTEND_PASSWORD_RESET_URL);
    expect(
      validateEnvironment({ ...base, FRONTEND_PASSWORD_RESET_URL: "https://app.example/reset" })
        .FRONTEND_PASSWORD_RESET_URL,
    ).toBe("https://app.example/reset");
  });

  it.each([
    undefined,
    123,
    "",
    "javascript:private-marker",
    "http://outside.example/reset",
    "https://user:private-marker@app.example/reset",
    "https://app.example/reset?private-marker",
    "https://app.example/reset#private-marker",
  ])("rejects unsafe configuration without exposing it %#", (input) => {
    expect(() => normalizeFrontendPasswordResetUrl(input)).toThrow(/FRONTEND_PASSWORD_RESET_URL/);
    expect(() => normalizeFrontendPasswordResetUrl(input)).not.toThrow(/private-marker/);
  });

  it.each(["localhost", "127.0.0.1", "[::1]"])("accepts explicit HTTP loopback host %s", (host) => {
    expect(normalizeFrontendPasswordResetUrl(`http://${host}:3000/reset`)).toContain("/reset");
  });

  it.each([`${token}\n`, ` ${token}`, `${"A".repeat(42)}B`])(
    "rejects malformed proof before building a link %#",
    (proof) => {
      expect(() => buildPasswordResetLink(DEFAULT_FRONTEND_PASSWORD_RESET_URL, proof)).toThrow(
        "Invalid password reset proof.",
      );
    },
  );
});
