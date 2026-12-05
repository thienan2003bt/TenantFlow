import type { DataSourceOptions } from "typeorm";
import { EmailVerificationToken } from "../auth/entities/email-verification-token.entity.js";
import { PasswordCredential } from "../auth/entities/password-credential.entity.js";
import { Session } from "../auth/entities/session.entity.js";
import { User } from "../auth/entities/user.entity.js";
import type { DatabaseEnvironment } from "./database.validation.js";
import { InitialAuth1795512053650 } from "./migrations/1795512053650-InitialAuth.js";
import { AddEmailVerification1796495622156 } from "./migrations/1796495622156-AddEmailVerification.js";
import { AddEmailVerificationConstraints1796515200000 } from "./migrations/1796515200000-AddEmailVerificationConstraints.js";

export function createDatabaseOptions(config: DatabaseEnvironment): DataSourceOptions {
  return {
    type: "postgres",
    host: config.DB_HOST,
    port: config.DB_PORT,
    username: config.DB_USERNAME,
    password: config.DB_PASSWORD,
    database: config.DB_NAME,
    entities: [User, PasswordCredential, Session, EmailVerificationToken],
    migrations: [
      InitialAuth1795512053650,
      AddEmailVerification1796495622156,
      AddEmailVerificationConstraints1796515200000,
    ],
    // Schema changes are applied through reviewed migrations, not application startup.
    synchronize: false,
    migrationsRun: false,
  };
}
