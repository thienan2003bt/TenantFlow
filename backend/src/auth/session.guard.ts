import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import type { Request } from "express";
import { AuthService } from "./auth.service.js";
import { SessionCookieService } from "./session-cookie.service.js";
import { AuthenticatedCaller, ResolvedSession } from "./session.service.js";

export interface SessionRequest extends Request {
  caller?: AuthenticatedCaller;
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(SessionCookieService) private readonly sessionCookieService: SessionCookieService,
  ) {}

  /**
   * Authenticates the session cookie, refreshes it after resolution commits and attaches the caller.
   * Clears invalid credentials; operational failures propagate without clearing the cookie.
   */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request: SessionRequest = context.switchToHttp().getRequest<SessionRequest>();
    const response: unknown = context.switchToHttp().getResponse<unknown>();

    const credential: string | undefined = this.sessionCookieService.read(request.headers.cookie);
    if (credential === undefined) {
      this.sessionCookieService.clear(response);
      throw new UnauthorizedException();
    }

    const resolved: ResolvedSession | null = await this.authService.resolveSession(credential);
    if (resolved === null) {
      this.sessionCookieService.clear(response);
      throw new UnauthorizedException();
    }

    this.sessionCookieService.write(response, resolved.cookie);
    request.caller = resolved.caller;
    return true;
  }
}
