"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { createAuthClient } from "@/lib/auth/auth-client";
import { useAuthRequest } from "@/lib/auth/use-auth-request";
import type { AuthClient, Credentials, Outcome, PageProps } from "@/lib/auth/types";
import { AuthCard, CredentialsForm, Feedback } from "./auth-ui";

export default function RegisterPage({ apiOrigin }: PageProps) {
  const client: AuthClient = useMemo(() => createAuthClient(apiOrigin), [apiOrigin]);
  const request: ReturnType<typeof useAuthRequest> = useAuthRequest();
  const [accepted, setAccepted] = useState<boolean>(false);
  async function register(input: Credentials): Promise<void> {
    setAccepted(false);
    const result: Outcome | undefined = await request.run((signal) => client.register(input, signal));
    if (result?.ok) {
      setAccepted(true);
    }
  }
  return (
    <AuthCard title="Create your account" description="Start with an email address and a password.">
      <Feedback error={request.error} />
      {accepted && (
        <p role="status" className="notice notice-success">
          Registration request accepted. Check your inbox for a verification link. If you need another email, sign in to
          request one.
        </p>
      )}
      <CredentialsForm mode="register" disabled={request.disabled} pending={request.pending} onSubmit={register} />
      <p className="auth-footer">
        Already have an account? <Link href="/auth/login">Sign in</Link>
      </p>
    </AuthCard>
  );
}
