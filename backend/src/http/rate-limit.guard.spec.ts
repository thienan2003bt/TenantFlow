import type { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RateLimitError } from "../errors/rate-limit.error.js";
import { RateLimit, RateLimitGuard, type RateLimitOptions } from "./rate-limit.guard.js";

const registration: RateLimitOptions = { key: "register", limit: 5, windowMs: 3_600_000 };

function contextFor(remoteAddress: string | undefined, policy?: RateLimitOptions): ExecutionContext {
  class TestController {
    handle(): void {}
  }
  if (policy) {
    RateLimit(policy)(TestController);
  }
  return {
    getHandler: () => TestController.prototype.handle,
    getClass: () => TestController,
    switchToHttp: () => ({ getRequest: () => ({ socket: { remoteAddress } }) }),
  } as unknown as ExecutionContext;
}

describe("RateLimitGuard configured admission", () => {
  afterEach(() => vi.useRealTimers());

  it("isolates clients by direct socket address", () => {
    const guard: RateLimitGuard = new RateLimitGuard(new Reflector());
    const first: ExecutionContext = contextFor("127.0.0.1", registration);
    const second: ExecutionContext = contextFor("127.0.0.2", registration);
    for (let attempt: number = 0; attempt < 5; attempt += 1) {
      expect(guard.canActivate(first)).toBe(true);
    }
    expect(() => guard.canActivate(first)).toThrow(RateLimitError);
    expect(guard.canActivate(second)).toBe(true);
  });

  it("shares a limited fallback bucket when the socket identity is unavailable", () => {
    const guard: RateLimitGuard = new RateLimitGuard(new Reflector());
    for (let attempt: number = 0; attempt < 5; attempt += 1) {
      expect(guard.canActivate(contextFor(undefined, registration))).toBe(true);
    }
    expect(() => guard.canActivate(contextFor(undefined, registration))).toThrow(RateLimitError);
  });

  it("uses independent limits and namespaces for routes on the same guard", () => {
    const guard: RateLimitGuard = new RateLimitGuard(new Reflector());
    const first: ExecutionContext = contextFor("127.0.0.1", { key: "first", limit: 1, windowMs: 60_000 });
    const second: ExecutionContext = contextFor("127.0.0.1", { key: "second", limit: 2, windowMs: 5_000 });
    expect(guard.canActivate(first)).toBe(true);
    expect(() => guard.canActivate(first)).toThrow(RateLimitError);
    expect(guard.canActivate(second)).toBe(true);
    expect(guard.canActivate(second)).toBe(true);
    expect(() => guard.canActivate(second)).toThrow(RateLimitError);
  });

  it("rounds Retry-After up and resets at exactly the configured deadline", () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const guard: RateLimitGuard = new RateLimitGuard(new Reflector());
    const context: ExecutionContext = contextFor("127.0.0.1", { key: "short", limit: 1, windowMs: 60_000 });
    guard.canActivate(context);
    vi.setSystemTime(59_999);
    expect(() => guard.canActivate(context)).toThrow(expect.objectContaining({ retryAfterSeconds: 1 }));
    vi.setSystemTime(60_000);
    expect(guard.canActivate(context)).toBe(true);
  });

  it("allows routes without a rate-limit policy", () => {
    const guard: RateLimitGuard = new RateLimitGuard(new Reflector());
    expect(guard.canActivate(contextFor(undefined))).toBe(true);
  });

  it("lets method policy override controller policy", () => {
    @RateLimit({ key: "class", limit: 5, windowMs: 60_000 })
    class TestController {
      @RateLimit({ key: "method", limit: 1, windowMs: 10_000 })
      handle(): void {}
    }
    const context: ExecutionContext = {
      getHandler: () => TestController.prototype.handle,
      getClass: () => TestController,
      switchToHttp: () => ({ getRequest: () => ({ socket: { remoteAddress: "127.0.0.1" } }) }),
    } as unknown as ExecutionContext;
    const guard: RateLimitGuard = new RateLimitGuard(new Reflector());
    expect(guard.canActivate(context)).toBe(true);
    expect(() => guard.canActivate(context)).toThrow(RateLimitError);
  });

  it.each([
    { key: " ", limit: 1, windowMs: 1 },
    { key: "invalid", limit: 0, windowMs: 1 },
    { key: "invalid", limit: 1.5, windowMs: 1 },
    { key: "invalid", limit: 1, windowMs: 0 },
  ])("rejects invalid configuration $key/$limit/$windowMs", (options) => {
    expect(() => RateLimit(options)).toThrow("Rate limit requires");
  });
});
