import type { CampaignStatus } from "@/server/db/schema";

/** Everything the dashboard board shows, as plain values, so the real figures and the sample ones render through the same code. */
export type OverviewData = {
  leads: { total: number; ready: number };
  messages: { pending: number; approved: number; sent: number; simulated: number; sentToday: number; failed: number; skipped: number };
  accountsLimited: number;
  chart: { day: string; sent: number; simulated: number }[];
  campaigns: { id: string; name: string; status: CampaignStatus; delivered: number; inFlight: number; approved: number; pending: number }[];
  activity: { id: string; who: string | null; what: string; ago: string }[];
};

const DAY = 86_400_000;

/**
 * Made-up figures so an empty workspace can show what a busy dashboard looks like.
 * Nothing here is read from or written to the database, and the page labels it as sample data whenever it is on.
 */
export function sampleOverview(now = new Date()): OverviewData {
  const sent = [0, 0, 12, 24, 25, 25, 0, 0, 31, 40, 38, 44, 36, 38];
  const chart = sent.map((n, i) => ({ day: new Date(now.getTime() - (sent.length - 1 - i) * DAY).toISOString().slice(0, 10), sent: n, simulated: 0 }));
  const ago = (minutes: number) => {
    if (minutes < 60) return `${minutes}m ago`;
    if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`;
    return `${Math.round(minutes / 1440)}d ago`;
  };
  return {
    leads: { total: 1248, ready: 1102 },
    messages: { pending: 86, approved: 140, sent: 612, simulated: 0, sentToday: 38, failed: 3, skipped: 17 },
    accountsLimited: 1,
    chart,
    campaigns: [
      { id: "sample-1", name: "Founders, UK (sample)", status: "sending", delivered: 214, inFlight: 12, approved: 74, pending: 0 },
      { id: "sample-2", name: "Agency owners (sample)", status: "sending", delivered: 96, inFlight: 8, approved: 56, pending: 0 },
      { id: "sample-3", name: "Ops leaders follow-up (sample)", status: "scheduled", delivered: 0, inFlight: 0, approved: 120, pending: 0 },
      { id: "sample-4", name: "Newsletter creators (sample)", status: "ready_for_review", delivered: 0, inFlight: 0, approved: 0, pending: 86 },
    ],
    activity: [
      { id: "a1", who: "Sample user", what: "approved 42 messages in Founders, UK", ago: ago(8) },
      { id: "a2", who: "Sample user", what: "started the campaign Agency owners", ago: ago(55) },
      { id: "a3", who: "Sample user", what: "imported 320 leads from leads-march.csv", ago: ago(190) },
      { id: "a4", who: "Sample user", what: "edited the template Short intro", ago: ago(420) },
      { id: "a5", who: null, what: "an unsubscribe was recorded", ago: ago(1500) },
      { id: "a6", who: "Sample user", what: "connected a sending account", ago: ago(4300) },
    ],
  };
}
