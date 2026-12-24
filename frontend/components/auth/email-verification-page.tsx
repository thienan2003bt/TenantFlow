"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createAuthClient } from "@/lib/auth/auth-client";
import { captureVerificationToken } from "@/lib/auth/verification-token";
import { useAuthRequest } from "@/lib/auth/use-auth-request";
import type { AuthClient, Outcome, PageProps } from "@/lib/auth/types";
import { AuthCard, Feedback } from "./auth-ui";

interface CapturedProof {
  token: string | null;
  blocked: boolean;
  revision: number;
}

export default function EmailVerificationPage({ apiOrigin }: PageProps) {
  const captured = useRef<CapturedProof | null>(null);
  const [proof, setProof] = useState<CapturedProof | null>(null);

  useLayoutEffect(() => {
    function capture(event?: HashChangeEvent): void {
      if (event?.newURL && event.newURL !== window.location.href) {
        return;
      }
      const revision: number = (captured.current?.revision ?? -1) + 1;
      try {
        captured.current = { token: captureVerificationToken(window), blocked: false, revision };
      } catch {
        captured.current = { token: null, blocked: true, revision };
      }
      setProof(captured.current);
    }
    if (captured.current === null) {
      capture();
    } else {
      // Retain captured proof when StrictMode replays the effect after URL scrubbing.
      setProof(captured.current);
    }
    window.addEventListener("hashchange", capture);
    return () => window.removeEventListener("hashchange", capture);
  }, []);

  function clearProof(): void {
    if (captured.current === null || captured.current.revision !== proof?.revision) {
      return;
    }
    captured.current = { ...captured.current, token: null };
    setProof(captured.current);
  }

  return (
    <EmailVerificationAttempt
      key={proof?.revision ?? "loading"}
      apiOrigin={apiOrigin}
      proof={proof}
      onConsumed={clearProof}
    />
  );
}

interface VerificationAttemptProps extends PageProps {
  proof: CapturedProof | null;
  onConsumed: () => void;
}

/** Isolates each captured link's requests, admission state and completion feedback. */
function EmailVerificationAttempt({ apiOrigin, proof, onConsumed }: VerificationAttemptProps) {
  const client: AuthClient = useMemo(() => createAuthClient(apiOrigin), [apiOrigin]);
  const request: ReturnType<typeof useAuthRequest> = useAuthRequest();
  const [verified, setVerified] = useState<boolean>(false);
  const [accepted, setAccepted] = useState<boolean>(false);

  async function confirm(): Promise<void> {
    if (proof?.token === null || proof === null || proof.blocked) {
      return;
    }
    const token: string = proof.token;
    setAccepted(false);
    const result: Outcome | undefined = await request.run((signal) => client.confirmEmail(token, signal));
    if (result?.ok || (result !== undefined && !result.ok && result.reason === "invalid-link")) {
      onConsumed();
    }
    if (result?.ok) {
      setVerified(true);
    }
  }
  async function resend(): Promise<void> {
    setAccepted(false);
    const result: Outcome | undefined = await request.run((signal) => client.requestVerification(signal));
    if (result?.ok) {
      setAccepted(true);
    }
  }

  if (verified) {
    return (
      <AuthCard title="Email verified" description="Your email is verified and your account is active.">
        <p role="status" className="notice notice-success">
          Sign in again to continue. Your previous sessions have ended.
        </p>
        <Link className="button" href="/auth/login">
          Sign in
        </Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Verify your email" description="Confirm your email address to activate your account.">
      {proof?.blocked ? (
        <p role="alert" className="notice notice-error">
          Unable to prepare this link. Reload the page and try again.
        </p>
      ) : (
        <>
          {request.error === null && proof !== null && proof.token === null && (
            <p role="alert" className="notice">
              This verification link is missing or invalid. Request a new email below.
            </p>
          )}
          <Feedback error={request.error} />
          {proof?.token && (
            <>
              <p className="field-hint">
                Choose Verify email to confirm this request. Links expire one hour after they are requested.
              </p>
              <button type="button" onClick={confirm} disabled={request.disabled}>
                Verify email
              </button>
            </>
          )}
          {accepted && (
            <p role="status" className="notice notice-success">
              Verification request accepted. Check your inbox. Allow a little time before requesting another email.
            </p>
          )}
          <div className="recovery">
            <h2>Need a new link?</h2>
            <p>You can request another email while signed in to a pending account.</p>
            <button type="button" className="secondary" onClick={resend} disabled={request.disabled}>
              Request new email
            </button>
            <p className="auth-footer">
              <Link href="/auth/login">Sign in</Link> to request a new email.
            </p>
          </div>
        </>
      )}
      {request.pending && <p className="field-hint">Please wait…</p>}
    </AuthCard>
  );
}
