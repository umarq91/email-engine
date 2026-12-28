import "server-only";
import { chromium } from "playwright";
import type { StoredCookie } from "@/lib/linkedin-cookies";
import { LinkedInClientError } from "./linkedin-client";
import { env } from "./env";

// Sends a LinkedIn connection request the only way LinkedIn's current protocol actually accepts for it: a
// real browser, loaded with the account's own session, that navigates to the profile and clicks Connect —
// the same mechanism outreach platforms like HeyReach, Expandi and Dux-Soup use under the hood. This exists
// because the stateless HTTP approach in linkedin-client.ts (see the comment above `resolveProfile`) was
// proven, through live testing, to always be rejected: LinkedIn's newer "SDUI" protocol requires a header
// (`x-li-layout-tree`) that is a byproduct of real React Server Component rendering, which only a real
// rendering engine produces.
//
// This is a materially different kind of risk than the rest of this client. Automating LinkedIn's UI is
// against its Terms of Service and is exactly the behavior LinkedIn's anti-automation defenses try to detect
// — unusual timing, a new apparent device/location, too many invites too fast. A detected account gets
// restricted or permanently banned. Keep this slow and boring: one send at a time, long human-scale gaps
// between them, the same proxy egress as every other LinkedIn call for this account, and no attempt to send
// faster just because it's technically possible to.
//
// Must run on a long-lived host (the worker, a container, a VM) — never inside a time-limited serverless
// function. A real browser launch plus navigation routinely takes 10-20 seconds.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (minMs: number, maxMs: number) => minMs + Math.random() * (maxMs - minMs);

// Connection requests are the single most sensitive action here — LinkedIn's own invite limits are much
// tighter than its messaging ones. Paced far more conservatively than the read/message throttle in
// linkedin-client.ts, which governs cheap, low-risk calls.
const MIN_GAP_MS = 45_000;
const JITTER_MS = 30_000;
let lastSendAt = 0;

async function throttleSend(): Promise<void> {
  const wait = MIN_GAP_MS + Math.random() * JITTER_MS - (Date.now() - lastSendAt);
  if (wait > 0) await sleep(wait);
  lastSendAt = Date.now();
}

function proxyOptions() {
  const url = env().LINKEDIN_PROXY_URL;
  if (!url) return undefined;
  const parsed = new URL(url);
  const server = `${parsed.protocol}//${parsed.host}`;
  return {
    server,
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
  };
}

function playwrightCookies(cookies: StoredCookie[]) {
  return cookies.map((c) => ({
    name: c.name, value: c.value, domain: c.domain, path: c.path,
    expires: c.expires ?? -1, httpOnly: c.httpOnly, secure: c.secure,
    sameSite: "Lax" as const,
  }));
}

function vanityOf(profileUrl: string): string {
  return profileUrl.replace(/\/+$/, "").split("/").pop() ?? "";
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const NAV_TIMEOUT_MS = 25_000;
const ACTION_TIMEOUT_MS = 8_000;

async function withBrowserPage<T>(cookies: StoredCookie[], userAgent: string | undefined, fn: (page: import("playwright").Page) => Promise<T>): Promise<T> {
  const browser = await chromium.launch({
    headless: true,
    proxy: proxyOptions(),
    args: ["--disable-blink-features=AutomationControlled"],
  });
  try {
    const context = await browser.newContext({
      userAgent, viewport: { width: 1280 + Math.floor(Math.random() * 120), height: 800 + Math.floor(Math.random() * 120) },
      locale: "en-US",
    });
    await context.addCookies(playwrightCookies(cookies));
    const page = await context.newPage();
    page.setDefaultTimeout(ACTION_TIMEOUT_MS);
    try {
      return await fn(page);
    } finally {
      await context.close().catch(() => {});
    }
  } finally {
    await browser.close().catch(() => {});
  }
}

/**
 * Opens the prospect's profile in a real browser carrying the account's session, clicks Connect, optionally
 * adds a note, and sends. Throws LinkedInClientError("changed", ...) if the Connect control can't be found at
 * all — most likely because LinkedIn changed its layout, or because the profile doesn't offer a connect
 * action (already connected, or restricted). Does not itself verify the send went through; callers should
 * re-check the profile's connection status afterward via `resolveProfile`, the same read-after-write pattern
 * used elsewhere in this codebase, since this action's own success is not self-evident.
 *
 * `firstName`/`lastName` are required, not optional convenience — every profile page also carries a sidebar
 * of unrelated "People you may know"/"More profiles for you" suggestions with their own one-click, no-modal
 * "Invite ⟨someone else⟩ to connect" buttons, rendered with the exact same `componentkey` prefix as the real
 * target's own Connect control. A loose "find anything that looks like a connect button" selector will
 * happily click one of those instead of the real target — confirmed in testing, where it sent a real invite
 * to an uninvolved stranger. The only safe match is the element whose accessible name is exactly
 * "Invite {firstName} {lastName} to connect"; if none match, this refuses to click anything rather than guess.
 * LinkedIn often renders 2–3 DOM copies of that same real element (confirmed live), not all of them
 * interactable at once — every matching copy is tried in turn rather than treated as ambiguity, the same
 * approach `sendMessageInBrowser` below already uses for its own duplicate-DOM-copy problem.
 *
 * Where the real Connect control actually lives varies by profile: on some it's a directly visible top-level
 * button needing no interaction to reveal, confirmed live; on others, the account's own earlier behavior
 * (never confirmed live, kept defensively) clicks "More" first in case it's rendered only inside that menu
 * there. Either way the same `componentkey`-based, exact-name-matched lookup below is what actually finds it.
 */
export async function sendConnectionRequestInBrowser(
  cookies: StoredCookie[], profileUrl: string, firstName: string, lastName: string, userAgent?: string, note?: string,
): Promise<void> {
  await throttleSend();
  const vanity = vanityOf(profileUrl);
  await withBrowserPage(cookies, userAgent, async (page) => {
    await page.goto(`https://www.linkedin.com/in/${vanity}`, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
    await sleep(jitter(1_500, 3_500)); // a moment to "read" the page before acting, like a person would

    const namePattern = new RegExp(`^invite\\s+${escapeRegex(firstName)}.*${escapeRegex(lastName)}\\s+to\\s+connect$`, "i");
    async function findConnectCandidates() {
      const all = await page.locator('[componentkey^="ConnectButtonstate:invitation:"]').all();
      const matching = [];
      for (const el of all) {
        const label = await el.getAttribute("aria-label");
        if (label && namePattern.test(label)) matching.push(el);
      }
      return matching;
    }

    let candidates = await findConnectCandidates();
    if (!candidates.length) {
      // Defensive fallback for a layout where it's tucked inside "More" instead of shown directly.
      const more = page.getByRole("main").getByRole("button", { name: /^more$/i }).first();
      if (await more.isVisible().catch(() => false)) {
        await more.click();
        await sleep(jitter(400, 900));
        candidates = await findConnectCandidates();
      }
    }
    if (!candidates.length)
      throw new LinkedInClientError("changed",
        `Couldn't find a "Connect" option for ${firstName} ${lastName} specifically on this profile. It may already be connected, or need a different path (InMail, a shared group).`);

    let clicked = false;
    for (const candidate of candidates) {
      try { await candidate.click({ timeout: 3_000 }); clicked = true; break; }
      catch { /* try the next DOM copy — at least one is routinely uninteractable */ }
    }
    if (!clicked) await candidates[0].click({ force: true });

    // LinkedIn sometimes asks "Add a note?" before sending, sometimes sends immediately. And on some
    // profiles — observed on one requiring a personalized note — "Send without a note" is rendered but
    // disabled, so a plain visibility check isn't enough; it has to actually be clickable.
    const addNote = page.getByRole("button", { name: /add a note/i }).first();
    const sendWithoutNote = page.getByRole("button", { name: /send without a note/i }).first();
    const sendInvite = page.getByRole("button", { name: /^send$/i, exact: false }).first();
    await Promise.race([
      addNote.waitFor({ state: "visible", timeout: ACTION_TIMEOUT_MS }).catch(() => {}),
      sendWithoutNote.waitFor({ state: "visible", timeout: ACTION_TIMEOUT_MS }).catch(() => {}),
    ]);
    // Some profiles require their email on file to "verify you know them" before accepting a connection at
    // all — a privacy setting on their account, not something a note or retry can work around.
    const requiresEmail = await page.getByText(/enter their email/i).isVisible().catch(() => false);
    if (requiresEmail)
      throw new LinkedInClientError("changed",
        `${firstName} ${lastName}'s LinkedIn account requires their email, which isn't on file, to verify you know them before connecting. Add their email to this lead, or send this one manually.`);

    const canSendWithoutNote = await sendWithoutNote.isVisible().catch(() => false) && await sendWithoutNote.isEnabled().catch(() => false);
    if (canSendWithoutNote && !note) {
      await sendWithoutNote.click();
    } else if (await addNote.isVisible().catch(() => false)) {
      // Either a note was supplied, or this profile requires one (disabled "send without a note").
      await addNote.click();
      await sleep(jitter(300, 700));
      const noteField = page.getByRole("textbox").first();
      await noteField.fill(note || `Hi ${firstName}, I'd like to connect.`);
      await sleep(jitter(400, 900));
      await sendInvite.click();
    } else if (canSendWithoutNote) {
      await sendWithoutNote.click();
    } else if (await sendInvite.isVisible().catch(() => false)) {
      await sendInvite.click();
    }
    // Otherwise the click above already sent the request with no intermediate dialog at all.
    await sleep(jitter(800, 1_500));
  });
}

// Messages are paced a bit less conservatively than connection requests (LinkedIn's own messaging limits
// are looser than its invite limits), but still deliberately, and still one at a time.
const MESSAGE_MIN_GAP_MS = 20_000;
const MESSAGE_JITTER_MS = 20_000;
let lastMessageAt = 0;

async function throttleMessage(): Promise<void> {
  const wait = MESSAGE_MIN_GAP_MS + Math.random() * MESSAGE_JITTER_MS - (Date.now() - lastMessageAt);
  if (wait > 0) await sleep(wait);
  lastMessageAt = Date.now();
}

/**
 * Opens a real message compose to a specific person and sends it — same browser-automation mechanism as
 * `sendConnectionRequestInBrowser`, same reasons (LinkedIn's compose overlay isn't reachable statelessly).
 *
 * Targets by `profileId` (the opaque id in the profile's own `urn:li:fsd_profile:{profileId}`, as returned
 * by `resolveProfile`), not by name. Every profile page also renders a sidebar of unrelated "More profiles
 * for you" suggestions with their own "Message {Other Person}" links — confirmed live — so the only safe
 * selector is the `<a>` whose `href` encodes this exact person's `profileUrn`, never a name or button-text
 * match. LinkedIn renders more than one matching anchor for the real target (duplicate layout copies, at
 * least one of them inert) — this tries each until one actually accepts a click, since matching the right
 * `profileUrn` already proves it's the right person regardless of which copy responds.
 *
 * Callers MUST verify the person is an actual first-degree connection (`resolveProfile` status
 * `"connected"`) before calling this. Confirmed live: LinkedIn shows the same-looking "Message" link on a
 * non-connection's profile too, but it opens an InMail compose (with its own subject field and quota) —
 * a materially different, costlier action this function has no way to distinguish from the DOM alone.
 */
export async function sendMessageInBrowser(
  cookies: StoredCookie[], profileUrl: string, profileId: string, body: string, userAgent?: string,
): Promise<void> {
  await throttleMessage();
  const vanity = vanityOf(profileUrl);
  await withBrowserPage(cookies, userAgent, async (page) => {
    await page.goto(`https://www.linkedin.com/in/${vanity}`, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
    await sleep(jitter(1_500, 3_500));

    const candidates = await page.locator(
      `a[href*="profileUrn=urn%3Ali%3Afsd_profile%3A${profileId}"][href*="messaging/compose"]`,
    ).all();
    if (candidates.length === 0)
      throw new LinkedInClientError("changed", "Couldn't find a message link for this profile. LinkedIn may have changed its layout.");
    let opened = false;
    for (const candidate of candidates) {
      try { await candidate.click({ timeout: 3_000 }); opened = true; break; }
      catch { /* try the next copy — at least one is routinely inert */ }
    }
    if (!opened) await candidates[0].click({ force: true });
    await sleep(jitter(800, 1_500));

    const subjectField = page.getByPlaceholder(/subject/i).first();
    if (await subjectField.isVisible().catch(() => false))
      throw new LinkedInClientError("changed", "This opened an InMail compose (with a subject field), not a direct message — this person isn't actually a first-degree connection. Refusing to send.");

    const messageField = page.getByRole("textbox", { name: /write a message/i }).first();
    await messageField.waitFor({ state: "visible", timeout: ACTION_TIMEOUT_MS });
    await messageField.fill(body);
    await sleep(jitter(400, 900));

    const send = page.getByRole("button", { name: /^send$/i }).first();
    if (!(await send.isEnabled().catch(() => false)))
      throw new LinkedInClientError("changed", "The send button never became enabled. LinkedIn may have changed its layout.");
    await send.click();
    await sleep(jitter(800, 1_500));
  });
}
