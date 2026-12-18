# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Inferred from the repository and the original brief; confirm.
A small internal team at Clipweavr running cold-outreach campaigns. They work at a desk, in long sessions: importing lead lists, reviewing generated emails one by one, approving them, and watching sends. They are not the recipients of any email.

## Product Purpose
A self-hosted internal email outreach platform. Flow: CSV upload, lead processing, template, personalisation, review, approval, sending queue, analytics. Success is the team sending the right emails to the right people without mistakes, interruptions or lost work.

## Positioning
Nothing is sent unless a person approved that exact message. Everything is deterministic and local: no AI generation, no paid enrichment or verification services. Real sends and simulated test sends are always shown as different things.

## Operating Context
Runs on the team's own infrastructure: Next.js app, a separate sending worker, Postgres (Supabase) and Redis. Gmail sending through the team's own Google OAuth client, or a clearly labelled local test mode that writes `.eml` files and delivers nothing. Sending is paced per account (daily limit, minimum interval, sending window).

## Capabilities and Constraints
- No AI of any kind in V1, no paid third-party APIs.
- Never send unapproved messages. Per-email edits never change the template.
- Never send to suppressed contacts. Every email carries an unsubscribe link and one-click headers.
- Tokens and secrets never reach the browser or logs.
- No promise of unlimited sending; limits are always visible.
- No fake buttons, placeholders or mock sends in the finished product.
- Open decision: the real postal address (a placeholder is in Settings for now).

## Brand Commitments
Company name: Clipweavr. Visual direction was set by the owner from a reference dashboard (deep forest green, pale green-grey shell, white cards, large rounded corners, pill buttons, hatched stripes for "pending"). That direction is binding; see the existing implementation in `src/app/globals.css`.

## Evidence on Hand
`samples/leads-sample.csv` (synthetic leads). No real customer data, testimonials or benchmarks exist; do not invent any.

## Product Principles
1. Approval is the product: make the state of every message, and what will happen next, unmistakable.
2. Honest status over reassurance: show failures, limits and test mode plainly.
3. Calm, fast, scannable: this is a daily-use tool, so speed and clarity beat spectacle.
4. Setup should be provable: the app shows what is ready and what is missing, from real data.

## Accessibility & Inclusion
Keyboard-driven review (j/k/a/r/e/x) must stay fully usable. Respect `prefers-reduced-motion`. Light and dark themes.
