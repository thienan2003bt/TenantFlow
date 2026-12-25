import { describe, expect, it } from "vitest";
import { RequestValidationPipe } from "../../validation/request-validation.pipe.js";
import { RegisterDto } from "./register.dto.js";
import { LoginDto } from "./login.dto.js";
import type { AuthCredentialsDto } from "./auth-credentials.dto.js";

const input: { email: string; password: string } = {
  email: "  Alice+tag@Example.com  ",
  password: " Allowed-Reg-7391! ",
};

describe.each([
  { name: "registration", Dto: RegisterDto },
  { name: "login", Dto: LoginDto },
])("shared $name credential DTO", ({ Dto }) => {
  it("constructs the requested DTO and preserves only validated fields", () => {
    const dto: AuthCredentialsDto = Dto.fromUnknown(input);
    expect(dto).toBeInstanceOf(Dto);
    expect(dto).toEqual({ email: "Alice+tag@Example.com", password: input.password });
  });

  it("inherits runtime validation and email transformation", async () => {
    const pipe: RequestValidationPipe = new RequestValidationPipe();
    const dto: unknown = await pipe.transform(input, { type: "body", metatype: Dto });
    expect(dto).toBeInstanceOf(Dto);
    expect(dto).toEqual({ email: "Alice+tag@Example.com", password: input.password });
  });

  it.each([
    { label: "missing fields", body: {} },
    { label: "invalid email", body: { ...input, email: "invalid" } },
    { label: "weak password", body: { ...input, password: "weak" } },
    { label: "unknown field", body: { ...input, unexpected: true } },
    { label: "reserved field", body: { ...input, toString: "untrusted" } },
  ])("rejects $label through the actual shared pipe", async ({ body }) => {
    const pipe: RequestValidationPipe = new RequestValidationPipe();
    await expect(pipe.transform(body, { type: "body", metatype: Dto })).rejects.toThrow();
  });
});
