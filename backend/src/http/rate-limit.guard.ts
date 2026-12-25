import { Inject, Injectable, SetMetadata, type CanActivate, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { RateLimitError } from "../errors/rate-limit.error.js";

export interface RateLimitOptions {
  readonly key: string;
  readonly limit: number;
  readonly windowMs: number;
}
interface AttemptWindow {
  count: number;
  expiresAt: number;
}
const RATE_LIMIT_POLICY: symbol = Symbol("rate-limit-policy");

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly attempts: Map<string, AttemptWindow> = new Map<string, AttemptWindow>();
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const policy: RateLimitOptions | undefined = this.reflector.getAllAndOverride<RateLimitOptions>(RATE_LIMIT_POLICY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!policy) {
      return true;
    }
    const request: Request = context.switchToHttp().getRequest<Request>();
    const now: number = Date.now();
    for (const [key, window] of this.attempts) {
      if (window.expiresAt <= now) {
        this.attempts.delete(key);
      }
    }
    const key: string = policy.key + ":" + (request.socket.remoteAddress ?? "unknown");
    const window: AttemptWindow = this.attempts.get(key) ?? { count: 0, expiresAt: now + policy.windowMs };
    if (window.count >= policy.limit) {
      throw new RateLimitError(Math.max(1, Math.ceil((window.expiresAt - now) / 1000)));
    }
    window.count += 1;
    this.attempts.set(key, window);
    return true;
  }
}

/** Attach policy metadata; bind RateLimitGuard once at the controller boundary. */
export function RateLimit(options: RateLimitOptions): MethodDecorator & ClassDecorator {
  if (
    !options.key.trim() ||
    !Number.isSafeInteger(options.limit) ||
    options.limit < 1 ||
    !Number.isSafeInteger(options.windowMs) ||
    options.windowMs < 1
  ) {
    throw new Error("Rate limit requires a nonempty key and positive integer limit/windowMs.");
  }
  const policy: Readonly<RateLimitOptions> = Object.freeze({ ...options });
  return SetMetadata(RATE_LIMIT_POLICY, policy);
}
