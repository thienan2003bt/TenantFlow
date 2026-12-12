const PASSWORD_RESET_TOKEN_PATTERN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

export interface PasswordResetBrowser {
  location: Pick<Location, "pathname" | "search" | "hash">;
  history: Pick<History, "state" | "replaceState">;
}

/** Checks canonical base64url proof representing exactly 32 bytes. */
export function isPasswordResetToken(value: unknown): value is string {
  return typeof value === "string" && value.length === 43 && PASSWORD_RESET_TOKEN_PATTERN.test(value) === true;
}

/** Captures fragment proof and removes query and fragment data from history. */
export function capturePasswordResetToken({ location, history }: PasswordResetBrowser): string | null {
  const fragment: string = location.hash;
  history.replaceState(history.state, "", location.pathname);

  const values: URLSearchParams = new URLSearchParams(fragment.replace(/^#/, ""));
  const entries: [string, string][] = Array.from(values.entries());
  if (entries.length !== 1 || entries[0][0] !== "token") {
    return null;
  }

  const token: string = entries[0][1];
  return isPasswordResetToken(token) ? token : null;
}

/** Checks password code-point length and rejects unpaired UTF-16 surrogates. */
export function hasValidResetPasswordLength(password: string): boolean {
  const characters: string[] = Array.from(password);
  if (characters.length < 8 || characters.length > 128) {
    return false;
  }

  return characters.every((character: string): boolean => {
    const code: number = character.codePointAt(0)!;
    return code < 0xd800 || code > 0xdfff;
  });
}
