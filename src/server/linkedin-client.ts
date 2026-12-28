import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ProxyAgent, fetch as undiciFetch, type Dispatcher } from "undici";
import { backoffMs } from "@/lib/linkedin-backoff";
import type { StoredCookie } from "@/lib/linkedin-cookies";
import { env } from "./env";

// A thin client for LinkedIn's internal web API (the one linkedin.com itself uses). It is undocumented and
// LinkedIn changes it without notice, so everything that touches it lives here and parses defensively.
//
// This is a single-account, single-operator client: one long-lived process, one cookie jar, acting as the
// one person who owns it. Everything below (rate limiting, caching, backoff) is sized for that, not for
// running many accounts in parallel.

const BASE = "https://www.linkedin.com/voyager/api";
const QUOTED = new Set(["JSESSIONID", "bcookie", "bscookie", "lidc"]); // LinkedIn issues these wrapped in quotes.
const DEFAULT_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type FailureKind = "auth" | "blocked" | "changed" | "network";
export class LinkedInClientError extends Error {
  constructor(public kind: FailureKind, message: string, public retryAfterMs?: number) { super(message); }
}

export type Member = { memberId: string; publicIdentifier: string; name: string };
export type RemoteThread = {
  conversationId: string; participantName: string; participantUrl: string; participantMemberId: string;
  snippet: string; unread: boolean; lastActivityAt: Date | null;
};
export type RemoteMessage = { externalId: string; fromMemberId: string; body: string; sentAt: Date };

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");

// ---------------------------------------------------------------------------
// Egress: an optional fixed/residential proxy so every call leaves from the same IP as the browser the
// cookie came from. The proxy itself is supplied by whoever deploys this; nothing here sources one.
// ---------------------------------------------------------------------------

let proxyAgent: ProxyAgent | undefined;
function dispatcher(): Dispatcher | undefined {
  const url = env().LINKEDIN_PROXY_URL;
  if (!url) return undefined;
  proxyAgent ??= new ProxyAgent(url);
  return proxyAgent;
}

// ---------------------------------------------------------------------------
// Request budget: one account, one human's worth of traffic. A per-minute cap plus jittered spacing between
// calls, so this never bursts in a way a real browser wouldn't, and a short cache on identity lookups so
// routine checks (verify-before-sync, verify-before-reply) don't add extra network hits of their own.
// ---------------------------------------------------------------------------

const MAX_CALLS_PER_MINUTE = 12;
const MIN_GAP_MS = 1_200;
const JITTER_MS = 900;
let callTimestamps: number[] = [];
let lastCallAt = 0;

async function throttle(): Promise<void> {
  const now = Date.now();
  callTimestamps = callTimestamps.filter((t) => now - t < 60_000);
  const waits: number[] = [];
  if (callTimestamps.length >= MAX_CALLS_PER_MINUTE) waits.push(60_000 - (now - callTimestamps[0]));
  const gap = MIN_GAP_MS + Math.random() * JITTER_MS - (now - lastCallAt);
  if (gap > 0) waits.push(gap);
  const wait = Math.max(0, ...waits);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCallAt = Date.now();
  callTimestamps.push(lastCallAt);
}

export { backoffMs } from "@/lib/linkedin-backoff";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const meCache = new Map<string, { member: Member; at: number }>();
const ME_CACHE_MS = 5 * 60_000;
function cacheKey(cookies: StoredCookie[]) {
  return cookies.find((c) => c.name === "li_at")?.value ?? "";
}

// ---------------------------------------------------------------------------
// Headers: a single, stable identity for the whole session rather than hand-rolled per-request headers, so
// the request shape never varies in a way a real browser's wouldn't.
// ---------------------------------------------------------------------------

// Parsed from a real request LinkedIn's own web client sent and accepted (captured from the browser's DevTools
// Network tab), rather than guessed. Every call now carries this full set, not a hand-picked subset of it.
function clientHints(userAgent: string) {
  const chromeVersion = userAgent.match(/Chrome\/(\d+)/)?.[1] ?? "131";
  const platform = /Android/.test(userAgent) ? "Android" : /iPhone|iPad/.test(userAgent) ? "iOS"
    : /Windows/.test(userAgent) ? "Windows" : /Macintosh/.test(userAgent) ? "macOS" : "Linux";
  const mobile = /Android|iPhone/.test(userAgent) ? "?1" : "?0";
  return {
    "sec-ch-ua": `"Chromium";v="${chromeVersion}", "Not_A Brand";v="24", "Google Chrome";v="${chromeVersion}"`,
    "sec-ch-ua-mobile": mobile, "sec-ch-ua-platform": `"${platform}"`,
    "sec-fetch-dest": "empty", "sec-fetch-mode": "cors", "sec-fetch-site": "same-origin",
  };
}

function session(cookies: StoredCookie[], userAgent?: string) {
  // LinkedIn only needs the csrf header to equal the JSESSIONID cookie, so a missing one is made up rather than refused.
  const found = cookies.find((c) => c.name === "JSESSIONID")?.value;
  const jsessionid = found ?? `ajax:${Array.from({ length: 19 }, () => Math.floor(Math.random() * 10)).join("")}`;
  const sent = found ? cookies : [...cookies, { name: "JSESSIONID", value: jsessionid } as StoredCookie];
  const cookie = sent.map((c) => `${c.name}=${QUOTED.has(c.name) ? `"${c.value}"` : c.value}`).join("; ");
  const ua = userAgent || DEFAULT_UA;
  // A stable id for this cookie, not a real page instance — presence of a plausibly-shaped header, reused
  // consistently across every call of the same session, matters far more here than its exact content.
  const liAt = cookies.find((c) => c.name === "li_at")?.value ?? "";
  const pageInstance = liAt ? createHash("sha1").update(liAt).digest("base64").replace(/[+/=]/g, "").slice(0, 16) : randomUUID().slice(0, 16);
  return {
    cookie, "csrf-token": jsessionid,
    accept: "application/vnd.linkedin.normalized+json+2.1",
    "accept-language": "en-US,en;q=0.9",
    "x-restli-protocol-version": "2.0.0", "x-li-lang": "en_US",
    "x-li-page-instance": `urn:li:page:d_flagship3_feed;${pageInstance}==`,
    "x-li-track": JSON.stringify({
      clientVersion: "1.13.49047", mpVersion: "1.13.49047", osName: "web", timezoneOffset: -new Date().getTimezoneOffset() / 60,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, deviceFormFactor: "DESKTOP", mpName: "voyager-web",
      displayDensity: 2, displayWidth: 1920, displayHeight: 1080,
    }),
    priority: "u=1, i",
    // LinkedIn's bot defenses reject voyager calls that don't look like they came from its own web app.
    referer: "https://www.linkedin.com/feed/", origin: "https://www.linkedin.com",
    "user-agent": ua, ...clientHints(ua),
  };
}

/** What actually went wrong, for `lastError` and audit metadata. Never includes cookie values. */
export function diagnose(error: unknown): string {
  if (error instanceof LinkedInClientError) return `${error.kind}: ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}

type CallOptions = { method?: string; body?: unknown; userAgent?: string; attempt?: number; accept?: string };

async function call(cookies: StoredCookie[], path: string, init: CallOptions = {}): Promise<Json> {
  const attempt = init.attempt ?? 0;
  await throttle();
  let res: Response;
  try {
    res = (await undiciFetch(BASE + path, {
      method: init.method ?? "GET", redirect: "manual", signal: AbortSignal.timeout(15_000),
      headers: { ...session(cookies, init.userAgent), ...(init.accept ? { accept: init.accept } : {}), ...(init.body ? { "content-type": "application/json; charset=UTF-8" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      dispatcher: dispatcher(),
    })) as unknown as Response;
  } catch (error) {
    if (error instanceof LinkedInClientError) throw error;
    throw new LinkedInClientError("network", "Couldn't reach LinkedIn. Try again shortly.");
  }
  if (res.status === 401)
    throw new LinkedInClientError("auth", "LinkedIn rejected this session (401). Log in on linkedin.com and re-export the cookies.");
  // A 403 on one specific endpoint, while others on the same session succeed, usually means that request's
  // shape is wrong (a changed or now-restricted endpoint) — not that the session itself is dead. Only a 401
  // means that; conflating the two sent people to re-export cookies that were never the problem.
  if (res.status === 403)
    throw new LinkedInClientError("changed", `LinkedIn refused this specific request (403). Its internal API may have changed or restricted this endpoint; this doesn't by itself mean the session is invalid.`);
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get("location") ?? "";
    // A redirect to login/checkpoint means the session is genuinely dead.
    if (/\/(uas\/login|authwall|checkpoint)/.test(location))
      throw new LinkedInClientError("auth", "LinkedIn is asking to log in again, so this session is no longer valid. Re-export the cookies.");
    // A redirect back to the same path is LinkedIn's transient anti-automation response, not a dead cookie.
    // It self-recovers almost always: back off once and retry before treating it as anything worse.
    const samePath = location.includes(path.split("?")[0]);
    if (samePath && attempt < 1) {
      await sleep(backoffMs(attempt, 1_500, 8_000));
      return call(cookies, path, { ...init, attempt: attempt + 1 });
    }
    throw new LinkedInClientError("blocked", `LinkedIn redirected repeatedly (to ${location || "an unknown page"}) without the request completing.`,
      backoffMs(attempt + 1));
  }
  if (res.status === 429) {
    const retryAfter = Number(res.headers.get("retry-after"));
    throw new LinkedInClientError("blocked", "LinkedIn is rate limiting this session.", (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoffMs(attempt + 1)));
  }
  if (res.status === 999) throw new LinkedInClientError("blocked", "LinkedIn challenged this request (999).", backoffMs(attempt + 2));
  if (!res.ok) throw new LinkedInClientError("changed", `LinkedIn answered ${res.status}. Its internal API may have changed.`);
  const text = await res.text();
  if (!text) return {};
  try {
    return obj(JSON.parse(text));
  } catch {
    // A 200 with HTML instead of JSON is usually a challenge/captcha page, not a dead session.
    const challenge = /checkpoint|captcha|challenge/i.test(text);
    if (challenge) throw new LinkedInClientError("blocked", "LinkedIn is showing a security checkpoint for this session.", backoffMs(attempt + 2));
    throw new LinkedInClientError("changed", "LinkedIn returned something unexpected. Its internal API may have changed.");
  }
}

const idOf = (urn: string) => urn.split(":").pop() ?? "";

function mini(json: Json): Json | null {
  if (json.miniProfile) return obj(json.miniProfile);
  const data = obj(json.data);
  if (data.miniProfile) return obj(data.miniProfile);
  const included = Array.isArray(json.included) ? json.included : [];
  return included.map(obj).find((i) => i.publicIdentifier && i.entityUrn) ?? null;
}

/** Asks LinkedIn who owns these cookies. This is what proves the session is real and whose it is. Cached briefly
 * so a verify-then-act pair of calls (every sync, every reply) doesn't double the network hits. */
export async function whoAmI(cookies: StoredCookie[], userAgent?: string): Promise<Member> {
  const key = cacheKey(cookies);
  const cached = key && meCache.get(key);
  if (cached && Date.now() - cached.at < ME_CACHE_MS) return cached.member;
  const profile = mini(await call(cookies, "/me", { userAgent }));
  const memberId = idOf(str(profile?.entityUrn));
  const publicIdentifier = str(profile?.publicIdentifier);
  if (!profile || !memberId || !publicIdentifier)
    throw new LinkedInClientError("changed", "LinkedIn didn't say whose session this is, so it can't be verified.");
  const member = { memberId, publicIdentifier, name: `${str(profile.firstName)} ${str(profile.lastName)}`.trim() || publicIdentifier };
  if (key) meCache.set(key, { member, at: Date.now() });
  return member;
}

// LinkedIn retired the REST-li `/messaging/conversations` endpoint this client used to call (captured 2026-12-24:
// it now 403s). The web app itself reads messaging through `voyagerMessagingGraphQL` persisted queries instead,
// returning a normalized graph (`included`, matched by `entityUrn`) rather than nested objects. Confirmed working
// against a real session on that date; `queryId` is a hash LinkedIn assigns to a specific persisted query body and
// can be invalidated whenever LinkedIn redeploys it, independently of everything else here — a "changed" error
// naming one of these two query ids, with others still working, means only its hash needs recapturing.
const MESSENGER_CONVERSATIONS_QUERY = "messengerConversations.05bbed349f58585b3270fc478e2fc81c";
const MESSENGER_MESSAGES_QUERY = "messengerMessages.b88ffdf26effae7a346a4df9ee0e764c";

// RESTli's `variables=(key:value)` syntax uses `( ) , :` as structural characters. `encodeURIComponent` leaves
// `(` and `)` unescaped (they're valid in a URI component), but a value that is itself a composite URN — e.g. a
// conversation urn wrapping a profile urn — contains those characters literally and must have them escaped too,
// or the nested value is read as more of the outer structure and the whole call 400s.
function restliEncode(value: string): string {
  return encodeURIComponent(value).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));
}

function graphqlEntities(json: Json): Map<string, Json> {
  const included = Array.isArray(json.included) ? json.included.map(obj) : [];
  return new Map(included.filter((i) => str(i.entityUrn)).map((i) => [str(i.entityUrn), i] as const));
}

/** The nested `{ data: { data: { <fieldName>: {...} } } }` wrapper every persisted query response shares. */
function graphqlCollection(json: Json, fieldHint: string): Json {
  const data = obj(obj(json.data).data);
  const key = Object.keys(data).find((k) => k.toLowerCase().includes(fieldHint));
  return key ? obj(data[key]) : {};
}

function participantOf(entities: Map<string, Json>, conversation: Json, mailboxUrn: string) {
  const ids = Array.isArray(conversation["*conversationParticipants"]) ? conversation["*conversationParticipants"] as unknown[] : [];
  for (const urn of ids) {
    const participant = entities.get(str(urn));
    if (!participant) continue;
    const host = str(participant.hostIdentityUrn);
    if (!host || host === mailboxUrn) continue;
    const member = obj(obj(participant.participantType).member);
    const name = `${str(obj(member.firstName).text)} ${str(obj(member.lastName).text)}`.trim() || "LinkedIn member";
    return { id: idOf(host), name, url: str(member.profileUrl) };
  }
  return { id: "", name: "LinkedIn member", url: "" };
}

export type ThreadsResult = { threads: RemoteThread[]; diagnostic: string };

export async function listThreads(cookies: StoredCookie[], me: string, userAgent?: string): Promise<ThreadsResult> {
  const mailboxUrn = `urn:li:fsd_profile:${me}`;
  const json = await call(cookies, `/voyagerMessagingGraphQL/graphql?queryId=${MESSENGER_CONVERSATIONS_QUERY}&variables=(mailboxUrn:${restliEncode(mailboxUrn)})`, { userAgent });
  const entities = graphqlEntities(json);
  const collection = graphqlCollection(json, "conversation");
  const elements = Array.isArray(collection["*elements"]) ? collection["*elements"] as unknown[] : null;
  if (!elements) {
    // Keep the actual top-level response keys, since an undocumented API that changed shape is best diagnosed
    // from what it DID send rather than a flat "something's wrong" message.
    throw new LinkedInClientError("changed", `LinkedIn's inbox response had an unexpected shape (top-level keys: ${Object.keys(json).join(", ") || "none"}).`);
  }
  const threads = elements.flatMap((urn) => {
    const conversationId = str(urn);
    const conversation = entities.get(conversationId);
    if (!conversationId || !conversation) return [];
    const who = participantOf(entities, conversation, mailboxUrn);
    const lastMessageUrns = Array.isArray(obj(conversation.messages)["*elements"]) ? obj(conversation.messages)["*elements"] as unknown[] : [];
    const lastMessage = lastMessageUrns.length ? entities.get(str(lastMessageUrns[0])) : undefined;
    const snippet = lastMessage ? str(obj(lastMessage.body).text) : "";
    return [{
      conversationId, participantName: who.name, participantUrl: who.url, participantMemberId: who.id,
      snippet: snippet.slice(0, 200), unread: conversation.read === false,
      lastActivityAt: typeof conversation.lastActivityAt === "number" ? new Date(conversation.lastActivityAt) : null,
    }];
  });
  const diagnostic = `elements=${elements.length} included=${entities.size} parsed=${threads.length}`;
  return { threads, diagnostic };
}

export async function listMessages(cookies: StoredCookie[], conversationId: string, userAgent?: string): Promise<RemoteMessage[]> {
  const json = await call(cookies, `/voyagerMessagingGraphQL/graphql?queryId=${MESSENGER_MESSAGES_QUERY}&variables=(conversationUrn:${restliEncode(conversationId)})`, { userAgent });
  const entities = graphqlEntities(json);
  const collection = graphqlCollection(json, "message");
  const elements = Array.isArray(collection["*elements"]) ? collection["*elements"] as unknown[] : null;
  if (!elements) throw new LinkedInClientError("changed", "LinkedIn's message response had an unexpected shape. Its internal API may have changed.");
  return elements.flatMap((urn) => {
    const m = entities.get(str(urn));
    if (!m) return [];
    const body = str(obj(m.body).text);
    const externalId = str(m.entityUrn);
    if (!body || !externalId || typeof m.deliveredAt !== "number") return [];
    return [{ externalId, fromMemberId: idOf(str(m["*sender"])), body, sentAt: new Date(m.deliveredAt) }];
  });
}

// The old REST-li endpoint this called is retired along with `/messaging/conversations`. The replacement
// (captured 2026-12-24, from a real send) is a flat dash action — no conversation id in the path — that takes
// the target conversation and the sender's own mailbox as body fields instead, and answers with plain JSON
// rather than the normalized shape every other call here gets, hence the explicit `accept` override. `trackingId`
// is an opaque per-request byte string LinkedIn's own client fills with randomness; nothing here suggests it's
// validated against anything, so a fresh random one is supplied just to match the shape.
function mailboxUrnOf(conversationUrn: string): string {
  const match = conversationUrn.match(/^urn:li:msg_conversation:\((urn:li:fsd_profile:[^,]+),/);
  if (!match) throw new LinkedInClientError("changed", "Couldn't read the sender's identity out of this conversation's id. Its internal API may have changed.");
  return match[1];
}

export async function sendMessage(cookies: StoredCookie[], conversationId: string, body: string, userAgent?: string): Promise<void> {
  await call(cookies, "/voyagerMessagingDashMessengerMessages?action=createMessage", {
    method: "POST", userAgent, accept: "application/json",
    body: {
      message: {
        body: { text: body, attributes: [] }, renderContentUnions: [],
        conversationUrn: conversationId, originToken: randomUUID(),
      },
      mailboxUrn: mailboxUrnOf(conversationId),
      trackingId: randomBytes(16).toString("latin1"),
      dedupeByClientGeneratedToken: false,
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Profile lookup: resolving a public profile URL to the ids and connection status LinkedIn's own newer
// surfaces (the ones that actually send a connection request) would need. This read goes through the same
// old voyager REST-li API as everything else here, and is still live even though linkedin.com's own web app
// no longer calls it directly — confirmed working 2026-12-24.
//
// Sending the request itself is deliberately NOT implemented here. LinkedIn moved that action onto a newer
// "SDUI" (server-driven UI) protocol whose mutations require an `x-li-layout-tree` header containing hashes
// of actually-rendered React Server Component state — a byproduct of loading the real linkedin.com frontend
// in a real browser, not something a stateless HTTP client can construct. This was checked three ways before
// concluding that: (1) replaying a complete set of headers captured from a real successful browser send, for
// a different profile, still 400s; (2) fetching the target's own profile page fresh to get matching,
// un-stale `x-li-page-instance-tracking-id`/`x-li-application-instance` values and retrying still 400s; (3)
// LinkedIn has removed the "Connect" button from search results entirely (every result shows "Follow"
// instead) — the profile page, gated as above, is the only surface that lets you target a specific person.
export type RemoteProfile = {
  memberId: string; profileId: string; firstName: string; lastName: string;
  status: "connected" | "pending" | "none";
};

function vanityOf(profileUrl: string): string {
  return profileUrl.replace(/\/+$/, "").split("/").pop() ?? "";
}

export async function resolveProfile(cookies: StoredCookie[], profileUrl: string, userAgent?: string): Promise<RemoteProfile> {
  const vanity = vanityOf(profileUrl);
  const json = await call(cookies,
    `/identity/dash/profiles?q=memberIdentity&memberIdentity=${encodeURIComponent(vanity)}&decorationId=com.linkedin.voyager.dash.deco.identity.profile.WebTopCardCore-19`,
    { userAgent });
  const entities = graphqlEntities(json);
  const elements = Array.isArray(obj(json.data)["*elements"]) ? obj(json.data)["*elements"] as unknown[] : [];
  const profile = elements.length ? entities.get(str(elements[0])) : undefined;
  const memberId = idOf(str(profile?.objectUrn));
  const profileId = profile ? idOf(str(profile.entityUrn)) : "";
  if (!profile || !memberId || !profileId)
    throw new LinkedInClientError("changed", `LinkedIn didn't return a profile for "${vanity}". Its internal API may have changed.`);
  const relationship = obj(entities.get(str(profile["*memberRelationship"])));
  const union = obj(relationship.memberRelationshipUnion);
  const noConnection = union.noConnection as Json | undefined;
  const invitation = noConnection ? str(obj(noConnection.invitationUnion)["*invitation"]) : "";
  const status: RemoteProfile["status"] = invitation ? "pending" : noConnection ? "none" : "connected";
  return { memberId, profileId, firstName: str(profile.firstName), lastName: str(profile.lastName), status };
}

