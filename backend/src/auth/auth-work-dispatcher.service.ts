import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";

type AuthWork = () => Promise<void>;

const MAX_CONCURRENT_WORK: number = 2;
const MAXIMUM_WAITING_LENGTH: number = 20;
const SHUTDOWN_DRAIN_TIME_MS: number = 30_000;

@Injectable()
export class AuthWorkDispatcherService implements OnModuleDestroy {
  private readonly logger: Logger = new Logger(AuthWorkDispatcherService.name);
  private readonly waiting: AuthWork[] = [];
  private readonly idleWaiters: Set<() => void> = new Set();

  private active: number = 0;
  private accepting: boolean = true;
  private stopped: boolean = false;

  /** Admits bounded background work without invoking it synchronously. */
  enqueue(work: AuthWork): boolean {
    if (this.accepting === false) {
      return false;
    }
    if (this.active < MAX_CONCURRENT_WORK) {
      this.start(work);
      return true;
    }
    if (this.waiting.length >= MAXIMUM_WAITING_LENGTH) {
      return false;
    }

    this.waiting.push(work);
    return true;
  }

  /** Resolves when all admitted work has finished. */
  async waitForIdle(): Promise<void> {
    if (this.active === 0 && this.waiting.length === 0) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.idleWaiters.add(resolve);
    });
  }

  private start(work: AuthWork): void {
    this.active += 1;
    setImmediate(() => {
      void this.run(work);
    });
  }

  private async run(work: AuthWork): Promise<void> {
    try {
      if (this.stopped === false) {
        await work();
      }
    } catch {
      this.logger.warn("Background authentication work could not complete.");
    } finally {
      this.active -= 1;
      if (this.stopped === false) {
        const next: AuthWork | undefined = this.waiting.shift();
        if (next !== undefined) {
          this.start(next);
        }
      }

      if (this.active === 0 && this.waiting.length === 0) {
        for (const resolve of this.idleWaiters) {
          resolve();
        }
        this.idleWaiters.clear();
      }
    }
  }

  /** Stops admission and allows a bounded period for accepted work to finish. */
  async onModuleDestroy(): Promise<void> {
    this.accepting = false;

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.waitForIdle(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, SHUTDOWN_DRAIN_TIME_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      this.stopped = true;

      if (this.active > 0 || this.waiting.length > 0) {
        this.logger.warn("Background authentication shutdown deadline reached.");
      }

      this.waiting.length = 0;
    }
  }
}
