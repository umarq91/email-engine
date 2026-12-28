"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, ArrowRight, Bot, CheckCheck, ListChecks, CircleUserRound, MessageSquareText, Pause, Play, Search, UserRoundPlus, GitBranch } from "lucide-react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm-button";
import { EmptyState } from "@/components/empty-state";
import { PendingResults, useBeginNavigation } from "@/components/navigation-feedback";
import { LinkedInQueueSkeleton } from "@/components/skeletons";
import { PageHeader } from "@/components/page-header";
import { Pill } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatPercent, formatRelative, pluralize } from "@/lib/format";
import type { Draft } from "@/lib/linkedin";
import { isEngagement } from "@/lib/linkedin-flow";
import type { Person, Summary, Workspace } from "@/lib/linkedin-types";
import { cn } from "@/lib/utils";
import { automationAction, pauseAction, stopCampaignAction, targetsAction, unlinkAction } from "./actions";
import { AddPeopleDialog } from "./add-people-dialog";
import { AccountConnectButton } from "./account-connect-button";
import { NewCampaign, selectClass } from "./new-campaign";
import { PersonPanel, displayName, finished, stepLabel } from "./person-panel";
import { StepTracker } from "./step-tracker";
import { SessionConnect } from "./session-connect";
import { SyncDialog } from "./sync-dialog";

function Account({ data }: { data: Workspace }) {
  const { targets, identity, oauthConfigured, session } = data;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" className="max-w-full"><CircleUserRound /><span className="truncate">Account & targets</span></Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>LinkedIn account</DialogTitle>
          <DialogDescription>You send requests and messages on LinkedIn. Linking your profile only confirms who you are.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 rounded-xl border p-4">
          {identity ? <>
            <p className="font-medium">{identity.name}</p>
            {identity.email && <p className="wrap-anywhere text-sm text-muted-foreground">{identity.email}</p>}
            <ConfirmButton action={unlinkAction} title="Unlink your LinkedIn profile?" description="This removes your linked name and email. Your campaigns and history stay here." confirmLabel="Unlink" size="sm">Unlink profile</ConfirmButton>
          </> : oauthConfigured ? <AccountConnectButton /> :
            <p className="text-sm text-muted-foreground">You don’t need to sign in. When you create a campaign, just add the link to your LinkedIn profile.</p>}
        </div>
        <SessionConnect session={session} />
        <TargetsForm key={`${targets.requests}:${targets.messages}`} targets={targets} />
      </DialogContent>
    </Dialog>
  );
}

function TargetsForm({ targets }: { targets: Workspace["targets"] }) {
  const [requests, setRequests] = useState(String(targets.requests));
  const [messages, setMessages] = useState(String(targets.messages));
  const [pending, start] = useTransition();
  return (
    <form className="space-y-3 border-t pt-4" onSubmit={(event) => {
      event.preventDefault();
      start(async () => {
        const result = await targetsAction({ requests: Number(requests), messages: Number(messages) });
        if (!result.ok) toast.error(result.error);
        else toast.success(result.message ?? "Targets updated");
      });
    }}>
      <h3 className="font-semibold">Daily targets</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">How many you want to do per day, across all campaigns. Set one to 0 to take a break from it.</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1.5 font-medium">Requests<Input required type="number" min={0} max={100} step={1} value={requests} onChange={(e) => setRequests(e.target.value)} /></label>
        <label className="grid gap-1.5 font-medium">Messages<Input required type="number" min={0} max={100} step={1} value={messages} onChange={(e) => setMessages(e.target.value)} /></label>
      </div>
      <Button type="submit" disabled={pending || (requests === String(targets.requests) && messages === String(targets.messages))}>{pending ? "Saving…" : "Save targets"}</Button>
    </form>
  );
}

export type View = "todo" | "steps";

export function LinkedInWorkspace({ data, now, newSequence, connectionError, initialView }: { data: Workspace; now: number; initialView: View; newSequence?: string; connectionError: boolean }) {
  const router = useRouter();
  const { selected, campaigns, people, targets } = data;
  const [view, setView] = useState(initialView);
  useEffect(() => {
    if (!selected) return;
    const refresh = () => { if (!document.hidden) router.refresh(); };
    const interval = setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [router, selected]);

  return (
    <>
      <PageHeader title="LinkedIn outreach"
        description="We tell you who to contact and what to say. You send it on LinkedIn, then tick it off here."
        actions={<><Account data={data} /><Button asChild variant="outline"><Link href="/linkedin/sequences"><GitBranch /> Sequences</Link></Button>{selected && <NewCampaign key={newSequence} data={data} newSequence={newSequence} />}</>}
      />
      {connectionError && <p className="mb-4 rounded-xl border border-destructive/25 p-3 text-sm text-destructive" role="alert">
        LinkedIn sign-in didn’t complete. Open Account & targets to try again.
      </p>}
      {selected
        ? <PendingResults fallback={<LinkedInQueueSkeleton />}><Queue key={selected.id} selected={selected} campaigns={campaigns} people={people} targets={targets} now={now} imports={data.imports} view={view} setView={(next) => {
          setView(next);
          window.history.replaceState(null, "", `/linkedin?campaign=${selected.id}${next === "steps" ? "&view=steps" : ""}`);
        }} /></PendingResults>
        : <section className="grid overflow-hidden rounded-3xl border bg-card lg:grid-cols-2">
          <div className="card-feature flex flex-col items-start justify-center gap-4 p-7 sm:p-10">
            <Pill className="bg-white/15 text-white" dot={false}>Personal LinkedIn account</Pill>
            <h2 className="max-w-xs text-3xl leading-tight font-semibold tracking-tight">Start your first campaign</h2>
            <p className="max-w-sm text-sm leading-relaxed opacity-90">Choose who to reach and we prepare the messages. You send them yourself on LinkedIn.</p>
          </div>
          <div className="space-y-6 p-7 sm:p-10">
            {[
              { Icon: UserRoundPlus, title: "Choose who to reach", text: "Paste LinkedIn profiles, upload a file or use your leads." },
              { Icon: MessageSquareText, title: "Choose a sequence", text: "A sequence is your step-by-step plan: connect, wait, message, follow up." },
              { Icon: CheckCheck, title: "Work through your list", text: "Each day we show who’s next. Tick off what you did." },
            ].map(({ Icon, title, text }) => (
              <div className="flex gap-3" key={title}>
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-muted text-brand"><Icon className="size-5" /></span>
                <div><h3 className="font-semibold">{title}</h3><p className="mt-1 text-sm text-muted-foreground">{text}</p></div>
              </div>
            ))}
            <NewCampaign key={newSequence} data={data} newSequence={newSequence} />
          </div>
        </section>}
    </>
  );
}

const pageSize = 5;
/** What each group of people needs from you, in plain words. */
const filterLabels = {
  Requests: "Send request", Checks: "See if they accepted", Messages: "Send message", "Follow-ups": "Follow up", Tasks: "Other tasks", Email: "Move to email", Interested: "Interested", "All activity": "Everyone",
};
function Queue({ selected, campaigns, people, targets, now, imports, view, setView }: { view: View; setView: (view: View) => void; selected: Summary; campaigns: Summary[]; people: Person[]; targets: Workspace["targets"]; now: number; imports: Workspace["imports"] }) {
  const router = useRouter();
  const begin = useBeginNavigation();
  const [pending, start] = useTransition();
  const ready = (p: Person) => !finished(p) && !p.blocked && Date.parse(p.dueAt) <= now;
  const requests = people.filter((p) => p.step === "invite" && ready(p));
  const checks = people.filter((p) => (p.step === "waiting" || p.step === "check") && !p.blocked);
  const engage = people.filter((p) => isEngagement(p.step) && ready(p));
  const email = people.filter((p) => p.step === "email" && ready(p));
  const messages = people.filter((p) => p.step === "message" && ready(p));
  const followUps = people.filter((p) => p.step === "follow_up" && !p.blocked);
  const filters = {
    Requests: requests, Checks: checks, Messages: messages, "Follow-ups": followUps, Tasks: engage, Email: email, Interested: people.filter((p) => p.history.some((h) => h.sentiment === "interested")), "All activity": people,
  };
  type Filter = keyof typeof filters;
  const [filter, setFilter] = useState<Filter>(() => {
    if (!selected.supported || selected.stoppedAt) return "All activity";
    const order: Filter[] = ["Messages", "Follow-ups", "Checks", "Requests", "Tasks", "Email"];
    return order.find((name) => filters[name].some(ready)) ?? (checks.length ? "Checks" : "All activity");
  });
  const usual: Filter[] = ["Requests", "Checks", "Messages", "Follow-ups", "All activity"];
  const shown = (Object.keys(filters) as Filter[]).filter((name) => usual.includes(name) || filters[name].length > 0 || name === filter);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [group, setGroup] = useState<{ ids: string[]; advance: boolean }>({ ids: [], advance: false });
  const open = (id: string, ids: string[], advance: boolean) => { setSelectedId(id); setGroup({ ids, advance }); };
  const position = group.ids.indexOf(selectedId);
  const [edits, setEdits] = useState<Record<string, Draft>>({});
  const rows = filters[filter].filter((p) => [displayName(p), p.profileUrl, p.company, p.email].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const lastPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  const visiblePage = Math.min(page, lastPage);
  const visible = rows.slice(visiblePage * pageSize, (visiblePage + 1) * pageSize);
  const current = people.find((p) => p.id === selectedId);
  const key = current && current.id + ":" + current.version;
  const exhausted = { invite: targets.requestsSent >= targets.requests, message: targets.messagesSent >= targets.messages };

  const reached = (p: Person) => p.step === "invite" ? exhausted.invite : (p.step === "message" || p.step === "follow_up") && exhausted.message;

  /** Move on to the next person who still has something to do. */
  function recorded() {
    if (!group.advance) return;
    const next = group.ids.slice(position + 1).find((id) => people.some((p) => p.id === id && ready(p)));
    setSelectedId(next ?? "");
    if (!next) toast.success("That’s everyone on this list");
  }

  function pause() {
    start(async () => {
      const result = await pauseAction(selected.id, !selected.paused);
      if (!result.ok) toast.error(result.error);
    });
  }

  function disableAutomation() {
    start(async () => {
      const result = await automationAction(selected.id, false);
      if (!result.ok) toast.error(result.error); else toast.success(result.message);
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <select className={cn(selectClass, "w-auto max-w-full font-medium sm:max-w-72")} aria-label="LinkedIn campaign"
          value={selected.id} onChange={(e) => {
            const href = "/linkedin?campaign=" + e.target.value + (view === "steps" ? "&view=steps" : "");
            begin(href);
            router.push(href);
          }}>
          {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}{!c.supported ? " · Older campaign" : c.stoppedAt ? " · Stopped" : c.paused ? " · Paused" : ""}</option>)}
        </select>
        <Pill tone={!selected.supported || selected.paused ? "warning" : "brand"}>{!selected.supported ? "View only" : selected.stoppedAt ? "Stopped" : selected.paused ? "Paused" : "Active"}</Pill>
        {selected.automationEnabled && <Pill tone="warning"><Bot /> Auto-sending is ON</Pill>}
        <a className="min-w-0 truncate text-sm font-medium hover:underline" href={selected.senderUrl} target="_blank" rel="noopener noreferrer">{selected.senderName}</a>
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          {!selected.stoppedAt && <SyncDialog campaign={selected} people={people} />}
          {!selected.stoppedAt && selected.supported && <>
            <AddPeopleDialog campaign={selected} imports={imports} />
            <Button size="sm" variant="outline" onClick={pause} disabled={pending}>{selected.paused ? <><Play /> Resume</> : <><Pause /> Pause</>}</Button>
            {selected.automationEnabled ? (
              <Button size="sm" variant="outline" onClick={disableAutomation} disabled={pending}><Bot /> Turn off auto-sending</Button>
            ) : (
              <ConfirmButton action={() => automationAction(selected.id, true)} title="Turn on automatic sending for this campaign?"
                description="The app will send connection requests and messages by itself from now on, with no click from you, whenever someone is due and today's target still allows it — using a real browser acting as you on LinkedIn, unattended. This carries real risk of LinkedIn restricting or banning this account, and there's no one watching in real time to catch a mistake. You can turn it off again anytime."
                confirmLabel="Turn it on" variant="outline" destructive disabled={pending} size="sm"><Bot /> Turn on auto-sending</ConfirmButton>
            )}
            <ConfirmButton action={() => stopCampaignAction(selected.id)} title="Stop this campaign?" confirmLabel="Stop campaign" destructive disabled={pending} size="sm"
              description="This permanently ends all remaining tasks and reminders. History stays available. Choose Pause instead if you may resume later."
              onDone={() => setFilter("All activity")}>Stop campaign</ConfirmButton>
          </>}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 rounded-2xl border bg-card p-4">
        {([["Requests sent", selected.requested], ["Waiting for an answer", selected.pending],
          ["Accepted", selected.accepted, selected.requested ? `${formatPercent(selected.accepted, selected.requested)} of requests` : ""],
          ["People messaged", selected.messaged], ["Replied", selected.replies, selected.interested ? `${selected.interested} interested` : ""]] as [string, number, string?][]).map(([label, value, extra]) => (
          <div key={label} className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">{label}</p>
            <p className="text-2xl font-semibold tracking-tight tabular">{value}{extra && <span className="ml-2 text-xs font-normal tracking-normal text-muted-foreground">{extra}</span>}</p>
          </div>
        ))}
      </div>
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-sm">
        <span className="font-medium">Your progress <span className="text-xs font-normal text-muted-foreground">· last 24 hours</span></span>
        <div className="flex flex-wrap gap-4 tabular">
          <span className={exhausted.invite ? "text-warning" : ""}>Requests <strong>{targets.requestsSent}/{targets.requests}</strong></span>
          <span className={exhausted.message ? "text-warning" : ""}>Messages <strong>{targets.messagesSent}/{targets.messages}</strong></span>
          <span>Other steps <strong>{targets.tasksDone}</strong></span>
        </div>
      </section>
      {!selected.supported && <p className="rounded-xl bg-warning/10 p-3 text-sm" role="status">This is an older campaign, so you can look back at it but not send from it.</p>}
      {selected.paused && <p className="rounded-xl bg-warning/10 p-3 text-sm" role="status">
        {selected.stoppedAt ? "Campaign stopped. Your recorded history remains available." : "Campaign paused. You can still tick off things you already did on LinkedIn."}
      </p>}
      <div className="flex flex-wrap gap-1 border-b" role="tablist" aria-label="Campaign view">
        {([["todo", "To do", ListChecks], ["steps", "All steps", GitBranch]] as const).map(([value, label, Icon]) => <button key={value} type="button" role="tab" aria-selected={view === value}
          onClick={() => setView(value)} className={cn("-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            view === value ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}><Icon className="size-4" /> {label}</button>)}
      </div>
      {view === "steps" ? <StepTracker campaign={selected} people={people} now={now} isReady={ready} open={open} />
      : <section className="overflow-hidden rounded-2xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Filter queue">
            {shown.map((label) => (
              <Button size="sm" variant={filter === label ? "default" : "ghost"} aria-pressed={filter === label} key={label}
                onClick={() => { setFilter(label); setPage(0); }}>
                {filterLabels[label]} <span className="tabular opacity-75">{filters[label].length}</span>
              </Button>
            ))}
          </div>
          <div className="relative w-full sm:max-w-52">
            <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
            <Input type="search" className="rounded-full pl-9" aria-label="Search people" placeholder="Search people" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
          </div>
        </div>
        {filter !== "All activity" && !selected.paused && rows.some(ready) && <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-brand-muted/40 px-4 py-2.5 text-sm">
          <span>{pluralize(rows.filter(ready).length, "person is", "people are")} ready</span>
          <Button size="sm" onClick={() => { const ids = rows.filter(ready).map((p) => p.id); open(ids[0], ids, true); }}><Play /> Work through them</Button>
        </div>}
        {visible.length ? (
          <div className="divide-y">
            {visible.map((p) => {
              const targetReached = reached(p);
              const next = finished(p) || p.blocked ? "" : selected.paused ? "Paused" : ready(p) ? "Ready" : formatRelative(p.dueAt, new Date(now));
              return (
                <div key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:flex-nowrap">
                  <div className="min-w-0 flex-1 basis-44">
                    <p className="truncate text-sm font-semibold">{displayName(p)}</p>
                    <p className="truncate text-xs text-muted-foreground">{p.company || p.profileUrl.split("/in/")[1]}</p>
                  </div>
                  <Pill tone={p.blocked ? "danger" : p.step === "done" || p.step === "replied" ? "success" : "neutral"}>{stepLabel(p)}</Pill>
                  {p.automationError && <Pill tone="danger" title={p.automationError}><AlertTriangle /> Auto-send failed</Pill>}
                  <span className="hidden w-28 text-xs text-muted-foreground md:block">{p.automationError ? "" : targetReached && !selected.paused ? "Target reached" : next}</span>
                  <Button size="sm" variant="outline" className="ml-auto" onClick={() => open(p.id, rows.map((row) => row.id), false)} aria-label={`Open ${displayName(p)}`}>
                    {finished(p) || p.blocked ? "History" : "Open"} <ArrowRight />
                  </Button>
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState icon={CheckCheck} title={search ? "Nobody matches that search" : "Nothing to do here"}
            className="border-0" action={<Button variant="outline" size="sm" onClick={() => { setFilter("All activity"); setSearch(""); setPage(0); }}>Show everyone</Button>} />
        )}
        {rows.length > pageSize && <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
          <span>Showing {visiblePage * pageSize + 1}–{Math.min(rows.length, (visiblePage + 1) * pageSize)} of {rows.length}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" disabled={visiblePage === 0} onClick={() => setPage(visiblePage - 1)}><ArrowLeft /> Previous</Button>
            <Button size="sm" variant="ghost" disabled={visiblePage === lastPage} onClick={() => setPage(visiblePage + 1)}>Next <ArrowRight /></Button>
          </div>
        </div>}
      </section>}
      <Dialog open={Boolean(current)} onOpenChange={(open) => { if (!open) setSelectedId(""); }}>
        {current && key && <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader><DialogTitle>Next step</DialogTitle><DialogDescription>Do this on LinkedIn, then tell us what happened.</DialogDescription></DialogHeader>
          {group.ids.length > 1 && position >= 0 && <div className="flex items-center justify-between gap-2 rounded-xl bg-muted px-2 py-1 text-sm">
            <Button size="sm" variant="ghost" disabled={position === 0} onClick={() => setSelectedId(group.ids[position - 1])}><ArrowLeft /> Previous</Button>
            <span className="tabular">{position + 1} of {group.ids.length}</span>
            <Button size="sm" variant="ghost" disabled={position === group.ids.length - 1} onClick={() => setSelectedId(group.ids[position + 1])}>Next <ArrowRight /></Button>
          </div>}
          <PersonPanel key={key} person={current} campaign={selected} due={ready(current)} now={now}
            targetReached={reached(current)} onRecorded={recorded}
            edit={edits[key]} update={(draft) => setEdits((prev) => ({ ...prev, [key]: draft }))} />
        </DialogContent>}
      </Dialog>
    </div>
  );
}
