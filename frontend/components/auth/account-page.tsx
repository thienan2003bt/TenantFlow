"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createAuthClient } from "@/lib/auth/auth-client";
import { useAuthRequest } from "@/lib/auth/use-auth-request";
import type { AuthClient, AuthFailure, AuthUser, Outcome, PageProps } from "@/lib/auth/types";
import { AuthCard, Feedback, UserDetails } from "./auth-ui";

export default function AccountPage({ apiOrigin }: PageProps) {
  const client: AuthClient = useMemo(() => createAuthClient(apiOrigin), [apiOrigin]);
  const request: ReturnType<typeof useAuthRequest> = useAuthRequest();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<AuthFailure | null>(null);
  const [refresh, setRefresh] = useState<number>(0);

  useEffect(() => {
    const controller: AbortController = new AbortController();
    client.me(controller.signal).then((result) => {
      if (controller.signal.aborted) {
        return;
      }

      setLoading(false);
      setError(result.ok ? null : result);
      setUser(result.ok ? result.data.user : null);
    });

    return () => controller.abort();
  }, [client, refresh]);

  async function logout(): Promise<void> {
    const result: Outcome | undefined = await request.run((signal) => client.logout(signal));
    if (result?.ok) {
      setUser(null);
      setError({ ok: false, reason: "auth-required" });
    }
  }

  return (
    <AuthCard title="Your account" description="Your current account and session, checked with TenantFlow.">
      {loading ? (
        <p role="status">Loading your account…</p>
      ) : (
        <>
          <Feedback error={request.error ?? error} />
          {user !== null ? (
            <>
              <UserDetails user={user} />
              {!user.emailVerified && (
                <p className="notice">
                  Your account needs email verification. <Link href="/auth/verify-email">Verify your email</Link>
                </p>
              )}
              <button type="button" className="secondary" onClick={logout} disabled={request.disabled}>
                Sign out
              </button>
            </>
          ) : (
            <div className="actions">
              <Link className="button" href="/auth/login">
                Sign in
              </Link>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setLoading(true);
                  setRefresh((value) => value + 1);
                }}
              >
                Check again
              </button>
            </div>
          )}
        </>
      )}
    </AuthCard>
  );
}
