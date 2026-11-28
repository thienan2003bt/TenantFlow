import { ConfigService } from "@nestjs/config";
import { HttpAdapterHost } from "@nestjs/core";
import { performance } from "node:perf_hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionCookieService } from "./session-cookie.service.js";
import type { IssuedSession } from "./session.service.js";

describe("SessionCookieService", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(["test", "development", "production"])(
    "sets the agreed %s cookie scope and remaining seconds",
    (environment) => {
      vi.spyOn(performance, "now").mockReturnValue(4750);
      const setCookie: ReturnType<typeof vi.fn> = vi.fn();
      const host: HttpAdapterHost = { httpAdapter: { setCookie } } as unknown as HttpAdapterHost;
      const config: ConfigService = new ConfigService({ NODE_ENV: environment });
      const service: SessionCookieService = new SessionCookieService(host, config);
      const session: IssuedSession = {
        credential: "private-secret",
        expiresInMs: 1_800_000,
        clockSampleStartedAt: 1000,
      };
      const response: object = {};
      service.write(response, session);
      expect(setCookie).toHaveBeenCalledExactlyOnceWith(
        response,
        environment === "production" ? "__Host-tenantflow_session" : "tenantflow_session_dev",
        "private-secret",
        {
          httpOnly: true,
          secure: environment === "production",
          sameSite: "lax",
          path: "/",
          maxAge: 1796,
        },
      );
    },
  );

  it("fails without writing a cookie if commit consumed the remaining lifetime", () => {
    vi.spyOn(performance, "now").mockReturnValue(1_801_000);
    const setCookie: ReturnType<typeof vi.fn> = vi.fn();
    const host: HttpAdapterHost = { httpAdapter: { setCookie } } as unknown as HttpAdapterHost;
    const service: SessionCookieService = new SessionCookieService(host, new ConfigService({ NODE_ENV: "test" }));
    expect(() =>
      service.write({}, { credential: "private-secret", expiresInMs: 1_800_000, clockSampleStartedAt: 1000 }),
    ).toThrow();
    expect(setCookie).not.toHaveBeenCalled();
  });
});
