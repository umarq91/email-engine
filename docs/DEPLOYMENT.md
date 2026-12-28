# Deployment

The app runs as two processes that share Postgres and Redis:

| Process | Command | Notes |
| --- | --- | --- |
| Web | `pnpm build && pnpm start` | Next.js. Stateless; run as many as you like behind HTTPS. |
| Worker | `pnpm worker` | Long-running. Schedules and sends email. Run 1–2 copies; more is safe but not faster, because pacing is per account. |

Postgres is the source of truth for every message. Redis only carries "send this now" signals: if
Redis is flushed or a process dies, the worker rebuilds what it needs from Postgres.

## 1. Postgres (Supabase)

1. Create a Supabase project. Choose a region close to where the worker runs.
2. **Project Settings → Database → Connection string**:
   - **Migrations and the worker**: use the *Session pooler* (port 5432) or the direct connection.
   - **Web app on serverless hosting**: the *Transaction pooler* (port 6543) works too. The client
     already disables prepared statements (`prepare: false`) and query pipelining
     (`max_pipeline: 1`; without it, parallel queries hang behind a transaction pooler), and the
     dispatcher's lock is transaction-scoped (`pg_try_advisory_xact_lock`), so it is safe behind PgBouncer.
3. Apply migrations from your machine or CI:

   ```bash
   DATABASE_URL="postgres://…session-pooler…" pnpm db:migrate
   ```

   The migrations enable the `pg_trgm` extension, which Supabase allows by default.
4. This app has its own login (scrypt password hashes plus server-side sessions), so Supabase Auth
   isn't used. Don't expose the database through Supabase's REST API: the app doesn't define Row Level
   Security policies because only the server talks to Postgres. Under **API settings**, remove the
   `public` schema from the exposed schemas, or keep the anon key unused and private.

Any other Postgres 15+ works the same way.

## 2. Redis

Any Redis 6.2+ (Upstash, Redis Cloud, ElastiCache, or self-hosted) with:

- `maxmemory-policy noeviction`. BullMQ data must never be evicted.
- Persistence (AOF) if available. It isn't required for correctness, because orphaned jobs are
  re-enqueued from Postgres, but it avoids a 2-minute recovery delay after a restart.
- TLS URLs (`rediss://…`) are supported.

## 3. Environment

Set the variables from the README on both processes. Production checklist:

- `APP_URL` is the public HTTPS URL. It's baked into unsubscribe links, so change it only with care.
- `APP_SECRET` and `ENCRYPTION_KEY` are fresh random values (`openssl rand -base64 32`), stored in
  your secret manager and **the same on web and worker**.
- `ENABLE_TEST_SENDING=false`, so nobody can create local test accounts in production.
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` are set, and `${APP_URL}/api/google/callback` is an
  authorised redirect URI (see [GMAIL.md](GMAIL.md)).

Rotating `ENCRYPTION_KEY` makes stored Gmail tokens unreadable, and every account must be reconnected.
Rotating `APP_SECRET` invalidates unsubscribe links in emails already sent. Avoid both unless a key has
leaked.

## 4. Web app

Any Node host works (a container, Fly.io, Render, Railway, or a VM behind a reverse proxy). On
Vercel, the web app runs fine, but the worker must run somewhere that allows long-lived processes.

- Health check: `GET /api/health` returns `{ ok, database, worker }`. It reports `worker: "offline"`
  if no worker heartbeat arrived in the last minute.
- Terminate TLS in front of the app. Session and OAuth cookies are `Secure` when
  `NODE_ENV=production` (which `pnpm start` and `pnpm build` set), so the app must be served over HTTPS.
- `/u/*` and `/api/unsubscribe/*` are public by design. Everything else requires a session.

## 5. Worker

```bash
pnpm worker
```

- Run it under a supervisor that restarts it (systemd, a container restart policy, or your platform's
  worker type).
- It shuts down gracefully on `SIGTERM`/`SIGINT`, letting in-flight sends finish, so allow about 30 s
  for shutdown.
- If it's killed mid-send, the affected message is marked *failed (outcome unknown)* after 10 minutes
  and isn't retried automatically, because it may already have been delivered. Someone checks the
  Gmail Sent folder and re-approves it from the review screen if needed.

## 6. First run

1. Open `APP_URL`. The first visitor creates the owner account, so do this right after deploying.
2. **Settings**: company name, postal address and default timezone.
3. **Email accounts → Connect an email account → Gmail** (or Sign in with Google) for each mailbox. Start with low limits (for example 50/day,
   one email every 2–3 minutes) and raise them gradually.
4. Add teammates in **Settings → Team**.

## Backups and data

- Back up Postgres (Supabase does daily backups on paid plans). Redis doesn't need backups.
- Uploaded files aren't stored; only the parsed leads are kept.
- `OUTBOX_DIR` only matters in test mode.
