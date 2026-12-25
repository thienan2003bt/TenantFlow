"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { AuthFailure, AuthUser, Credentials } from "@/lib/auth/types";
import { failureMessage } from "@/lib/auth/messages";

export function AuthCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="auth-card">
      <aside className="auth-story" aria-label="About your TenantFlow account">
        <p className="story-kicker">TenantFlow / Account</p>
        <p className="story-title">A clear space to get started.</p>
        <p className="story-description">Manage your identity and the details that make your account yours.</p>
        <div className="story-details">
          <p>
            <strong>Your profile</strong>A little about you, kept private to your account.
          </p>
          <p>
            <strong>Your access</strong>Manage your password and signed-in sessions.
          </p>
          <p>
            <strong>Your next chapter</strong>A foundation for your future workspaces.
          </p>
        </div>
        <div className="story-orbit" aria-hidden="true" />
      </aside>
      <div className="auth-content">
        <div className="eyebrow">Your TenantFlow account</div>
        <h1>{title}</h1>
        <p className="intro">{description}</p>
        {children}
      </div>
    </section>
  );
}
export function Feedback({ error }: { error: AuthFailure | null }) {
  return error === null ? null : (
    <p role="alert" className="notice notice-error">
      {failureMessage(error)}
    </p>
  );
}
export function UserDetails({ user }: { user: AuthUser }) {
  return (
    <dl className="user-details">
      <div>
        <dt>Email</dt>
        <dd>{user.email}</dd>
      </div>
      <div>
        <dt>Account status</dt>
        <dd>
          <span className="badge">{user.emailVerified ? "Email verified" : "Verification pending"}</span>
        </dd>
      </div>
    </dl>
  );
}

export function CredentialsForm({
  mode,
  disabled,
  pending,
  onSubmit,
}: {
  mode: "login" | "register";
  disabled: boolean;
  pending: boolean;
  onSubmit: (input: Credentials) => Promise<void>;
}) {
  const [email, setEmail] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const id: string = useId();
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (disabled) {
      return;
    }
    try {
      await onSubmit({ email, password });
    } finally {
      setPassword("");
    }
  }
  return (
    <form onSubmit={submit} aria-busy={pending} className="auth-form">
      <div className="field">
        <label htmlFor={`${id}-email`}>Email</label>
        <input
          id={`${id}-email`}
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          disabled={pending}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-password`}>Password</label>
        <input
          id={`${id}-password`}
          name="password"
          type="password"
          required
          autoComplete={mode === "register" ? "new-password" : "current-password"}
          minLength={mode === "register" ? 8 : undefined}
          maxLength={256}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          disabled={pending}
        />
        {mode === "register" && (
          <p className="field-hint">Use 8–128 characters with uppercase, lowercase, a number and a symbol.</p>
        )}
      </div>
      <button type="submit" disabled={disabled}>
        {mode === "login" ? "Sign in" : "Create account"}
      </button>
      {pending && <p className="field-hint">Please wait…</p>}
    </form>
  );
}
