import { vi, type Mock } from "vitest";
import type { TenantAccess } from "../../lib/tenants/types";
import { apiOrigin, jsonResponse, pendingUser } from "./responses";

export { apiOrigin, jsonResponse, pendingUser };
export const activeUser = { ...pendingUser, status: "active" as const, emailVerified: true };
export const timestamp: string = "2026-12-25T10:00:00.000Z";

export function tenantAccess(index: number = 1, name: string = "Cedar Studio"): TenantAccess {
  return {
    tenant: {
      id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      name,
      status: "active",
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    membership: {
      id: `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      status: "active",
      isOwner: true,
      joinedAt: timestamp,
    },
  };
}

export function signedInFetch(): Mock<typeof fetch> {
  const fetcher: Mock<typeof fetch> = vi.fn<typeof fetch>();
  fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { user: activeUser }));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise: Promise<T> = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}
