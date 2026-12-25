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
  | "unexpected"
  | "revision-conflict";
export type AuthFailure = { ok: false; reason: FailureReason; retryAfterSeconds?: number };
export type Outcome<T = null> = { ok: true; data: T } | AuthFailure;
export interface PasswordResetInput {
  token: string;
  password: string;
}

export interface PageProps {
  apiOrigin: string;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

export interface AuthClient {
  /** AUTH MODULE */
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
  /** PROFILE MODULE */
  getProfile(signal?: AbortSignal): Promise<Outcome<{ profile: UserProfile }>>;
  updateProfile(input: ProfilePatch, signal?: AbortSignal): Promise<Outcome<{ profile: UserProfile }>>;
}

export interface ProfileFields {
  firstName: string | null;
  lastName: string | null;
  bio: string | null;
}

export interface UserProfile extends ProfileFields {
  revision: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export type ProfileDraft = {
  [Field in keyof ProfileFields]: string;
};

export interface ProfilePatch {
  expectedRevision: number;
  firstName?: string | null;
  lastName?: string | null;
  bio?: string | null;
}
