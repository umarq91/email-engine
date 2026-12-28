# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Inferred from the repository and the original brief; confirm.
A small internal team at Clipweavr running outreach campaigns. They import lead lists, review personalised messages, approve email sends, and work through LinkedIn invitations and initial messages.

## Product Purpose
A self-hosted internal prospect and outreach platform. Email follows CSV upload, lead processing, templates, personalisation, review, approval, sending queue and analytics. LinkedIn uses profile lists, connection requests, confirmed acceptances, personalised first messages and activity tracking. Success is the team reaching relevant people while keeping accurate records and avoiding duplicate work.

## Positioning
Email sends require approval of the exact message. LinkedIn outreach requires a person to perform actions on LinkedIn and record what happened. Message generation is deterministic and local: no AI generation, no paid enrichment or verification services. Real email sends and simulated test sends are always shown as different things.

## Operating Context
Runs on the team's own infrastructure: Next.js app, a separate email sending worker, Postgres (Supabase) and Redis. Gmail sending through the team's own Google OAuth client, or a clearly labelled local test mode that writes `.eml` files and delivers nothing. Email sending is paced per account (daily limit, minimum interval, sending window). LinkedIn campaigns use a free personal account, a reusable personalised initial message template, and adjustable workload targets for manual actions. LinkedIn identity sign-in is optional and does not grant permission to perform outreach on the member's behalf.

## Capabilities and Constraints
- No AI of any kind in V1, no paid third-party APIs.
- Never send unapproved messages. Per-email edits never change the template.
- Never send to suppressed contacts. Every email carries an unsubscribe link and one-click headers.
- Tokens and secrets never reach the browser or logs.
- No promise of unlimited sending; limits are always visible.
- LinkedIn supports branching sequences of connection requests, messages, profile views, follows, likes, comments, endorsements, custom tasks, waits and conditions. The operator performs every action on LinkedIn and records the outcome; nothing is sent automatically. Every step is tracked per person and per campaign. No InMail.
- LinkedIn workload targets are internal planning controls; they are not platform quotas or guarantees against account restriction. The compact queue and history distinguish manually confirmed actions from pending work.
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
