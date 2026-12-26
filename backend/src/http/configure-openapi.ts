import { Environment } from "@enums/environment.enum.ts";
import type { NestExpressApplication } from "@nestjs/platform-express";
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
  type ReferenceObject,
  type SchemaObject,
} from "@nestjs/swagger";

const STRICT_INPUT_SCHEMAS: string[] = [
  "RegisterDto",
  "LoginDto",
  "VerifyEmailDto",
  "PasswordResetDto",
  "RequestPasswordResetDto",
  "ChangePasswordDto",
  "UpdateProfileDto",
  "CreateTenantDto",
];

export function configureOpenApi(app: NestExpressApplication, environment: Environment): void {
  if (environment !== Environment.DEVELOPMENT) {
    return;
  }
  const config: Omit<OpenAPIObject, "paths"> = new DocumentBuilder()
    .setTitle("TenantFlow API")
    .setDescription(
      "Local development API. Try it out sends real requests. Register a test account, then login, read /auth/me and logout. The browser manages the HttpOnly session cookie; do not paste it into Authorize. Registration allows five attempts per hour and login ten per minute per socket IP.",
    )
    .setVersion("0.0.1")
    .addCookieAuth(
      "tenantflow_session_dev",
      {
        type: "apiKey",
        in: "cookie",
        description: "Browser-managed HttpOnly session cookie. Sign in with POST /auth/login on this origin.",
      },
      "session",
    )
    .build();
  const documentFactory: () => OpenAPIObject = () => {
    const document: OpenAPIObject = SwaggerModule.createDocument(app, config);
    // The shared validator rejects unknown keys; reflection cannot infer that rule.
    for (const name of STRICT_INPUT_SCHEMAS) {
      const inputSchema: SchemaObject | ReferenceObject | undefined = document.components?.schemas?.[name];
      if (inputSchema && !("$ref" in inputSchema)) {
        inputSchema.additionalProperties = false;
        if (name === "UpdateProfileDto") {
          inputSchema.minProperties = 2;
        }
      }
    }
    return document;
  };
  SwaggerModule.setup("docs", app, documentFactory, {
    raw: ["json"],
    customSiteTitle: "TenantFlow API",
    swaggerOptions: { validatorUrl: null, persistAuthorization: false, withCredentials: true },
  });
}
