import { StrictMode } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useTenantRequest } from "../lib/tenants/use-tenant-request";
import type { TenantOutcome } from "../lib/tenants/types";
import { deferred } from "./support/tenants";

describe("Tenant request ownership and throttling", () => {
  it("admits one work item and suppresses duplicate concurrent submissions", async () => {
    const pending: ReturnType<typeof deferred<TenantOutcome<number>>> = deferred<TenantOutcome<number>>();
    const work = vi.fn(() => pending.promise);
    const { result } = renderHook(() => useTenantRequest());
    let first!: Promise<TenantOutcome<number> | undefined>;
    await act(async () => {
      first = result.current.run(work);
      expect(await result.current.run(work)).toBeUndefined();
    });
    expect(work).toHaveBeenCalledTimes(1);
    expect(result.current.pending).toBe(true);
    await act(async () => {
      pending.resolve({ ok: true, data: 4 });
      expect(await first).toEqual({ ok: true, data: 4 });
    });
    expect(result.current.disabled).toBe(false);
  });
  it("aborts on unmount and does not publish a late result", async () => {
    const pending: ReturnType<typeof deferred<TenantOutcome<number>>> = deferred<TenantOutcome<number>>();
    const { result, unmount } = renderHook(() => useTenantRequest());
    let signal!: AbortSignal;
    let outcome!: Promise<TenantOutcome<number> | undefined>;
    act(() => {
      outcome = result.current.run((value) => {
        signal = value;
        return pending.promise;
      });
    });
    unmount();
    expect(signal.aborted).toBe(true);
    pending.resolve({ ok: true, data: 8 });
    expect(await outcome).toBeUndefined();
  });
  it("honors cooldown without retrying automatically", async () => {
    vi.useFakeTimers();
    const work = vi.fn(async (): Promise<TenantOutcome<number>> => ({
      ok: false,
      reason: "rate-limited",
      retryAfterSeconds: 2,
    }));
    const { result } = renderHook(() => useTenantRequest());
    await act(async () => {
      await result.current.run(work);
    });
    expect(result.current.remaining).toBe(2);
    await act(async () => {
      expect(await result.current.run(work)).toBeUndefined();
    });
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.disabled).toBe(false);
    expect(work).toHaveBeenCalledTimes(1);
  });
  it("maps unexpected work failures and releases the busy state", async () => {
    const { result } = renderHook(() => useTenantRequest());
    await act(async () => {
      expect(
        await result.current.run(async () => {
          throw new Error("private");
        }),
      ).toEqual({ ok: false, reason: "unexpected" });
    });
    expect(result.current.pending).toBe(false);
    expect(result.current.error?.reason).toBe("unexpected");
  });
  it("remains usable after Strict Mode mount cleanup", async () => {
    const { result } = renderHook(() => useTenantRequest(), { wrapper: StrictMode });
    await act(async () => {
      expect(await result.current.run(async () => ({ ok: true, data: 3 }))).toEqual({ ok: true, data: 3 });
    });
    expect(result.current.pending).toBe(false);
  });
});
