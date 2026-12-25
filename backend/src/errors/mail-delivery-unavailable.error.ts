export class MailDeliveryUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("Email delivery is temporarily unavailable.", { cause });
    this.name = "MailDeliveryUnavailableError";
  }
}
