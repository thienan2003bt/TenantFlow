import type { DataSourceOptions } from "typeorm";
import { EmailVerificationToken } from "../auth/entities/email-verification-token.entity.js";
import { PasswordCredential } from "../auth/entities/password-credential.entity.js";
import { PasswordResetToken } from "../auth/entities/password-reset-token.entity.js";
import { Session } from "../auth/entities/session.entity.js";
import { User } from "../auth/entities/user.entity.js";
import { Profile } from "../profile/entities/profile.entity.js";
import { TenantMembership } from "../tenants/entities/tenant-membership.entity.js";
import { Tenant } from "../tenants/entities/tenant.entity.js";
import type { DatabaseEnvironment } from "./database.validation.js";
import { InitialAuth1795512053650 } from "./migrations/1795512053650-InitialAuth.js";
import { AddEmailVerification1796495622156 } from "./migrations/1796495622156-AddEmailVerification.js";
import { AddEmailVerificationConstraints1796515200000 } from "./migrations/1796515200000-AddEmailVerificationConstraints.js";
import { AddPasswordReset1796557726772 } from "./migrations/1796557726772-AddPasswordReset.js";
import { AddPasswordResetConstraints1796558157046 } from "./migrations/1796558157046-AddPasswordResetConstraints.js";
import { AddPasswordResetConstraints21796558239904 } from "./migrations/1796558239904-AddPasswordResetConstraints2.js";
import { AddUserProfile1798129539873 } from "./migrations/1798129539873-AddUserProfile.js";
import { AddTenantCreation1798285316639 } from "./migrations/1798285316639-AddTenantCreation.js";

export function createDatabaseOptions(config: DatabaseEnvironment): DataSourceOptions {
  return {
    type: "postgres",
    host: config.DB_HOST,
    port: config.DB_PORT,
    username: config.DB_USERNAME,
    password: config.DB_PASSWORD,
    database: config.DB_NAME,
    entities: [
      User,
      PasswordCredential,
      Session,
      EmailVerificationToken,
      PasswordResetToken,
      Profile,
      Tenant,
      TenantMembership,
    ],
    migrations: [
      InitialAuth1795512053650,
      AddEmailVerification1796495622156,
      AddEmailVerificationConstraints1796515200000,
      AddPasswordReset1796557726772,
      AddPasswordResetConstraints1796558157046,
      AddPasswordResetConstraints21796558239904,
      AddUserProfile1798129539873,
      AddTenantCreation1798285316639,
    ],
    // Schema changes are applied through reviewed migrations, not application startup.
    synchronize: false,
    migrationsRun: false,
  };
}
