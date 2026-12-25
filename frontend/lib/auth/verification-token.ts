export interface VerificationBrowser {
  location: Pick<Location, "pathname" | "search" | "hash">;
  history: Pick<History, "state" | "replaceState">;
}

/** Checks canonical base64url proof representing exactly 32 bytes. */
export function isVerificationToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value);
}

/** Captures proof in memory and scrubs query/fragment data from the current history entry. */
export function captureVerificationToken({ location, history }: VerificationBrowser): string | null {
  const fragment: string = location.hash;
  history.replaceState(history.state, "", location.pathname);
  const values: URLSearchParams = new URLSearchParams(fragment.replace(/^#/, ""));
  const entries: [string, string][] = Array.from(values.entries());
  if (entries.length !== 1 || entries[0][0] !== "token") {
    return null;
  }
  const token: string = entries[0][1];
  return isVerificationToken(token) ? token : null;
}
