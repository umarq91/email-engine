# Architecture

Email Engine is a self-hosted outreach tool for a single internal team. Everything in V1 is
deterministic and local: no AI, no paid enrichment or verification APIs, no token-metered services.

```
CSV/XLSX ─► Lead import ─► Leads ─► Campaign ─► Generate messages ─► Review & approve
                                      ▲              (template + lead data)          │
                                  Template                                           ▼
                         Analytics ◄─ Sending logs ◄─ Worker (BullMQ) ◄─ Dispatcher ◄─┘
```

## Processes

| Process | Code | Responsibility |
| --- | --- | --- |
| **Web** (Next.js) | `src/app`, `src/server` | UI, auth, imports, templates, review, OAuth, unsubscribe pages. Writes intent to Postgres only; never sends email and never needs Redis to stay correct. |
| **Worker** (Node) | `src/worker` | Runs the dispatcher tick and the BullMQ send processor. The only process that talks to Gmail. |
| **Postgres** (Supabase) | `drizzle/` migrations | Source of truth for every state, limit and log. |
| **Redis** | — | BullMQ transport. Losing Redis loses no work: the dispatcher rebuilds jobs from `sending_jobs`. |

A dedicated worker is justified because sending is long-running, rate-limited and must survive
web deploys; it cannot live inside request handlers.

### Why our own auth instead of Supabase Auth
All data access is server-side through one Postgres connection (web + worker), so Supabase Auth
would add a second identity system, JWT plumbing and RLS policies without adding protection.
Supabase is used as managed Postgres. Auth is email + password (scrypt), DB-backed sessions with
hashed tokens in `httpOnly` cookies. The first person to open the app creates the owner account;
the owner adds teammates in Settings. Every server action and route handler calls `requireUser()`;
`src/proxy.ts` only does the optimistic redirect.

## Code layout

```
src/
  app/(auth)/            login, first-run setup
  app/(app)/             authenticated UI: overview, campaigns, leads, templates, accounts, activity, settings
  app/api/               imports (chunked upload), lead export, Google OAuth, health
  app/u/[token]/         public unsubscribe page + RFC 8058 one-click endpoint
  lib/                   isomorphic, pure logic (unit tested): template engine, email validation,
                         column detection, lead normalisation, CSV escaping, send window maths
  server/                server-only: db, auth, crypto, domain services, sending engine
  server/sending/        state machine, dispatcher, send processor, MIME builder, providers
  worker/                worker entry point
  workers/               browser Web Worker for parsing large CSV/XLSX files off the main thread
```

## Data model

All ids are UUIDs, all timestamps `timestamptz`. Migrations live in `drizzle/` (plain SQL, run with
`pnpm db:migrate`, also valid Supabase migrations).

| Table | Purpose / key constraints |
| --- | --- |
| `users`, `sessions` | Accounts; `unique(lower(email))`. Sessions store `sha256(token)` only. |
| `app_settings` | Single row: company name, postal address and unsubscribe text (footer of every email). |
| `lead_imports` | One row per upload with mapping and counts. |
| `leads` | `unique(email)` (normalised). Standard fields + `custom_fields jsonb` + `flags text[]` + `excluded`. Trigram index for search. |
| `lead_import_items` | Which leads an import created/matched, so a campaign can target an import. |
| `email_templates` | Reusable subject + body. |
| `sending_accounts` | Gmail or local test accounts. Tokens AES-256-GCM encrypted. Per-account `daily_limit`, `min_interval_seconds`, `next_available_at`, `rate_limited_until`, `status`. `unique(provider, email)`. |
| `campaigns` | Settings, status, template snapshot, timezone, window, send days, daily limit, interval. |
| `campaign_sending_accounts` | Many-to-many: a campaign can rotate across several accounts. |
| `campaign_leads` | Many-to-many campaign ↔ lead. |
| `generated_messages` | One per (campaign, lead) — **unique**. Rendered subject/body, edit flag, missing variables, status, approval, provider ids, attempts. CHECK: `queued/sending/sent ⇒ approved_at is not null`. |
| `sending_jobs` | Durable mirror of BullMQ jobs; partial unique index allows only one live job per message. |
| `sending_logs` | One row per attempt/outcome (sent, simulated, retrying, failed, skipped, requeued). |
| `suppressions` | Emails or whole domains never to contact; `unique(kind, value)`. |
| `unsubscribe_records` | Evidence of each unsubscribe (method, message, time, IP). |
| `audit_logs` | Who did what: logins, imports, approvals, campaign state changes, account connections. |
| `worker_heartbeats` | Lets the UI warn when no worker is running. |

## Message lifecycle

```
pending ──approve──► approved ──dispatcher──► queued ──worker claim──► sending ──► sent
   │  ▲                 │  ▲                     │                        │
   │  └──── edit ───────┘  └─── paused/account ──┘                        ├──► failed (permanent / retries exhausted / unknown outcome)
   ├──reject──► rejected        unavailable                               └──► approved (requeued: auth/quota problem, nothing sent)
   └─────────────────────────────────────────────────────────► skipped (suppressed, invalid, cancelled)
```

The full transition table is in `src/server/sending/state.ts` and is unit tested. Every DB update
is conditional on the current status (`UPDATE … WHERE status = …`), so concurrent actors cannot
skip states.

## Sending engine

Postgres decides *what* may be sent and *when*; BullMQ only delivers the "send this message now"
signal and handles retries with backoff.

**Dispatcher** (worker, every `DISPATCH_INTERVAL_MS`, guarded by a Postgres advisory lock so only
one runs across all worker processes):

1. Promote `scheduled` campaigns whose start time has passed to `sending`.
2. For every `active` account whose `next_available_at` has passed and that is not rate limited:
   - skip if it has sent `daily_limit` messages in the last rolling 24 h (Gmail's own window);
   - pick campaigns that use the account, are `sending`, are inside their window and send days in
     the campaign's timezone, and are under the campaign's daily limit for the local calendar day;
   - in one transaction lock one `approved` message (`FOR UPDATE SKIP LOCKED`), move it to
     `queued`, insert a `sending_jobs` row, and push the account's `next_available_at` forward by
     `max(account interval, campaign interval)` ± 15 % jitter;
   - enqueue a BullMQ job whose `jobId` is the message id (BullMQ ignores duplicate ids).
   One message per account per interval ⇒ no bursts, ever.
3. Re-enqueue `sending_jobs` that are `queued` but missing from Redis (restart / Redis flush).
4. Messages stuck in `sending` for 10 min (process killed mid-send) become `failed` with
   `outcome_unknown`. They are **not** retried automatically because the email may have gone out;
   a person can re-approve after checking the Sent folder.
5. Mark `sending` campaigns `completed` when nothing is pending, approved, queued or sending.

**Send processor** (BullMQ worker):

1. Atomically claim: `UPDATE generated_messages SET status='sending' WHERE id=$1 AND status='queued'`.
   No row ⇒ duplicate or stale job ⇒ do nothing. This is the idempotency guarantee.
2. Re-check everything at send time: campaign still `sending` (else back to `approved`, or
   `skipped` if cancelled), account active, recipient not suppressed (email or domain), approval present.
3. Build MIME (text + sanitised HTML, unsubscribe footer, `List-Unsubscribe` +
   `List-Unsubscribe-Post` headers, deterministic `Message-ID`) and send via the provider.
4. Classify errors:
   - *auth* (revoked/expired refresh token) → account `reauth_required`, message back to `approved`;
   - *rate limit / quota* → account `rate_limited` until a computed time, message back to `approved`;
   - *transient* (5xx, connection refused before the request was sent) → BullMQ retry with
     exponential backoff, at most 4 attempts;
   - *permanent* (invalid recipient, 4xx) → `failed`, no retry;
   - *unknown outcome* (timeout after the request was sent) → `failed`, no retry (duplicate risk).
5. Write a `sending_logs` row for every attempt.

**Restarts:** BullMQ jobs are persisted in Redis; `sending_jobs` persists them in Postgres too.
Pausing, resuming and cancelling are status changes in Postgres that both the dispatcher and the
processor respect.

## Providers

`src/server/sending/providers/` defines one interface (`send(account, mime)` → ids or typed
error). Two implementations:

- **SMTP (`provider = "smtp"`)** — any mailbox with authenticated SMTP, for custom-domain addresses.
  Host, port (465 implicit TLS, 587/2525 STARTTLS, TLS always required) and optional username are stored per
  account; the password reuses the encrypted `encrypted_app_password` column. Implemented in
  `providers/smtp.ts`; the connect step runs a real login check before anything is stored.
- **Gmail** — two auth methods on one provider (`sending_accounts.auth_method`):
  `oauth` uses OAuth 2.0 + `users.messages.send` over HTTPS (no SDK; scopes `gmail.send`,
  `openid`, `email`); `app_password` sends the same MIME over `smtp.gmail.com:465` with nodemailer
  (`providers/gmail-smtp.ts`) using an encrypted Google app password.
- **Local test** — writes the `.eml` to `OUTBOX_DIR` and records the send with `is_test = true`.
  It never opens a network connection. Everywhere in the UI these sends are labelled
  **Simulated**, never "Sent". Disable with `ENABLE_TEST_SENDING=false`.

## Security

- Auth required on every page, action and API route except `/login`, `/setup`, `/u/*`, `/api/health`.
- OAuth refresh/access tokens and app passwords encrypted with AES-256-GCM (`ENCRYPTION_KEY`), never selected into
  client components, never logged. Google client id/secret only from env.
- OAuth `state` is a random nonce bound to an `httpOnly` cookie.
- Imports validated server-side again (size, row count, email syntax) — the browser parse is only UX.
- Email HTML: lead values are HTML-escaped before substitution, then the body passes an allow-list
  sanitizer (`sanitize-html`); the plain-text part is derived from the same source.
- CSV export neutralises formula injection (`= + - @ \t \r` prefixes).
- Unsubscribe: signed per-message token, public page + one-click POST, writes a suppression row;
  suppressed contacts are skipped at generation, at dispatch and again at send time.
- Footer with sender postal address and unsubscribe link on every email (CAN-SPAM / PECR / GDPR
  basics; Google & Yahoo bulk-sender rules).
- Audit log for logins, imports, approvals, campaign transitions, account connections.
- Logger redacts known secret fields; tokens never reach `console`.
