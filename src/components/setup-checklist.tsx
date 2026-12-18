import Link from "next/link";
import { AlertTriangle, ArrowRight, Check, CheckCircle2, Rocket, Terminal } from "lucide-react";
import { ProgressBar, StaggerLi, StaggerList } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SetupStatus, SetupStep, StepGroup } from "@/server/setup";

const GROUPS: { id: StepGroup; title: string; blurb: string }[] = [
  { id: "system", title: "System", blurb: "Must be running before anything is sent." },
  { id: "workspace", title: "Workspace", blurb: "Who you send as, who you send from, and who you send to." },
  { id: "campaign", title: "First campaign", blurb: "From a draft to your first approved, delivered email." },
];

function Marker({ step, index }: { step: SetupStep; index: number }) {
  if (step.state === "done")
    return (
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Check className="size-4" />
      </span>
    );
  if (step.state === "attention")
    return (
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-warning/20 text-[color-mix(in_oklch,var(--warning),black_35%)] dark:text-warning">
        <AlertTriangle className="size-4" />
      </span>
    );
  if (step.state === "optional")
    return <span className="hatch flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-muted-foreground ring-1 ring-border" />;
  return <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-muted text-sm font-semibold text-primary">{index}</span>;
}

function StateLabel({ step, isNext }: { step: SetupStep; isNext: boolean }) {
  const base = "inline-flex h-5 items-center rounded-full px-2 text-[11px] font-medium whitespace-nowrap";
  if (step.state === "done") return <span className={cn(base, "bg-success/12 text-success")}>Done</span>;
  if (step.state === "attention") return <span className={cn(base, "bg-warning/15 text-[color-mix(in_oklch,var(--warning),black_35%)] dark:text-warning")}>Needs attention</span>;
  if (step.state === "optional") return <span className={cn(base, "bg-secondary text-secondary-foreground ring-1 ring-border")}>Optional</span>;
  if (isNext) return <span className={cn(base, "bg-primary text-primary-foreground")}>Next step</span>;
  return <span className={cn(base, "bg-muted text-muted-foreground")}>To do</span>;
}

function Row({ step, index, isNext, compact }: { step: SetupStep; index: number; isNext: boolean; compact?: boolean }) {
  return (
    <StaggerLi
      className={cn(
        "flex flex-col gap-3 rounded-2xl border px-4 py-3.5",
        !compact && "sm:flex-row sm:items-center",
        isNext && "border-primary/40 bg-brand-muted/40 ring-1 ring-primary/15",
        step.state === "done" && "bg-card",
        step.state === "attention" && "border-warning/40",
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Marker step={step} index={index} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">{step.title}</h3>
            <StateLabel step={step} isNext={isNext} />
          </div>
          <p className="text-sm text-muted-foreground">{step.detail}</p>
          {!compact && <p className="text-xs text-muted-foreground/80">{step.why}</p>}
          {step.command && (
            <div className="mt-1 inline-flex items-center gap-2 rounded-xl bg-foreground px-3 py-1.5 font-mono text-xs text-background">
              <Terminal className="size-3.5 opacity-70" />
              {step.command}
            </div>
          )}
        </div>
      </div>
      {step.href && step.cta && (
        <Button asChild size="sm" variant={step.state === "done" || step.state === "optional" ? "outline" : "default"} className={cn("shrink-0 self-start", !compact && "sm:self-center")}>
          <Link href={step.href}>
            {step.cta} <ArrowRight />
          </Link>
        </Button>
      )}
    </StaggerLi>
  );
}

/** Verdict + progress. The first thing a person should see: is it safe to send, or what is left. */
export function SetupVerdict({ status }: { status: SetupStatus }) {
  const pct = status.total ? Math.round((status.doneCount / status.total) * 100) : 0;
  const blockers = status.blockers;
  return (
    <div className={cn("relative overflow-hidden rounded-2xl p-6", status.ready ? "card-feature" : "card-dark")}>
      <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-sm font-medium opacity-90">
            {status.ready ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}
            {status.ready ? "Ready to send" : "Not ready to send yet"}
          </div>
          <h2 className="text-2xl leading-tight font-semibold tracking-tight">
            {status.complete
              ? "Setup complete. Everything is in place."
              : status.ready
                ? "Every requirement is in place."
                : `${blockers.length} ${blockers.length === 1 ? "thing" : "things"} to fix before you send.`}
          </h2>
          <p className="max-w-xl text-sm opacity-80">
            {status.ready
              ? status.complete
                ? "You have a worker, a sender identity, an account, leads, a template and a campaign that has gone out."
                : "You can create a campaign, review it and start sending without interruption."
              : `Still needed: ${blockers.map((b) => b.title.replace(/^(Start|Add|Connect|Import|Write) (the |your |an |a )?/i, "").toLowerCase()).join(", ")}.`}
          </p>
        </div>
        <div className="w-full shrink-0 space-y-2 md:w-64">
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-semibold tabular">
              {status.doneCount}
              <span className="text-lg font-medium opacity-70"> / {status.total}</span>
            </span>
            <span className="text-xs opacity-75">steps done</span>
          </div>
          <ProgressBar value={pct} label="Setup progress" className="bg-white/15" barClassName="bg-white/90" />
          {status.next && (
            <Button asChild size="sm" className="mt-2 w-full bg-white/95 text-[oklch(0.25_0.05_158)] hover:bg-white">
              <Link href={status.next.href ?? "/getting-started"}>
                <Rocket /> Next: {status.next.cta?.toLowerCase() ?? status.next.title.toLowerCase()}
              </Link>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Full checklist, grouped. */
export function SetupSteps({ status }: { status: SetupStatus }) {
  const order = new Map(status.steps.filter((s) => !s.extra).map((s, i) => [s.id, i + 1]));
  return (
    <div className="space-y-8">
      {GROUPS.map((g) => {
        const steps = status.steps.filter((s) => s.group === g.id);
        return (
          <section key={g.id} className="space-y-3">
            <div>
              <h2 className="text-base font-semibold">{g.title}</h2>
              <p className="text-sm text-muted-foreground">{g.blurb}</p>
            </div>
            <StaggerList className="space-y-2.5">
              {steps.map((s) => (
                <Row key={s.id} step={s} index={order.get(s.id) ?? 0} isNext={status.next?.id === s.id} />
              ))}
            </StaggerList>
          </section>
        );
      })}
    </div>
  );
}

/** Dashboard card: progress plus the next few things to do. Hidden by the caller once complete. */
export function SetupCard({ status }: { status: SetupStatus }) {
  const pct = status.total ? Math.round((status.doneCount / status.total) * 100) : 0;
  const upcoming = status.steps.filter((s) => !s.extra && s.state !== "done").slice(0, 3);
  const order = new Map(status.steps.filter((s) => !s.extra).map((s, i) => [s.id, i + 1]));
  return (
    <section className="rounded-2xl bg-card p-5 ring-1 ring-border">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Get ready to send</h2>
          <p className="text-sm text-muted-foreground">
            {status.ready ? "All prerequisites are in place. A few steps left to your first send." : `${status.blockers.length} required ${status.blockers.length === 1 ? "step" : "steps"} left before you can send safely.`}
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/getting-started">
            All steps <ArrowRight />
          </Link>
        </Button>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <ProgressBar value={pct} label="Setup progress" className="flex-1 bg-muted" barClassName="bg-primary" />
        <span className="text-xs font-medium text-muted-foreground tabular">
          {status.doneCount} of {status.total} done
        </span>
      </div>
      <StaggerList className="mt-4 grid items-stretch gap-3 md:grid-cols-2 xl:grid-cols-3">
        {upcoming.map((s) => (
          <Row key={s.id} step={s} index={order.get(s.id) ?? 0} isNext={status.next?.id === s.id} compact />
        ))}
      </StaggerList>
    </section>
  );
}
