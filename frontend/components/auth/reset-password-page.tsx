"use client";

import { createAuthClient } from "@/lib/auth/auth-client";
import { capturePasswordResetToken, hasValidResetPasswordLength } from "@/lib/auth/password-reset-token";
import type { AuthClient, Outcome, PageProps, PasswordResetInput } from "@/lib/auth/types";
import { useAuthRequest } from "@/lib/auth/use-auth-request";
import Link from "next/link";
import { type FormEvent, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AuthCard, Feedback } from "./auth-ui";

interface CapturedProof {
  token: string | null;
  blocked: boolean;
  revision: number;
}

export default function ResetPasswordPage({ apiOrigin }: PageProps) {
  const captured = useRef<CapturedProof | null>(null);
  const [proof, setProof] = useState<CapturedProof | null>(null);

  useLayoutEffect(() => {
    function capture(event?: HashChangeEvent): void {
      if (event?.newURL && event.newURL !== window.location.href) {
        return;
      }
      const revision: number = (captured.current?.revision ?? -1) + 1;
      try {
        captured.current = { token: capturePasswordResetToken(window), blocked: false, revision };
      } catch {
        captured.current = { token: null, blocked: true, revision };
      }
      setProof(captured.current);
    }
    if (captured.current === null) {
      capture();
    } else {
      // Retain the first capture when StrictMode replays this effect after URL scrubbing.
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
    <ResetPasswordAttempt
      key={proof?.revision ?? "loading"}
      apiOrigin={apiOrigin}
      proof={proof}
      onCompleted={clearProof}
    />
  );
}

interface ResetAttemptProps extends PageProps {
  proof: CapturedProof | null;
  onCompleted: () => void;
}

/** Isolates each captured link's inputs, request and completion state. */
function ResetPasswordAttempt({ apiOrigin, proof, onCompleted }: ResetAttemptProps) {
  const client: AuthClient = useMemo(() => createAuthClient(apiOrigin), [apiOrigin]);
  const request: ReturnType<typeof useAuthRequest> = useAuthRequest();
  const id: string = useId();
  const [password, setPassword] = useState<string>("");
  const [confirmation, setConfirmation] = useState<string>("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [completed, setCompleted] = useState<boolean>(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (request.disabled || proof === null || proof.blocked || proof.token === null) {
      return;
    }
    setValidationError(null);

    if (hasValidResetPasswordLength(password) === false) {
      setValidationError("Use a password containing 8-128 valid characters.");
      return;
    }
    if (password !== confirmation) {
      setValidationError("The passwords do not match.");
      return;
    }
    const input: PasswordResetInput = {
      token: proof.token,
      password,
    };
    setPassword("");
    setConfirmation("");

    const result: Outcome | undefined = await request.run((signal: AbortSignal) =>
      client.confirmPasswordReset(input, signal),
    );
    if (result?.ok) {
      onCompleted();
      setCompleted(true);
    }
  }

  if (completed) {
    return (
      <AuthCard title="Password reset" description="Your password has been updated.">
        <p role="status" className="notice notice-success">
          Your previous sessions have ended. Sign in with your new password to continue.
        </p>

        <Link className="button" href="/auth/login" prefetch={false}>
          Sign in
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Reset your password" description="Choose a new password for your TenantFlow account.">
      {proof === null && (
        <p role="status" className="field-hint">
          Preparing your reset link ...
        </p>
      )}
      {proof?.blocked && (
        <p role="alert" className="notice notice-error">
          Unable to prepare this link safely. Open the original email link again or request a new one.
        </p>
      )}
      {proof !== null && !proof.blocked && proof.token === null && (
        <p role="alert" className="notice notice-error">
          This reset link is missing or malformed. Request a new link below.
        </p>
      )}
      {validationError !== null && (
        <p role="alert" className="notice notice-error">
          {validationError}
        </p>
      )}
      {request.error?.reason === "invalid-input" || request.error?.reason === "invalid-link" ? (
        <p role="alert" className="notice notice-error">
          Check your new password. The reset link may also be invalid, expired or already used. Try again or request a
          new link.
        </p>
      ) : (
        <Feedback error={request.error} />
      )}
      {(request.error?.reason === "network" || request.error?.reason === "unexpected") && (
        <p className="field-hint">If your previous submission completed, try signing in with your new password.</p>
      )}

      {proof?.token && proof.blocked === false && (
        <form onSubmit={submit} aria-busy={request.pending} className="auth-form">
          <div className="field">
            <label htmlFor={`${id}-password`}>New password</label>
            <input
              required
              disabled={request.pending}
              aria-describedby={`${id}-password-hint`}
              id={`${id}-password`}
              type="password"
              name="password"
              autoComplete="new-password"
              maxLength={256}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setValidationError(null);
              }}
            />
            <p id={`${id}-password-hint`} className="field-hint">
              Use 8-128 characters with uppercase, lowercase, a number and a symbol. Common passwords are rejected.
            </p>
          </div>

          <div className="field">
            <label htmlFor={`${id}-confirmation`}>Confirm new password</label>
            <input
              required
              disabled={request.pending}
              id={`${id}-confirmation`}
              type="password"
              name="confirmation"
              autoComplete="new-password"
              maxLength={256}
              value={confirmation}
              onChange={(event) => {
                setConfirmation(event.target.value);
                setValidationError(null);
              }}
            />
          </div>

          <button type="submit" disabled={request.disabled}>
            {request.pending ? "Resetting ..." : "Reset password"}
          </button>
        </form>
      )}

      <p className="auth-footer">
        <Link href="/auth/forgot-password">Request a new reset link</Link>
        {" · "}
        <Link href="/auth/login">Back to sign in</Link>
      </p>
    </AuthCard>
  );
}
