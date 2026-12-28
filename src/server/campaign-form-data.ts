import { desc, eq } from "drizzle-orm";
import { minuteToHHMM } from "@/lib/schedule";
import { usableAccounts } from "./accounts";
import { db } from "./db";
import { leadImports, type Campaign } from "./db/schema";
import { listTemplates } from "./templates";
import { env } from "./env";
import { getSettings } from "./settings";
import { localParts } from "@/lib/schedule";

export async function campaignFormOptions() {
  const [templates, accounts, imports] = await Promise.all([
    listTemplates(),
    usableAccounts(),
    db.select().from(leadImports).where(eq(leadImports.status, "completed")).orderBy(desc(leadImports.createdAt)).limit(50),
  ]);
  return {
    templates: templates.map((t) => ({ id: t.template.id, label: t.template.name })),
    accounts: accounts.map((a) => ({ id: a.id, email: a.email, displayName: a.displayName, provider: a.provider, status: a.status, dailyLimit: a.dailyLimit })),
    imports: imports.map((i) => ({ id: i.id, label: i.fileName, hint: `· ${(i.createdCount + i.updatedCount + i.unchangedCount).toLocaleString()} leads` })),
  };
}

export async function defaultCampaignValues() {
  const [s, accounts] = await Promise.all([getSettings(), usableAccounts()]);
  const wanted = env().DEFAULT_SENDING_ACCOUNT;
  const fallback = wanted ? accounts.filter((a) => a.email.toLowerCase() === wanted).map((a) => a.id) : [];
  return {
    name: "",
    description: "",
    templateId: null,
    sendingAccountIds: fallback as string[],
    timezone: s.defaultTimezone,
    windowStart: "09:00",
    windowEnd: "17:00",
    sendDays: [1, 2, 3, 4, 5],
    dailyLimit: 25,
    intervalSeconds: 300,
    scheduledAt: "",
  };
}

export function campaignToFormValues(c: Campaign, accountIds: string[]) {
  let scheduledAt = "";
  if (c.scheduledAt) {
    const p = localParts(c.scheduledAt, c.timezone);
    const pad = (n: number) => String(n).padStart(2, "0");
    scheduledAt = `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
  }
  return {
    name: c.name,
    description: c.description,
    templateId: c.templateId,
    sendingAccountIds: accountIds,
    timezone: c.timezone,
    windowStart: minuteToHHMM(c.windowStartMinute),
    windowEnd: minuteToHHMM(c.windowEndMinute),
    sendDays: c.sendDays,
    dailyLimit: c.dailyLimit,
    intervalSeconds: c.intervalSeconds,
    scheduledAt,
  };
}
