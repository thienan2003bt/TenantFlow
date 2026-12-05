import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { waitForAcceptanceShutdown } from "./browser-acceptance.mjs";

function fixture() {
  const input = new PassThrough();
  const signals = new EventEmitter();
  const children = [new EventEmitter(), new EventEmitter()];
  for (const child of children) {
    child.killed = false;
    child.kills = [];
    child.kill = (signal) => {
      child.killed = true;
      child.kills.push(signal);
      return true;
    };
  }
  const outcome = Promise.allSettled([waitForAcceptanceShutdown(children, input, signals)]);
  return { input, signals, children, outcome, close: () => children.forEach((child) => child.emit("close", 0)) };
}

test("EOF stops both owned children and waits for both close events", async () => {
  const run = fixture();
  run.input.end();
  await setImmediate();
  assert.deepEqual(
    run.children.map((child) => child.kills),
    [["SIGTERM"], ["SIGTERM"]],
  );
  let settled = false;
  const result = run.outcome.then(() => {
    settled = true;
  });
  run.children[0].emit("close", 0);
  await setImmediate();
  assert.equal(settled, false);
  run.children[1].emit("close", 0);
  await result;
  assert.equal((await run.outcome)[0].status, "fulfilled");
});

test("stop command terminates only supplied processes and removes signal listeners", async () => {
  const run = fixture();
  run.input.write("stop\n");
  assert.equal(
    run.children.every((child) => child.killed),
    true,
  );
  run.close();
  assert.equal((await run.outcome)[0].status, "fulfilled");
  assert.equal(run.signals.listenerCount("SIGINT") + run.signals.listenerCount("SIGTERM"), 0);
  run.input.destroy();
});

test("signal shutdown stops both owned children", async () => {
  const run = fixture();
  run.signals.emit("SIGTERM");
  assert.equal(
    run.children.every((child) => child.killed),
    true,
  );
  run.close();
  assert.equal((await run.outcome)[0].status, "fulfilled");
  run.input.destroy();
});

test("unexpected child exit stops its peer before reporting failure", async () => {
  const run = fixture();
  run.children[0].emit("close", 1);
  assert.deepEqual(run.children[1].kills, ["SIGTERM"]);
  run.children[1].emit("close", 0);
  const [result] = await run.outcome;
  assert.equal(result.status, "rejected");
  assert.match(result.reason.message, /exited unexpectedly/);
  run.input.destroy();
});

test("spawn failure stops peers and waits for child close before returning", async () => {
  const run = fixture();
  run.children[0].emit("error", new Error("synthetic spawn failure"));
  assert.equal(run.children[1].killed, true);
  run.close();
  const [result] = await run.outcome;
  assert.equal(result.status, "rejected");
  assert.match(result.reason.message, /could not start or stop/);
  run.input.destroy();
});

test("EOF terminates and closes actual Node child processes", { timeout: 10_000 }, async (context) => {
  const input = new PassThrough();
  const signals = new EventEmitter();
  const children = Array.from({ length: 2 }, () =>
    spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true }),
  );
  context.after(() => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
    }
  });
  const outcome = waitForAcceptanceShutdown(children, input, signals);
  input.end();
  await outcome;
  assert.equal(
    children.every((child) => child.exitCode !== null || child.signalCode !== null),
    true,
  );
});
