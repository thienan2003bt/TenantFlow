export interface TenantAccess {
  tenant: { id: string; name: string; status: "active"; createdAt: string; updatedAt: string };
  membership: { id: string; status: "active"; isOwner: boolean; joinedAt: string };
}

export interface TenantPage {
  items: TenantAccess[];
  nextCursor: string | null;
}

export type TenantFailureReason =
  | "invalid-input"
  | "auth-required"
  | "verification-required"
  | "forbidden"
  | "not-found"
  | "rate-limited"
  | "unavailable"
  | "network"
  | "unexpected";
export interface TenantFailure {
  ok: false;
  reason: TenantFailureReason;
  retryAfterSeconds?: number;
}
export type TenantOutcome<T> = { ok: true; data: T } | TenantFailure;

export interface TenantClient {
  create(name: string, signal?: AbortSignal): Promise<TenantOutcome<TenantAccess>>;
  list(query?: { limit?: number; after?: string }, signal?: AbortSignal): Promise<TenantOutcome<TenantPage>>;
  get(tenantId: string, signal?: AbortSignal): Promise<TenantOutcome<TenantAccess>>;
}
