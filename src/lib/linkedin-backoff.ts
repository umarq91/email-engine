// Pure backoff math, kept out of linkedin-client.ts (which is server-only) so it can be unit tested directly.

/** Exponential backoff with jitter: grows with `attempt`, capped at `capMs`, jittered to half of the exponential value. */
export function backoffMs(attempt: number, baseMs = 2_000, capMs = 15 * 60_000): number {
  const exp = Math.min(capMs, baseMs * 2 ** attempt);
  return Math.round(exp / 2 + Math.random() * (exp / 2));
}
