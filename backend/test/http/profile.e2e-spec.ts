import { UserStatus } from "@enums/user-status.enum.ts";
import { Environment } from "@enums/environment.enum.ts";
import { UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import { getDataSourceToken } from "@nestjs/typeorm";
import { performance } from "node:perf_hooks";
import request from "supertest";
import type { EntityManager, FindOneOptions } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { AppModule } from "../../src/app.module.js";
import { AuthService } from "../../src/auth/auth.service.js";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import type { ResolvedSession } from "../../src/auth/session.service.js";
import { PersistenceUnavailableError } from "../../src/errors/persistence-unavailable.error.js";
import { configureHttpApplication, httpApplicationOptions } from "../../src/http/configure-http.js";
import { configureOpenApi } from "../../src/http/configure-openapi.js";
import { Profile } from "../../src/profile/entities/profile.entity.js";

const credential: string = Buffer.alloc(32, 7).toString("base64url");
const cookie: string = "tenantflow_session_dev=" + credential;
const now: Date = new Date("2026-12-24T12:00:00Z");
function resolved(): ResolvedSession {
  return {
    caller: {
      sessionId: "internal-session",
      user: { id: "internal-user", email: "stored@example.com", status: "pending_verification", emailVerified: false },
    },
    cookie: { credential, expiresInMs: 1_800_000, clockSampleStartedAt: performance.now() },
  };
}
const empty: object = { firstName: null, lastName: null, bio: null, revision: 0, createdAt: null, updatedAt: null };
describe("GET profile through AppModule with persistence/guard-resolution doubles", () => {
  let app: NestExpressApplication;
  let resolveSession: Mock<AuthService["resolveSession"]>;
  let profiles: Mock<(options: FindOneOptions<Profile>) => Promise<Profile | null>>;
  let transaction: Mock<(isolation: string, work: (manager: EntityManager) => Promise<unknown>) => Promise<unknown>>;
  beforeEach(async () => {
    resolveSession = vi.fn<AuthService["resolveSession"]>().mockImplementation(async () => resolved());
    profiles = vi.fn<(options: FindOneOptions<Profile>) => Promise<Profile | null>>().mockResolvedValue(null);
    const manager: EntityManager = {
      getRepository: (entity: unknown) => {
        if (entity === User) {
          return {
            findOne: async () =>
              Object.assign(new User(), {
                id: resolved().caller.user.id,
                status: UserStatus.PENDING_VERIFICATION,
                deletedAt: null,
              }),
          };
        }
        if (entity === Session) {
          return {
            findOne: async () =>
              Object.assign(new Session(), {
                revokedAt: null,
                createdAt: new Date(now.getTime() - 60_000),
                idleExpiresAt: new Date(now.getTime() + 60_000),
                absoluteExpiresAt: new Date(now.getTime() + 3_600_000),
              }),
          };
        }
        if (entity === Profile) {
          return { findOne: profiles };
        }
        throw new Error("Unexpected repository");
      },
      query: async () => [{ now }],
    } as unknown as EntityManager;
    transaction = vi
      .fn<(isolation: string, work: (manager: EntityManager) => Promise<unknown>) => Promise<unknown>>()
      .mockImplementation(async (_isolation, work) => work(manager));
    const module: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(getDataSourceToken())
      .useValue({ transaction, isInitialized: false })
      .overrideProvider(AuthService)
      .useValue({ resolveSession })
      .compile();
    app = module.createNestApplication<NestExpressApplication>(httpApplicationOptions);
    configureHttpApplication(app);
    configureOpenApi(app, Environment.DEVELOPMENT);
    await app.init();
  });
  afterEach(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });
  it("returns a correctly wrapped empty profile through real module/guard/controller/service wiring", async () => {
    const response: request.Response = await request(app.getHttpServer())
      .get("/profile")
      .set("Cookie", cookie)
      .set("Origin", "http://localhost:3000")
      .expect(200)
      .expect("Cache-Control", "no-store")
      .expect("Access-Control-Allow-Origin", "http://localhost:3000")
      .expect("Access-Control-Allow-Credentials", "true");
    expect(response.body).toEqual({ code: 1001, message: "OK", data: { profile: empty } });
    expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
  });
  it("returns only safe profile fields and ignores a target-account override in the query string", async () => {
    profiles.mockResolvedValueOnce(
      Object.assign(new Profile(), {
        userId: "internal-user",
        firstName: "An",
        lastName: null,
        bio: "Private bio",
        revision: 2,
        createdAt: now,
        updatedAt: now,
        privateField: "hidden",
      }),
    );
    const response: request.Response = await request(app.getHttpServer())
      .get("/profile?userId=forged")
      .set("Cookie", cookie)
      .expect(200);
    expect(response.body.data.profile).toEqual({
      firstName: "An",
      lastName: null,
      bio: "Private bio",
      revision: 2,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    expect(profiles).toHaveBeenCalledExactlyOnceWith({
      where: { userId: "internal-user" },
      lock: { mode: "pessimistic_write" },
    });
  });
  it.each([undefined, "tenantflow_session_dev=bad", cookie + "; " + cookie])(
    "returns safe 401 for invalid cookie input %#",
    async (header) => {
      const pending: request.Test = request(app.getHttpServer()).get("/profile");
      if (header !== undefined) {
        pending.set("Cookie", header);
      }
      const response: request.Response = await pending.expect(401).expect("Cache-Control", "no-store");
      expect(response.body).toEqual({ code: 2003, message: "Authentication required.", data: null });
      expect(response.headers["set-cookie"].at(-1)).toContain("Max-Age=0");
      expect(transaction).not.toHaveBeenCalled();
    },
  );
  it("denies stale guard resolution before profile work", async () => {
    resolveSession.mockResolvedValueOnce(null);
    await request(app.getHttpServer()).get("/profile").set("Cookie", cookie).expect(401);
    expect(profiles).not.toHaveBeenCalled();
  });
  it.each([
    { error: new UnauthorizedException(), status: 401, code: 2003 },
    { error: new PersistenceUnavailableError(), status: 503, code: 3002 },
    { error: new Error("private SQL detail"), status: 500, code: 3001 },
  ])("maps workflow $status and clears only stale authentication", async ({ error, status, code }) => {
    transaction.mockRejectedValueOnce(error);
    const response: request.Response = await request(app.getHttpServer())
      .get("/profile")
      .set("Cookie", cookie)
      .expect(status)
      .expect("Cache-Control", "no-store");
    expect(response.body).toMatchObject({ code, data: null });
    expect(response.text).not.toContain("private SQL");
    const responseCookie: string = response.headers["set-cookie"].at(-1) ?? "";
    expect(responseCookie).not.toBe("");
    expect(responseCookie.includes("Max-Age=0")).toBe(status === 401);
  });
  it("counts authentication denials in the independent thirty-attempt read bucket", async () => {
    for (let attempt: number = 0; attempt < 30; attempt += 1) {
      await request(app.getHttpServer()).get("/profile").expect(401);
    }
    const response: request.Response = await request(app.getHttpServer())
      .get("/profile")
      .expect(429)
      .expect("Cache-Control", "no-store");
    expect(response.body.code).toBe(2008);
    expect(response.body.meta.retryAfterSeconds).toBe(Number(response.headers["retry-after"]));
    expect(transaction).not.toHaveBeenCalled();
    await request(app.getHttpServer()).get("/auth/me").set("Cookie", cookie).expect(200);
  });
  it("keeps early parser errors private and uncacheable", async () => {
    const response: request.Response = await request(app.getHttpServer())
      .get("/profile")
      .type("json")
      .send('{"private":')
      .expect(400)
      .expect("Cache-Control", "no-store");
    expect(response.body).toMatchObject({ code: 2001, data: null });
    expect(response.text).not.toContain('"private"');
    expect(resolveSession).not.toHaveBeenCalled();
  });
  it("documents nested nullable data, cookie refresh, safe errors, quota and headers like auth", async () => {
    const response: request.Response = await request(app.getHttpServer()).get("/docs-json").expect(200);
    const document: request.Response["body"] = response.body;
    const operation: request.Response["body"] = document.paths["/profile"].get;
    expect(document.paths["/profile"].patch).toBeUndefined();
    expect(operation.requestBody).toBeUndefined();
    expect(operation.security).toEqual([{ session: [] }]);
    expect(Object.keys(operation.responses).sort()).toEqual(["200", "401", "429", "500", "503"]);
    expect(operation.responses[200].content["application/json"].schema.$ref).toBe(
      "#/components/schemas/GetProfileResponse",
    );
    expect(operation.responses[200].headers["Set-Cookie"]).toBeDefined();
    expect(document.components.schemas.GetProfileResponse.properties.data.$ref).toBe(
      "#/components/schemas/ProfileResponseData",
    );
    expect(document.components.schemas.ProfileResponseData.properties.profile.$ref).toBe(
      "#/components/schemas/AuthProfileResponse",
    );
    const profile: request.Response["body"] = document.components.schemas.AuthProfileResponse;
    expect(profile.required.sort()).toEqual(["bio", "createdAt", "firstName", "lastName", "revision", "updatedAt"]);
    expect(profile.properties.firstName).toMatchObject({ type: "string", nullable: true, maxLength: 100 });
    expect(profile.properties.bio.maxLength).toBe(500);
    expect(profile.properties.revision).toMatchObject({ type: "integer", minimum: 0 });
    for (const status of [200, 401, 429, 500, 503]) {
      expect(operation.responses[status].headers["Cache-Control"].schema.enum).toEqual(["no-store"]);
    }
    expect(operation.responses[401].content["application/json"].example.code).toBe(2003);
    expect(operation.responses[429].headers["Retry-After"]).toBeDefined();
    expect(operation.responses[429].description).toContain("30 admitted requests");
  });
});
