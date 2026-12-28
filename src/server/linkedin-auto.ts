import "server-only";
import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { DEFAULT_LINKEDIN_TARGETS, draftFor, supportsMvpCampaign, type Sequence, type Step } from "@/lib/linkedin";
import { nodeById, nodeDraft, type SequenceGraph } from "@/lib/linkedin-flow";
import { db, type Tx } from "./db";
import { linkedinCampaigns as campaigns, linkedinPeople as people, linkedinTargets } from "./db/schema";
import { logger } from "./logger";
import { blocked, recordLinkedIn, sendLinkedInInvite, sendLinkedInMessage } from "./linkedin";

// Autonomous sending: picks at most one due, eligible person per tick and sends to them with no human click,
// for campaigns the operator has explicitly opted in (`linkedinCampaigns.automationEnabled` — an existing,
// previously-unused column left over from an earlier, abandoned automation design; repurposed here rather
// than adding a new one). This is a deliberate, explicitly-requested escalation from "a human confirms every
// send" to "the account sends by itself while unattended" — real ToS/ban risk with no one watching in real
// time. It exists only because the user asked for it after being told exactly that trade-off.
//
// Reuses `sendLinkedInInvite` / `sendLinkedInMessage` completely unchanged — every safety check built into
// those (exact-name/profileId targeting, live connection-status gating, the email-required detection, the
// reconciliation path) applies here exactly as it does to a manual click. This file only decides *when* and
// *whether* to call them, never how a send itself is carried out.
//
// Assumes a single worker process runs this tick (see `src/worker/index.ts`), unlike the email dispatcher,
// which is explicitly built to run from several copies. The advisory lock below only serializes the
// candidate-selection query across processes if more than one ever does run; it does NOT protect against two
// processes both picking the same candidate and sending to them twice, since the lock is released (the
// transaction ends) before the slow, out-of-transaction browser send begins. Run more than one copy of this
// tick only after adding real cross-process claiming — the single-account, single-operator assumption
// threaded through `linkedin-client.ts` and `linkedin-browser.ts` has never supported more than one.
const AUTO_LOCK_KEY = 74_201_338;

const AUTOMATABLE_STEPS: Step[] = ["invite", "message", "follow_up"];

type Candidate = {
  id: string; version: number; userId: string; campaignId: string; step: Step; dueAt: Date;
  activeNodeId: string | null; profileUrl: string; firstName: string; lastName: string; company: string;
  email: string; connected: boolean; sequence: Sequence; graph: SequenceGraph | null;
};

async function targetHeadroom(tx: Tx, userId: string, now: Date) {
  const [sent] = await tx.select({
    requestsSent: sql<number>`count(*) filter (where h->>'event' = 'sent' and h->>'step' = 'invite')`.mapWith(Number),
    messagesSent: sql<number>`count(*) filter (where h->>'event' = 'sent' and h->>'step' in ('message', 'follow_up'))`.mapWith(Number),
  }).from(people).innerJoin(campaigns, eq(people.campaignId, campaigns.id))
    .innerJoin(sql`lateral jsonb_array_elements(${people.history}) h`, sql`true`)
    .where(and(eq(campaigns.userId, userId), sql`(h->>'at')::timestamptz >= ${now.toISOString()}::timestamptz - interval '24 hours'`));
  const [t] = await tx.select({ requests: linkedinTargets.requests, messages: linkedinTargets.messages })
    .from(linkedinTargets).where(eq(linkedinTargets.userId, userId));
  const targets = t ?? DEFAULT_LINKEDIN_TARGETS;
  return {
    requests: targets.requests - (sent?.requestsSent ?? 0),
    messages: targets.messages - (sent?.messagesSent ?? 0),
  };
}

async function pickCandidate(tx: Tx, now: Date): Promise<Candidate | null> {
  const [lock] = await tx.execute<{ locked: boolean }>(sql`select pg_try_advisory_xact_lock(${AUTO_LOCK_KEY}) as locked`);
  if (!lock?.locked) return null;

  const due = await tx.select({
    id: people.id, version: people.version, userId: campaigns.userId, campaignId: campaigns.id,
    step: people.step, dueAt: people.dueAt, activeNodeId: people.activeNodeId, profileUrl: people.profileUrl,
    firstName: people.firstName, lastName: people.lastName, company: people.company, email: people.email,
    connected: people.connected,
    plan: campaigns.plan, mode: campaigns.mode, sequence: campaigns.sequence, graph: campaigns.graph,
  }).from(people).innerJoin(campaigns, eq(people.campaignId, campaigns.id))
    .where(and(
      eq(campaigns.automationEnabled, true), eq(campaigns.paused, false),
      sql`${campaigns.stoppedAt} is null`,
      inArray(people.step, AUTOMATABLE_STEPS), lte(people.dueAt, now),
      sql`not ${blocked}`,
    ))
    .orderBy(people.dueAt, people.id)
    .limit(50);

  const headroomByUser = new Map<string, Awaited<ReturnType<typeof targetHeadroom>>>();
  for (const row of due) {
    if (!supportsMvpCampaign(row)) continue;
    let headroom = headroomByUser.get(row.userId);
    if (!headroom) { headroom = await targetHeadroom(tx, row.userId, now); headroomByUser.set(row.userId, headroom); }
    const available = row.step === "invite" ? headroom.requests : headroom.messages;
    if (available <= 0) continue;
    return row;
  }
  return null;
}

export type AutoTickResult =
  | { picked: false }
  | { picked: true; personId: string; outcome: "sent" | "reconciled" | "failed"; detail: string };

/** One autonomous-sending pass: picks at most one due, eligible, target-permitting person and sends to
 * them with `sendLinkedInInvite` / `sendLinkedInMessage`, exactly as a human clicking "Send automatically"
 * would. On failure, records the error on the person (surfaced in the UI) and pushes their due date forward
 * a day via the existing `snooze` event, so a permanently-failing profile isn't retried every tick. */
export async function linkedinAutoTick(now = new Date()): Promise<AutoTickResult> {
  const candidate = await db.transaction((tx) => pickCandidate(tx, now));
  if (!candidate) return { picked: false };

  const node = candidate.graph && nodeById(candidate.graph, candidate.activeNodeId);
  const draft = node ? nodeDraft(node, candidate) : draftFor(candidate.step, candidate.sequence, candidate);

  try {
    if (candidate.step === "invite") {
      const result = await sendLinkedInInvite(candidate.userId, candidate.id, candidate.version, draft.body);
      logger.info("linkedin auto-send: invite", { personId: candidate.id, outcome: result.outcome });
      // Clear a stale error from an earlier failed attempt, now that this one succeeded.
      await db.update(people).set({ automationError: null }).where(eq(people.id, candidate.id));
      return { picked: true, personId: candidate.id, outcome: result.outcome === "sent" ? "sent" : "reconciled", detail: result.outcome };
    }
    await sendLinkedInMessage(candidate.userId, candidate.id, candidate.version, draft.body);
    logger.info("linkedin auto-send: message", { personId: candidate.id, step: candidate.step });
    await db.update(people).set({ automationError: null }).where(eq(people.id, candidate.id));
    return { picked: true, personId: candidate.id, outcome: "sent", detail: "sent" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Automated send failed.";
    logger.error("linkedin auto-send failed", { personId: candidate.id, error: message });
    await db.update(people).set({ automationError: message }).where(eq(people.id, candidate.id));
    try {
      await recordLinkedIn(candidate.userId, { id: candidate.id, version: candidate.version, event: "snooze" });
    } catch (snoozeError) {
      // The version may already have moved on (e.g. a human acted on this person in the meantime) — fine,
      // there's nothing stale left to push forward.
      logger.info("linkedin auto-send: snooze skipped", { personId: candidate.id, reason: snoozeError instanceof Error ? snoozeError.message : snoozeError });
    }
    return { picked: true, personId: candidate.id, outcome: "failed", detail: message };
  }
}
