import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

/** Accepts only the ephemeral loopback mapping requested by the acceptance runner. */
export function readMappedPort(mapping) {
  const match = /^127\.0\.0\.1:([1-9]\d*)$/.exec(mapping.trim());
  const port = Number(match?.[1]);
  if (!Number.isInteger(port) || port > 65535) {
    throw new Error("Expected a single ephemeral loopback PostgreSQL port.");
  }
  return port;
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
