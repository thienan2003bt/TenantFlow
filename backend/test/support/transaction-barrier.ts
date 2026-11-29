/** Pauses an operation inside its transaction until the test releases it. */
export class TransactionBarrier {
  private announce!: () => void;
  private resume!: () => void;
  private readonly entered: Promise<void>;
  private readonly continuation: Promise<void>;

  constructor() {
    this.entered = new Promise<void>((resolve) => {
      this.announce = resolve;
    });
    this.continuation = new Promise<void>((resolve) => {
      this.resume = resolve;
    });
  }

  async pause(): Promise<void> {
    this.announce();
    await this.continuation;
  }

  async waitForEntry(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.entered,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error("Transaction barrier was not reached.")), 5000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  release(): void {
    this.resume();
  }
}
