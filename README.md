# Prospect Engine

A self-hosted outreach tool for internal teams with two channels: email campaigns and
LinkedIn outreach. Import leads, personalise messages, review them, and track outcomes.
Email sends use configured mailboxes; LinkedIn actions are completed by a person on LinkedIn.

Everything is deterministic and local. There are no AI APIs, no paid enrichment or
verification services, and no open or click tracking.

```
CSV/XLSX → leads → template → generated messages → review & approve → queue → Gmail → analytics
```

Email is never sent unless a person approved that specific message. Edits apply to one email only and
never change the template. The LinkedIn module works with a free personal account and helps plan and
record invitations, acceptances, and first messages; it does not automate LinkedIn's website.

## What's in the box

**Setup guide** (`/getting-started`, also summarised on the Dashboard and as a badge in the sidebar): checks Redis, the worker, your sender identity, a sending account, leads and a template against the live workspace, and shows what is done, what needs attention and what is next. The campaign page repeats the relevant checks before "Start sending".

| Area | What it does |
| --- | --- |
| Leads | CSV/TSV/XLSX import parsed in a Web Worker (up to 100k rows / 50 MB). Columns are mapped automatically, with manual override. Emails are extracted, syntax-checked and deduplicated. Quality flags, exclusions, search, filters, bulk actions and a formula-safe CSV export. |
| Templates | `{{variable}}` and `{{variable \| default: "text"}}` syntax, a variable picker, a live preview with real leads, and a check of which leads are missing data. |
| Campaigns | Draft → Ready for review → Approved → Scheduled/Sending → Paused → Completed/Cancelled. Each campaign has its own timezone, sending window, sending days, daily cap and interval. |
| Review | Keyboard-driven review workspace (`j`/`k`, `a`, `r`, `e`, `x`), bulk approve or reject, inline edits, and reset-to-template. Messages with missing data can't be bulk-approved. |
| Sending | BullMQ worker with Postgres as the source of truth. One message per account per interval (±15 % jitter). Enforces per-account rolling 24 h limits and per-campaign daily caps. Transient errors are retried; unknown outcomes are never retried. Recovers cleanly after restarts. |
| Own-domain mailbox | Any address with authenticated SMTP (Zoho, Namecheap, Hostinger, GoDaddy, Microsoft 365, cPanel hosting…): server, port 465/587 and login, always over TLS. See [docs/SMTP.md](docs/SMTP.md). |
| Gmail | Either an **app password** (address + 16 letters, sent over Gmail SMTP) or OAuth 2.0 with the `gmail.send` scope only. Secrets are encrypted with AES-256-GCM. Multiple accounts are supported. |
| Compliance | Unsubscribe link plus RFC 8058 one-click headers, a suppression list (addresses and domains, checked three times), a company name and postal address footer (required before Gmail sending), and an audit log. |
| Test mode | A local provider that writes `.eml` files to `OUTBOX_DIR`. These messages are labelled **Simulated** everywhere and never delivered. |
| LinkedIn | Import profile URLs, create a campaign with an initial message template and optional connection note, work through a compact task list, record actual outcomes and manage workload targets. No InMail or automated follow-ups. |

Read more:
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): processes, data model, sending engine and security.
- [docs/GMAIL.md](docs/GMAIL.md): Gmail limits and Google Cloud OAuth setup.
- [docs/SMTP.md](docs/SMTP.md): connecting an address on your own domain (info@yourcompany.com).
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): Supabase, Redis, hosting the web app and the worker.
- [docs/LINKEDIN.md](docs/LINKEDIN.md): free-account workflow, templates, targets and manual confirmation.

## Requirements

- Node.js 20.9+ and pnpm 10+
- PostgreSQL 15+ (local Docker or Supabase)
- Redis 6.2+ with `maxmemory-policy noeviction` (local Docker or any managed Redis)
- Docker, for the local setup below

## Local setup

```bash
pnpm install
```

```bash
docker compose up -d
```

This starts Postgres on `127.0.0.1:54329` (with a second `email_engine_test` database) and Redis on
`127.0.0.1:63799`, so they don't clash with anything already on the default ports.

```bash
cp .env.example .env
```

Fill in the two secrets in `.env`, generating each one separately:

```bash
openssl rand -base64 32
```

Use one value for `APP_SECRET` and another for `ENCRYPTION_KEY`. Keep `ENCRYPTION_KEY` safe: if you
lose it, stored Gmail tokens can't be decrypted and every account must be reconnected.

```bash
pnpm db:migrate
```

Run the web app and the worker in two terminals:

```bash
pnpm dev
```

```bash
pnpm worker:dev
```

Open http://localhost:3000. The first visit asks you to create the owner account.

To send real email, use **Connect an email account → Gmail** on the Email accounts page (no Google Cloud
setup needed). To try the whole workflow without delivering anything, use **Add test account**. Messages are written to `.outbox/` and shown
as *Simulated*.

A messy sample file is in [samples/leads-sample.csv](samples/leads-sample.csv). It has mixed-case
names, an address inside `Name <email>`, an invalid address, a duplicate, a role address, a missing
company and a formula cell.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection string. |
| `REDIS_URL` | yes | Redis for the BullMQ queue. |
| `APP_URL` | yes | Public base URL. Used for the OAuth redirect and unsubscribe links. |
| `APP_SECRET` | yes | 32+ random bytes (base64). Signs unsubscribe links and OAuth state. |
| `ENCRYPTION_KEY` | yes | Exactly 32 random bytes (base64). Encrypts OAuth tokens and app passwords at rest. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | for Gmail | Only for "Sign in with Google" (app passwords need no env vars). See [docs/GMAIL.md](docs/GMAIL.md). |
| `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` | no | Optional identity-only sign-in with LinkedIn. Requires an HTTPS `APP_URL` and the registered `/api/linkedin/callback` redirect. Does not enable messaging or invitations. |
| `ENABLE_TEST_SENDING` | no (default `true`) | Allows local test accounts. Set to `false` in production. |
| `OUTBOX_DIR` | no (default `./.outbox`) | Where test sends are written. |
| `DISPATCH_INTERVAL_MS` | no (default `10000`) | How often the worker schedules new sends. |
| `WORKER_CONCURRENCY` | no (default `4`) | Parallel send jobs per worker process. |
| `TEST_DATABASE_URL` / `TEST_REDIS_URL` | tests | Separate database and Redis DB used by the integration tests. They are truncated. |

The app never sends secrets to the browser and never writes them to logs; the logger redacts
token, secret, password, cookie and authorization fields.

## Gmail

Easiest: turn on 2-Step Verification, create an app password at
https://myaccount.google.com/apppasswords, then **Email accounts → Connect an email account → Gmail** and
enter the address plus the 16 letters. Nothing to configure in `.env`.

Prefer Google sign-in instead? That needs an OAuth client:

1. Create an OAuth client (type: Web application) in Google Cloud and enable the Gmail API.
2. Add `${APP_URL}/api/google/callback` as an authorised redirect URI.
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then restart the web app.
4. On **Email accounts**, choose **Connect an email account → Sign in with Google**.

Either way, enter your company name and postal address in **Settings**: campaigns that use Gmail
can't start without them.

Full steps, consent-screen choices (Internal vs External, and the 7-day token expiry for unverified
External apps) and Gmail's sending limits are in [docs/GMAIL.md](docs/GMAIL.md). Defaults are
deliberately conservative. Raise them slowly; there's no such thing as unlimited sending.

## Tests

```bash
pnpm test
```

Unit tests cover template rendering, email validation, column detection, CSV escaping, sending
windows and DST, state transitions, crypto, MIME building, Gmail error classification and suppression
matching.

```bash
pnpm test:integration
```

Integration tests run against the Docker Postgres and Redis. They cover:
- the approval gate, including the database constraint
- pacing and intervals, and campaign and account daily limits
- windows and scheduling
- duplicate prevention: double processing, concurrent dispatchers, one live job per message
- crash recovery and orphaned-job re-enqueue
- suppression at generation, dispatch and send time
- pause, resume and cancel, and every provider error kind
- unsubscribe, lead import, and real BullMQ processing with the test provider

Other checks:

```bash
pnpm lint
```

```bash
pnpm typecheck
```

```bash
pnpm build
```

## Scripts

| Script | |
| --- | --- |
| `pnpm dev` / `pnpm build` / `pnpm start` | Web app |
| `pnpm worker` / `pnpm worker:dev` | Sending worker (production / watch mode) |
| `pnpm db:migrate` | Apply migrations in `./drizzle` |
| `pnpm db:generate` | Generate a migration after changing `src/server/db/schema.ts` |
| `pnpm db:studio` | Drizzle Studio |
