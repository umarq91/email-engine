import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { LinkedInError } from "@/lib/linkedin";
import type { HistoryItem } from "@/lib/linkedin-types";
import { audit } from "./audit";
import { db } from "./db";
import { linkedinCampaigns, linkedinMessages, linkedinPeople, linkedinSessions, linkedinThreads } from "./db/schema";
import { diagnose, LinkedInClientError, listMessages, listThreads, sendMessage } from "./linkedin-client";
import { authorizedFullSession, coolingDownMessage, getLinkedInSession, type AccessLevel } from "./linkedin-session";

export type InboxMessage = { id: string; direction: "in" | "out"; body: string; at: string; source: "linkedin" | "platform" };
export type InboxThread = {
  id: string; origin: "linkedin" | "platform"; name: string; url: string; snippet: string; unread: boolean;
  at: string | null; messages: InboxMessage[];
};
export type Inbox = { accessLevel: AccessLevel | null; connected: boolean; threads: InboxThread[]; lastSync: { at: string; error: string | null } | null };

const MAX_REPLY = 3000;
const REPLIES_PER_HOUR = 20;
// Per sync, only conversations that actually need it get a messages call — new, moved since last sync, or never
// completed before — not a fixed slice of "most recently active". That slice used to silently starve every
// conversation past it forever (their rows kept existing with zero messages: nothing about them ever looked
// "changed" on a later sync, so they never got picked up either). This budget only bounds how many of those can
// be caught up in one call, so a sync stays within a predictable number of throttled network calls.
const THREAD_MESSAGE_BUDGET = 15;

/** Conversations built only from what this platform recorded. Needs no LinkedIn access. */
async function platformThreads(userId: string): Promise<InboxThread[]> {
  const rows = await db.select({
    id: linkedinPeople.id, first: linkedinPeople.firstName, last: linkedinPeople.lastName,
    url: linkedinPeople.profileUrl, history: linkedinPeople.history,
  }).from(linkedinPeople).innerJoin(linkedinCampaigns, eq(linkedinPeople.campaignId, linkedinCampaigns.id))
    .where(and(eq(linkedinCampaigns.userId, userId), sql`${linkedinPeople.history} @> '[{"event":"sent"}]'::jsonb`));
  return rows.flatMap((r) => {
    const items = (r.history as HistoryItem[]).filter((h) =>
      (h.event === "sent" && h.body && h.step !== "invite") || h.event === "replied");
    if (!items.length) return [];
    const messages: InboxMessage[] = items.map((h, i) => ({
      id: `${r.id}:${i}`, direction: h.event === "replied" ? "in" : "out", at: h.at, source: "platform",
      body: h.event === "replied" ? h.note || "They replied on LinkedIn." : h.body,
    }));
    const last = messages[messages.length - 1];
    return [{
      id: `p:${r.id}`, origin: "platform" as const, name: `${r.first} ${r.last}`.trim() || r.url, url: r.url,
      snippet: last.body.slice(0, 200), unread: false, at: last.at, messages,
    }];
  });
}

export async function getInbox(userId: string): Promise<Inbox> {
  const session = await getLinkedInSession(userId);
  const [row] = await db.select({ note: linkedinSessions.lastSyncNote, at: linkedinSessions.lastSyncAt }).from(linkedinSessions).where(eq(linkedinSessions.userId, userId));
  const platform = await platformThreads(userId);
  let synced: InboxThread[] = [];
  // Private sessions never read synced LinkedIn data, even if some exists from an earlier full-access period.
  if (session?.accessLevel === "full") {
    const threads = await db.select().from(linkedinThreads).where(eq(linkedinThreads.userId, userId))
      .orderBy(desc(linkedinThreads.lastActivityAt)).limit(100);
    const messages = threads.length ? await db.select().from(linkedinMessages)
      .where(inArray(linkedinMessages.threadId, threads.map((t) => t.id))).orderBy(linkedinMessages.sentAt) : [];
    synced = threads.map((t) => ({
      id: t.id, origin: "linkedin" as const, name: t.participantName, url: t.participantUrl, snippet: t.snippet, unread: t.unread,
      at: t.lastActivityAt?.toISOString() ?? null,
      messages: messages.filter((m) => m.threadId === t.id).map((m) => ({
        id: m.id, direction: m.direction, body: m.body, at: m.sentAt.toISOString(), source: m.source,
      })),
    }));
  }
  const threads = [...synced, ...platform].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
  // A successful sync notes its counts ("elements=…"); anything else is what went wrong, prefixed with its kind.
  const failed = row?.note && !row.note.startsWith("elements=");
  const lastSync = row?.at ? {
    at: row.at.toISOString(),
    error: !failed ? null : /^(auth|blocked|changed|network): /.test(row.note!) ? row.note!.replace(/^\w+: /, "") : "The last sync stopped early.",
  } : null;
  return { accessLevel: session?.accessLevel ?? null, connected: Boolean(session), threads, lastSync };
}

function friendly(error: unknown): never {
  if (error instanceof LinkedInClientError) throw new LinkedInError(error.kind === "blocked" ? coolingDownMessage(error) : error.message);
  throw error;
}

/** Pulls the latest conversations from LinkedIn. Full access only, and only for the verified member. */
export async function syncInbox(userId: string): Promise<{ threads: number; messages: number }> {
  const { cookies, memberId, userAgent } = await authorizedFullSession(userId);
  if (!memberId) throw new LinkedInError("LinkedIn didn't say who you are, so your messages can't be told apart from theirs. Try again in a moment.");
  let messagesSaved = 0;
  try {
    const { threads: remote, diagnostic } = await listThreads(cookies, memberId, userAgent ?? undefined);
    await db.update(linkedinSessions).set({ lastSyncNote: diagnostic, lastSyncAt: new Date() }).where(eq(linkedinSessions.userId, userId));

    // What's already stored, so only a conversation that's actually new, has moved, or was never completed
    // gets a messages call — never a conversation that's merely outside some "most recent" slice.
    const existing = await db.select({
      conversationId: linkedinThreads.conversationId, lastActivityAt: linkedinThreads.lastActivityAt,
      messageCount: sql<number>`count(${linkedinMessages.id})`.mapWith(Number),
    }).from(linkedinThreads).leftJoin(linkedinMessages, eq(linkedinMessages.threadId, linkedinThreads.id))
      .where(eq(linkedinThreads.userId, userId)).groupBy(linkedinThreads.id, linkedinThreads.conversationId, linkedinThreads.lastActivityAt);
    const existingByConversation = new Map(existing.map((e) => [e.conversationId, e]));

    for (const t of remote) {
      await db.insert(linkedinThreads).values({
        userId, conversationId: t.conversationId, participantName: t.participantName, participantUrl: t.participantUrl,
        snippet: t.snippet, unread: t.unread, lastActivityAt: t.lastActivityAt, syncedAt: new Date(),
      }).onConflictDoUpdate({
        target: [linkedinThreads.userId, linkedinThreads.conversationId],
        set: { participantName: t.participantName, participantUrl: t.participantUrl, snippet: t.snippet, unread: t.unread, lastActivityAt: t.lastActivityAt, syncedAt: new Date() },
      });
    }
    const needsMessages = remote.filter((t) => {
      const prev = existingByConversation.get(t.conversationId);
      return !prev || prev.messageCount === 0 || prev.lastActivityAt?.getTime() !== t.lastActivityAt?.getTime();
    }).sort((a, b) => (b.lastActivityAt?.getTime() ?? 0) - (a.lastActivityAt?.getTime() ?? 0)).slice(0, THREAD_MESSAGE_BUDGET);
    for (const t of needsMessages) {
      const [row] = await db.select({ id: linkedinThreads.id }).from(linkedinThreads)
        .where(and(eq(linkedinThreads.userId, userId), eq(linkedinThreads.conversationId, t.conversationId)));
      const msgs = await listMessages(cookies, t.conversationId, userAgent ?? undefined);
      if (!msgs.length) continue;
      const inserted = await db.insert(linkedinMessages).values(msgs.map((m) => ({
        threadId: row.id, externalId: m.externalId, direction: m.fromMemberId === memberId ? "out" as const : "in" as const,
        body: m.body, sentAt: m.sentAt, source: "linkedin" as const,
      }))).onConflictDoNothing().returning({ id: linkedinMessages.id });
      messagesSaved += inserted.length;
    }
    await audit({ userId, action: "linkedin.inbox_synced", entityType: "linkedin_session", entityId: userId, metadata: { threads: remote.length, messages: messagesSaved, diagnostic } });
    return { threads: remote.length, messages: messagesSaved };
  } catch (error) {
    await db.update(linkedinSessions).set({ lastSyncNote: diagnose(error), lastSyncAt: new Date() }).where(eq(linkedinSessions.userId, userId));
    friendly(error);
  }
}

/** Replies in one of this user's synced conversations, through their own verified session only. */
export async function replyToThread(userId: string, threadId: string, text: string): Promise<void> {
  const body = text.trim();
  if (!body) throw new LinkedInError("Write a message first.");
  if (body.length > MAX_REPLY) throw new LinkedInError(`Keep replies under ${MAX_REPLY} characters.`);
  // The thread must belong to this user; ids from other users simply don't match.
  const [thread] = await db.select().from(linkedinThreads).where(and(eq(linkedinThreads.id, threadId), eq(linkedinThreads.userId, userId)));
  if (!thread) throw new LinkedInError("That conversation isn't in your inbox.");

  const [{ recent }] = await db.select({ recent: sql<number>`count(*)`.mapWith(Number) }).from(linkedinMessages)
    .innerJoin(linkedinThreads, eq(linkedinMessages.threadId, linkedinThreads.id))
    .where(and(eq(linkedinThreads.userId, userId), eq(linkedinMessages.source, "platform"), gte(linkedinMessages.sentAt, new Date(Date.now() - 3_600_000))));
  if (recent >= REPLIES_PER_HOUR) throw new LinkedInError(`You've sent ${REPLIES_PER_HOUR} replies in the last hour. Take a break before sending more.`);

  const { cookies, userAgent } = await authorizedFullSession(userId);
  try {
    await sendMessage(cookies, thread.conversationId, body, userAgent ?? undefined);
  } catch (error) {
    friendly(error);
  }
  const now = new Date();
  await db.insert(linkedinMessages).values({ threadId: thread.id, externalId: `platform:${randomUUID()}`, direction: "out", body, sentAt: now, source: "platform" });
  await db.update(linkedinThreads).set({ snippet: body.slice(0, 200), lastActivityAt: now, unread: false }).where(eq(linkedinThreads.id, thread.id));
  await audit({ userId, action: "linkedin.inbox_reply", entityType: "linkedin_thread", entityId: thread.id, metadata: { length: body.length } });
}
