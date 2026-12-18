import type { SendingAccount } from "../../db/schema";
import { gmailProvider } from "./gmail";
import { testProvider } from "./test";
import type { EmailProvider } from "./types";

const registry: Record<SendingAccount["provider"], EmailProvider> = {
  gmail: gmailProvider,
  test: testProvider,
};

let override: EmailProvider | null = null;

export function getProvider(kind: SendingAccount["provider"]): EmailProvider {
  return override ?? registry[kind];
}

/** Tests only: route every send through a fake provider. */
export function setProviderOverride(p: EmailProvider | null) {
  override = p;
}

export * from "./types";
