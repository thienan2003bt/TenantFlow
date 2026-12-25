import { Environment } from "@enums/environment.enum.ts";
import { plainToInstance, Type } from "class-transformer";
import { IsEnum, IsInt, Max, Min, validateSync, ValidationError } from "class-validator";
import { DatabaseEnvironment } from "../database/database.validation.js";
import {
  DEFAULT_FRONTEND_PASSWORD_RESET_URL,
  normalizeFrontendPasswordResetUrl,
} from "./frontend-password-reset.config.js";
import { DEFAULT_FRONTEND_VERIFICATION_URL, normalizeFrontendVerificationUrl } from "./frontend-verification.config.js";

class EnvironmentVariables extends DatabaseEnvironment {
  FRONTEND_VERIFICATION_URL: string;

  @IsEnum(Environment)
  NODE_ENV: Environment;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number;

  FRONTEND_PASSWORD_RESET_URL: string;
}

export function validateEnvironment(config: Record<string, unknown>): EnvironmentVariables {
  const validatedConfig: EnvironmentVariables = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors: ValidationError[] = validateSync(validatedConfig, {
    skipMissingProperties: false,
    validationError: { target: false, value: false },
  });
  if (errors.length > 0) {
    const errorMessage = `Environment validation failed: ${errors.map((error) => Object.values(error.constraints || {}).join(", ")).join("; ")}`;
    throw new Error(errorMessage);
  }

  validatedConfig.FRONTEND_VERIFICATION_URL = normalizeFrontendVerificationUrl(
    config.FRONTEND_VERIFICATION_URL ?? DEFAULT_FRONTEND_VERIFICATION_URL,
  );
  validatedConfig.FRONTEND_PASSWORD_RESET_URL = normalizeFrontendPasswordResetUrl(
    config.FRONTEND_PASSWORD_RESET_URL ?? DEFAULT_FRONTEND_PASSWORD_RESET_URL,
  );
  return validatedConfig;
}
