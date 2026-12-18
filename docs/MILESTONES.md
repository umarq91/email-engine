# Milestones

| # | Scope | Definition of done |
| --- | --- | --- |
| **M1** | App shell & design system, auth, database & migrations, lead import (CSV/XLSX in a Web Worker, auto + manual mapping, validation, duplicate detection, exclusions, preview, chunked upload), lead table (search, sort, filter, pagination, bulk actions, export) | Upload a 10k-row file without the UI freezing; invalid/duplicate rows flagged; leads searchable and exportable. |
| **M2** | Template engine (`{{var}}`, `{{var \| default: "x"}}`, custom fields, syntax + missing-variable detection), template editor with variable picker and live preview against real leads | Templates saved, previewed against any lead, missing data surfaced. |
| **M3** | Provider interface, Gmail OAuth connect/reconnect/disconnect, encrypted tokens, account limits, local test provider (clearly labelled) | A Gmail account connects and shows status; without Google credentials the test provider is available and labelled. |
| **M4** | Campaigns (settings, leads, template, accounts, schedule), deterministic generation, review table (filters, inline edit, reset, approve/reject, bulk approve, keyboard review), dispatcher + BullMQ send worker, pause/resume/cancel, unsubscribe + suppression | Only approved messages leave; limits, windows and intervals respected; restarts lose nothing; no duplicates. |
| **M5** | Overview dashboard, campaign analytics, activity & sending logs, test suite (unit + integration against Postgres/Redis), setup & deployment docs | `pnpm test` and `pnpm test:integration` pass; README gets a new machine to a working send. |
