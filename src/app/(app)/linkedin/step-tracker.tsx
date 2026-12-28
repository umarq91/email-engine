"use client";

import { useRef, useState, useTransition } from "react";
import { ArrowRight, Check, Download, MessageSquareText, Play } from "lucide-react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm-button";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toCsv } from "@/lib/csv";
import { formatPercent, formatRelative, pluralize } from "@/lib/format";
import type { Event } from "@/lib/linkedin";
import { nodeById } from "@/lib/linkedin-flow";
import {
  bulkEvents, recordableEarly, recordNode, trackCampaign, trackingGraph, type StepPerson, type StepStats,
} from "@/lib/linkedin-tracking";
import type { Person, Summary } from "@/lib/linkedin-types";
import { cn } from "@/lib/utils";
import { bulkRecordAction } from "./actions";
import { displayName, finished } from "./person-panel";
import { historyLabel, sentimentLabels, statusLabel, stepLabels } from "./person-timeline";
import { NodeIcon, SequenceCanvas } from "./sequences/sequence-canvas";

const doneLabel = ({ node }: StepStats) =>
  node.type === "invite" || node.type === "message" ? "Sent" : node.type === "condition" ? "Answered" : node.type === "email" ? "Moved" : "Done";

/** A step's outcome in a few words, always with the numbers behind it. */
function result(step: StepStats): string {
  const { node, done } = step;
  if (!step.reached) return "No one yet";
  if (node.type === "condition") return `Yes ${step.yes} · No ${step.no}`;
  if (!done && !step.skipped) return `None ${doneLabel(step).toLowerCase()} yet`;
  const sent = `${done} ${doneLabel(step).toLowerCase()}`;
  if (node.type === "invite") return `${sent} · ${step.accepted} accepted`;
  if (node.type === "message") return `${sent} · ${step.replied} replied`;
  return step.skipped ? `${sent} · ${step.skipped} skipped` : sent;
}

function outcome(step: StepStats): { label: string; count: number } | null {
  if (step.node.type === "invite") return { label: "Accepted this request", count: step.accepted };
  if (step.node.type === "message") return { label: "Replied after this message", count: step.replied };
  return null;
}

function download(campaign: Summary, people: Person[]) {
  const graph = trackingGraph(campaign);
  const rows = people.flatMap((p) => {
    const who = [displayName(p), p.company, p.email, p.profileUrl];
    const records = p.history.map((item) => [...who, recordNode(graph, p, item)?.label ?? stepLabels[item.step], historyLabel(item), item.at,
      item.sentiment ? sentimentLabels[item.sentiment] : "", item.note, item.link, [item.subject, item.body].filter(Boolean).join("\n")]);
    if (finished(p)) return records;
    return [...records, [...who, nodeById(graph, p.activeNodeId)?.label ?? stepLabels[p.step], "To do", p.dueAt, "", "", "", ""]];
  });
  const csv = toCsv(["Name", "Company", "Email", "Profile", "Step", "Result", "Date (UTC)", "Reply label", "Note", "Link", "Text sent"], rows);
  // The leading mark tells Excel the file is UTF-8.
  const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `${campaign.name.replace(/[^\p{L}\p{N}]+/gu, "-")}-steps.csv` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const bulkLabels: Partial<Record<Event, string>> = {
  sent: "Requests sent", completed: "Done", skipped: "Skip", accepted: "Accepted", not_accepted: "Not accepted", no_reply: "No reply",
};

type Open = (id: string, ids: string[], advance: boolean) => void;
type DetailProps = { step: StepStats; campaign: Summary; now: number; isReady: (p: Person) => boolean; open: Open };

function StepDetail({ step, campaign, now, isReady, open }: DetailProps) {
  const { node } = step;
  const [group, setGroup] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [, start] = useTransition();
  const here = step.people.filter((p) => p.tracked.status === "now");
  const ready = here.filter((p) => isReady(p.person));
  const groups: [string, StepPerson[]][] = ([
    ["To do", ready], ["Waiting", here.filter((p) => !isReady(p.person))],
    [doneLabel(step), step.people.filter((p) => p.tracked.status === "done")],
    ["Skipped", step.people.filter((p) => p.tracked.status === "skipped")],
    ["Stopped", step.people.filter((p) => p.tracked.status === "stopped")],
    ["Not needed", step.people.filter((p) => p.tracked.status === "passed")],
  ] as [string, StepPerson[]][]).filter(([, list]) => list.length);
  const [name, list] = groups.find(([label]) => label === group) ?? groups[0] ?? ["", []];
  const events = campaign.stoppedAt || !campaign.supported ? [] : bulkEvents(node, !campaign.graph);
  // Acceptances usually arrive before the check is due, so everyone waiting on one can be chosen.
  const selectable = here.filter((p) => !p.person.blocked && (isReady(p.person) || events.some(recordableEarly)));
  const selectableIds = new Set(events.length ? selectable.map((p) => p.person.id) : []);
  const selected = here.filter((p) => chosen.has(p.person.id) && selectableIds.has(p.person.id));
  const listed = list.filter((p) => selectableIds.has(p.person.id));
  const allListed = listed.length > 0 && listed.every((p) => chosen.has(p.person.id));
  const toggle = (ids: string[], on: boolean) => setChosen((prev) => {
    const next = new Set(prev);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    return next;
  });
  const found = outcome(step);
  const numbers: [string, number][] = [["Reached", step.reached], [doneLabel(step), step.done], ["To do now", step.ready], ["Waiting", step.now - step.ready]];

  return <div className="space-y-4">
    <header className="flex items-center gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-muted text-brand"><NodeIcon node={node} className="size-5" /></span>
      <h3 className="min-w-0 text-lg leading-tight font-semibold wrap-anywhere">{node.label}</h3>
    </header>
    <dl className="grid grid-cols-4 divide-x rounded-xl border text-center">
      {numbers.map(([label, value]) => <div key={label} className="flex flex-col-reverse px-1 py-2.5">
        <dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-xl font-semibold tabular">{value}</dd></div>)}
    </dl>
    {found && step.done > 0 && <p className="text-sm">{found.label}: <strong className="tabular">{found.count} of {step.done}</strong> ({formatPercent(found.count, step.done)})</p>}
    {node.type === "condition" && step.done > 0 && <p className="text-sm">Yes <strong className="tabular">{step.yes}</strong> · No <strong className="tabular">{step.no}</strong></p>}
    {ready.length > 0 && !campaign.paused && <Button className="w-full" onClick={() => open(ready[0].person.id, ready.map((p) => p.person.id), true)}>
      <Play /> Work through {pluralize(ready.length, "person", "people")}</Button>}
    {!list.length ? <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">No one has reached this step yet.</p> : <div>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Show people">{groups.map(([label, { length }]) => <Button key={label} size="sm" aria-pressed={label === name}
        variant={label === name ? "secondary" : "ghost"} onClick={() => setGroup(label)}>{label} <span className="tabular opacity-75">{length}</span></Button>)}</div>
      {listed.length > 1 && <label className="mt-2 flex cursor-pointer items-center gap-2.5 px-2 py-1.5 text-sm font-medium">
        <input type="checkbox" className="size-4 accent-primary" checked={allListed} onChange={(e) => toggle(listed.map((p) => p.person.id), e.target.checked)} /> Select all</label>}
      {selected.length > 0 && <div className="mt-1 space-y-2 rounded-xl border border-primary/40 bg-brand-muted/40 p-3 text-sm">
        <p className="font-medium">Record for {pluralize(selected.length, "person", "people")}</p>
        <div className="flex flex-wrap gap-2">{events.map((event, i) => {
          const early = !recordableEarly(event) && selected.some((p) => !isReady(p.person));
          return <ConfirmButton key={event} size="sm" variant={i === 0 ? "default" : "outline"} disabled={early} confirmLabel="Record"
            title={`${bulkLabels[event]} for ${pluralize(selected.length, "person", "people")}?`}
            description="Only confirm if you checked this on LinkedIn for each person. You can undo it from each person’s steps."
            action={() => bulkRecordAction({ campaignId: campaign.id, nodeId: node.id, event, people: selected.map(({ person }) => ({ id: person.id, version: person.version })) })}
            onDone={() => start(() => setChosen(new Set()))}><Check /> {bulkLabels[event]}</ConfirmButton>;
        })}</div>
        {events.some((e) => !recordableEarly(e)) && selected.some((p) => !isReady(p.person)) && <p className="text-xs text-muted-foreground">Some of these people still have time to respond, so only Accepted is available.</p>}
      </div>}
      <ul className="mt-2 divide-y border-y">{list.map(({ person, tracked }) => {
        const when = tracked.item?.at ?? (tracked.status === "now" ? person.dueAt : undefined);
        const label = tracked.status !== "now" ? statusLabel(tracked) : isReady(person) ? "Ready" : person.blocked ? "Excluded" : "Due";
        return <li key={person.id} className="flex items-center gap-2.5 px-2">
          {selectableIds.has(person.id) && <input type="checkbox" className="size-4 shrink-0 accent-primary" aria-label={`Select ${displayName(person)}`}
            checked={chosen.has(person.id)} onChange={(e) => toggle([person.id], e.target.checked)} />}
          <button type="button" className="group flex min-w-0 flex-1 items-center gap-2 py-2.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            onClick={() => open(person.id, list.map((p) => p.person.id), false)}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium group-hover:underline">{displayName(person)}</span>
              <span className="block truncate text-xs text-muted-foreground" suppressHydrationWarning>{label}{label !== "Ready" && label !== "Excluded" && when && ` · ${formatRelative(when, new Date(now))}`}
                {tracked.item?.sentiment && ` · ${sentimentLabels[tracked.item.sentiment]}`}</span>
              {tracked.item?.note && <span className="mt-0.5 flex items-center gap-1 text-xs"><MessageSquareText className="size-3 shrink-0 text-muted-foreground" /><span className="truncate">{tracked.item.note}</span></span>}
            </span>
            <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </li>;
      })}</ul>
    </div>}
  </div>;
}

function StepTable({ steps, selectedId, onSelect }: { steps: StepStats[]; selectedId: string; onSelect: (id: string) => void }) {
  return <div className="overflow-x-auto rounded-2xl border bg-card">
    <table className="w-full min-w-xl text-sm">
      <thead className="border-b bg-secondary text-left text-xs"><tr><th className="px-4 py-3 font-semibold">Step</th>
        {["Reached", "Done", "To do now", "Waiting"].map((label) => <th key={label} className="px-2 py-3 text-right font-semibold whitespace-nowrap">{label}</th>)}
        <th className="px-4 py-3 font-semibold">Result</th></tr></thead>
      <tbody className="divide-y">{steps.map((step) => <tr key={step.node.id} className={cn(selectedId === step.node.id ? "bg-brand-muted" : "hover:bg-muted/60")}>
        <td className="px-4 py-2.5"><button type="button" aria-pressed={selectedId === step.node.id} onClick={() => onSelect(step.node.id)} style={{ paddingLeft: Math.min(step.depth, 6) * 14 }}
          className="flex items-center gap-2 text-left font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <NodeIcon node={step.node} className="size-4 shrink-0 text-brand" />{step.branch && <span className="rounded-full border bg-card px-1.5 text-xs font-normal">{step.branch === "yes" ? "Yes" : "No"}</span>}{step.node.label}</button></td>
        {[step.reached, step.done, step.ready, step.now - step.ready].map((value, i) => <td key={i} className={cn("px-2 py-2.5 text-right tabular", !value && "text-muted-foreground", i === 2 && value > 0 && "font-semibold text-brand")}>{value}</td>)}
        <td className="px-4 py-2.5 whitespace-nowrap">{result(step)}</td></tr>)}</tbody>
    </table>
  </div>;
}

/** Every step of a campaign with its results and the people on it. */
export function StepTracker({ campaign, people, now, isReady, open }: { campaign: Summary; people: Person[]; now: number; isReady: (p: Person) => boolean; open: Open }) {
  const graph = trackingGraph(campaign);
  const steps = trackCampaign(graph, people, isReady);
  const [picked, setPicked] = useState(() => (steps.find((s) => s.ready) ?? steps.find((s) => s.now) ?? steps[0])?.node.id ?? "");
  const step = steps.find((s) => s.node.id === picked) ?? steps[0];
  const panel = useRef<HTMLElement>(null);
  const pick = (id: string) => {
    setPicked(id);
    // On small screens the details sit below the diagram.
    if (!window.matchMedia("(min-width: 64rem)").matches) requestAnimationFrame(() => panel.current?.scrollIntoView({ block: "start" }));
  };
  return <Tabs defaultValue="diagram">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <TabsList><TabsTrigger value="diagram" className="px-4">Diagram</TabsTrigger><TabsTrigger value="list" className="px-4">List</TabsTrigger></TabsList>
      <Button size="sm" variant="outline" onClick={() => { download(campaign, people); toast.success("Steps exported"); }}><Download /> Export CSV</Button>
    </div>
    <div className="mt-2 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="min-w-0">
        <TabsContent value="diagram"><SequenceCanvas className="h-[60dvh] min-h-96 lg:h-[72dvh]" graph={graph} zoom={0.9} selectedId={step?.node.id} onSelect={pick}
          counts={new Map(steps.map((s) => [s.node.id, s.now]))} details={new Map(steps.map((s) => [s.node.id, result(s)]))} />
          <p className="mt-2 text-xs text-muted-foreground">Green numbers show how many people are on each step now. Select a step to see them.</p></TabsContent>
        <TabsContent value="list"><StepTable steps={steps} selectedId={step?.node.id ?? ""} onSelect={pick} /></TabsContent>
      </div>
      {step && <aside ref={panel} aria-label="Step details" className="scroll-mt-4 rounded-2xl border border-foreground/15 bg-card p-5 lg:max-h-[72dvh] lg:overflow-y-auto">
        <StepDetail key={step.node.id} step={step} campaign={campaign} now={now} isReady={isReady} open={open} />
      </aside>}
    </div>
  </Tabs>;
}
