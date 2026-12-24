import { isPasswordResetToken } from "./password-reset-token";
import type { AuthClient, AuthFailure, AuthUser, FailureReason, Outcome } from "./types";
import { isVerificationToken } from "./verification-token";

type JsonObject = Record<string, unknown>;
interface ExpectedResponse {
  status: number;
  code: number;
  caller?: boolean;
  invalidLink?: boolean;
}
const unexpected: AuthFailure = { ok: false, reason: "unexpected" };

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && Array.isArray(value) === false;
}

const URL_HOSTNAMES: string[] = ["localhost", "127.0.0.1", "[::1]"];

/** Restricts credentials to an explicit browser-accessible API origin. */
export function normalizeApiOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid API origin configuration.");
  }

  const loopback: boolean = URL_HOSTNAMES.includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== "" ||
    value.includes("?") ||
    value.includes("#")
  ) {
    throw new Error("API origin requires HTTPS or loopback HTTP, without credentials, a path, query or fragment.");
  }
  return url.origin;
}

function readUser(data: unknown): AuthUser | null {
  if (!isObject(data) || !isObject(data.user)) {
    return null;
  }
  const user: JsonObject = data.user;
  if (
    typeof user.id !== "string" ||
    user.id === "" ||
    typeof user.email !== "string" ||
    user.email === "" ||
    typeof user.emailVerified !== "boolean" ||
    !(
      (user.status === "active" && user.emailVerified) ||
      (user.status === "pending_verification" && !user.emailVerified)
    )
  ) {
    return null;
  }
  const status: AuthUser["status"] = user.status === "active" ? "active" : "pending_verification";
  return { id: user.id, email: user.email, status, emailVerified: user.emailVerified };
}

function failure(response: Response, body: JsonObject, expected: ExpectedResponse): AuthFailure {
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
      !isObject(body.meta) ||
      body.meta.retryAfterSeconds !== seconds
    ) {
      return unexpected;
    }
    return { ok: false, reason: "rate-limited", retryAfterSeconds: seconds };
  }
  const reasons: Readonly<Record<string, FailureReason>> = {
    "400:2001": expected.invalidLink ? "invalid-link" : "invalid-input",
    "401:2002": "invalid-credentials",
    "401:2003": "auth-required",
    "403:2004": "forbidden",
    "503:3002": "unavailable",
    "500:3001": "unexpected",
  };
  const reason: FailureReason | undefined = reasons[`${response.status}:${String(body.code)}`];
  return reason === undefined ? unexpected : { ok: false, reason };
}

/** Creates a small typed client; Nest remains the only credential and session authority. */
export function createAuthClient(apiOrigin: string, fetcher: typeof fetch = fetch): AuthClient {
  const origin: string = normalizeApiOrigin(apiOrigin);

  async function send(
    path: string,
    method: "GET" | "POST",
    expected: ExpectedResponse & { caller: true },
    data?: unknown,
    signal?: AbortSignal,
  ): Promise<Outcome<{ user: AuthUser }>>;
  async function send(
    path: string,
    method: "GET" | "POST",
    expected: ExpectedResponse & { caller?: false },
    data?: unknown,
    signal?: AbortSignal,
  ): Promise<Outcome>;
  async function send(
    path: string,
    method: "GET" | "POST",
    expected: ExpectedResponse,
    data?: unknown,
    signal?: AbortSignal,
  ): Promise<Outcome<null | { user: AuthUser }>> {
    let response: Response;
    try {
      response = await fetcher(`${origin}${path}`, {
        method,
        credentials: "include",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal,
        ...(method === "POST"
          ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data ?? {}) }
          : {}),
      });
    } catch {
      return { ok: false, reason: "network" };
    }
    if (
      !response.headers
        .get("Cache-Control")
        ?.split(",")
        .some((value) => value.trim().toLowerCase() === "no-store")
    ) {
      return unexpected;
    }
    if (expected.status === 204 && response.status === 204) {
      return { ok: true, data: null };
    }
    if (response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return unexpected;
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return unexpected;
    }
    if (!isObject(body) || typeof body.code !== "number" || !Number.isInteger(body.code)) {
      return unexpected;
    }
    if (response.status !== expected.status || body.code !== expected.code) {
      return failure(response, body, expected);
    }
    if (expected.caller) {
      const user: AuthUser | null = readUser(body.data);
      return user === null ? unexpected : { ok: true, data: { user } };
    }
    return body.data === null ? { ok: true, data: null } : unexpected;
  }

  return {
    register: (input, signal) => send("/auth/register", "POST", { status: 202, code: 1002 }, input, signal),
    login: (input, signal) => send("/auth/login", "POST", { status: 200, code: 1001, caller: true }, input, signal),
    me: (signal) => send("/auth/me", "GET", { status: 200, code: 1001, caller: true }, undefined, signal),
    logout: (signal) => send("/auth/logout", "POST", { status: 204, code: 1001 }, {}, signal),
    logoutAll: (signal) => send("/auth/logout-all", "POST", { status: 204, code: 1001 }, {}, signal),
    confirmEmail: (token, signal) =>
      isVerificationToken(token)
        ? send(
            "/auth/email-verification/confirm",
            "POST",
            { status: 200, code: 1001, invalidLink: true },
            { token },
            signal,
          )
        : Promise.resolve({ ok: false, reason: "invalid-link" }),
    requestVerification: (signal) =>
      send("/auth/email-verification/request", "POST", { status: 202, code: 1002 }, {}, signal),
    requestPasswordReset: (email, signal) =>
      send("/auth/password-reset/request", "POST", { status: 202, code: 1002 }, { email }, signal),
    confirmPasswordReset: (input, signal) => {
      const isValid: boolean = isPasswordResetToken(input.token);
      if (isValid === false) {
        return Promise.resolve({ ok: false, reason: "invalid-link" });
      }
      return send(
        "/auth/password-reset/confirm",
        "POST",
        { status: 200, code: 1001 },
        { token: input.token, password: input.password },
        signal,
      );
    },
    changePassword: (input, signal) => {
      return send(
        "/auth/password/change",
        "POST",
        { status: 200, code: 1001 },
        { currentPassword: input.currentPassword, newPassword: input.newPassword },
        signal,
      );
    },
  };
}
