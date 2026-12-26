import { ApiCode } from "../../src/http/api-response.js";
import { Environment } from "@enums/environment.enum.ts";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import { getDataSourceToken } from "@nestjs/typeorm";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { AppModule } from "../../src/app.module.js";
import { parseAuthInput } from "../../src/auth/dto/auth-input.js";
import { AuthService } from "../../src/auth/auth.service.js";
import { configureHttpApplication, httpApplicationOptions } from "../../src/http/configure-http.js";
import { configureOpenApi } from "../../src/http/configure-openapi.js";

const EXPECTED_SORTED_PATHS: string[] = [
  "/",
  "/auth/email-verification/confirm",
  "/auth/email-verification/request",
  "/auth/login",
  "/auth/logout",
  "/auth/logout-all",
  "/auth/me",
  "/auth/password-reset/confirm",
  "/auth/password-reset/request",
  "/auth/password/change",
  "/auth/register",
  "/health-check",
  "/profile",
  "/tenants",
  "/tenants/{tenantId}",
];

describe("OpenAPI (AppModule, persistence/service stubbed)", () => {
  let app: NestExpressApplication;
  let register: Mock<AuthService["register"]>;

  beforeEach(async () => {
    register = vi.fn<AuthService["register"]>().mockResolvedValue(undefined);
    const module: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(getDataSourceToken())
      .useValue({ manager: {}, isInitialized: false })
      .overrideProvider(AuthService)
      .useValue({ register })
      .compile();
    app = module.createNestApplication<NestExpressApplication>(httpApplicationOptions);
    configureHttpApplication(app);
  });

  afterEach(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });

  it("serves the development UI, bundled scripts and JSON without an external validator", async () => {
    configureOpenApi(app, Environment.DEVELOPMENT);
    await app.init();
    await request(app.getHttpServer())
      .get("/docs/")
      .expect(200)
      .expect(/swagger-ui/);
    await request(app.getHttpServer()).get("/docs/swagger-ui-bundle.js").expect(200);
    const initializer: request.Response = await request(app.getHttpServer())
      .get("/docs/swagger-ui-init.js")
      .expect(200);
    expect(initializer.text).toMatch(/"validatorUrl": null/);
    expect(initializer.text).toMatch(/"persistAuthorization": false/);
    expect(initializer.text).toMatch(/"withCredentials": true/);
    await request(app.getHttpServer()).get("/docs-yaml").expect(404);
    expect(register).not.toHaveBeenCalled();
  });

  it("describes registered routes, the registration input contract and safe responses", async () => {
    configureOpenApi(app, Environment.DEVELOPMENT);
    await app.init();
    const response: request.Response = await request(app.getHttpServer()).get("/docs-json").expect(200);
    const document: request.Response["body"] = response.body;
    expect(Object.keys(document.paths).sort()).toEqual(EXPECTED_SORTED_PATHS);

    const schema: request.Response["body"] = document.components.schemas.RegisterDto;
    expect(schema.required.sort()).toEqual(["email", "password"]);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.password).toMatchObject({
      type: "string",
      format: "password",
      minLength: 8,
      maxLength: 128,
    });
    expect(() =>
      parseAuthInput({ email: schema.properties.email.example, password: schema.properties.password.example }),
    ).not.toThrow();

    // Auth-register operation
    const operation: request.Response["body"] = document.paths["/auth/register"].post;
    expect(operation.requestBody.content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/RegisterDto",
    });
    expect(Object.keys(operation.responses).sort()).toEqual(["202", "400", "403", "413", "415", "429", "500", "503"]);
    for (const [status, code] of [
      [400, ApiCode.INVALID_INPUT],
      [403, ApiCode.CSRF_REJECTED],
      [413, ApiCode.PAYLOAD_TOO_LARGE],
      [415, ApiCode.UNSUPPORTED_MEDIA_TYPE],
      [429, ApiCode.RATE_LIMITED],
      [500, ApiCode.INTERNAL_ERROR],
      [503, ApiCode.SERVICE_UNAVAILABLE],
    ] as const) {
      expect(operation.responses[status].content["application/json"].example).toMatchObject({
        code,
        data: null,
      });
      expect(operation.responses[status].headers["Cache-Control"].schema.enum).toEqual(["no-store"]);
    }
    expect(operation.responses[429].headers["Retry-After"].schema).toMatchObject({ type: "integer", minimum: 1 });
    expect(operation.responses[202].content["application/json"].schema.$ref).toBe(
      "#/components/schemas/RegistrationAcceptedResponse",
    );
    expect(document.paths["/health-check"].get.responses[200].content["text/plain"].schema.type).toBe("string");
    const loginSchema: request.Response["body"] = document.components.schemas.LoginDto;
    expect(loginSchema.required.sort()).toEqual(["email", "password"]);
    expect(loginSchema.additionalProperties).toBe(false);
    expect(loginSchema.properties.password.description).toContain("does not check the password blocklist");
    const meOperation: request.Response["body"] = document.paths["/auth/me"].get;
    expect(Object.keys(meOperation.responses).sort()).toEqual(["200", "401", "500", "503"]);
    expect(meOperation.requestBody).toBeUndefined();
    expect(meOperation.security).toEqual([{ session: [] }]);
    expect(document.components.securitySchemes.session).toMatchObject({
      type: "apiKey",
      in: "cookie",
      name: "tenantflow_session_dev",
    });
    expect(meOperation.responses[401].content["application/json"].example).toEqual({
      code: ApiCode.AUTH_REQUIRED,
      message: "Authentication required.",
      data: null,
    });
    expect(meOperation.responses[200].content["application/json"].schema.$ref).toBe(
      "#/components/schemas/LoginAcceptedResponse",
    );
    expect(meOperation.responses[200].headers["Set-Cookie"].schema.type).toBe("string");
    expect(meOperation.responses[401].headers["Cache-Control"].schema.enum).toEqual(["no-store"]);
    const loginOperation: request.Response["body"] = document.paths["/auth/login"].post;
    expect(loginOperation.security).toBeUndefined();
    expect(operation.security).toBeUndefined();
    expect(loginOperation.responses[200].content["application/json"].schema.$ref).toBe(
      "#/components/schemas/LoginAcceptedResponse",
    );
    const acceptedSchema: request.Response["body"] = document.components.schemas.RegistrationAcceptedResponse;
    const loginResponseSchema: request.Response["body"] = document.components.schemas.LoginAcceptedResponse;
    expect(acceptedSchema.properties.code.enum).toEqual([ApiCode.ACCEPTED]);
    expect(acceptedSchema.properties.data.enum).toEqual([null]);
    expect(loginResponseSchema.properties.code.enum).toEqual([ApiCode.OK]);
    expect(loginResponseSchema.properties.data.$ref).toBe("#/components/schemas/LoginResponseData");
    expect(document.components.schemas.LoginResponseData.properties.user.$ref).toBe(
      "#/components/schemas/AuthUserResponse",
    );
    expect(document.components.schemas.ErrorResponse.properties).not.toHaveProperty("statusCode");
    expect(document.components.schemas.ErrorResponse.properties.code.enum).not.toContain(ApiCode.OK);
    expect(loginOperation.responses[429].description).toContain("60 seconds");
    for (const route of [operation, loginOperation]) {
      expect(route.responses[400].content["application/json"].schema.$ref).toBe("#/components/schemas/ErrorResponse");
      expect(route.responses[429].headers["Retry-After"].schema.minimum).toBe(1);
    }
    expect(document.components.schemas.AuthUserResponse.properties).not.toHaveProperty("passwordHash");
    expect(document.components.schemas).not.toHaveProperty("User");

    // Email-verification confirmation operation
    const verificationOperation: request.Response["body"] = document.paths["/auth/email-verification/confirm"].post;
    expect(verificationOperation.security).toBeUndefined();
    expect(verificationOperation.requestBody.content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/VerifyEmailDto",
    });
    const verificationSchema: request.Response["body"] = document.components.schemas.VerifyEmailDto;
    expect(verificationSchema.required).toEqual(["token"]);
    expect(verificationSchema.additionalProperties).toBe(false);
    expect(verificationSchema.properties.token).toMatchObject({
      type: "string",
      minLength: 43,
      maxLength: 43,
      pattern: "^[A-Za-z0-9_-]{43}$",
    });
    expect(Object.keys(verificationOperation.responses).sort()).toEqual([
      "200",
      "400",
      "403",
      "413",
      "415",
      "429",
      "500",
      "503",
    ]);
    expect(verificationOperation.responses[200].content["application/json"].schema.$ref).toBe(
      "#/components/schemas/EmailVerifiedResponse",
    );
    expect(verificationOperation.responses[200].headers["Set-Cookie"]).toBeUndefined();
    expect(verificationOperation.responses[200].headers["Cache-Control"].schema.enum).toEqual(["no-store"]);
    expect(document.components.schemas.EmailVerifiedResponse.properties.code.enum).toEqual([ApiCode.OK]);
    expect(document.components.schemas.EmailVerifiedResponse.properties.data.enum).toEqual([null]);

    // Authenticated verification issuance
    const requestOperation: request.Response["body"] = document.paths["/auth/email-verification/request"].post;
    expect(requestOperation.security).toEqual([{ session: [] }]);
    expect(requestOperation.requestBody.required).toBe(false);
    expect(requestOperation.requestBody.content["application/json"].schema).toMatchObject({
      additionalProperties: false,
      maxProperties: 0,
    });
    expect(requestOperation.responses[202].content["application/json"].schema.$ref).toBe(
      "#/components/schemas/VerificationRequestAcceptedResponse",
    );
    expect(document.components.schemas.VerificationRequestAcceptedResponse.properties.code.enum).toEqual([
      ApiCode.ACCEPTED,
    ]);
    expect(requestOperation.responses[401].content["application/json"].example.code).toBe(ApiCode.AUTH_REQUIRED);

    // Auth-logout operation
    const logoutOperation: request.Response["body"] = document.paths["/auth/logout"].post;
    expect(Object.keys(logoutOperation.responses).sort()).toEqual(["204", "400", "403", "413", "415", "500", "503"]);
    expect(logoutOperation.responses["204"].content).toBeUndefined();
    expect(logoutOperation.responses["204"].headers["Set-Cookie"]).toBeDefined();
    expect(logoutOperation.security).toBeUndefined();
    expect(logoutOperation.requestBody.required).toBe(false);

    expect(logoutOperation.requestBody.content["application/json"].schema).toMatchObject({
      type: "object",
      additionalProperties: false,
      maxProperties: 0,
    });

    expect(register).not.toHaveBeenCalled();
  });

  it("documents reset input, safe responses, throttling and no session requirement", async () => {
    configureOpenApi(app, Environment.DEVELOPMENT);
    await app.init();
    const response: request.Response = await request(app.getHttpServer()).get("/docs-json").expect(200);
    const document: request.Response["body"] = response.body;
    const schema: request.Response["body"] = document.components.schemas.PasswordResetDto;
    expect(schema.required.sort()).toEqual(["password", "token"]);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.token).toMatchObject({ type: "string", minLength: 43, maxLength: 43 });
    expect(schema.properties.password).toMatchObject({
      type: "string",
      format: "password",
      minLength: 8,
      maxLength: 128,
    });
    const operation: request.Response["body"] = document.paths["/auth/password-reset/confirm"].post;
    expect(operation.security).toBeUndefined();
    expect(operation.requestBody.content["application/json"].schema.$ref).toBe("#/components/schemas/PasswordResetDto");
    expect(Object.keys(operation.responses).sort()).toEqual(["200", "400", "403", "413", "415", "429", "500", "503"]);
    expect(operation.responses[200].headers).not.toHaveProperty("Set-Cookie");
    expect(operation.responses[200].headers["Cache-Control"].schema.enum).toEqual(["no-store"]);
    expect(operation.responses[429].headers["Retry-After"].schema.minimum).toBe(1);
    expect(document.components.schemas.PasswordResetResponse.properties.data.enum).toEqual([null]);
  });

  it("accepts the Swagger example from the API origin through the normal validation and guard pipeline", async () => {
    configureOpenApi(app, Environment.DEVELOPMENT);
    await app.init();
    const document: request.Response = await request(app.getHttpServer()).get("/docs-json").expect(200);
    const properties: request.Response["body"] = document.body.components.schemas.RegisterDto.properties;
    const input: { email: string; password: string } = {
      email: properties.email.example,
      password: properties.password.example,
    };
    const response: request.Response = await request(app.getHttpServer())
      .post("/auth/register")
      .set("Host", "localhost:14400")
      .set("Origin", "http://localhost:14400")
      .set("Sec-Fetch-Site", "same-origin")
      .send(input)
      .expect(202)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: ApiCode.ACCEPTED, message: "Registration request accepted.", data: null });
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(register).toHaveBeenCalledWith(input);
    await request(app.getHttpServer())
      .post("/auth/register")
      .set("Origin", "https://foreign.example")
      .send(input)
      .expect(403);
    expect(register).toHaveBeenCalledTimes(1);
    for (let attempt: number = 0; attempt < 4; attempt += 1) {
      await request(app.getHttpServer())
        .post("/auth/register")
        .set("Sec-Fetch-Site", "same-origin")
        .send(input)
        .expect(202);
    }
    await request(app.getHttpServer())
      .post("/auth/register")
      .set("Sec-Fetch-Site", "same-origin")
      .send(input)
      .expect(429);
    expect(register).toHaveBeenCalledTimes(5);
  });

  it.each([Environment.PRODUCTION, Environment.TEST, Environment.PROVISIONING])(
    "does not expose UI, schema or assets in %s",
    async (environment: Environment) => {
      configureOpenApi(app, environment);
      await app.init();
      for (const path of [
        "/docs",
        "/docs/",
        "/docs-json",
        "/docs-yaml",
        "/docs/swagger-ui-init.js",
        "/docs/swagger-ui-bundle.js",
      ]) {
        await request(app.getHttpServer()).get(path).expect(404);
      }
      await request(app.getHttpServer()).get("/health-check").expect(200);
      expect(register).not.toHaveBeenCalled();
    },
  );
});
