"use client";

import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { createAuthClient } from "@/lib/auth/auth-client";
import type { AuthClient, AuthFailure, AuthUser, Outcome } from "@/lib/auth/types";
import { useTenantRequest } from "@/lib/tenants/use-tenant-request";
import type { TenantFailure, TenantOutcome } from "@/lib/tenants/types";
import { TenantFeedback } from "./tenant-ui";

type Identity = { phase: "loading" } | { phase: "ready"; user: AuthUser } | { phase: "denied"; error: TenantFailure };
export type AccessFailureHandler = (error: TenantFailure) => void;

function authFailure(error: AuthFailure): TenantFailure {
  const reason: AuthFailure["reason"] = error.reason;
  return {
    ok: false,
    reason:
      reason === "auth-required" ||
      reason === "network" ||
      reason === "unavailable" ||
      reason === "rate-limited" ||
      reason === "forbidden"
        ? reason
        : "unexpected",
    ...(error.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: error.retryAfterSeconds }),
  };
}

/** Resolves identity from Nest and unmounts every tenant request stream when access is lost. */
export function TenantSession({
  apiOrigin,
  children,
}: {
  apiOrigin: string;
  children: (deny: AccessFailureHandler) => ReactNode;
}) {
  const client: AuthClient = useMemo(() => createAuthClient(apiOrigin), [apiOrigin]);
  const request: ReturnType<typeof useTenantRequest> = useTenantRequest();
  const { run } = request;
  const [identity, setIdentity] = useState<Identity>({ phase: "loading" });
  const [refresh, setRefresh] = useState<number>(0);
  const deny: AccessFailureHandler = useCallback((error: TenantFailure) => {
    if (error.reason === "auth-required" || error.reason === "verification-required") {
      setIdentity({ phase: "denied", error });
    }
  }, []);

  useEffect(() => {
    let current: boolean = true;
    void run(async (signal): Promise<TenantOutcome<AuthUser>> => {
      const result: Outcome<{ user: AuthUser }> = await client.me(signal);
      return result.ok ? { ok: true, data: result.data.user } : authFailure(result);
    }).then((result) => {
      if (!current || result === undefined) {
        return;
      }
      if (!result.ok) {
        setIdentity({ phase: "denied", error: result });
      } else if (!result.data.emailVerified || result.data.status !== "active") {
        setIdentity({ phase: "denied", error: { ok: false, reason: "verification-required" } });
      } else {
        setIdentity({ phase: "ready", user: result.data });
      }
    });
    return () => {
      current = false;
    };
  }, [client, run, refresh]);

  if (identity.phase === "loading") {
    return <p role="status">Checking your account…</p>;
  }
  if (identity.phase === "ready") {
    return <Fragment key={identity.user.id}>{children(deny)}</Fragment>;
  }
  const error: TenantFailure = identity.error;
  return (
    <div className="organization-panel">
      <TenantFeedback error={error} remaining={request.remaining} />
      <div className="actions">
        {error.reason === "auth-required" ? (
          <Link className="button" href="/auth/login" prefetch={false}>
            Sign in
          </Link>
        ) : error.reason === "verification-required" ? (
          <Link className="button" href="/auth/verify-email" prefetch={false}>
            Verify your email
          </Link>
        ) : (
          <button
            type="button"
            disabled={request.disabled}
            onClick={() => {
              setIdentity({ phase: "loading" });
              setRefresh((value) => value + 1);
            }}
          >
            Check account again
          </button>
        )}
        <Link href="/account" prefetch={false}>
          Your account
        </Link>
      </div>
    </div>
  );
}
