import type { SendingAccount } from "../../db/schema";

/**
 * How a failed send should be handled. The send processor maps each kind to a state change;
 * providers only classify.
 */
export type SendErrorKind =
  /** Credentials revoked/expired: stop using the account until a person reconnects it. */
  | "auth"
  /** Provider throttling or quota exhausted: pause the account until `retryAfter`. */
  | "rate_limited"
  /** Temporary failure, nothing was sent: safe to retry. */
  | "transient"
  /** Will never succeed for this message (bad recipient, rejected content). */
  | "permanent"
  /** The request may have reached the provider: do NOT retry automatically (duplicate risk). */
  | "unknown_outcome";

export class SendError extends Error {
  constructor(
    public readonly kind: SendErrorKind,
    public readonly code: string,
    message: string,
    public readonly retryAfter?: Date,
  ) {
    super(message);
    this.name = "SendError";
  }
}

export type SendResult = { providerMessageId: string; providerThreadId?: string; simulated: boolean };

export interface EmailProvider {
  readonly kind: SendingAccount["provider"];
  send(account: SendingAccount, raw: string, meta: { messageId: string; to: string }): Promise<SendResult>;
}
