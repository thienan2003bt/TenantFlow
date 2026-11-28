export class RateLimitError extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super("Request rate limit exceeded.");
    this.name = "RateLimitError";
  }
}
