"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createAuthClient } from "@/lib/auth/auth-client";
import { useAuthRequest } from "@/lib/auth/use-auth-request";
import type { AuthClient, AuthFailure, AuthUser, ChangePasswordInput, Outcome, PageProps } from "@/lib/auth/types";
import { AuthCard, Feedback, UserDetails } from "./auth-ui";
import PasswordChangeForm from "./password-change-form";

export default function AccountPage({ apiOrigin }: PageProps) {
  const client: AuthClient = useMemo(() => createAuthClient(apiOrigin), [apiOrigin]);
  const request: ReturnType<typeof useAuthRequest> = useAuthRequest();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<AuthFailure | null>(null);
  const [refresh, setRefresh] = useState<number>(0);

  const [passwordChanged, setPasswordChanged] = useState<boolean>(false);
  const [signedOutEverywhere, setSignedOutEverywhere] = useState<boolean>(false);
  const [operation, setOperation] = useState<"logout" | "logout-all" | "password-change" | null>(null);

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
    if (request.disabled) {
      return;
    }
    setOperation("logout");
    const result: Outcome | undefined = await request.run((signal) => client.logout(signal));
    if (result?.ok) {
      setUser(null);
      setError({ ok: false, reason: "auth-required" });
    }
  }

  async function logoutAll(): Promise<void> {
    if (request.disabled) {
      return;
    }
    setOperation("logout-all");
    setSignedOutEverywhere(false);
    const result: Outcome | undefined = await request.run((signal) => client.logoutAll(signal));
    if (result?.ok) {
      setUser(null);
      setError(null);
      setPasswordChanged(false);
      setSignedOutEverywhere(true);
      return;
    }
    if (result?.reason === "auth-required") {
      setUser(null);
      setError(result);
    }
  }

  async function changePassword(input: ChangePasswordInput): Promise<void> {
    if (request.disabled) {
      return;
    }
    setOperation("password-change");
    const result: Outcome | undefined = await request.run((signal: AbortSignal) =>
      client.changePassword(input, signal),
    );
    if (result?.ok) {
      setUser(null);
      setError(null);
      setPasswordChanged(true);
      return;
    }
    if (result?.reason === "auth-required") {
      setUser(null);
      setError(result);
      setPasswordChanged(false);
    }
  }

  return (
    <AuthCard title="Your account" description="Your current account and session, checked with TenantFlow.">
      {loading ? (
        <p role="status">Loading your account…</p>
      ) : (
        <>
          {operation === "password-change" && request.error?.reason === "invalid-input" ? (
            <p role="alert" className="notice notice-error">
              Check your current password and choose a different new password that meets the password rules.
            </p>
          ) : (
            <Feedback error={operation === null ? error : (request.error ?? error)} />
          )}

          {signedOutEverywhere && (
            <p role="status" className="notice notice-success">
              Signed out everywhere. Sign in again to continue.
            </p>
          )}

          {passwordChanged && (
            <p role="status" className="notice notice-success">
              Password changed. Your previous sessions have ended. Sign in with your new password.
            </p>
          )}

          {operation === "password-change" &&
            (request.error?.reason === "network" || request.error?.reason === "unexpected") && (
              <p className="field-hint">If your submission completed, try signing in with your new password.</p>
            )}

          {user !== null ? (
            <>
              <div>
                <UserDetails user={user} />
                {!user.emailVerified && (
                  <p className="notice">
                    Your account needs email verification. <Link href="/auth/verify-email">Verify your email</Link>
                  </p>
                )}
                <button type="button" className="secondary" onClick={logout} disabled={request.disabled}>
                  Sign out
                </button>
              </div>
              <p className="field-hint">End every current session, including this browser.</p>
              <button type="button" className="secondary" onClick={logoutAll} disabled={request.disabled}>
                Sign out everywhere
              </button>
              <PasswordChangeForm disabled={request.disabled} pending={request.pending} onSubmit={changePassword} />
            </>
          ) : (
            <div className="actions">
              <Link className="button" href="/auth/login" prefetch={false}>
                Sign in
              </Link>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setOperation(null);
                  setPasswordChanged(false);
                  setSignedOutEverywhere(false);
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
