import { Environment } from "@enums/environment.enum.ts";
import { CookieSerializeOptions, Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { HttpAdapterHost } from "@nestjs/core";
import { performance } from "node:perf_hooks";
import type { IssuedSession } from "./session.service.js";

const COOKIE_CREDENTIAL_REGEX = /^[A-Za-z0-9_-]{43}$/;

@Injectable()
export class SessionCookieService {
  constructor(
    @Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  /** Returns the production __Host- cookie name or the local development cookie name. */
  private getCookieName(): string {
    return this.config.getOrThrow<Environment>("NODE_ENV") === Environment.PRODUCTION
      ? "__Host-tenantflow_session"
      : "tenantflow_session_dev";
  }

  /** Returns the shared host-only issuance/clearing scope, with Secure enabled in production. */
  private getCookieOptions(): CookieSerializeOptions {
    return {
      httpOnly: true,
      secure: this.config.getOrThrow<Environment>("NODE_ENV") === Environment.PRODUCTION ? true : false,
      sameSite: "lax",
      path: "/",
    };
  }

  /**
   * Expires the browser cookie using its issuance name and scope; does not revoke the database session.
   */
  clear(response: unknown): void {
    this.adapterHost.httpAdapter.clearCookie(response, this.getCookieName(), this.getCookieOptions());
  }

  /**
   * Read the cookie attached in the request header. Get either cookie credential in base64url string or undefined.
   */
  read(header: string | undefined): string | undefined {
    if (header === undefined) {
      return undefined;
    }
    const prefix: string = `${this.getCookieName()}=`;

    const matches: string[] = header
      .split(";")
      .map((part) => part.trim())
      .filter((part) => part.startsWith(prefix));
    if (matches.length !== 1) {
      return undefined;
    }

    const credential: string = matches[0].slice(prefix.length);
    if (COOKIE_CREDENTIAL_REGEX.test(credential) === false) {
      return undefined;
    }

    const bytes: Buffer = Buffer.from(credential, "base64url");
    if (bytes.length !== 32 || bytes.toString("base64url") !== credential) {
      return undefined;
    }
    return credential;
  }

  /**
   * Set the value to cookie with given response and configuration varied by environment.
   */
  write(response: unknown, session: IssuedSession): void {
    // Native Nest adapter Max-Age is in seconds. Subtract query/insert/commit time and timestamp truncation.
    const elapsedMs: number = Math.max(0, performance.now() - session.clockSampleStartedAt);

    const maxAge: number = Math.floor((session.expiresInMs - elapsedMs - 1) / 1000);
    if (maxAge <= 0) {
      throw new ServiceUnavailableException();
    }

    this.adapterHost.httpAdapter.setCookie(response, this.getCookieName(), session.credential, {
      ...this.getCookieOptions(),
      maxAge,
    });
  }
}
