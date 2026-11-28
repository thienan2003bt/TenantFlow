export class LoginRateLimitError extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super("Login rate limit exceeded.");
    this.name = "LoginRateLimitError";
  }
}
