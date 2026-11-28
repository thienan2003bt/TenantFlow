import { Environment } from "@enums/environment.enum.ts";
import { Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { HttpAdapterHost } from "@nestjs/core";
import { performance } from "node:perf_hooks";
import type { IssuedSession } from "./session.service.js";

@Injectable()
export class SessionCookieService {
  constructor(
    @Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  write(response: unknown, session: IssuedSession): void {
    // Native Nest adapter Max-Age is seconds. Subtract query/insert/commit time and timestamp truncation.
    const elapsedMs: number = Math.max(0, performance.now() - session.clockSampleStartedAt);
    const maxAge: number = Math.floor((session.expiresInMs - elapsedMs - 1) / 1000);
    if (maxAge <= 0) {
      throw new ServiceUnavailableException();
    }
    const secure: boolean = this.config.getOrThrow<Environment>("NODE_ENV") === Environment.PRODUCTION;
    const name: string = secure ? "__Host-tenantflow_session" : "tenantflow_session_dev";
    this.adapterHost.httpAdapter.setCookie(response, name, session.credential, {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge,
    });
  }
}
