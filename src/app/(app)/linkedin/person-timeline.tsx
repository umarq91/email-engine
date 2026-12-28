"use client";

import { useState, useTransition } from "react";
import { Check, CircleDot, ExternalLink, Minus, Pencil, SkipForward, Square, Undo2, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime } from "@/lib/format";
import { sentiments, type Event, type Sentiment, type Step } from "@/lib/linkedin";
import { recordNode, trackPerson, trackingGraph, type StepStatus, type TrackedStep } from "@/lib/linkedin-tracking";
import type { HistoryItem, Person, Summary } from "@/lib/linkedin-types";
import { cn } from "@/lib/utils";
import { detailsAction, undoAction } from "./actions";

export const stepLabels: Record<Step, string> = {
  invite: "Ready to request",
  waiting: "Request pending",
  message: "Ready to message",
  follow_up: "Follow-up",
  inmail: "Legacy task",
  check: "Check needed",
  view_profile: "View profile",
  follow: "Follow profile",
  like_post: "Like post",
  comment_post: "Comment on a post",
  endorse: "Endorse a skill",
  withdraw: "Withdraw request",
  task: "Your task",
  email: "Move to email",
  done: "Complete",
  stopped: "Stopped",
  replied: "Replied",
};
export const sentimentLabels: Record<Sentiment, string> = { interested: "Interested", not_now: "Not now", not_interested: "Not interested" };

export function historyLabel(item: HistoryItem): string {
  const sent: Partial<Record<Step, string>> = { invite: "Request sent", message: "Message sent", inmail: "InMail sent", follow_up: "Follow-up sent" };
  const actions: Record<Event, string> = {
    sent: sent[item.step] ?? "Send recorded",
    accepted: item.step === "invite" ? "Already connected" : item.step === "check" ? "Connected" : "Request accepted",
    not_accepted: item.step === "check" ? "Not connected" : "Not accepted in time",
    replied: "They replied",
    no_reply: "No reply in time",
    completed: item.step === "email" ? "Moved to email" : "Done",
    yes: "Answered Yes",
    no: "Answered No",
    skipped: "Skipped",
    stop: "Outreach stopped",
    snooze: "Put off for a day",
  };
  return actions[item.event];
}

export function statusLabel({ node, status, answer, automatic, item }: TrackedStep): string {
  if (status === "now") return "To do";
  if (status === "stopped") return "Stopped here";
  if (status === "passed") return item?.event === "replied" ? "They replied first" : "Not needed";
  if (automatic) return `${answer === "yes" ? "Yes" : "No"}, from what’s already recorded`;
  if (status === "done" && node.type === "condition") return answer === "yes" ? "Yes" : "No";
  return item ? historyLabel(item) : "Done";
}

const icons: Record<StepStatus, LucideIcon> = { done: Check, skipped: SkipForward, passed: Minus, now: CircleDot, stopped: Square };

/** Choose how a reply felt. Selecting the same label again clears it. */
export function SentimentPicker({ value, onChange }: { value?: Sentiment; onChange: (value?: Sentiment) => void }) {
  return <div role="group" aria-label="How did they respond?" className="flex flex-wrap gap-1.5">
    {sentiments.map((option) => <Button key={option} type="button" size="sm" variant={value === option ? "default" : "outline"} aria-pressed={value === option}
      onClick={() => onChange(value === option ? undefined : option)}>{sentimentLabels[option]}</Button>)}
  </div>;
}

function Record({ person, item, index }: { person: Person; item: HistoryItem; index: number }) {
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState({ note: item.note ?? "", link: item.link ?? "", sentiment: item.sentiment });
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    const result = await detailsAction({ id: person.id, version: person.version, index, ...values });
    if (!result.ok) { toast.error(result.error); return; }
    toast.success(result.message);
    setEditing(false);
  });
  const reply = item.event === "replied";
  return <div className="rounded-lg bg-muted/60 px-3 py-2">
    <div className="flex items-center justify-between gap-2">
      <p className="min-w-0"><span className="font-medium">{historyLabel(item)}</span>
        {item.sentiment && <span className="font-medium"> · {sentimentLabels[item.sentiment]}</span>}
        <span className="text-xs text-muted-foreground"> · {item.synced ? "Found in your export " : ""}{item.via === "automated" ? "Sent automatically " : item.via === "reconciled" ? "Found already done on LinkedIn " : ""}{formatDateTime(item.at)}</span></p>
      {!editing && <Button size="sm" variant="ghost" className="-my-1 -mr-2 shrink-0" onClick={() => setEditing(true)}
        aria-label={`${item.note || item.link ? "Edit" : "Add"} note: ${historyLabel(item)}`}><Pencil /> {item.note || item.link ? "Edit" : "Add note"}</Button>}
    </div>
    {item.body && <details className="mt-1"><summary className="cursor-pointer text-xs text-muted-foreground">Show what you sent</summary>
      <div className="mt-1 whitespace-pre-wrap wrap-anywhere">{item.subject && <p className="font-medium">{item.subject}</p>}{item.body}</div></details>}
    {editing ? <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
      {reply && <SentimentPicker value={values.sentiment} onChange={(sentiment) => setValues({ ...values, sentiment })} />}
      <Textarea aria-label={reply ? "What they said" : "Note"} placeholder={reply ? "What did they say?" : "Add a note"} className="min-h-16 bg-card" maxLength={2000} value={values.note} onChange={(e) => setValues({ ...values, note: e.target.value })} />
      <Input aria-label="Link" type="url" placeholder="https://www.linkedin.com/…" className="bg-card" maxLength={1000} value={values.link} onChange={(e) => setValues({ ...values, link: e.target.value })} />
      <div className="flex gap-2"><Button size="sm" type="submit" disabled={pending}>Save</Button><Button size="sm" type="button" variant="ghost" disabled={pending} onClick={() => setEditing(false)}>Cancel</Button></div>
    </form> : <>
      {item.note && <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{item.note}</p>}
      {item.link && <a href={item.link} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex max-w-full items-center gap-1 text-brand hover:underline"><span className="truncate">{item.link.replace(/^https?:\/\/(www\.)?/, "")}</span><ExternalLink className="size-3.5 shrink-0" /></a>}
    </>}
  </div>;
}

/** Every step this person has been through, with what was recorded on each. */
export function Timeline({ person, campaign }: { person: Person; campaign: Summary }) {
  const [pending, start] = useTransition();
  const graph = trackingGraph(campaign);
  const steps = trackPerson(graph, person);
  const shown = new Set(steps.map((step) => step.node.id));
  const records = person.history.map((item, index) => ({ item, index, nodeId: recordNode(graph, person, item)?.id }));
  const other = records.filter(({ nodeId }) => !nodeId || !shown.has(nodeId));
  const latest = person.history.at(-1);
  const undoable = latest?.prev && !person.handedOffAt && !campaign.stoppedAt;
  const list = (items: typeof records) => items.map(({ item, index }) => <Record key={`${index}:${person.version}`} person={person} item={item} index={index} />);
  return <section className="space-y-3 border-t pt-4 text-sm">
    <div className="flex min-h-8 items-center justify-between gap-2">
      <h3 className="font-semibold">Steps so far</h3>
      {undoable && <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => {
        const result = await undoAction(person.id, person.version);
        if (result.ok) toast.success(result.message); else toast.error(result.error);
      })}><Undo2 /> Undo “{historyLabel(latest)}”</Button>}
    </div>
    <ol>{steps.map((step, i) => {
      const Icon = icons[step.status];
      const found = records.filter(({ nodeId }) => nodeId === step.node.id);
      return <li key={step.node.id} className="relative flex gap-3 pb-4 last:pb-0">
        {i < steps.length - 1 && <span aria-hidden className="absolute top-7 bottom-0 left-3.5 w-px bg-foreground/15" />}
        <span className={cn("grid size-7 shrink-0 place-items-center rounded-full border", step.status === "now" ? "border-primary bg-brand-muted text-brand"
          : step.status === "done" ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground")}><Icon className="size-3.5" /></span>
        <div className="min-w-0 flex-1 space-y-1.5 pt-1">
          <p className="flex flex-wrap justify-between gap-x-3"><span className={cn("font-medium", step.status === "passed" && "text-muted-foreground")}>{step.node.label}</span>
            <span className="text-xs leading-5 text-muted-foreground">{statusLabel(step)}</span></p>
          {list(found)}
        </div>
      </li>;
    })}</ol>
    {other.length > 0 && <div className="space-y-2"><h4 className="font-medium">Other activity</h4>{list(other)}</div>}
  </section>;
}
