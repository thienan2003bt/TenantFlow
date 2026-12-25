import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { Session } from "../../src/auth/entities/session.entity.js";
import { User } from "../../src/auth/entities/user.entity.js";
import { ApiCode } from "../../src/http/api-response.js";
import { input, useAuthDatabase, type AuthDatabase } from "./support/auth-database.js";

describe("Integrated registration and session HTTP lifecycle with PostgreSQL", () => {
  const database: AuthDatabase = useAuthDatabase();

  it("registers a pending caller, issues independent sessions and durably signs out only the current session", async () => {
    const app: NestExpressApplication = await database.createHttpApp();
    try {
      const registration: request.Response = await request(app.getHttpServer())
        .post("/auth/register")
        .set("Sec-Fetch-Site", "same-origin")
        .send(input)
        .expect(202);
      expect(registration.headers["set-cookie"]).toBeUndefined();
      expect(registration.headers["cache-control"]).toBe("no-store");
      const first: request.Response = await request(app.getHttpServer())
        .post("/auth/login")
        .set("Sec-Fetch-Site", "same-origin")
        .send(input)
        .expect(200);
      const cookie: string = first.headers["set-cookie"][0].split(";")[0];
      expect(first.body).toEqual({
        code: ApiCode.OK,
        message: "OK",
        data: {
          user: {
            id: expect.any(String),
            email: input.email,
            status: "pending_verification",
            emailVerified: false,
          },
        },
      });
      expect(first.headers["set-cookie"][0]).toContain("HttpOnly");
      const second: request.Response = await request(app.getHttpServer())
        .post("/auth/login")
        .set("Sec-Fetch-Site", "same-origin")
        .send(input)
        .expect(200);
      const secondCookie: string = second.headers["set-cookie"][0].split(";")[0];
      expect(secondCookie).not.toBe(cookie);
      const caller: request.Response = await request(app.getHttpServer())
        .get("/auth/me")
        .set("Cookie", cookie)
        .expect(200)
        .expect("Cache-Control", "no-store");
      expect(caller.body).toEqual(first.body);
      const logout: request.Response = await request(app.getHttpServer())
        .post("/auth/logout")
        .set("Cookie", cookie)
        .set("Sec-Fetch-Site", "same-origin")
        .expect(204);
      expect(logout.text).toBe("");
      expect(logout.headers["cache-control"]).toBe("no-store");
      expect(logout.headers["set-cookie"][0]).toContain("Max-Age=0");
      await request(app.getHttpServer()).get("/auth/me").set("Cookie", cookie).expect(401);
      await request(app.getHttpServer()).get("/auth/me").set("Cookie", secondCookie).expect(200);
      await request(app.getHttpServer())
        .post("/auth/logout")
        .set("Cookie", cookie)
        .set("Sec-Fetch-Site", "same-origin")
        .send({})
        .expect(204);
      const sessions: Session[] = await database.dataSource.getRepository(Session).find();
      expect(sessions).toHaveLength(2);
      expect(sessions.filter((session) => session.revokedAt !== null)).toHaveLength(1);
      expect(sessions.every((session) => session.credentialDigest === undefined)).toBe(true);
      expect(await database.dataSource.getRepository(User).count()).toBe(1);
    } finally {
      await app.close();
    }
  });
});
