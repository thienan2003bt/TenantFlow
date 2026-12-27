import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

/** Allows test selection/discovery without changing the owned target, workers or retry policy. */
export function parseBrowserSelection(args) {
  const selected = [];
  let listOnly = false;
  for (let index = 0; index < args.length; index++) {
    const value = args[index].replaceAll("\\", "/");
    if (value === "--list") {
      listOnly = true;
      selected.push(value);
    } else if (value === "--grep") {
      const pattern = args[++index];
      if (!pattern || pattern.startsWith("--") || pattern.length > 200) {
        throw new Error("Provide a short --grep pattern.");
      }
      try {
        new RegExp(pattern);
      } catch {
        throw new Error("Invalid --grep pattern.");
      }
      selected.push(value, pattern);
    } else if (/^organizations\/[a-z-]+\.spec\.ts$/.test(value)) {
      selected.push(value);
    } else {
      throw new Error(
        "Use --list, --grep PATTERN or organizations/NAME.spec.ts; target/worker overrides are disabled.",
      );
    }
  }
  return { args: selected, listOnly };
}

/** Accepts only the ephemeral loopback mapping requested by the acceptance runner. */
export function readMappedPort(mapping) {
  const match = /^127\.0\.0\.1:([1-9]\d*)$/.exec(mapping.trim());
  const port = Number(match?.[1]);
  if (!Number.isInteger(port) || port > 65535) {
    throw new Error("Expected a single ephemeral loopback PostgreSQL port.");
  }
  return port;
}

/** Verifies the worker fixture connection still names this wrapper's loopback-only container. */
export function verifyOwnedDatabase(docker, runtime) {
  if (
    !runtime ||
    typeof runtime.runId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(runtime.runId) ||
    runtime.database?.container !== `tenantflow-browser-${runtime.runId}` ||
    !Number.isInteger(runtime.database?.port) ||
    typeof runtime.database?.password !== "string" ||
    runtime.database.password.length === 0
  ) {
    throw new Error("Invalid owned browser fixture configuration.");
  }
  const container = runtime.database.container;
  const identity = docker([
    "inspect",
    "--format",
    '{{ index .Config.Labels "io.tenantflow.browser-owner" }}',
    container,
  ]);
  if (identity.stdout.trim() !== runtime.runId) {
    throw new Error("Browser fixture database ownership does not match.");
  }
  if (readMappedPort(docker(["port", container, "5432/tcp"]).stdout) !== runtime.database.port) {
    throw new Error("Browser fixture database port does not match the owned container.");
  }
}

/** Checks ownership immediately before removing this run's disposable container. */
export function removeOwnedDatabase(docker, container, nonce) {
  if (!/^tenantflow-browser-[0-9a-f-]{36}$/.test(container) || container !== `tenantflow-browser-${nonce}`) {
    throw new Error("Invalid acceptance container identity; cleanup stopped.");
  }
  const identity = docker([
    "inspect",
    "--format",
    '{{ index .Config.Labels "io.tenantflow.browser-owner" }}',
    container,
  ]);
  if (identity.stdout.trim() !== nonce) {
    throw new Error(`Cannot verify ownership of ${container}; cleanup stopped.`);
  }
  docker(["stop", "--timeout", "10", container]);
  docker(["rm", "--volumes", container]);
}

/** Starts a direct Node child and observes its final close, including startup errors. */
export function startNode(args, options, spawnProcess = spawn) {
  const child = spawnProcess(process.execPath, args, { ...options, windowsHide: true });
  const handle = { child, done: false, closed: null };
  let failure;
  child.once("error", (error) => {
    failure = error;
  });
  handle.closed = new Promise((resolve) => {
    child.once("close", (code) => {
      handle.done = true;
      resolve({ code, error: failure });
    });
  });
  return handle;
}

/** Stops only tracked children and awaits closure before database disposal. */
export async function stopNodes(handles, graceMs = 5000) {
  const pending = handles.filter((handle) => !handle.done);
  for (const handle of pending) {
    handle.child.kill("SIGTERM");
  }
  await Promise.race([Promise.all(pending.map((handle) => handle.closed)), delay(graceMs, undefined, { ref: false })]);
  for (const handle of pending.filter((candidate) => !candidate.done)) {
    handle.child.kill("SIGKILL");
  }
  await Promise.race([Promise.all(pending.map((handle) => handle.closed)), delay(graceMs, undefined, { ref: false })]);
  if (pending.some((handle) => !handle.done)) {
    throw new Error("An owned acceptance child did not close; database disposal stopped.");
  }
}
