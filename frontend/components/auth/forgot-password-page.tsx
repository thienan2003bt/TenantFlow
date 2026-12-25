"use client";

import { createAuthClient } from "@/lib/auth/auth-client";
import type { AuthClient, Outcome, PageProps } from "@/lib/auth/types";
import { useAuthRequest } from "@/lib/auth/use-auth-request";
import Link from "next/link";
import { type FormEvent, useId, useMemo, useState } from "react";
import { AuthCard, Feedback } from "./auth-ui";

export default function ForgotPasswordPage({ apiOrigin }: PageProps) {
  const client: AuthClient = useMemo(() => createAuthClient(apiOrigin), [apiOrigin]);

  const request: ReturnType<typeof useAuthRequest> = useAuthRequest();
  const id: string = useId();
  const [email, setEmail] = useState<string>("");
  const [accepted, setAccepted] = useState<boolean>(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (request.disabled) {
      return;
    }

    setAccepted(false);
    const result: Outcome | undefined = await request.run((signal: AbortSignal) =>
      client.requestPasswordReset(email, signal),
    );
    if (result?.ok) {
      setAccepted(true);
    }
  }

  return (
    <AuthCard
      title="Forgot your password?"
      description="Enter your account email to request password reset instructions."
    >
      {request.error?.reason === "invalid-input" ? (
        <p role="alert" className="notice notice-error">
          Enter a valid email address.
        </p>
      ) : (
        <Feedback error={request.error} />
      )}

      {accepted && (
        <p role="status" className="notice notice-success">
          If the account is eligible, password reset instructions will be sent. Check your inbox and allow a little time
          before requesting again.
        </p>
      )}

      <form onSubmit={submit} aria-busy={request.pending} className="auth-form">
        <div className="field">
          <label htmlFor={`${id}-email`}>Email</label>
          <input
            required
            disabled={request.pending}
            type="email"
            name="email"
            id={`${id}-email`}
            autoComplete="email"
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>

        <button type="submit" disabled={request.disabled}>
          {request.pending ? "Requesting ..." : "Send reset instructions"}
        </button>
      </form>

      <p className="auth-footer">
        <Link href="/auth/login">Back to Sign in</Link>
      </p>
    </AuthCard>
  );
}
