export interface AuthUser {
  id: string;
  email: string;
  status: "active" | "pending_verification";
  emailVerified: boolean;
}
export interface Credentials {
  email: string;
  password: string;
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
export type AuthFailure = { ok: false; reason: FailureReason; retryAfterSeconds?: number };
export type Outcome<T = null> = { ok: true; data: T } | AuthFailure;
export interface PasswordResetInput {
  token: string;
  password: string;
}

export interface AuthClient {
  register(input: Credentials, signal?: AbortSignal): Promise<Outcome>;
  login(input: Credentials, signal?: AbortSignal): Promise<Outcome<{ user: AuthUser }>>;
  me(signal?: AbortSignal): Promise<Outcome<{ user: AuthUser }>>;
  logout(signal?: AbortSignal): Promise<Outcome>;
  confirmEmail(token: string, signal?: AbortSignal): Promise<Outcome>;
  requestVerification(signal?: AbortSignal): Promise<Outcome>;
  requestPasswordReset(email: string, signal?: AbortSignal): Promise<Outcome>;
  confirmPasswordReset(input: PasswordResetInput, signal?: AbortSignal): Promise<Outcome>;
}
export interface PageProps {
  apiOrigin: string;
}
