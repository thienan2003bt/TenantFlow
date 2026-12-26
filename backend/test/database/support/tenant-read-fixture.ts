import { UserStatus } from "@enums/user-status.enum.ts";
import { randomUUID } from "node:crypto";
import { LoginDto } from "../../../src/auth/dto/login.dto.js";
import { RegisterDto } from "../../../src/auth/dto/register.dto.js";
import { mapAuthUser } from "../../../src/auth/auth-user.js";
import type { LoginResult } from "../../../src/auth/auth.service.js";
import { User } from "../../../src/auth/entities/user.entity.js";
import { Session } from "../../../src/auth/entities/session.entity.js";
import type { AuthenticatedCaller } from "../../../src/auth/session.service.js";
import { getDatabaseTimestamp } from "../../../src/database/database-time.js";
import { TenantMembership } from "../../../src/tenants/entities/tenant-membership.entity.js";
import type { TenantAccess } from "../../../src/tenants/tenant-view.js";
import { createSha256Digest } from "../../../src/utils/hash.utils.js";
import { password, type AuthDatabase, type SessionFixture } from "./auth-database.js";

/** Creates a separately authenticated verified account on the harness-owned database. */
export async function createReadActor(
  database: AuthDatabase,
  email: string = "read-owner@example.com",
): Promise<SessionFixture> {
  const user: User = await database.createPendingUser(RegisterDto.fromUnknown({ email, password }));
  await database.dataSource
    .getRepository(User)
    .update(user.id, { status: UserStatus.ACTIVE, emailVerifiedAt: user.createdAt });
  const login: LoginResult = await database.service.login(LoginDto.fromUnknown({ email, password }));
  const stored: User = await database.dataSource.getRepository(User).findOneByOrFail({ id: user.id });
  const session: Session = await database.dataSource
    .getRepository(Session)
    .findOneByOrFail({ userId: user.id, credentialDigest: createSha256Digest(login.session.credential) });
  return { user: stored, session, credential: login.session.credential };
}

export function readCaller(fixture: SessionFixture): AuthenticatedCaller {
  return { sessionId: fixture.session.id, user: mapAuthUser(fixture.user) };
}

/** Seeds one active non-owner membership without bypassing its database constraints. */
export async function addReadMembership(
  database: AuthDatabase,
  fixture: SessionFixture,
  access: TenantAccess,
): Promise<TenantMembership> {
  const now: Date = await getDatabaseTimestamp(database.dataSource.manager);
  const member: TenantMembership = database.dataSource.manager.create(TenantMembership, {
    id: randomUUID(),
    tenantId: access.tenant.id,
    userId: fixture.user.id,
    status: "active",
    createdAt: now,
    updatedAt: now,
    joinedAt: now,
    removedAt: null,
  });
  await database.dataSource.getRepository(TenantMembership).insert(member);
  return member;
}
