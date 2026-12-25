"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AuthFailure, Outcome } from "./types";

/** Coordinates explicit requests, cancellation and throttling without automatic retries. */
export function useAuthRequest() {
  const [pending, setPending] = useState<boolean>(false);
  const [remaining, setRemaining] = useState<number>(0);
  const [error, setError] = useState<AuthFailure | null>(null);
  const controller = useRef<AbortController | null>(null);
  const busy = useRef<boolean>(false);
  const cooldown = useRef<number>(0);
  const mounted = useRef<boolean>(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (remaining <= 0) {
      return;
    }
    const timer: ReturnType<typeof setInterval> = setInterval(() => {
      const seconds: number = Math.max(0, Math.ceil((cooldown.current - Date.now()) / 1000));
      setRemaining(seconds);
    }, 1000);
    return () => clearInterval(timer);
  }, [remaining]);

  const run = useCallback(
    async <T>(work: (signal: AbortSignal) => Promise<Outcome<T>>): Promise<Outcome<T> | undefined> => {
      if (busy.current || Date.now() < cooldown.current) {
        return undefined;
      }
      busy.current = true;
      const requestController: AbortController = new AbortController();
      controller.current = requestController;
      setPending(true);
      setError(null);
      try {
        const result: Outcome<T> = await work(requestController.signal);
        if (!mounted.current || requestController.signal.aborted) {
          return undefined;
        }
        if (!result.ok) {
          setError(result);
          if (result.reason === "rate-limited" && result.retryAfterSeconds !== undefined) {
            cooldown.current = Date.now() + result.retryAfterSeconds * 1000;
            setRemaining(result.retryAfterSeconds);
          }
        }
        return result;
      } finally {
        busy.current = false;
        if (mounted.current) {
          setPending(false);
        }
      }
    },
    [],
  );
  return { run, pending, remaining, error, disabled: pending || remaining > 0 };
}
