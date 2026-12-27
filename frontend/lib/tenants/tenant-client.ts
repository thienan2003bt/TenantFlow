import { normalizeApiOrigin } from "../auth/auth-client";
import { isTenantId, normalizeTenantName } from "./tenant-input";
import type {
  TenantAccess,
  TenantClient,
  TenantFailure,
  TenantFailureReason,
  TenantOutcome,
  TenantPage,
} from "./types";

type JsonObject = Record<string, unknown>;
const unexpected: TenantFailure = { ok: false, reason: "unexpected" };

function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exact(value: JsonObject, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function timestamp(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  const milliseconds: number = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}

function readAccess(value: unknown): TenantAccess | null {
  if (!object(value) || !exact(value, ["tenant", "membership"]) || !object(value.tenant) || !object(value.membership)) {
    return null;
  }
  const tenant: JsonObject = value.tenant;
  const membership: JsonObject = value.membership;
  if (
    !exact(tenant, ["id", "name", "status", "createdAt", "updatedAt"]) ||
    !exact(membership, ["id", "status", "isOwner", "joinedAt"]) ||
    !isTenantId(tenant.id) ||
    !isTenantId(membership.id) ||
    typeof tenant.name !== "string" ||
    normalizeTenantName(tenant.name) !== tenant.name ||
    tenant.status !== "active" ||
    membership.status !== "active" ||
    typeof membership.isOwner !== "boolean" ||
    !timestamp(tenant.createdAt) ||
    !timestamp(tenant.updatedAt) ||
    !timestamp(membership.joinedAt) ||
    tenant.createdAt > tenant.updatedAt ||
    membership.joinedAt < tenant.createdAt
  ) {
    return null;
  }
  return {
    tenant: {
      id: tenant.id.toLowerCase(),
      name: tenant.name,
      status: "active",
      createdAt: tenant.createdAt,
      updatedAt: tenant.updatedAt,
    },
    membership: {
      id: membership.id.toLowerCase(),
      status: "active",
      isOwner: membership.isOwner,
      joinedAt: membership.joinedAt,
    },
  };
}

function readPage(value: unknown, limit: number, after?: string): TenantPage | null {
  if (
    !object(value) ||
    !exact(value, ["items", "nextCursor"]) ||
    !Array.isArray(value.items) ||
    value.items.length > limit
  ) {
    return null;
  }
  const items: TenantAccess[] = [];
  for (const candidate of value.items) {
    const item: TenantAccess | null = readAccess(candidate);
    const previous: string | undefined = items.at(-1)?.tenant.id ?? after;
    if (item === null || (previous !== undefined && item.tenant.id <= previous)) {
      return null;
    }
    items.push(item);
  }
  if (
    value.nextCursor !== null &&
    (!isTenantId(value.nextCursor) ||
      items.length !== limit ||
      value.nextCursor.toLowerCase() !== items.at(-1)?.tenant.id)
  ) {
    return null;
  }
  return { items, nextCursor: value.nextCursor === null ? null : String(value.nextCursor).toLowerCase() };
}

function readFailure(response: Response, body: JsonObject): TenantFailure {
  if (body.data !== null) {
    return unexpected;
  }
  if (response.status === 429 && body.code === 2008) {
    const raw: string | null = response.headers.get("Retry-After");
    const seconds: number = Number(raw);
    if (
      raw === null ||
      !/^[1-9]\d*$/.test(raw) ||
      !Number.isSafeInteger(seconds) ||
      seconds > 3600 ||
      !object(body.meta) ||
      body.meta.retryAfterSeconds !== seconds
    ) {
      return unexpected;
    }
    return { ok: false, reason: "rate-limited", retryAfterSeconds: seconds };
  }
  const reasons: Readonly<Record<string, TenantFailureReason>> = {
    "400:2001": "invalid-input",
    "401:2003": "auth-required",
    "403:2010": "verification-required",
    "403:2004": "forbidden",
    "404:2005": "not-found",
    "503:3002": "unavailable",
    "500:3001": "unexpected",
  };
  return { ok: false, reason: reasons[`${response.status}:${String(body.code)}`] ?? "unexpected" };
}

/** Keeps tenant traffic on the configured Nest origin with explicit response contracts and no retries. */
export function createTenantClient(apiOrigin: string, fetcher: typeof fetch = fetch): TenantClient {
  const origin: string = normalizeApiOrigin(apiOrigin);
  async function send<T>(
    path: string,
    method: "GET" | "POST",
    status: number,
    read: (data: unknown) => T | null,
    signal?: AbortSignal,
    body?: { name: string },
  ): Promise<TenantOutcome<T>> {
    let response: Response;
    try {
      response = await fetcher(origin + path, {
        method,
        credentials: "include",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal,
        ...(method === "POST" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
    } catch {
      return { ok: false, reason: "network" };
    }
    if (
      response.headers
        .get("Cache-Control")
        ?.split(",")
        .some((value) => value.trim().toLowerCase() === "no-store") !== true ||
      response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json"
    ) {
      return unexpected;
    }
    let envelope: unknown;
    try {
      envelope = await response.json();
    } catch {
      return unexpected;
    }
    if (!object(envelope) || !Number.isInteger(envelope.code)) {
      return unexpected;
    }
    if (response.status !== status || envelope.code !== 1001) {
      return readFailure(response, envelope);
    }
    const data: T | null = read(envelope.data);
    return data === null ? unexpected : { ok: true, data };
  }
  return {
    create(name, signal) {
      const normalized: string | null = normalizeTenantName(name);
      return normalized === null
        ? Promise.resolve({ ok: false, reason: "invalid-input" })
        : send(
            "/tenants",
            "POST",
            201,
            (value) => {
              const access: TenantAccess | null = readAccess(value);
              return access?.membership.isOwner === true && access.tenant.name === normalized ? access : null;
            },
            signal,
            { name: normalized },
          );
    },
    list(query = {}, signal) {
      const limit: number = query.limit ?? 20;
      if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 50 ||
        (query.after !== undefined && !isTenantId(query.after))
      ) {
        return Promise.resolve({ ok: false, reason: "invalid-input" });
      }
      const after: string | undefined = query.after?.toLowerCase();
      const parameters: URLSearchParams = new URLSearchParams({ limit: String(limit) });
      if (after !== undefined) {
        parameters.set("after", after);
      }
      return send("/tenants?" + parameters.toString(), "GET", 200, (value) => readPage(value, limit, after), signal);
    },
    get(tenantId, signal) {
      if (!isTenantId(tenantId)) {
        return Promise.resolve({ ok: false, reason: "invalid-input" });
      }
      const id: string = tenantId.toLowerCase();
      return send(
        "/tenants/" + encodeURIComponent(id),
        "GET",
        200,
        (value) => {
          const access: TenantAccess | null = readAccess(value);
          return access?.tenant.id === id ? access : null;
        },
        signal,
      );
    },
  };
}
