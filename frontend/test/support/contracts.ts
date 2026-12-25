import type { ComponentType } from "react";

// These test-owned interfaces describe the public seam the developer will implement.
export interface AuthUser {
  id: string;
  email: string;
  status: "active" | "pending_verification";
  emailVerified: boolean;
}
export type FailureReason =
  | "invalid-input"
  | "invalid-link"
  | "invalid-credentials"
  | "auth-required"
  | "forbidden"
  | "rate-limited"
  | "unavailable"
  | "network"
  | "unexpected";
export type Outcome<T = null> =
  { ok: true; data: T } | { ok: false; reason: FailureReason; retryAfterSeconds?: number };
export interface Credentials {
  email: string;
  password: string;
}
export interface PasswordResetInput {
  token: string;
  password: string;
}
export interface PasswordResetBrowser {
  location: Pick<Location, "pathname" | "search" | "hash">;
  history: Pick<History, "state" | "replaceState">;
}
export interface PasswordResetModule {
  isPasswordResetToken(value: unknown): value is string;
  capturePasswordResetToken(browser: PasswordResetBrowser): string | null;
  hasValidResetPasswordLength(password: string): boolean;
}
export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}
export interface AuthClient {
  register(input: Credentials, signal?: AbortSignal): Promise<Outcome>;
  login(input: Credentials, signal?: AbortSignal): Promise<Outcome<{ user: AuthUser }>>;
  me(signal?: AbortSignal): Promise<Outcome<{ user: AuthUser }>>;
  logout(signal?: AbortSignal): Promise<Outcome>;
  logoutAll(signal?: AbortSignal): Promise<Outcome>;
  confirmEmail(token: string, signal?: AbortSignal): Promise<Outcome>;
  requestVerification(signal?: AbortSignal): Promise<Outcome>;
  requestPasswordReset(email: string, signal?: AbortSignal): Promise<Outcome>;
  confirmPasswordReset(input: PasswordResetInput, signal?: AbortSignal): Promise<Outcome>;
  changePassword(input: ChangePasswordInput, signal?: AbortSignal): Promise<Outcome>;
}
export interface ClientModule {
  createAuthClient(apiOrigin: string, fetcher?: typeof fetch): AuthClient;
}
export interface VerificationBrowser {
  location: Pick<Location, "pathname" | "search" | "hash">;
  history: Pick<History, "state" | "replaceState">;
}
export interface LinkModule {
  captureVerificationToken(browser: VerificationBrowser): string | null;
}
export interface PageProps {
  apiOrigin: string;
}
export interface PageModule {
  default: ComponentType<PageProps>;
}
