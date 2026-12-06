import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test, type TestingModule } from "@nestjs/testing";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from "vitest";
import { MailerModule } from "../mailer/mailer.module.js";
import { MailerService } from "../mailer/mailer.service.js";
import { AuthWorkDispatcherService } from "./auth-work-dispatcher.service.js";

describe("Bounded authentication background work", () => {
  let dispatcher: AuthWorkDispatcherService;
  let warn: MockInstance;

  beforeEach(() => {
    vi.useFakeTimers();
    dispatcher = new AuthWorkDispatcherService();
    warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("defers execution and resolves idle only after work finishes", async () => {
    const work: Mock<() => Promise<void>> = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    expect(dispatcher.enqueue(work)).toBe(true);
    expect(work).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    await dispatcher.waitForIdle();
    expect(work).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reserves two active slots, bounds waiting work at twenty and drains every accepted job", async () => {
    const releases: (() => void)[] = [];
    let active: number = 0;
    let maximum: number = 0;
    let completed: number = 0;
    const work: Mock<() => Promise<void>> = vi.fn<() => Promise<void>>().mockImplementation(async () => {
      active += 1;
      maximum = Math.max(active, maximum);
      await new Promise<void>((resolve) => {
        releases.push(resolve);
      });
      active -= 1;
      completed += 1;
    });
    for (let index: number = 0; index < 22; index += 1) {
      expect(dispatcher.enqueue(work)).toBe(true);
    }
    expect(dispatcher.enqueue(work)).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(work).toHaveBeenCalledTimes(2);
    for (let batch: number = 0; batch < 11; batch += 1) {
      for (const release of releases.splice(0)) {
        release();
      }
      await vi.advanceTimersByTimeAsync(1);
    }
    await dispatcher.waitForIdle();
    expect(maximum).toBe(2);
    expect(completed).toBe(22);
  });

  it("handles rejected jobs with static diagnostics and continues processing", async () => {
    const failure: Mock<() => Promise<void>> = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error("private token and recipient"));
    const next: Mock<() => Promise<void>> = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    dispatcher.enqueue(failure);
    dispatcher.enqueue(next);
    await vi.advanceTimersByTimeAsync(0);
    await dispatcher.waitForIdle();
    expect(next).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledExactlyOnceWith("Background authentication work could not complete.");
  });

  it("stops admission while draining accepted work on shutdown", async () => {
    let release!: () => void;
    const pending: Promise<void> = new Promise<void>((resolve) => {
      release = resolve;
    });
    const work: Mock<() => Promise<void>> = vi.fn<() => Promise<void>>().mockImplementation(async () => pending);
    dispatcher.enqueue(work);
    dispatcher.enqueue(work);
    dispatcher.enqueue(work);
    await vi.advanceTimersByTimeAsync(0);
    const closing: Promise<void> = dispatcher.onModuleDestroy();
    expect(dispatcher.enqueue(work)).toBe(false);
    release();
    await vi.advanceTimersByTimeAsync(1);
    await closing;
    expect(work).toHaveBeenCalledTimes(3);
    expect(warn).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("returns at the thirty-second deadline, discards waiting jobs and handles late rejection", async () => {
    let reject!: (reason: Error) => void;
    const pending: Promise<void> = new Promise<void>((_resolve, fail) => {
      reject = fail;
    });
    dispatcher.enqueue(async () => pending);
    dispatcher.enqueue(async () => pending);
    const queued: Mock<() => Promise<void>> = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    dispatcher.enqueue(queued);
    await vi.advanceTimersByTimeAsync(0);
    const closing: Promise<void> = dispatcher.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(30_000);
    await closing;
    expect(queued).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("Background authentication shutdown deadline reached.");
    reject(new Error("private shutdown failure"));
    await vi.advanceTimersByTimeAsync(0);
    await dispatcher.waitForIdle();
    expect(queued).not.toHaveBeenCalled();
    expect(dispatcher.enqueue(queued)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("drains module work before the real MailerModule closes its SMTP transport", async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [MailerModule],
      providers: [AuthWorkDispatcherService],
    })
      .overrideProvider(ConfigService)
      .useValue(new ConfigService({ NODE_ENV: "test" }))
      .compile();
    await module.init();
    const mailer: MailerService = module.get(MailerService);
    const actual: AuthWorkDispatcherService = module.get(AuthWorkDispatcherService);
    let release!: () => void;
    const pending: Promise<void> = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(mailer, "send").mockImplementation(async () => pending);
    const close: MockInstance = vi.spyOn(mailer, "onApplicationShutdown");
    actual.enqueue(() => mailer.send({ to: "fixture@example.com", subject: "notice", html: "notice", text: "notice" }));
    await vi.advanceTimersByTimeAsync(0);
    const closing: Promise<void> = module.close();
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(close).not.toHaveBeenCalled();
    } finally {
      release();
      await vi.advanceTimersByTimeAsync(1);
      await closing;
    }
    expect(close).toHaveBeenCalledOnce();
  });
});
