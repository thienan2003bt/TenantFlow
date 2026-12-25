import { Environment } from "@enums/environment.enum.ts";
import { UserStatus } from "@enums/user-status.enum.ts";
import { UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import { getDataSourceToken } from "@nestjs/typeorm";
import { performance } from "node:perf_hooks";
import request from "supertest";
import type { EntityManager, FindOneOptions, UpdateResult } from "typeorm";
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

type Work = (manager: EntityManager) => Promise<unknown>;
const now: Date = new Date("2026-12-24T18:00:00Z");
const credential: string = Buffer.alloc(32, 7).toString("base64url");
const cookie: string = "tenantflow_session_dev=" + credential;
function resolved(): ResolvedSession {
  return {
    caller: {
      sessionId: "session",
      user: { id: "user", email: "private@example.com", status: "pending_verification", emailVerified: false },
    },
    cookie: { credential, expiresInMs: 1_800_000, clockSampleStartedAt: performance.now() },
  };
}
describe("PATCH profile through AppModule with persistence/resolution doubles", () => {
  let app: NestExpressApplication;
  let transaction: Mock<(isolation: string, work: Work) => Promise<unknown>>;
  let profiles: Mock<(options: FindOneOptions<Profile>) => Promise<Profile | null>>;
  let insert: Mock<(entity: unknown, row: unknown) => Promise<unknown>>;
  let update: Mock<(entity: unknown, criteria: unknown, row: unknown) => Promise<UpdateResult>>;
  let resolveSession: Mock<AuthService["resolveSession"]>;
  beforeEach(async () => {
    profiles = vi.fn<(options: FindOneOptions<Profile>) => Promise<Profile | null>>().mockResolvedValue(null);
    insert = vi.fn<(entity: unknown, row: unknown) => Promise<unknown>>().mockResolvedValue({});
    update = vi
      .fn<(entity: unknown, criteria: unknown, row: unknown) => Promise<UpdateResult>>()
      .mockResolvedValue({ affected: 1, raw: [], generatedMaps: [] });
    resolveSession = vi.fn<AuthService["resolveSession"]>().mockImplementation(async () => resolved());
    const manager: EntityManager = {
      getRepository: (entity: unknown) => ({
        findOne:
          entity === Profile
            ? profiles
            : async () =>
                entity === User
                  ? Object.assign(new User(), { id: "user", status: UserStatus.PENDING_VERIFICATION, deletedAt: null })
                  : Object.assign(new Session(), {
                      revokedAt: null,
                      createdAt: new Date(now.getTime() - 60_000),
                      idleExpiresAt: new Date(now.getTime() + 60_000),
                      absoluteExpiresAt: new Date(now.getTime() + 3_600_000),
                    }),
      }),
      query: async () => [{ now }],
      insert,
      update,
    } as unknown as EntityManager;
    transaction = vi
      .fn<(isolation: string, work: Work) => Promise<unknown>>()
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
  function patch(body: unknown): request.Test {
    return request(app.getHttpServer())
      .patch("/profile")
      .set("Cookie", cookie)
      .send(body as object);
  }
  it("creates a canonical profile without implicit clears, session loss or private response fields", async () => {
    const response: request.Response = await patch({ expectedRevision: 0, firstName: "  Án 😀  " })
      .expect(200)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({
      code: 1001,
      message: "Profile updated.",
      data: {
        profile: {
          firstName: "Án 😀",
          lastName: null,
          bio: null,
          revision: 1,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
      },
    });
    expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
    expect(insert).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
  });
  it("distinguishes omitted fields from null and documents no-op success", async () => {
    profiles.mockResolvedValue(
      Object.assign(new Profile(), {
        userId: "user",
        firstName: "First",
        lastName: "Last",
        bio: "Bio",
        revision: 3,
        createdAt: now,
        updatedAt: now,
      }),
    );
    const response: request.Response = await patch({ expectedRevision: 3, firstName: null }).expect(200);
    expect(response.body.data.profile).toMatchObject({ firstName: null, lastName: "Last", bio: "Bio", revision: 4 });
    const noOp: request.Response = await patch({ expectedRevision: 3, firstName: " First " }).expect(200);
    expect(noOp.body.data.profile.revision).toBe(3);
    expect(update).toHaveBeenCalledTimes(1);
  });
  it.each([
    { body: {} },
    { body: { expectedRevision: 0 } },
    { body: { firstName: "An" } },
    { body: { expectedRevision: "0", firstName: "An" } },
    { body: { expectedRevision: null, firstName: "An" } },
    { body: { expectedRevision: -1, firstName: "An" } },
    { body: { expectedRevision: 0.1, firstName: "An" } },
    { body: { expectedRevision: 0, firstName: 123 } },
    { body: { expectedRevision: 0, bio: [] } },
    { body: { expectedRevision: 0, firstName: "A".repeat(101) } },
    { body: { expectedRevision: 0, bio: "😀".repeat(501) } },
    { body: { expectedRevision: 0, firstName: "\nAn" } },
    { body: { expectedRevision: 0, bio: "bad\u0000" } },
    { body: { expectedRevision: 0, firstName: "bad\ud800" } },
    { body: { expectedRevision: 0, firstName: "An", userId: "forged" } },
    { body: { expectedRevision: 0, firstName: "An", gender: "Male" } },
    { body: { expectedRevision: 0, firstName: "An", phoneNumber: "123" } },
  ])("rejects strict DTO violations without persistence work %#", async ({ body }) => {
    const response: request.Response = await patch(body).expect(400).expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: 2001, message: "Invalid profile input.", data: null });
    expect(transaction).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });
  it.each(["null", "[]", '{"expectedRevision":0,"firstName":"An","constructor":"reserved"}'])(
    "rejects scalar/reserved raw JSON %#",
    async (body) => {
      await request(app.getHttpServer()).patch("/profile").set("Cookie", cookie).type("json").send(body).expect(400);
      expect(transaction).not.toHaveBeenCalled();
    },
  );
  it("returns safe revision conflict for stale saves without clearing valid authentication", async () => {
    const response: request.Response = await patch({ expectedRevision: 1, firstName: "New" })
      .expect(409)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({ code: 2009, message: "Profile changed. Reload it and try again.", data: null });
    expect(response.headers["set-cookie"].at(-1)).not.toContain("Max-Age=0");
    expect(insert).not.toHaveBeenCalled();
  });
  it.each([undefined, "tenantflow_session_dev=bad"])("requires authentication %#", async (header) => {
    const pending: request.Test = request(app.getHttpServer())
      .patch("/profile")
      .send({ expectedRevision: 0, firstName: "An" });
    if (header !== undefined) {
      pending.set("Cookie", header);
    }
    const response: request.Response = await pending.expect(401);
    expect(response.body.code).toBe(2003);
    expect(response.headers["set-cookie"].at(-1)).toContain("Max-Age=0");
    expect(insert).not.toHaveBeenCalled();
  });
  it.each([
    { error: new UnauthorizedException(), status: 401, code: 2003 },
    { error: new PersistenceUnavailableError(), status: 503, code: 3002 },
    { error: new Error("private SQL detail"), status: 500, code: 3001 },
  ])("maps post-guard $status safely and clears only stale authentication", async ({ error, status, code }) => {
    transaction.mockRejectedValueOnce(error);
    const response: request.Response = await patch({ expectedRevision: 0, firstName: "An" })
      .expect(status)
      .expect("Cache-Control", "no-store");
    expect(response.body).toMatchObject({ code, data: null });
    expect(response.text).not.toContain("private SQL");
    expect((response.headers["set-cookie"].at(-1) ?? "").includes("Max-Age=0")).toBe(status === 401);
  });
  it("supports trusted credentialed PATCH preflight", async () => {
    const response: request.Response = await request(app.getHttpServer())
      .options("/profile")
      .set("Origin", "http://localhost:3000")
      .set("Access-Control-Request-Method", "PATCH")
      .set("Access-Control-Request-Headers", "content-type")
      .expect(204)
      .expect("Access-Control-Allow-Credentials", "true");
    expect(response.headers["access-control-allow-methods"].split(",")).toContain("PATCH");
    expect(response.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    expect(transaction).not.toHaveBeenCalled();
  });
  it("rejects CSRF, unsupported media/encoding and oversize writes before auth/persistence", async () => {
    await request(app.getHttpServer())
      .patch("/profile")
      .set("Cookie", cookie)
      .set("Origin", "https://foreign.example")
      .set("Sec-Fetch-Site", "cross-site")
      .send({ expectedRevision: 0, firstName: "An" })
      .expect(403)
      .expect("Cache-Control", "no-store");
    await request(app.getHttpServer()).patch("/profile").set("Cookie", cookie).type("text").send("private").expect(415);
    await patch({ expectedRevision: 0, firstName: "An" }).set("Content-Encoding", "gzip").expect(415);
    await patch({ expectedRevision: 0, firstName: "x".repeat(20_000) }).expect(413);
    expect(resolveSession).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });
  it("counts DTO-invalid updates in the write quota, independently of GET, with readable matching cooldown", async () => {
    for (let attempt: number = 0; attempt < 10; attempt += 1) {
      await patch({ expectedRevision: "0", firstName: "An" }).expect(400);
    }
    const response: request.Response = await patch({ expectedRevision: 0, firstName: "An" })
      .set("Origin", "http://localhost:3000")
      .expect(429);
    expect(response.body).toMatchObject({ code: 2008, message: "Too many profile updates." });
    expect(response.body.meta.retryAfterSeconds).toBe(Number(response.headers["retry-after"]));
    expect(response.headers["access-control-expose-headers"]).toContain("Retry-After");
    await request(app.getHttpServer()).get("/profile").set("Cookie", cookie).expect(200);
  });
  it("still treats HEAD profile authorization like GET", async () => {
    await request(app.getHttpServer()).head("/profile").expect(401);
  });
  it("documents the strict partial DTO, nested result and 409 conflict", async () => {
    const response: request.Response = await request(app.getHttpServer()).get("/docs-json").expect(200);
    const document: request.Response["body"] = response.body;
    const schema: request.Response["body"] = document.components.schemas.UpdateProfileDto;
    expect(schema.required).toEqual(["expectedRevision"]);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.minProperties).toBe(2);
    expect(schema.properties.expectedRevision).toMatchObject({ type: "integer", minimum: 0, maximum: 2147483647 });
    expect(schema.properties.firstName.nullable).toBe(true);
    const operation: request.Response["body"] = document.paths["/profile"].patch;
    expect(operation.security).toEqual([{ session: [] }]);
    expect(operation.requestBody.required).toBe(true);
    expect(operation.requestBody.content["application/json"].schema.$ref).toBe("#/components/schemas/UpdateProfileDto");
    expect(Object.keys(operation.responses).sort()).toEqual([
      "200",
      "400",
      "401",
      "403",
      "409",
      "413",
      "415",
      "429",
      "500",
      "503",
    ]);
    expect(operation.responses[409].content["application/json"].example).toEqual({
      code: 2009,
      message: "Profile changed. Reload it and try again.",
      data: null,
    });
    expect(operation.responses[200].content["application/json"].schema.$ref).toBe(
      "#/components/schemas/UpdateProfileResponse",
    );
    expect(document.components.schemas.UpdateProfileResponse.properties.message.example).toBe("Profile updated.");
  });
});
