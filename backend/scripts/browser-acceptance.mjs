import { createInterface } from "node:readline";

/** Stops owned acceptance processes on EOF, command or signal and waits for all child resources to close. */
export async function waitForAcceptanceShutdown(children, input = process.stdin, signals = process) {
  const terminal = createInterface({ input });
  const closed = new Set();
  let stopping = false;
  let failure;
  let killTimer;

  function stop() {
    if (stopping) {
      return;
    }
    stopping = true;
    for (const child of children) {
      if (!closed.has(child) && !child.killed) {
        child.kill("SIGTERM");
      }
    }
    killTimer = setTimeout(() => {
      for (const child of children) {
        if (!closed.has(child)) {
          child.kill("SIGKILL");
        }
      }
    }, 10_000);
    killTimer.unref();
  }

  const completions = children.map(
    (child) =>
      new Promise((resolveClose) => {
        const onError = () => {
          failure ??= new Error("Acceptance server could not start or stop.");
          stop();
        };
        child.on("error", onError);
        child.once("close", () => {
          closed.add(child);
          child.off("error", onError);
          if (!stopping) {
            failure ??= new Error("Acceptance server exited unexpectedly.");
            stop();
          }
          resolveClose();
        });
      }),
  );
  const onInputError = () => {
    failure ??= new Error("Acceptance terminal input failed.");
    stop();
  };
  const onLine = (line) => {
    if (line.trim() === "stop") {
      stop();
    }
  };
  terminal.on("line", onLine);
  terminal.once("close", stop);
  terminal.once("error", onInputError);
  signals.once("SIGINT", stop);
  signals.once("SIGTERM", stop);
  if (input.readableEnded || input.destroyed) {
    stop();
  }
  try {
    await Promise.all(completions);
    if (failure !== undefined) {
      throw failure;
    }
  } finally {
    clearTimeout(killTimer);
    terminal.off("line", onLine);
    terminal.off("close", stop);
    terminal.off("error", onInputError);
    terminal.close();
    signals.off("SIGINT", stop);
    signals.off("SIGTERM", stop);
  }
}
