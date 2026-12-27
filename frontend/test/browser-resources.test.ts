// @vitest-environment node
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  parseBrowserSelection,
  readMappedPort,
  removeOwnedDatabase,
  startNode,
  stopNodes,
  verifyOwnedDatabase,
} from "../scripts/browser-resources.mjs";

describe("Browser acceptance resource ownership", () => {
  const nonce: string = "11111111-2222-4333-8444-555555555555";
  const container: string = "tenantflow-browser-" + nonce;
  it("selects a spec, tag pattern or offline inventory without target overrides", () => {
    expect(parseBrowserSelection(["organizations/access.spec.ts", "--grep", "sign-in", "--list"])).toEqual({
      args: ["organizations/access.spec.ts", "--grep", "sign-in", "--list"],
      listOnly: true,
    });
    expect(parseBrowserSelection([])).toEqual({ args: [], listOnly: false });
  });
  it.each(
    [
      ["--config", "other.ts"],
      ["--workers", "8"],
      ["--grep"],
      ["--grep", "["],
      ["../other.spec.ts"],
      ["--output", "C:/other"],
    ].map((args: string[]) => ({ args })),
  )("rejects unsupported selection %#", ({ args }) => {
    expect(() => parseBrowserSelection(args)).toThrow();
  });
  it("verifies label and mapped port before allowing worker fixture SQL", () => {
    const docker: ReturnType<typeof vi.fn> = vi
      .fn()
      .mockReturnValueOnce({ stdout: nonce })
      .mockReturnValueOnce({ stdout: "127.0.0.1:49152" });
    verifyOwnedDatabase(docker, { runId: nonce, database: { container, port: 49152, password: "synthetic" } });
    expect(docker.mock.calls.map(([args]) => args[0])).toEqual(["inspect", "port"]);
  });
  it.each(["label", "mapping"])("refuses fixture SQL on a mismatched %s", (mode) => {
    const docker: ReturnType<typeof vi.fn> = vi
      .fn()
      .mockReturnValueOnce({ stdout: mode === "label" ? "foreign" : nonce })
      .mockReturnValueOnce({ stdout: "127.0.0.1:49153" });
    expect(() =>
      verifyOwnedDatabase(docker, { runId: nonce, database: { container, port: 49152, password: "synthetic" } }),
    ).toThrow();
  });
  it("rejects malformed fixture runtime before consulting Docker", () => {
    const docker: ReturnType<typeof vi.fn> = vi.fn();
    expect(() =>
      verifyOwnedDatabase(docker, {
        runId: nonce,
        database: { container: "tenantflow-postgres", port: 5432, password: "synthetic" },
      }),
    ).toThrow();
    expect(docker).not.toHaveBeenCalled();
  });
  it("accepts the single loopback ephemeral mapping", () => {
    expect(readMappedPort("127.0.0.1:49152\n")).toBe(49152);
  });
  it.each([
    "0.0.0.0:5432",
    "[::]:5432",
    "localhost:5432",
    "127.0.0.1:0",
    "127.0.0.1:65536",
    "127.0.0.1:12\n127.0.0.1:13",
  ])("rejects unsafe mapping %s", (mapping) => {
    expect(() => readMappedPort(mapping)).toThrow();
  });
  it("checks identity before stopping/removing the owned container", () => {
    const docker: ReturnType<typeof vi.fn> = vi.fn().mockReturnValue({ stdout: nonce });
    removeOwnedDatabase(docker, container, nonce);
    expect(docker.mock.calls.map(([args]) => args[0])).toEqual(["inspect", "stop", "rm"]);
    expect(docker.mock.calls[2][0]).toEqual(["rm", "--volumes", container]);
  });
  it("refuses cleanup when the ownership label differs", () => {
    const docker: ReturnType<typeof vi.fn> = vi.fn().mockReturnValue({ stdout: "someone-else" });
    expect(() => removeOwnedDatabase(docker, container, nonce)).toThrow(/ownership/);
    expect(docker).toHaveBeenCalledTimes(1);
  });
  it("refuses arbitrary names before invoking Docker", () => {
    const docker: ReturnType<typeof vi.fn> = vi.fn();
    expect(() => removeOwnedDatabase(docker, "tenantflow-postgres", nonce)).toThrow();
    expect(docker).not.toHaveBeenCalled();
  });
  it("stops if ownership inspection fails without deleting anything", () => {
    const docker: ReturnType<typeof vi.fn> = vi.fn(() => {
      throw new Error("Docker unavailable");
    });
    expect(() => removeOwnedDatabase(docker, container, nonce)).toThrow();
    expect(docker).toHaveBeenCalledTimes(1);
  });
  it("observes error and close before reporting partial startup failure", async () => {
    const child: EventEmitter = new EventEmitter();
    const failure: Error = new Error("spawn failed");
    const handle: ReturnType<typeof startNode> = startNode([], {}, vi.fn().mockReturnValue(child));
    child.emit("error", failure);
    expect(handle.done).toBe(false);
    child.emit("close", -1);
    expect(await handle.closed).toEqual({ code: -1, error: failure });
    expect(handle.done).toBe(true);
  });
  it("waits for owned child close after termination", async () => {
    const child: EventEmitter & { kill: ReturnType<typeof vi.fn> } = Object.assign(new EventEmitter(), {
      kill: vi.fn(() => {
        queueMicrotask(() => child.emit("close", 0));
        return true;
      }),
    });
    const handle: ReturnType<typeof startNode> = startNode([], {}, vi.fn().mockReturnValue(child));
    await stopNodes([handle], 100);
    expect(child.kill).toHaveBeenCalledExactlyOnceWith("SIGTERM");
    expect(handle.done).toBe(true);
    await stopNodes([handle], 100);
    expect(child.kill).toHaveBeenCalledTimes(1);
  });
  it("escalates only a tracked unresponsive child and awaits its closure", async () => {
    const child: EventEmitter & { kill: ReturnType<typeof vi.fn> } = Object.assign(new EventEmitter(), {
      kill: vi.fn((signal: string) => {
        if (signal === "SIGKILL") {
          queueMicrotask(() => child.emit("close", -1));
        }
        return true;
      }),
    });
    const handle: ReturnType<typeof startNode> = startNode([], {}, vi.fn().mockReturnValue(child));
    await stopNodes([handle], 1);
    expect(child.kill.mock.calls).toEqual([["SIGTERM"], ["SIGKILL"]]);
    expect(handle.done).toBe(true);
  });
});
