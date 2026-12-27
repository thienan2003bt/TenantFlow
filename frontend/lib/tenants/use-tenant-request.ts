"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TenantFailure, TenantOutcome } from "./types";

/** Coordinates one explicit request stream, unmount cancellation and a bounded retry countdown. */
export function useTenantRequest() {
  const controller = useRef<AbortController | null>(null);
  const active = useRef<boolean>(true);
  const busy = useRef<boolean>(false);
  const deadline = useRef<number>(0);
  const [pending, setPending] = useState<boolean>(false);
  const [remaining, setRemaining] = useState<number>(0);
  const [error, setError] = useState<TenantFailure | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      controller.current?.abort();
      // A remount under Strict Mode can start a fresh request without waiting for the aborted one.
      busy.current = false;
    };
  }, []);
  useEffect(() => {
    if (remaining <= 0) {
      return;
    }
    const interval: ReturnType<typeof setInterval> = setInterval(() => {
      setRemaining(Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000)));
    }, 250);
    return () => clearInterval(interval);
  }, [remaining]);

  const run = useCallback(
    async <T>(work: (signal: AbortSignal) => Promise<TenantOutcome<T>>): Promise<TenantOutcome<T> | undefined> => {
      if (!active.current || busy.current || Date.now() < deadline.current) {
        return undefined;
      }
      const current: AbortController = new AbortController();
      controller.current = current;
      busy.current = true;
      setPending(true);
      setError(null);
      try {
        let result: TenantOutcome<T>;
        try {
          result = await work(current.signal);
        } catch {
          result = { ok: false, reason: "unexpected" };
        }
        if (!active.current || current.signal.aborted || controller.current !== current) {
          return undefined;
        }
        if (!result.ok) {
          setError(result);
          if (result.reason === "rate-limited") {
            const seconds: number = Math.min(3600, Math.max(1, result.retryAfterSeconds ?? 60));
            deadline.current = Date.now() + seconds * 1000;
            setRemaining(seconds);
          }
        }
        return result;
      } finally {
        if (controller.current === current) {
          busy.current = false;
          if (active.current && !current.signal.aborted) {
            setPending(false);
          }
        }
      }
    },
    [],
  );
  return { run, pending, remaining, error, disabled: pending || remaining > 0 };
}
