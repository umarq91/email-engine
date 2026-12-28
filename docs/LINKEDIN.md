# LinkedIn outreach MVP

The LinkedIn section (`/linkedin`) is part of Prospect Engine, alongside the existing email module.
It supports free personal LinkedIn accounts. Its job is to organise outreach and record actions you
complete on LinkedIn, including connection requests, messages, follow-ups and light engagement, following a branching sequence.

**Connection requests can now be sent automatically from the platform** (see "Automated sending" below) —
this is a deliberate, explicitly-requested departure from this MVP's original manual-only design, and it
carries real ToS and account-restriction risk. Everything else — messages, follow-ups, profile views,
likes, endorsements — is still a task you do yourself on LinkedIn and confirm here. The app does not
scrape profiles or monitor the LinkedIn inbox beyond what's described under "Browser session" below.

## Automated sending

`sendLinkedInInvite` (`src/server/linkedin.ts`) sends a real connection request through a real,
cookie-authenticated headless browser (`src/server/linkedin-browser.ts`, Playwright/Chromium) — this is
the only mechanism LinkedIn's current UI actually accepts a Connect click from (its newer SDUI protocol
requires genuine rendered-browser state; a stateless HTTP POST to the old endpoint was tried and
conclusively does not work). This is the same category of mechanism third-party outreach tools
(HeyReach, Expandi, Dux-Soup, PhantomBuster) use under the hood. It was built on an explicit, informed
user request that accepted the ToS/account-ban risk — it is not a default anyone should assume is safe.

Key behavior any agent picking this up should know before changing it:

- **Exact-name targeting only.** Every profile page also renders an unrelated sidebar of "People you
  may know" suggestions with their own one-click "Invite ⟨someone else⟩ to connect" buttons. The send
  function requires `firstName`/`lastName` and only clicks a menu item whose accessible name is exactly
  `"Invite {firstName} {lastName} to connect"`; if that doesn't resolve to exactly one match, it refuses
  to click anything. **Do not loosen this** — an earlier, looser version of this selector sent a real,
  unintended connection request to a complete stranger in testing, caught only by manually checking
  LinkedIn's own Sent Invitations page. Verify any change to this selector the same way: a real send,
  checked afterward at `https://www.linkedin.com/mynetwork/invitation-manager/sent/`, not just a
  typecheck.
- **Reconciliation, not just refusal.** `sendLinkedInInvite` reads live LinkedIn status before sending.
  If the person is already pending or connected — sent by hand, by a previous attempt whose confirmation
  step failed, or by another process touching the same account — it records that outcome (`event: "sent"`
  or `"accepted"`) and returns a non-error, informative result instead of throwing and leaving the queue
  showing "ready to request" for someone already invited. This was built specifically because that stale
  state was happening in practice.
- **`via` on every history item.** Recorded events carry `via: "automated" | "reconciled" | undefined`
  (see `HistoryItem` in `src/lib/linkedin-types.ts`) so the UI and this doc's reader can always tell
  whether an action was a real automated send, a reconciliation of something found already done, or a
  plain manual confirmation. Shown in `person-timeline.tsx` and the button labels in `person-panel.tsx`
  ("Send automatically" vs "I already sent it myself").
- **Known dead ends, not bugs**: some profiles require the recipient's email on file to "verify you know
  them" before accepting any connection at all (a privacy setting on their account) — `linkedin-browser.ts`
  detects the dialog text and throws a clear, specific error rather than attempting a send that cannot
  succeed. There is no automation workaround for this; it needs their real email added to the lead, or a
  manual connect.
- **Messages and follow-ups are automated the same way**, via `sendLinkedInMessage` /
  `sendMessageInBrowser`. This one does NOT trust the DB's `connected` flag or step history as proof of a
  real connection — testing found stale records (`connected: true` people who were actually still 3rd-degree
  on LinkedIn, almost certainly old test fixtures). It always re-checks live status via `resolveProfile`
  first and refuses unless it currently reports `"connected"`. This matters more for messages than
  invites: a non-connection's profile shows a lookalike "Message" link too, but it opens InMail (a
  different, quota-limited, subject-having action) — `sendMessageInBrowser` also checks for a visible
  subject field as a second-layer guard and refuses if one appears, but the live status check beforehand is
  the real gate. Targets the right person by matching `profileId` in the link's `href` (`profileUrn=...`),
  not by name or button text — the same "People you may know" sidebar collision risk exists here as for
  Connect, confirmed live, and name-matching wouldn't even work since the real target's message link
  carries no name in its accessible name (only the sidebar suggestions' links do). There is no
  reconciliation path for messages yet (contrast invites) — nothing has shown it's needed yet; add it the
  same way if that changes. **Not yet live-tested end-to-end** (typechecked and unit-tested only) — there
  was no real first-degree connection in the queue yet to safely test a real send against; verify with the
  same discipline as everything else here (a real send, checked afterward) the first time this actually
  runs against someone genuinely connected.
- Paced separately and more conservatively than reads (`MIN_GAP_MS = 45_000`, `JITTER_MS = 30_000` for
  invites; `20_000`/`20_000` for messages, in `linkedin-browser.ts`) since a connection request is the
  single most rate-limited action on the account.
- Must run on a long-lived host, not serverless — a Playwright `chromium.launch()` takes 10–30s and holds
  a process open; see `docs/DEPLOYMENT.md`'s notes on the worker.

## Unattended (autonomous) sending

Beyond the per-click "Send automatically" above, a campaign can be switched to send entirely by itself —
no click from the operator at all, at any time something becomes due. This is a materially bigger step than
everything above: every other automated action here still has a human looking at a confirm dialog
immediately before anything irreversible happens. Built on explicit request, after the trade-off (ToS risk,
and no one watching in real time to catch a mistake) was stated plainly and the user chose it anyway.

- **Two separate opt-ins are required**, deliberately, so this never turns on by accident: the campaign's own
  **Turn on auto-sending** toggle (`linkedinCampaigns.automationEnabled` — repurposing a column that already
  existed, unused, from an earlier abandoned automation design; no new migration was needed) in the
  workspace header, *and* `LINKEDIN_AUTO_ENABLED=true` on whichever host runs the worker. Either one off means
  nothing sends unattended.
- **The logic lives in `src/server/linkedin-auto.ts`** (`linkedinAutoTick`), wired into `src/worker/index.ts`
  on its own interval (`LINKEDIN_AUTO_INTERVAL_MS`, default 90s), parallel to and independent from the
  existing email dispatch loop. Each tick picks **at most one** due, eligible person across all
  automation-enabled campaigns and sends to them by calling `sendLinkedInInvite` / `sendLinkedInMessage`
  completely unchanged — every safety check built into those (exact-name/profileId targeting, live
  connection-status gating, reconciliation, the email-required detection) applies here exactly as it does to
  a manual click. This file only ever decides *whether and when* to call them.
- **Still respects the daily target.** A tick will never pick a person whose action type (request vs.
  message) is already at or past the rolling-24h target — unlike the manual "Send now anyway" override
  button, there is no override here; if the target's used up, autonomous sending simply does nothing until it
  isn't.
- **On failure**, the error is written to `linkedinPeople.automationError` (another previously-unused leftover
  column, now repurposed) and the person's due date is pushed forward a day via the existing `snooze` event,
  so a permanently-failing profile (e.g. one needing an email on file) isn't retried every single tick. A
  later successful attempt clears `automationError` back to null. The error is surfaced in the UI — an "Auto-
  send failed" pill in the queue list, and a full banner with the message on the person's own page — so a
  failure is never silent.
- **Needs a second, deployment-level switch too.** A campaign's own toggle isn't enough by itself:
  `LINKEDIN_AUTO_ENABLED=true` must also be set wherever the worker process (`src/worker/index.ts`) runs, or
  the tick loop never starts regardless of what any campaign says. Confirmed live this way once.
- **The worker needs `src/worker/bootstrap.cjs` preloaded** (`tsx --require ./src/worker/bootstrap.cjs`, wired
  into the `worker` / `worker:dev` package.json scripts already). Without it, importing `linkedin-auto.ts`
  crashes the worker at startup: the LinkedIn modules it pulls in (`linkedin-browser.ts`, `linkedin-session.ts`,
  …) are marked `"server-only"`, a Next-specific guard that Next's bundler quietly resolves to a no-op but that
  throws unconditionally under a plain Node process. The bootstrap script resolves just that one package
  specifier to a local no-op, without touching how anything else (React, Next itself) resolves — don't try to
  fix this with a Node `--conditions` flag instead, it breaks Next's own React resolution.
- **Single-worker assumption, same as the rest of this client.** The advisory lock in `linkedin-auto.ts`
  (`AUTO_LOCK_KEY = 74_201_338`, distinct from the email dispatcher's own key) only serializes the
  *candidate-selection* query across processes — it is released before the slow, out-of-process browser send
  begins, so it does **not** prevent two worker processes from picking and sending to the same person twice.
  This codebase has never supported more than one LinkedIn automation worker (`linkedin-client.ts` says so
  explicitly for the HTTP client, and it's equally true here) — do not scale this worker horizontally without
  first adding real cross-process claiming.
- **Live-tested, including a real targeting bug found and fixed.** The first live run correctly picked a due
  person, launched a real automated browser attempt, and failed to find a "Connect" option on the target's
  profile; no request went out, and it backed off a day as designed (confirming selection → real send attempt
  → error handling works end to end). Root cause, confirmed by inspecting the live DOM: `sendConnectionRequestInBrowser`
  assumed Connect only ever lives inside the "More" (•••) dropdown, so it unconditionally opened that menu and
  looked for a `role="menuitem"` there. On the profiles actually tested, LinkedIn instead renders the real
  invite control directly on the page (2–3 duplicate DOM copies of it, not all interactable) as a plain `<a>`
  tagged `componentkey="ConnectButtonstate:invitation:...  _connect"` — never nested in "More" at all. The
  sidebar's unrelated "People you may know" suggestions use that exact same `componentkey` prefix with other
  people's names, which is why the fix still matches on the exact accessible name `"Invite {firstName}
  {lastName} to connect"` and tries every DOM copy before falling back to a forced click, rather than
  loosening the match. A defensive fallback still opens "More" and re-checks if nothing is found directly,
  in case some other profile layout really does nest it there.

## Getting started

1. Run the project's normal local setup, including `pnpm db:migrate`, and sign in to the app.
2. Open **LinkedIn** from the sidebar. Have your own LinkedIn account signed in separately.
3. Create a campaign using your name and public LinkedIn profile URL. Check that it matches the
   account you are using on LinkedIn before working through the queue. This MVP is designed around
   one sender profile per app user; new campaigns keep the same sender profile.
4. Select existing lead imports that include LinkedIn profile URLs, or paste/upload a CSV with
   person profile URLs. Name, company and email are optional when importing directly into the
   LinkedIn campaign. Inspect duplicate or invalid entries before continuing.
5. Choose a saved sequence, use a ready-made one, or select **Create new** to build your own. Your
   campaign details are kept while you do. Open **Show message preview** to check each message.
6. Set manageable request and message targets. Work through the queue and update the actual outcomes.

Example CSV:

```csv
profile_url,first_name,last_name,company,connected
https://www.linkedin.com/in/example-person-one,Example,One,Example Studio,no
https://www.linkedin.com/in/example-person-two,Example,Two,Example Company,yes
```

The URLs above are illustrative placeholders. `connected=yes` indicates a reported first-degree
connection. The app still asks the operator to confirm it on LinkedIn before preparing a message.
A list with one LinkedIn `/in/` profile URL per line is also accepted. Direct campaign imports
support up to 500 profiles per import.
Profiles already in your campaigns are skipped, including completed and stopped profiles, so that a
second campaign does not restart outreach to the same person.

**Add people** (the button in the campaign header) does the same import, scoped to one existing
campaign instead of creating a new one — same CSV/import picker, same per-row validation and
dedup-across-all-your-campaigns rule, same draft-rendering check against the campaign's own
sequence. New people start at the sequence's first step like any other import. Server side:
`addLinkedInPeople` in `linkedin.ts`, which is `createLinkedInCampaign`'s people-insertion logic
factored out to run against an existing, already-locked campaign row instead of a freshly-created
one. Blocked on an older, non-MVP-shaped campaign (`supportsMvpCampaign`) or a stopped one.

## Sequences

Build sequences under **LinkedIn > Sequences**. Start from a template or a blank canvas. A sequence
is a tree: pick a **+** to choose the place, then click a step in the library, or drag it onto the canvas.
Steps that don't fit there say why. Select a step to edit it. Campaigns keep a copy, so later edits never affect people already in one.

| Step | Behaviour |
| --- | --- |
| Connection request | Prepares a personalised draft. Send it yourself and confirm, or use **Send automatically** (see "Automated sending" above). |
| Send message | Prepares a personalised draft. Send it yourself and confirm, or use **Send automatically** (only works while LinkedIn currently shows you as connected — see "Automated sending" above). |
| View profile, Follow profile, Like post, Comment on a post, Endorse a skill | A task you do on LinkedIn, then mark done or skip. Endorsing needs a connection. |
| Withdraw request | You withdraw the pending request. Another request needs at least 21 days of waiting. |
| Your own task | Anything else you do yourself, with your instructions. |
| Move to email | Ends LinkedIn outreach and adds the person to leads. Sends nothing. People without an address finish here. |
| Wait | Delays the next task by 1–90 days. |
| Accepted the request?, Replied? | Yes as soon as you record it. No becomes available once the time allowed has passed. |
| Already connected? | You check and answer. Yes is automatic once a connection is recorded. |
| Open profile? | You check whether anyone can message them. The Yes path allows a message without a connection. |
| Your own question? | A yes or no question you write and answer for each person. |
| Has an email address?, Has a company? | Answered from the person's details. |

- A reply jumps to the Yes path of the next **Replied?** check ahead. Without one, outreach to that person ends.
- An acceptance recorded late keeps the current task, and later acceptance checks answer Yes.
- The editor blocks saving plans LinkedIn doesn't allow, such as messaging someone who may not be
  connected or sending a second request, and messages with no gap between them.
- **All steps** on a campaign shows the results of each step and who is on it.

Eight templates cover common situations, each with a plain-English description. **What this sequence
does** explains any sequence step by step, and is generated from the steps so it stays accurate after
edits. Templates that need details from you, such as an event name, ask for each one once and can't be
used until it is filled in. Templates live in `src/lib/linkedin-templates.ts`.

The logic lives in `src/lib/linkedin-flow.ts`. Waits are stored as the next task's due date, so no
worker is involved. Campaigns created before branching sequences keep their original linear flow.

## Templates

Each message in a sequence is personalised per lead. Use the
same deterministic variable syntax as email templates, for example:

```
Hi {{first_name | default: "there"}}, thanks for connecting. I’d love to hear what you’re working on.
```

Supported fields include `first_name`, `last_name`, `full_name`, `company`, `email` and `profile_url`.
Provide a fallback for optional fields or fill missing data before using the template. Review and
edit the actual message for the person before sending; an individual edit does not modify the
campaign's original template.

An invitation note is optional. Free LinkedIn accounts have a limited number of personalised
invitation notes. The app's note field is limited to 200 characters; check the allowance shown in
your own LinkedIn account before adding a note.

## Task list and tracking

A campaign has two views. **To do** lists what needs doing now. **All steps** shows every step as a
diagram or list, with how many people reached it, did it, are ready or are waiting, and what came of it.

- **Work through** opens ready people one after another and moves on after each record.
- Records save on one click. **Undo** takes back the latest record for a person and restores their previous
  step and due date. Stopping outreach, moving to email and recording for several people ask first.
  Moving to email and stopping a campaign can't be undone.
- Each record can have a date, note and link. Waits count from the date it happened. A date can't be in the
  future or before the person's previous record. Notes and links can be changed later; sent text can't.
- A reply can be labelled Interested, Not now or Not interested. Labels never change the sequence.
- In the tracker, select several people to record requests without a note, profile views, follows, likes,
  endorsements, withdrawals, acceptances and "no reply" together. Either everyone is updated or no one is.
- Acceptances are credited to the request before them, and replies to the latest message before them.
- **Export CSV** downloads every recorded step with dates, notes, links and sent text.

Tracking is worked out from each person's recorded history (`src/lib/linkedin-tracking.ts`), so campaigns
created before branching sequences are tracked too. Records made before this version can't be undone.

| Task | What to do on LinkedIn | What to record in the app |
| --- | --- | --- |
| Request | Open the person's profile, check relevance and connection status, and send the invitation if appropriate — or use **Send automatically**, which does this for you and records it itself. | Confirm the request was sent (skip this if you used **Send automatically**). |
| Acceptance | Check the connection's status on LinkedIn. | Confirm acceptance once established, or leave pending. |
| Message | Review the first message draft and send it to a confirmed connection from LinkedIn — or use **Send automatically**, which does this for you and records it itself. | Confirm the message was actually sent (skip if you used **Send automatically**). |
| Follow-up | Check for a reply before sending the follow-up. | Confirm sending once due, or record a reply to cancel the reminder. |
| Activity | Check the conversation or decide whether to stop outreach. | Record a reply or stop the lead as appropriate. |

Already connected leads can skip sending an invitation by selecting **Already connected** after checking
their status on LinkedIn; that confirmation unlocks the message task. The task list is deliberately compact,
with five rows per page and filters for requests, acceptance, messages, follow-ups and activity. Open the person's
detail to see the draft and history. Do not interpret pending invitations as rejected or an opened link
as a sent message. Manually recorded events reflect the operator's confirmation and are not
independently verified by LinkedIn. Pausing a campaign stops new outreach work; an actual action can
still be recorded to keep history truthful. **Stop campaign** permanently closes outstanding tasks and preserves recorded outcomes. Previous campaigns using unsupported outreach modes
are retained as history, but unavailable for new outbound actions.

You can also select **Update from file** to review matches from a `Connections.csv` or `messages.csv`
file that you obtained from the sender's own LinkedIn export. The file is parsed in the browser;
you review and confirm the matched status updates before saving them. An export may be outdated;
check the sender and matches before applying. This is a manual import, not live monitoring.

## Workload targets

Open **Account & targets** to set the number of invitations and messages you plan to handle across your campaigns. Both targets
default to three confirmed actions per rolling 24 hours and are configurable (0–100). A target of
zero pauses that type of new work in the queue. The counts use the date each action happened, leave out undone records, and only cover actions recorded by your user
in this app, not other activity on the LinkedIn account. Check your tracked counts before performing
work. If you have already performed an action on LinkedIn, record it accurately even if the target
has since been reached.

These targets are for planning; no target or ramp-up guarantees protection from account restrictions.
Respect the actual limits and warnings LinkedIn displays. If a restriction appears, stop outreach
and resolve it in LinkedIn. Do not treat a low count as permission to resume a restricted account.

LinkedIn's current rules and invitation limits can be reviewed at:

- [Automated activity on LinkedIn](https://www.linkedin.com/help/linkedin/answer/a1341543)
- [Invitation limit reached](https://www.linkedin.com/help/linkedin/answer/a550555)
- [Personalize invitations to connect](https://www.linkedin.com/help/linkedin/answer/a563153)

## Optional identity sign-in

The campaign works using your declared sender profile; no paid LinkedIn product is required. If you
want to link your identity, configure **Sign In with LinkedIn using OpenID Connect** in your LinkedIn
developer application, set `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`, and register your HTTPS
`APP_URL` plus `/api/linkedin/callback` as an authorised redirect. The app uses an OAuth state token
to verify the callback and requests `openid profile email` only. This integration identifies your
account but grants no permission to read connections, invitations, or messages, or to send them.

## Scheduling and execution

The task schedule is stored in Postgres. Confirming a request starts the acceptance reminder.
Confirming a first message starts the optional follow-up delay. Recording a reply, including a
confirmed CSV match, cancels pending work for that person. The queue refreshes while visible.
Neither the email worker nor a separate LinkedIn worker sends messages.

```mermaid
stateDiagram-v2
    [*] --> Request
    Request --> Acceptance: Request confirmed sent
    Request --> Message: Already connected
    Acceptance --> Message: Acceptance confirmed
    Message --> Complete: Sent without follow-up
    Message --> FollowUp: Sent with follow-up
    FollowUp --> Complete: Due and confirmed sent
    FollowUp --> Replied: Reply recorded
    FollowUp --> Stopped: Outreach stopped
```

Apply migrations through `0010_dry_stature` before using this version. The unused
account and job tables introduced in migration 0007 are retained for migration compatibility.
OpenID sign-in only links an identity and does not grant access to the LinkedIn inbox or enable
sending — automated sending (see "Automated sending" above) goes entirely through the browser-session
cookies described below, not through sign-in.

## Browser session (cookie connect)

**Account & targets > Browser session** accepts the JSON export of your logged-in LinkedIn cookies
(Cookie-Editor or similar). Only `li_at`, `JSESSIONID`, `li_rm`, `lidc`, `bcookie`, `bscookie` and `liap` for
`linkedin.com` are kept; the rest is discarded. They are encrypted with AES-256-GCM (`ENCRYPTION_KEY`) in
`linkedin_sessions`, one per user, and only the cookie names and expiry are ever sent to the browser. Audit
entries record names and expiry, never values. Remove the session in the app, and log out of LinkedIn to
revoke it there.

**Verification.** Connecting calls LinkedIn (`src/server/linkedin-client.ts`) to ask who owns the cookies. A session
LinkedIn doesn't confirm is never saved. The member id comes from LinkedIn, not from anything typed, and one
LinkedIn member can be attached to one platform user only. Before every sync, reply or upgrade to full access the
owner is checked again; if it no longer matches, the session is disabled. This proves the cookie is live and whose
it is. It cannot prove the person pasting it is that member, so only paste your own cookies.

**Access levels.** *Private* (default): the inbox shows only messages recorded in this platform and nothing is read
from LinkedIn. *Full access*: **Sync from LinkedIn** copies recent conversations into `linkedin_threads` and
`linkedin_messages`, and replies from **LinkedIn Inbox** are sent as you, to conversations in your own synced list,
capped at 20 an hour. Switching back to private hides synced data immediately.

Turning full access on makes one real messaging call before it takes effect (`verifyMessagingAccess` in
`linkedin-session.ts`), rather than trusting identity alone. `/me` is a near-universal, lightly-guarded endpoint
that a live cookie almost never fails, so its success proves nothing about whether LinkedIn will actually serve
this session's inbox — that only a real messaging request can show. If LinkedIn refuses it, access stays private
and the specific reason (a 403, a block, a changed response) is shown immediately, instead of surfacing later,
unexplained, the first time **Sync from LinkedIn** is pressed.

The client uses LinkedIn's undocumented internal web API, which changes without notice. If sync or reply fails
with "internal API may have changed", the fix is confined to `linkedin-client.ts`. Using a session for automated
activity can breach LinkedIn's terms. Apply migrations `0011`–`0013` before use.

Reading conversations and messages (`listThreads`, `listMessages`) goes through `voyagerMessagingGraphQL`
persisted queries (captured 2026-12-24), LinkedIn's current shape for this — the REST-li `/messaging/conversations`
endpoint this client used before now 403s. Each query is pinned to a `queryId` hash tied to that query's exact body
on LinkedIn's end, which can be invalidated on its own whenever LinkedIn redeploys it, independently of the rest of
this client; a "changed" error naming one of them, with the other still working, means only its hash needs
recapturing from a real browser session (`performance.getEntriesByType('resource')` on linkedin.com/messaging/,
filtered to that path, shows the live query id and variables shape).

Sending a reply (`sendMessage`) was retired the same way, to a flat dash action,
`POST voyagerMessagingDashMessengerMessages?action=createMessage` — no conversation id in the path; the target
conversation and the sender's own mailbox are body fields instead (captured 2026-12-24 from a real send, and
confirmed again end to end through the app's own reply box). It also answers with plain JSON rather than the
normalized shape every other call here gets, so it sends its own `accept: application/json` rather than the
client's default. A request body for a dash action like this has to be reconstructed from a real one firing, the
same way the queries above were — there is no public shape to read ahead of time.

**Resilience.** Calls to LinkedIn are rate limited and jittered in-process (about 12/minute, 1.2–2.1s apart),
and identity checks are cached for 5 minutes in-process and 10 minutes on the session row, so a verify-then-act
pair of calls never doubles the network hits. The user agent is captured once at connect time (from the browser
used to paste the cookies) and reused for every later call. A redirect to LinkedIn's login or checkpoint page means
the cookie is dead and surfaces for re-auth; a redirect back to the same path is treated as transient and retried
once with backoff before anything is reported. A 429, a 999, or an HTML checkpoint page sets the session to
`cooling_down` with a backoff timer; while cooling down, no further call is made to LinkedIn at all — not even to
check whether it's needed — until the timer passes, and the UI shows this as a pause rather than a failure. Pasting
a fresh `li_at` always updates only the cookie jar and its user agent; it never resets access level or other settings
for the same LinkedIn member. Set `LINKEDIN_PROXY_URL` to route every one of these calls through a fixed IP, such as
the one the browser that exported the cookies normally uses; the app does not supply or operate a proxy itself.
