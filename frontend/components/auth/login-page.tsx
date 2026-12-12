"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { createAuthClient } from "@/lib/auth/auth-client";
import { useAuthRequest } from "@/lib/auth/use-auth-request";
import type { AuthClient, AuthUser, Credentials, Outcome, PageProps } from "@/lib/auth/types";
import { AuthCard, CredentialsForm, Feedback, UserDetails } from "./auth-ui";

export default function LoginPage({ apiOrigin }: PageProps) {
  const client: AuthClient = useMemo(() => createAuthClient(apiOrigin), [apiOrigin]);
  const request: ReturnType<typeof useAuthRequest> = useAuthRequest();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [signedOut, setSignedOut] = useState<boolean>(false);
  async function login(input: Credentials): Promise<void> {
    setSignedOut(false);
    const result: Outcome<{ user: AuthUser }> | undefined = await request.run((signal) => client.login(input, signal));
    if (result?.ok) {
      setUser(result.data.user);
    }
  }
  async function logout(): Promise<void> {
    const result: Outcome | undefined = await request.run((signal) => client.logout(signal));
    if (result?.ok) {
      setUser(null);
      setSignedOut(true);
    }
  }
  return (
    <AuthCard
      title={user === null ? "Welcome back" : "You're signed in"}
      description={
        user === null
          ? "Sign in with your TenantFlow account."
          : "Your session is ready. You can check your account or sign out here."
      }
    >
      <Feedback error={request.error} />
      {user !== null ? (
        <>
          <p role="status" className="notice notice-success">
            Signed in successfully.
          </p>
          <UserDetails user={user} />
          {!user.emailVerified && (
            <p className="notice">
              Verify your email to activate your account. <Link href="/auth/verify-email">Verify your email</Link>
            </p>
          )}
          <div className="actions">
            <Link className="button secondary" href="/account">
              View account
            </Link>
            <button type="button" className="secondary" onClick={logout} disabled={request.disabled}>
              Sign out
            </button>
          </div>
        </>
      ) : (
        <>
          {signedOut && (
            <p role="status" className="notice notice-success">
              Signed out successfully.
            </p>
          )}
          <CredentialsForm mode="login" disabled={request.disabled} pending={request.pending} onSubmit={login} />
          <p className="auth-footer">
            <Link href="/auth/forgot-password">Forgot password?</Link>
          </p>
          <p className="auth-footer">
            New to TenantFlow? <Link href="/auth/register">Create account</Link>
          </p>
        </>
      )}
    </AuthCard>
  );
}
