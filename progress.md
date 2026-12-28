# LinkedIn outreach progress

Updated: 2026-12-23
Branch: `feature/linkedin-outreach-mvp`

## Done

- CSV import review, manual-assisted queue, reminders, pause and stop, CSV sync.
- Branching sequences end to end: engine (`src/lib/linkedin-flow.ts`), visual editor, ready-made
  sequences, duplicate and delete, campaign "Sequence" step, per-step review panel, campaign progress view.
- Start from a template or blank, with a step library (click or drag) that explains what fits where.
- Step tracker, work-through mode, one-click recording with Undo, dates, notes, links, reply labels, bulk
  recording and CSV export. Tracking is derived from history, so no migration is needed.
- Replaced the earlier inline sequence canvas and the `wait_acceptance` step. Accepted and replied
  checks now carry their own time window.

## Scope note

This is a user-assisted workflow. The app does not send LinkedIn requests/messages or automatically
inspect LinkedIn. Users perform each action on LinkedIn and record the result here.
