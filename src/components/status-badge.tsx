import { cn } from "@/lib/utils";
import type { AccountStatus, CampaignStatus, MessageStatus } from "@/server/db/schema";

type Tone = "neutral" | "brand" | "success" | "warning" | "danger" | "info" | "test";

const TONES: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  brand: "bg-brand-muted text-primary dark:text-brand",
  success: "bg-success/12 text-success",
  warning: "bg-warning/15 text-[color-mix(in_oklch,var(--warning),black_35%)] dark:text-warning",
  danger: "bg-destructive/10 text-destructive",
  info: "bg-info/12 text-info",
  test: "bg-secondary text-secondary-foreground ring-1 ring-border",
};

export function Pill({ tone = "neutral", children, className, dot = true, ...rest }: { tone?: Tone; children: React.ReactNode; className?: string; dot?: boolean } & React.ComponentProps<"span">) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap", TONES[tone], className)} {...rest}>
      {dot && <span className="size-1.5 rounded-full bg-current opacity-80" />}
      {children}
    </span>
  );
}

const CAMPAIGN: Record<CampaignStatus, [string, Tone]> = {
  draft: ["Draft", "neutral"],
  ready_for_review: ["Ready for review", "warning"],
  approved: ["Approved", "brand"],
  scheduled: ["Scheduled", "info"],
  sending: ["Sending", "brand"],
  paused: ["Paused", "warning"],
  completed: ["Completed", "success"],
  cancelled: ["Cancelled", "neutral"],
};

export function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
  const [label, tone] = CAMPAIGN[status];
  return <Pill tone={tone}>{label}</Pill>;
}

const MESSAGE: Record<MessageStatus, [string, Tone]> = {
  pending: ["To review", "warning"],
  approved: ["Approved", "brand"],
  rejected: ["Rejected", "neutral"],
  queued: ["Waiting to send", "info"],
  sending: ["Sending", "info"],
  sent: ["Sent", "success"],
  failed: ["Failed", "danger"],
  skipped: ["Skipped", "neutral"],
};

export const MESSAGE_STATUS_LABELS = Object.fromEntries(Object.entries(MESSAGE).map(([k, v]) => [k, v[0]])) as Record<MessageStatus, string>;
export const CAMPAIGN_STATUS_LABELS = Object.fromEntries(Object.entries(CAMPAIGN).map(([k, v]) => [k, v[0]])) as Record<CampaignStatus, string>;

/** Sends through the local test provider are always shown as "Simulated", never "Sent". */
export function MessageStatusBadge({ status, isTest }: { status: MessageStatus; isTest?: boolean }) {
  if (status === "sent" && isTest) return <Pill tone="test">Simulated</Pill>;
  const [label, tone] = MESSAGE[status];
  return <Pill tone={tone}>{label}</Pill>;
}

const ACCOUNT: Record<AccountStatus, [string, Tone]> = {
  active: ["Active", "success"],
  reauth_required: ["Needs reconnecting", "danger"],
  rate_limited: ["Resting", "warning"],
  disconnected: ["Disconnected", "neutral"],
  error: ["Needs attention", "danger"],
};

export function AccountStatusBadge({ status }: { status: AccountStatus }) {
  const [label, tone] = ACCOUNT[status];
  return <Pill tone={tone}>{label}</Pill>;
}

export function TestModeBadge({ className }: { className?: string }) {
  return (
    <Pill tone="test" className={className}>
      Test mode · not delivered
    </Pill>
  );
}
