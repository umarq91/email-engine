import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { emailDomain, normalizeDomain, normalizeEmail } from "@/lib/email";
import { db, type Tx } from "./db";
import { generatedMessages, suppressions } from "./db/schema";

export type SuppressionEntry = { kind: "email" | "domain"; value: string };

/** Pure check used by tests and in-memory filtering. */
export function matchesSuppression(email: string, entries: SuppressionEntry[]): SuppressionEntry | null {
  const e = normalizeEmail(email);
  const d = emailDomain(e);
  return entries.find((s) => (s.kind === "email" && s.value === e) || (s.kind === "domain" && (d === s.value || d.endsWith(`.${s.value}`)))) ?? null;
}

/** SQL predicate: is `emailColumn` suppressed (by address, domain or parent domain)? */
export function suppressedSql(emailColumn: SQL | typeof generatedMessages.toEmail): SQL {
  return sql`exists (select 1 from ${suppressions} s where (s.kind = 'email' and s.value = ${emailColumn})
    or (s.kind = 'domain' and (split_part(${emailColumn}, '@', 2) = s.value or split_part(${emailColumn}, '@', 2) like '%.' || s.value)))`;
}

export async function findSuppression(email: string, tx?: Tx): Promise<SuppressionEntry | null> {
  const e = normalizeEmail(email);
  const d = emailDomain(e);
  const parents = d.split(".").map((_, i, parts) => parts.slice(i).join(".")).filter((p) => p.includes("."));
  const rows = await (tx ?? db)
    .select({ kind: suppressions.kind, value: suppressions.value })
    .from(suppressions)
    .where(
      or(
        and(eq(suppressions.kind, "email"), eq(suppressions.value, e)),
        and(eq(suppressions.kind, "domain"), inArray(suppressions.value, parents.length ? parents : [d])),
      ),
    );
  return matchesSuppression(e, rows);
}

/** Skip every not-yet-sent message to suppressed recipients. Returns how many were skipped. */
export async function skipSuppressedMessages(tx?: Tx, campaignId?: string): Promise<number> {
  const rows = await (tx ?? db)
    .update(generatedMessages)
    .set({ status: "skipped", statusReason: "suppressed", updatedAt: new Date() })
    .where(
      and(
        inArray(generatedMessages.status, ["pending", "approved", "rejected", "queued"]),
        campaignId ? eq(generatedMessages.campaignId, campaignId) : undefined,
        suppressedSql(generatedMessages.toEmail),
      ),
    )
    .returning({ id: generatedMessages.id });
  return rows.length;
}

export function parseSuppressionInput(raw: string): { entries: SuppressionEntry[]; invalid: string[] } {
  const entries: SuppressionEntry[] = [];
  const invalid: string[] = [];
  for (const token of raw.split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean)) {
    if (token.includes("@") && !token.startsWith("@")) {
      const e = normalizeEmail(token);
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) entries.push({ kind: "email", value: e });
      else invalid.push(token);
    } else {
      const d = normalizeDomain(token);
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) entries.push({ kind: "domain", value: d });
      else invalid.push(token);
    }
  }
  const seen = new Set<string>();
  return { entries: entries.filter((e) => !seen.has(`${e.kind}:${e.value}`) && seen.add(`${e.kind}:${e.value}`)), invalid };
}
