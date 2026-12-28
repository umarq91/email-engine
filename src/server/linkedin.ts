import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { isValidEmail } from "@/lib/email";
import {
  advance, canonicalProfile, DEFAULT_LINKEDIN_TARGETS, draftFor, events, LinkedInError, MAX_LINKEDIN_TARGET,
  parseProspects, reviewProspects, sentiments, supportsMvpCampaign, validateDraft,
  type Prospect,
} from "@/lib/linkedin";
import {
  conditions, confirmedOpenProfile, factsFor, MAX_NODES, nodeDraft, nodeTypes, sequenceForCampaign, sequenceGraphFromLegacy, settle,
  transition, validateSequenceGraph, type SequenceGraph,
} from "@/lib/linkedin-flow";
import { bulkEvents, nodeFor, trackingGraph } from "@/lib/linkedin-tracking";
import type { HistoryItem, SavedSequence, Workspace } from "@/lib/linkedin-types";
import { audit } from "./audit";
import { db, type Tx } from "./db";
import {
  leadImportItems, leadImports, leads, linkedinCampaigns as campaigns, linkedinIdentities,
  linkedinPeople as people, linkedinTargets, linkedinSequences, users, type Lead,
} from "./db/schema";
import { LinkedInClientError, resolveProfile } from "./linkedin-client";
import { sendConnectionRequestInBrowser, sendMessageInBrowser } from "./linkedin-browser";
import { linkedinConfigured } from "./linkedin-identity";
import { authorizedFullSession, coolingDownMessage, getLinkedInSession } from "./linkedin-session";
import { findSuppression, suppressedSql } from "./suppression";

const name = z.string().trim().min(1).max(120);
const days = z.number().int().min(1).max(90);
const short = z.string().trim().max(500);
const long = z.string().trim().max(4000);
const addPeopleSchema = z.object({
  csv: z.string().trim().max(500_000),
  skipInvalid: z.boolean().default(false),
  importId: z.union([z.literal(""), z.literal("all"), z.uuid()]),
});

const createSchema = z.object({
  name, senderName: name, senderUrl: short, plan: z.literal("basic"),
  mode: z.literal("connect"),
  sequence: z.object({
    invite: short, message: long, followUp: long, inmailSubject: z.string().max(0), inmailBody: z.string().max(0),
    checkDays: days, followUpDays: days,
  }),
  sequenceId: z.uuid().optional(),
  graph: z.unknown().optional(),
  csv: z.string().trim().max(500_000),
  skipInvalid: z.boolean().default(false),
  importId: z.union([z.literal(""), z.literal("all"), z.uuid()]),
});

const note = z.string().trim().max(2000, "Keep notes under 2,000 characters.");
const link = z.union([z.literal(""), z.url({ protocol: /^https?$/, error: "Use a full link starting with https://" }).max(1000)]);
const recordSchema = z.object({
  id: z.uuid(), version: z.number().int().nonnegative(), event: z.enum(events),
  subject: short.optional(), body: long.optional(),
  /** When it happened on LinkedIn, if not just now. */
  at: z.iso.datetime().optional(),
  note: note.optional(), link: link.optional(), sentiment: z.enum(sentiments).optional(),
});
const personKey = recordSchema.pick({ id: true, version: true });
const detailsSchema = personKey.extend({ index: z.number().int().nonnegative(), note, link, sentiment: z.enum(sentiments).optional() });
const bulkSchema = z.object({
  campaignId: z.uuid(), nodeId: z.string().max(64), event: z.enum(events), people: z.array(personKey).min(1).max(500),
});
const syncSchema = z.array(personKey.extend({
  event: z.enum(["accepted", "replied"]),
})).min(1).max(500);

// Evaluate exclusions at read time and before actions that initiate new work.
// A LinkedIn profile does not need a deliverable email address.
export const blocked = sql<boolean>`(
  ${suppressedSql(sql`${people.email}`)}
  or exists (select 1 from leads l where (l.id = ${people.leadId} or l.email = ${people.email})
    and (l.excluded or l.email <> ${people.email} or ${suppressedSql(sql`l.email`)}))
)`;

const targetSchema = z.object({
  requests: z.number().int().min(0).max(MAX_LINKEDIN_TARGET),
  messages: z.number().int().min(0).max(MAX_LINKEDIN_TARGET),
});

const nodeId = z.string().max(64);
/** Only the known fields survive, so nothing else can be stored inside a saved sequence. */
const graphSchema = z.object({
  version: z.literal(1), startNodeId: nodeId,
  nodes: z.array(z.object({
    id: nodeId, type: z.enum(nodeTypes), label: z.string().trim().max(100), body: long.optional(),
    delayDays: z.number().int().min(0).max(90).optional(), condition: z.enum(conditions).optional(),
  })).max(MAX_NODES),
  edges: z.array(z.object({ from: nodeId, to: nodeId, outcome: z.enum(["yes", "no", "next"]).optional() })).max(MAX_NODES),
});
const parseGraph = (input: unknown): SequenceGraph => validateSequenceGraph(graphSchema.parse(input));

const saveSequenceSchema = z.object({ id: z.uuid().optional(), name, graph: z.unknown() });

export async function saveLinkedInSequence(userId: string, input: unknown): Promise<string> {
  const value = saveSequenceSchema.parse(input);
  const graph = parseGraph(value.graph);
  const fields = { name: value.name, graph, sequence: sequenceForCampaign(graph) };
  return db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    const [taken] = await tx.select({ id: linkedinSequences.id }).from(linkedinSequences)
      .where(and(eq(linkedinSequences.userId, userId), eq(linkedinSequences.name, value.name)));
    if (taken && taken.id !== value.id) throw new LinkedInError("You already have a sequence with this name.");
    const [saved] = value.id
      ? await tx.update(linkedinSequences).set({ ...fields, updatedAt: new Date() })
        .where(and(eq(linkedinSequences.id, value.id), eq(linkedinSequences.userId, userId))).returning({ id: linkedinSequences.id })
      : await tx.insert(linkedinSequences).values({ userId, ...fields }).returning({ id: linkedinSequences.id });
    if (!saved) throw new LinkedInError("Saved sequence unavailable.");
    await audit({ userId, action: value.id ? "linkedin.sequence_updated" : "linkedin.sequence_saved",
      entityType: "linkedin_sequence", entityId: saved.id }, tx);
    return saved.id;
  });
}

/** Campaigns hold their own copy, so deleting a saved sequence never affects people already in one. */
export async function deleteLinkedInSequence(userId: string, sequenceId: string) {
  const id = z.uuid().parse(sequenceId);
  await db.transaction(async (tx) => {
    const [row] = await tx.delete(linkedinSequences)
      .where(and(eq(linkedinSequences.id, id), eq(linkedinSequences.userId, userId))).returning({ id: linkedinSequences.id });
    if (!row) throw new LinkedInError("Saved sequence unavailable.");
    await audit({ userId, action: "linkedin.sequence_deleted", entityType: "linkedin_sequence", entityId: id }, tx);
  });
}

export async function getLinkedInSequences(userId: string): Promise<SavedSequence[]> {
  const rows = await db.select({ id: linkedinSequences.id, name: linkedinSequences.name, sequence: linkedinSequences.sequence,
    graph: linkedinSequences.graph, updatedAt: linkedinSequences.updatedAt }).from(linkedinSequences)
    .where(eq(linkedinSequences.userId, userId)).orderBy(desc(linkedinSequences.updatedAt));
  return rows.map((row) => ({ ...row, graph: row.graph ?? sequenceGraphFromLegacy(row.sequence), updatedAt: row.updatedAt.toISOString() }));
}

export async function updateLinkedInTargets(userId: string, input: unknown): Promise<void> {
  const targets = targetSchema.parse(input);
  await db.transaction(async (tx) => {
    await tx.insert(linkedinTargets).values({ userId, ...targets }).onConflictDoUpdate({
      target: linkedinTargets.userId, set: { ...targets, updatedAt: new Date() },
    });
    await audit({ userId, action: "linkedin.targets_updated", entityType: "linkedin_targets", entityId: userId,
      metadata: targets }, tx);
  });
}

const requested = sql`${people.history} @> '[{"event":"sent","step":"invite"}]'::jsonb`;
const accepted = sql`${people.history} @> '[{"event":"accepted"}]'::jsonb`;
const replied = sql`(${people.step} = 'replied' or ${people.history} @> '[{"event":"replied"}]'::jsonb)`;
const interested = sql`${people.history} @> '[{"event":"replied","sentiment":"interested"}]'::jsonb`;
const messaged = sql`${people.history} @> '[{"event":"sent","step":"message"}]'::jsonb`;
const sentRecently = sql`h->>'event' = 'sent'`;

export async function getWorkspace(userId: string, campaignId?: string): Promise<Workspace> {
  const [summaries, imports, sequences, [identity], [savedTargets], [activity], session] = await Promise.all([
    db.select({
      id: campaigns.id, name: campaigns.name, senderName: campaigns.senderName, senderUrl: campaigns.senderUrl,
      plan: campaigns.plan, mode: campaigns.mode, sequence: campaigns.sequence, graph: campaigns.graph, paused: campaigns.paused,
      automationEnabled: campaigns.automationEnabled,
      stoppedAt: campaigns.stoppedAt,
      total: count(people.id),
      due: sql<number>`count(*) filter (where not ${campaigns.paused}
        and ${people.step} not in ('done','replied','stopped') and ${people.dueAt} <= now()
        and not ${blocked})`.mapWith(Number),
      replies: sql<number>`count(*) filter (where ${replied})`.mapWith(Number),
      requested: sql<number>`count(*) filter (where ${requested})`.mapWith(Number),
      accepted: sql<number>`count(*) filter (where ${requested} and ${accepted})`.mapWith(Number),
      messaged: sql<number>`count(*) filter (where ${messaged})`.mapWith(Number),
      interested: sql<number>`count(*) filter (where ${interested})`.mapWith(Number),
      pending: sql<number>`count(*) filter (where ${people.step} = 'waiting')`.mapWith(Number),
    }).from(campaigns).leftJoin(people, eq(people.campaignId, campaigns.id))
      .where(eq(campaigns.userId, userId)).groupBy(campaigns.id).orderBy(desc(campaigns.createdAt)),
    db.select({ id: leadImports.id, fileName: leadImports.fileName }).from(leadImports)
      .where(eq(leadImports.status, "completed")).orderBy(desc(leadImports.createdAt)),
    getLinkedInSequences(userId),
    db.select({ name: linkedinIdentities.name, email: linkedinIdentities.email }).from(linkedinIdentities)
      .where(eq(linkedinIdentities.userId, userId)),
    db.select({ requests: linkedinTargets.requests, messages: linkedinTargets.messages }).from(linkedinTargets)
      .where(eq(linkedinTargets.userId, userId)),
    // Counted from history rather than the audit log, so undone and backdated records count correctly.
    db.select({
      requestsSent: sql<number>`count(*) filter (where ${sentRecently} and h->>'step' = 'invite')`.mapWith(Number),
      messagesSent: sql<number>`count(*) filter (where ${sentRecently} and h->>'step' in ('message', 'follow_up'))`.mapWith(Number),
      tasksDone: sql<number>`count(*) filter (where h->>'event' = 'completed')`.mapWith(Number),
    }).from(people).innerJoin(campaigns, eq(people.campaignId, campaigns.id))
      .innerJoin(sql`lateral jsonb_array_elements(${people.history}) h`, sql`true`)
      .where(and(eq(campaigns.userId, userId), sql`(h->>'at')::timestamptz >= now() - interval '24 hours'`)),
    getLinkedInSession(userId),
  ]);
  const rows = summaries.map((c) => {
    const supported = supportsMvpCampaign(c);
    return { ...c, stoppedAt: c.stoppedAt?.toISOString() ?? null, supported, due: supported ? c.due : 0 };
  });
  const selected = rows.find((c) => c.id === campaignId) ?? rows[0] ?? null;
  const contacts = selected ? await db.select({ person: people, blocked }).from(people)
    .where(eq(people.campaignId, selected.id)).orderBy(asc(people.dueAt), asc(people.id)) : [];
  return {
    now: Date.now(),
    campaigns: rows, selected, imports, identity: identity ?? null, oauthConfigured: linkedinConfigured(), session,
    sequences,
    targets: { ...(savedTargets ?? DEFAULT_LINKEDIN_TARGETS), requestsSent: activity?.requestsSent ?? 0,
      messagesSent: activity?.messagesSent ?? 0, tasksDone: activity?.tasksDone ?? 0, window: "rolling24h" },
    people: contacts.map(({ person, blocked }) => ({
      id: person.id, leadId: person.leadId, profileUrl: person.profileUrl, firstName: person.firstName,
      lastName: person.lastName, email: person.email, company: person.company, connected: person.connected,
      step: person.step, activeNodeId: person.activeNodeId ?? null, version: person.version, history: person.history, blocked,
      dueAt: person.dueAt.toISOString(), handedOffAt: person.handedOffAt?.toISOString() ?? null,
      automationError: person.automationError,
    })),
  };
}

function profileOf(lead: Lead) {
  // Previously the general CSV importer sometimes mapped LinkedIn URL to website.
  for (const [key, value] of Object.entries(lead.customFields)) {
    if (/linkedin|profile_?url/i.test(key)) {
      const profile = canonicalProfile(value);
      if (profile) return profile;
    }
  }
  return canonicalProfile(lead.website ?? "");
}

async function audience(tx: Tx, csv: string, importId: string, skipInvalid: boolean) {
  if (Boolean(csv) === Boolean(importId)) throw new LinkedInError("Choose one source for your audience.");
  const input = csv ? parseProspects(csv, skipInvalid) : [];
  const byUrl = new Map<string, Lead>();
  const byEmail = new Map<string, Lead>();
  const urls = new Set(input.map((p) => p.profileUrl));
  const emails = input.map((p) => p.email).filter(Boolean);
  // Scan only potential profile fields and exact email matches, in bounded pages.
  const scope = importId && importId !== "all"
    ? inArray(leads.id, tx.select({ id: leadImportItems.leadId }).from(leadImportItems)
      .where(eq(leadImportItems.importId, importId))) : undefined;
  let after = "";
  while (true) {
    const batch: Lead[] = await tx.select().from(leads).where(and(scope,
      after ? sql`${leads.id} > ${after}::uuid` : undefined,
      sql`(${leads.customFields}::text ilike '%linkedin.com/in/%' or ${leads.website} ilike '%linkedin.com/in/%'
        or ${inArray(leads.email, emails)})`,
    )).orderBy(asc(leads.id)).limit(500);
    for (const lead of batch) {
      const url = profileOf(lead);
      if (emails.includes(lead.email)) byEmail.set(lead.email, lead);
      if (!url || (csv && !urls.has(url))) continue;
      if (byUrl.has(url)) throw new LinkedInError("Multiple workspace leads share a profile. Resolve the duplicate first.");
      byUrl.set(url, lead);
      if (byUrl.size > 500) throw new LinkedInError("Choose a smaller import with up to 500 profiles.");
      if (!csv) {
        input.push({
          profileUrl: url, firstName: lead.firstName ?? "", lastName: lead.lastName ?? "",
          company: lead.company ?? "", email: lead.email,
          connected: Boolean(lead.customFields.connected_on) || /^(yes|1|true|1st)$/i.test(lead.customFields.connected ?? ""),
        });
      }
    }
    if (batch.length < 500) break;
    after = batch[batch.length - 1].id;
  }
  if (!input.length) throw new LinkedInError("No LinkedIn profiles found. Import a LinkedIn URL column as a custom field.");
  return input.map((p) => {
    const lead = byUrl.get(p.profileUrl) ?? byEmail.get(p.email);
    if (!lead) return { ...p, leadId: null };
    const url = profileOf(lead);
    if ((url && url !== p.profileUrl) || (p.email && p.email !== lead.email)) {
      throw new LinkedInError("A profile and email disagree with your existing leads. Check the imported addresses.");
    }
    return {
      ...p, leadId: lead.id, email: lead.email, firstName: p.firstName || lead.firstName || "",
      lastName: p.lastName || lead.lastName || "", company: p.company || lead.company || "",
    };
  });
}

export async function createLinkedInCampaign(userId: string, input: unknown) {
  const { csv, importId, skipInvalid, sequenceId, graph: rawGraph, ...settings } = createSchema.parse(input);
  let graph = rawGraph ? parseGraph(rawGraph) : undefined;
  if (sequenceId) {
    const [saved] = await db.select({ graph: linkedinSequences.graph, sequence: linkedinSequences.sequence })
      .from(linkedinSequences).where(and(eq(linkedinSequences.id, sequenceId), eq(linkedinSequences.userId, userId)));
    if (!saved) throw new LinkedInError("Choose one of your saved sequences.");
    graph = validateSequenceGraph(saved.graph ?? sequenceGraphFromLegacy(saved.sequence));
  }
  if (graph) settings.sequence = sequenceForCampaign(graph);
  const issues = csv ? reviewProspects(csv).skipped : [];
  const skipped = issues.length;
  if (skipped && !skipInvalid) {
    const issue = issues[0];
    throw new LinkedInError(`${issue.message} Review the skipped rows and confirm continuing with ready profiles.`);
  }
  const senderUrl = canonicalProfile(settings.senderUrl);
  if (!senderUrl) throw new LinkedInError("Use your personal LinkedIn /in/ profile URL.");
  const { sequence } = settings;
  return db.transaction(async (tx) => {
    // Serialise campaign creation for this operator so a profile cannot be
    // re-enrolled merely because its previous task completed or was stopped.
    const [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    if (!owner) throw new LinkedInError("Operator unavailable.");
    const priorCampaigns = await tx.select().from(campaigns).where(eq(campaigns.userId, userId));
    if (priorCampaigns.some((c) => supportsMvpCampaign(c) && c.senderUrl !== senderUrl)) {
      throw new LinkedInError("Use the same sender profile as your existing LinkedIn campaigns.");
    }
    const list = await audience(tx, csv, importId, skipInvalid);
    const prior = await tx.select({ profile: people.profileUrl }).from(people)
      .innerJoin(campaigns, eq(people.campaignId, campaigns.id))
      .where(and(eq(campaigns.userId, userId), inArray(people.profileUrl, list.map((p) => p.profileUrl))));
    const seen = new Set(prior.map(({ profile }) => profile));
    const fresh = list.filter((p) => !seen.has(p.profileUrl));
    if (!fresh.length) throw new LinkedInError("These profiles already appear in your LinkedIn campaigns.");
    const [campaign] = await tx.insert(campaigns).values({
      ...settings, graph: graph ?? null, senderUrl, userId,
    }).returning();
    const now = new Date();
    const entries = fresh.map((p: Prospect & { leadId: string | null }, i) => {
      if (p.profileUrl === senderUrl) throw new LinkedInError("Remove your sender profile from the audience.");
      // A CSV connection flag is only a hint. The operator confirms the
      // connection on LinkedIn before an initial message becomes actionable.
      try {
        if (graph) for (const node of graph.nodes) nodeDraft(node, p);
        else {
          draftFor("invite", sequence, p);
          draftFor("message", sequence, p);
          draftFor("follow_up", sequence, p);
        }
      } catch (err) {
        if (err instanceof LinkedInError) throw new LinkedInError(`Profile ${i + 1}: ${err.message}`);
        throw err;
      }
      const position = graph
        ? settle(graph, graph.startNodeId, factsFor({ ...p, connected: false, history: [] }), now)
        : { step: "invite" as const, dueAt: now, activeNodeId: null };
      return { ...p, connected: false, campaignId: campaign.id, ...position };
    });
    const added = await tx.insert(people).values(entries).onConflictDoNothing().returning({ id: people.id });
    if (!added.length) throw new LinkedInError("These profiles already have an active or paused LinkedIn campaign.");
    await audit({ userId, action: "linkedin.created", entityType: "linkedin_campaign", entityId: campaign.id,
      metadata: { count: added.length, duplicates: list.length - added.length, skipped } }, tx);
    return { id: campaign.id, added: added.length, duplicates: list.length - added.length, skipped };
  });
}

export async function addLinkedInPeople(userId: string, id: string, input: unknown) {
  const { csv, importId, skipInvalid } = addPeopleSchema.parse(input);
  const campaignId = z.uuid().parse(id);
  const issues = csv ? reviewProspects(csv).skipped : [];
  const skipped = issues.length;
  if (skipped && !skipInvalid) {
    const issue = issues[0];
    throw new LinkedInError(`${issue.message} Review the skipped rows and confirm continuing with ready profiles.`);
  }
  return db.transaction(async (tx) => {
    // Same per-operator lock as creation, so a profile can't be enrolled twice by a concurrent request.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    const [campaign] = await tx.select().from(campaigns)
      .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, userId))).for("update");
    if (!campaign) throw new LinkedInError("Campaign unavailable.");
    if (campaign.stoppedAt) throw new LinkedInError("This campaign has been stopped permanently. Start a new one instead.");
    if (!supportsMvpCampaign(campaign)) throw new LinkedInError("This older campaign can't take new profiles. Start a new campaign instead.");
    const graph = campaign.graph ? validateSequenceGraph(campaign.graph) : undefined;
    const { sequence } = campaign;
    const list = await audience(tx, csv, importId, skipInvalid);
    const prior = await tx.select({ profile: people.profileUrl }).from(people)
      .innerJoin(campaigns, eq(people.campaignId, campaigns.id))
      .where(and(eq(campaigns.userId, userId), inArray(people.profileUrl, list.map((p) => p.profileUrl))));
    const seen = new Set(prior.map(({ profile }) => profile));
    const fresh = list.filter((p) => !seen.has(p.profileUrl));
    if (!fresh.length) throw new LinkedInError("These profiles already appear in your LinkedIn campaigns.");
    const now = new Date();
    const entries = fresh.map((p: Prospect & { leadId: string | null }, i) => {
      if (p.profileUrl === campaign.senderUrl) throw new LinkedInError("Remove your sender profile from the audience.");
      try {
        if (graph) for (const node of graph.nodes) nodeDraft(node, p);
        else {
          draftFor("invite", sequence, p);
          draftFor("message", sequence, p);
          draftFor("follow_up", sequence, p);
        }
      } catch (err) {
        if (err instanceof LinkedInError) throw new LinkedInError(`Profile ${i + 1}: ${err.message}`);
        throw err;
      }
      const position = graph
        ? settle(graph, graph.startNodeId, factsFor({ ...p, connected: false, history: [] }), now)
        : { step: "invite" as const, dueAt: now, activeNodeId: null };
      return { ...p, connected: false, campaignId: campaign.id, ...position };
    });
    const added = await tx.insert(people).values(entries).onConflictDoNothing().returning({ id: people.id });
    if (!added.length) throw new LinkedInError("These profiles already have an active or paused LinkedIn campaign.");
    await audit({ userId, action: "linkedin.people_added", entityType: "linkedin_campaign", entityId: campaign.id,
      metadata: { count: added.length, duplicates: list.length - added.length, skipped } }, tx);
    return { added: added.length, duplicates: list.length - added.length, skipped };
  });
}

export async function pauseLinkedInCampaign(userId: string, id: string, paused: boolean) {
  await db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    const [current] = await tx.select().from(campaigns)
      .where(and(eq(campaigns.id, z.uuid().parse(id)), eq(campaigns.userId, userId))).for("update");
    if (current?.stoppedAt) throw new LinkedInError("This campaign has been stopped permanently.");
    const [row] = await tx.update(campaigns).set({ paused: z.boolean().parse(paused) })
      .where(and(eq(campaigns.id, z.uuid().parse(id)), eq(campaigns.userId, userId))).returning({ id: campaigns.id });
    if (!row) throw new LinkedInError("Campaign unavailable.");
    await audit({ userId, action: paused ? "linkedin.paused" : "linkedin.resumed",
      entityType: "linkedin_campaign", entityId: id }, tx);
  });
}

/** Turns unattended autonomous sending on or off for this campaign (see `linkedin-auto.ts`'s
 * `linkedinAutoTick`, which only ever acts on campaigns with this flag set). Off by default; this never
 * flips itself on. */
export async function setLinkedInAutomation(userId: string, id: string, automated: boolean) {
  await db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    const [current] = await tx.select().from(campaigns)
      .where(and(eq(campaigns.id, z.uuid().parse(id)), eq(campaigns.userId, userId))).for("update");
    if (!current) throw new LinkedInError("Campaign unavailable.");
    if (current.stoppedAt) throw new LinkedInError("This campaign has been stopped permanently.");
    await tx.update(campaigns).set({ automationEnabled: z.boolean().parse(automated) })
      .where(and(eq(campaigns.id, current.id), eq(campaigns.userId, userId)));
    await audit({ userId, action: automated ? "linkedin.automation_enabled" : "linkedin.automation_disabled",
      entityType: "linkedin_campaign", entityId: id }, tx);
  });
}

/** Serialize with confirmations to prevent a stale form from reviving stopped tasks. */
export async function stopLinkedInCampaign(userId: string, campaignId: string) {
  const id = z.uuid().parse(campaignId);
  await db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    const [campaign] = await tx.select().from(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.userId, userId))).for("update");
    if (!campaign) throw new LinkedInError("Campaign unavailable.");
    if (campaign.stoppedAt) return;
    const now = new Date();
    await tx.update(campaigns).set({ paused: true, stoppedAt: now }).where(eq(campaigns.id, id));
    const stopped = await tx.update(people).set({
      step: "stopped", version: sql`${people.version} + 1`,
      history: sql`${people.history} || jsonb_strip_nulls(jsonb_build_object('event', 'stop', 'step', ${people.step},
        'at', ${now.toISOString()}::text, 'subject', '', 'body', '', 'nodeId', ${people.activeNodeId}))`,
    }).where(and(eq(people.campaignId, id), sql`${people.step} not in ('done', 'replied', 'stopped')`))
      .returning({ id: people.id });
    await audit({ userId, action: "linkedin.stopped", entityType: "linkedin_campaign", entityId: id,
      metadata: { count: stopped.length } }, tx);
  });
}

async function lockPerson(tx: Tx, userId: string, id: string, version: number) {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
  const [row] = await tx.select({ person: people, campaign: campaigns, blocked }).from(people)
    .innerJoin(campaigns, eq(people.campaignId, campaigns.id))
    .where(and(eq(people.id, id), eq(campaigns.userId, userId))).for("update");
  if (!row || row.person.version !== version) throw new LinkedInError("This task changed or is unavailable. Refresh the queue.");
  return row;
}

/** Optional details, leaving out anything empty. Only a reply has a sentiment. */
function details(event: HistoryItem["event"], input: Pick<HistoryItem, "note" | "link" | "sentiment">) {
  return {
    ...(input.note ? { note: input.note } : {}), ...(input.link ? { link: input.link } : {}),
    ...(event === "replied" && input.sentiment ? { sentiment: input.sentiment } : {}),
  };
}

async function applyEvent(tx: Tx, userId: string, input: z.output<typeof recordSchema>,
  options: { campaignId?: string; nodeId?: string; synced?: true; via?: "automated" | "reconciled" } = {}) {
  const { id, version, event } = input;
  const { person, campaign, blocked } = await lockPerson(tx, userId, id, version);
  if (options.campaignId && campaign.id !== options.campaignId) throw new LinkedInError("Check the selected campaign.");
  if (campaign.stoppedAt) throw new LinkedInError("This campaign has been stopped permanently.");
  if (options.nodeId) {
    const node = nodeFor(trackingGraph(campaign), { nodeId: person.activeNodeId, step: person.step });
    if (node?.id !== options.nodeId || !bulkEvents(node, !campaign.graph).includes(event)) {
      throw new LinkedInError("Some people have moved on from this step. Refresh and try again.");
    }
  }
  // Sent, accepted and replied are confirmations of something that already
  // happened on LinkedIn. Keep an honest record even if a target was reached,
  // an operator paused the campaign, or a contact was subsequently excluded.
  if (event === "snooze") {
    if (campaign.paused) throw new LinkedInError("Resume the campaign first.");
    if (blocked) throw new LinkedInError("This person is excluded or suppressed.");
  }
  if (event === "sent" && (!supportsMvpCampaign(campaign) || !["invite", "message", "follow_up"].includes(person.step))) {
    throw new LinkedInError("Only connection requests, first messages and follow-ups are supported.");
  }
  if (event === "sent" && person.step !== "invite" && !confirmedOpenProfile(campaign.graph, person.history) &&
    (!person.connected || !person.history.some((item) => item.event === "accepted"))) {
    throw new LinkedInError("Confirm that you are connected before sending a message.");
  }
  const now = new Date();
  let at = input.at && event !== "snooze" ? new Date(input.at) : now;
  // Putting a task off and importing an export say nothing about when things happened on LinkedIn.
  const latest = person.history.findLast((item) => item.event !== "snooze" && !item.synced);
  // The date field has no seconds, so allow the same minute as the last record.
  if (input.at && latest && Math.abs(Date.parse(latest.at) - at.getTime()) < 60_000) at = new Date(latest.at);
  if (at.getTime() > now.getTime() + 60_000) throw new LinkedInError("Choose a date that isn’t in the future.");
  if (input.at && latest && at < new Date(latest.at)) throw new LinkedInError("Choose a time after the last record for this person.");
  const next = campaign.graph
    ? transition(campaign.graph, person, event, factsFor(person), now, at)
    : { ...advance(person.step, event, campaign.sequence, person.dueAt, now, at), activeNodeId: person.activeNodeId };
  const draft = event === "sent" ? validateDraft(person.step, {
    subject: input.subject ?? "", body: input.body ?? "",
  }) : { subject: "", body: "" };
  const item: HistoryItem = { event, step: person.step, at: at.toISOString(), ...draft,
    ...(person.activeNodeId ? { nodeId: person.activeNodeId } : {}),
    ...(input.at && event !== "snooze" ? { recordedAt: now.toISOString() } : {}),
    ...details(event, input),
    ...(options.synced ? { synced: true } : {}),
    ...(options.via ? { via: options.via } : {}),
    prev: { step: person.step, dueAt: person.dueAt.toISOString(), activeNodeId: person.activeNodeId, connected: person.connected } };
  await tx.update(people).set({
    step: next.step, dueAt: next.dueAt, activeNodeId: next.activeNodeId,
    connected: person.connected || event === "accepted", version: version + 1,
    history: [...person.history, item],
  }).where(eq(people.id, id));
  await audit({ userId, action: `linkedin.${event}`, entityType: "linkedin_person", entityId: id,
    metadata: { step: person.step, campaignId: campaign.id } }, tx);
}

export async function recordLinkedIn(userId: string, input: unknown, options: { via?: "automated" | "reconciled" } = {}) {
  const record = recordSchema.parse(input);
  return db.transaction((tx) => applyEvent(tx, userId, record, options));
}

export type LinkedInConnectionStatus = { status: "connected" | "pending" | "none"; firstName: string; lastName: string };

/** Looks up a prospect's live LinkedIn relationship status — connected, pending, or no connection yet. A plain
 * read, not a row lock: nothing here is written back, so there's no version to check beforehand. */
export async function checkLinkedInConnection(userId: string, id: string): Promise<LinkedInConnectionStatus> {
  const [row] = await db.select({ person: people }).from(people)
    .innerJoin(campaigns, eq(people.campaignId, campaigns.id))
    .where(and(eq(people.id, id), eq(campaigns.userId, userId)));
  if (!row) throw new LinkedInError("This person isn't available. Refresh the queue.");
  const { cookies, userAgent } = await authorizedFullSession(userId);
  try {
    const profile = await resolveProfile(cookies, row.person.profileUrl, userAgent ?? undefined);
    return { status: profile.status, firstName: profile.firstName, lastName: profile.lastName };
  } catch (error) {
    if (error instanceof LinkedInClientError) throw new LinkedInError(error.kind === "blocked" ? coolingDownMessage(error) : error.message);
    throw error;
  }
}

/**
 * Sends a real connection request through a real, cookie-authenticated browser (see linkedin-browser.ts —
 * LinkedIn's own newer protocol only accepts this action from genuine rendered-browser state), then records
 * it exactly as a manually-confirmed "sent" would be. The LinkedIn call happens outside any DB transaction
 * (it's a slow, deliberately-paced browser automation with its own throttling), so the pre-check here is a
 * plain read, not a row lock; `recordLinkedIn` right after does its own locked, version-checked write. If
 * someone else changes this task in the gap between the two, the request has already gone out on LinkedIn
 * but recording it fails — the same small window already accepted for `replyToThread`'s messages. Verifies
 * the send actually landed by re-reading the profile afterward, since a browser click's own apparent success
 * isn't proof — the same read-after-write caution `resolveProfile`'s callers already use.
 *
 * If the pre-check finds the person is already pending or connected — because a request was sent outside
 * this exact flow (by hand, from a prior attempt whose own confirmation step failed, or by another session
 * using the same account) — this reconciles the queue to match reality instead of just refusing, which is
 * what previously left people sitting in "ready to request" after they'd actually already been sent to.
 */
export async function sendLinkedInInvite(userId: string, id: string, version: number, note: string) {
  const key = personKey.parse({ id, version });
  const [row] = await db.select({ person: people, campaign: campaigns, blocked }).from(people)
    .innerJoin(campaigns, eq(people.campaignId, campaigns.id))
    .where(and(eq(people.id, key.id), eq(campaigns.userId, userId)));
  if (!row || row.person.version !== key.version) throw new LinkedInError("This task changed or is unavailable. Refresh the queue.");
  if (row.campaign.stoppedAt) throw new LinkedInError("This campaign has been stopped permanently.");
  if (row.campaign.paused) throw new LinkedInError("Resume the campaign first.");
  if (row.blocked) throw new LinkedInError("This person is excluded or suppressed.");
  if (row.person.step !== "invite") throw new LinkedInError("This step isn't a connection request.");
  const draft = validateDraft("invite", { subject: "", body: note });
  const { cookies, userAgent } = await authorizedFullSession(userId);
  let outcome: "reconciled_pending" | "reconciled_connected" | "sent";
  try {
    const before = await resolveProfile(cookies, row.person.profileUrl, userAgent ?? undefined);
    if (before.status !== "none") {
      await recordLinkedIn(userId, { id: key.id, version: key.version, event: before.status === "pending" ? "sent" : "accepted", subject: "", body: "" }, { via: "reconciled" });
      await audit({ userId, action: "linkedin.invite_reconciled", entityType: "linkedin_person", entityId: key.id, metadata: { campaignId: row.campaign.id, status: before.status } });
      return { outcome: before.status === "pending" ? "reconciled_pending" as const : "reconciled_connected" as const };
    }
    if (!before.firstName || !before.lastName)
      throw new LinkedInError("LinkedIn didn't return this profile's name, so a connect click can't be safely targeted. Try again shortly.");
    await sendConnectionRequestInBrowser(cookies, row.person.profileUrl, before.firstName, before.lastName, userAgent ?? undefined, draft.body || undefined);
    const after = await resolveProfile(cookies, row.person.profileUrl, userAgent ?? undefined);
    if (after.status === "none")
      throw new LinkedInError("LinkedIn didn't show the request as pending afterward. It may not have gone through — check manually before retrying.");
    outcome = "sent";
  } catch (error) {
    if (error instanceof LinkedInClientError) throw new LinkedInError(error.kind === "blocked" ? coolingDownMessage(error) : error.message);
    throw error;
  }
  await recordLinkedIn(userId, { id: key.id, version: key.version, event: "sent", subject: "", body: draft.body }, { via: "automated" });
  await audit({ userId, action: "linkedin.invite_sent_from_platform", entityType: "linkedin_person", entityId: key.id, metadata: { campaignId: row.campaign.id } });
  return { outcome };
}

/**
 * Sends a first message or follow-up through a real, cookie-authenticated browser (see
 * `sendMessageInBrowser` in linkedin-browser.ts), the same mechanism and reasons as `sendLinkedInInvite`.
 *
 * Unlike the invite flow, this does NOT trust the DB's own `connected` flag or step history as proof of a
 * real connection — confirmed in testing, some records here are stale test data that don't reflect reality.
 * It always re-checks live LinkedIn status first and refuses unless it comes back `"connected"`. This
 * matters more here than for invites: LinkedIn shows a lookalike "Message" link on non-connections' profiles
 * too, which opens InMail (a different, quota-limited action) instead of a direct message —
 * `sendMessageInBrowser` catches that case from the DOM as a second layer, but the live status check here is
 * the real gate and should never be removed in favor of trusting stored state alone.
 *
 * There is no reconciliation path here yet (contrast `sendLinkedInInvite`, which reconciles an
 * already-pending/connected profile instead of erroring) — nothing has yet shown this needs one for
 * messages specifically. Add it the same way if that changes.
 */
export async function sendLinkedInMessage(userId: string, id: string, version: number, body: string) {
  const key = personKey.parse({ id, version });
  const [row] = await db.select({ person: people, campaign: campaigns, blocked }).from(people)
    .innerJoin(campaigns, eq(people.campaignId, campaigns.id))
    .where(and(eq(people.id, key.id), eq(campaigns.userId, userId)));
  if (!row || row.person.version !== key.version) throw new LinkedInError("This task changed or is unavailable. Refresh the queue.");
  if (row.campaign.stoppedAt) throw new LinkedInError("This campaign has been stopped permanently.");
  if (row.campaign.paused) throw new LinkedInError("Resume the campaign first.");
  if (row.blocked) throw new LinkedInError("This person is excluded or suppressed.");
  if (row.person.step !== "message" && row.person.step !== "follow_up") throw new LinkedInError("This step isn't a message.");
  const draft = validateDraft(row.person.step, { subject: "", body });
  const { cookies, userAgent } = await authorizedFullSession(userId);
  try {
    const live = await resolveProfile(cookies, row.person.profileUrl, userAgent ?? undefined);
    if (live.status !== "connected")
      throw new LinkedInError("LinkedIn doesn't show this as a first-degree connection right now, so an automated message can't be sent safely. Check their status before messaging.");
    await sendMessageInBrowser(cookies, row.person.profileUrl, live.profileId, draft.body, userAgent ?? undefined);
  } catch (error) {
    if (error instanceof LinkedInClientError) throw new LinkedInError(error.kind === "blocked" ? coolingDownMessage(error) : error.message);
    throw error;
  }
  await recordLinkedIn(userId, { id: key.id, version: key.version, event: "sent", subject: "", body: draft.body }, { via: "automated" });
  await audit({ userId, action: "linkedin.message_sent_from_platform", entityType: "linkedin_person", entityId: key.id, metadata: { campaignId: row.campaign.id } });
  return { outcome: "sent" as const };
}

/** Record one outcome for several people on the same step. Either everyone is updated or no one is. */
export async function recordLinkedInBulk(userId: string, input: unknown) {
  const { campaignId, nodeId, event, people: chosen } = bulkSchema.parse(input);
  const ordered = [...chosen].sort((a, b) => a.id.localeCompare(b.id));
  await db.transaction(async (tx) => {
    for (const person of ordered) await applyEvent(tx, userId, { ...person, event }, { campaignId, nodeId });
  });
  return ordered.length;
}

/** Take back the latest record. The audit log keeps both entries. */
export async function undoLinkedIn(userId: string, input: unknown) {
  const { id, version } = personKey.parse(input);
  try {
    await db.transaction(async (tx) => {
      const { person, campaign } = await lockPerson(tx, userId, id, version);
      const item = person.history.at(-1);
      if (campaign.stoppedAt) throw new LinkedInError("This campaign has been stopped permanently.");
      if (person.handedOffAt || !item?.prev) throw new LinkedInError("This record can’t be undone.");
      await tx.update(people).set({ ...item.prev, dueAt: new Date(item.prev.dueAt), history: person.history.slice(0, -1), version: version + 1 })
        .where(eq(people.id, id));
      await audit({ userId, action: "linkedin.undone", entityType: "linkedin_person", entityId: id,
        metadata: { step: item.step, event: item.event, campaignId: campaign.id } }, tx);
    });
  } catch (error) {
    const code = (error as { cause?: { code?: string } }).cause?.code ?? (error as { code?: string }).code;
    if (code === "23505") throw new LinkedInError("This person is now active in another campaign, so this can’t be undone.");
    throw error;
  }
}

/** Add or change the note, link or reply label on an earlier record. What was sent never changes. */
export async function updateLinkedInDetails(userId: string, input: unknown) {
  const { id, version, index, ...changes } = detailsSchema.parse(input);
  await db.transaction(async (tx) => {
    const { person } = await lockPerson(tx, userId, id, version);
    const current = person.history[index];
    if (!current) throw new LinkedInError("This record is unavailable. Refresh and try again.");
    const item = { ...current };
    delete item.note;
    delete item.link;
    delete item.sentiment;
    await tx.update(people).set({ version: version + 1,
      history: person.history.with(index, { ...item, ...details(item.event, changes) }) }).where(eq(people.id, id));
    await audit({ userId, action: "linkedin.details_updated", entityType: "linkedin_person", entityId: id }, tx);
  });
}

export async function syncLinkedIn(userId: string, campaignId: string, input: unknown) {
  const id = z.uuid().parse(campaignId);
  const updates = syncSchema.parse(input).sort((a, b) => a.id.localeCompare(b.id));
  await db.transaction(async (tx) => {
    for (const record of updates) await applyEvent(tx, userId, record, { campaignId: id, synced: true });
  });
  return updates.length;
}

/** Explicitly retire a profile from the queue and open the email composer.
 * No campaign, approval, send job or message is generated by this operation. */
export async function handOffToEmail(userId: string, id: string, version: number) {
  const key = recordSchema.pick({ id: true, version: true }).parse({ id, version });
  return db.transaction(async (tx) => {
    const { person: p, campaign, blocked } = await lockPerson(tx, userId, key.id, key.version);
    if (campaign.paused || p.step === "stopped" || p.step === "replied" || p.handedOffAt) {
      throw new LinkedInError("Email handoff is unavailable for this task.");
    }
    if (blocked || !isValidEmail(p.email) || await findSuppression(p.email, tx)) {
      throw new LinkedInError("A valid, eligible email address is required.");
    }
    const now = new Date();
    await tx.insert(leads).values({
      email: p.email, firstName: p.firstName || null, lastName: p.lastName || null, company: p.company || null,
      customFields: { linkedin_url: p.profileUrl },
    }).onConflictDoNothing();
    const [lead] = await tx.select().from(leads).where(eq(leads.email, p.email)).for("share");
    const profile = lead && profileOf(lead);
    if (!lead || lead.excluded || !lead.emailValid || (profile && profile !== p.profileUrl)) {
      throw new LinkedInError("Check the matching workspace lead before continuing.");
    }
    await tx.update(people).set({ step: "stopped", handedOffAt: now, leadId: lead.id, version: version + 1,
      history: [...p.history, { event: "completed", step: "email", at: now.toISOString(), subject: "", body: "",
        ...(p.step === "email" && p.activeNodeId ? { nodeId: p.activeNodeId } : {}) }] })
      .where(eq(people.id, id));
    await audit({ userId, action: "linkedin.handoff", entityType: "linkedin_person", entityId: id,
      metadata: { leadId: lead.id } }, tx);
    return lead.id;
  });
}
