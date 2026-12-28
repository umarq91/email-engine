"use client";

import { useState, useTransition } from "react";
import { AlertTriangle, CalendarClock, Check, Clock3, Copy, ExternalLink, Mail, Reply, Search, Send, SkipForward, UserCheck, UserX, X } from "lucide-react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm-button";
import { Pill } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime, formatRelative } from "@/lib/format";
import { draftFor, type Draft, type Event, type Sentiment } from "@/lib/linkedin";
import { cn } from "@/lib/utils";
import { describeNext, isEngagement, nodeById, nodeDraft, nodeNote, type SequenceNode } from "@/lib/linkedin-flow";
import type { Person, Summary } from "@/lib/linkedin-types";
import { checkConnectionAction, emailAction, recordAction, sendInviteAction, sendMessageAction, undoAction } from "./actions";
import { SentimentPicker, stepLabels, Timeline } from "./person-timeline";

export function displayName(p: Person) {
  return [p.firstName, p.lastName].filter(Boolean).join(" ") || p.profileUrl.split("/in/")[1];
}

export function stepLabel(p: Person) {
  if (p.handedOffAt) return "Moved to email";
  if (p.blocked) return "Excluded";
  if (p.step === "done" && p.history.some((h) => h.event === "sent" && h.step === "follow_up")) return "Follow-up sent";
  if (p.step === "done" && p.history.some((h) => h.event === "sent" && h.step === "message")) return "Message sent";
  return stepLabels[p.step];
}

export function finished(p: Person) {
  return ["stopped", "done", "replied"].includes(p.step);
}

function CopyButton({ text, label, disabled }: { text: string; label: string; disabled?: boolean }) {
  return (
    <Button size="sm" variant="outline" disabled={disabled || !text.trim()} onClick={async () => {
      try {
        await navigator.clipboard.writeText(text.trim());
        toast.success("Copied to clipboard");
      } catch {
        toast.error("Clipboard unavailable. Select and copy the text manually.");
      }
    }}>
      <Copy /> {label}
    </Button>
  );
}

function getDraft(person: Person, campaign: Summary): { draft: Draft; error?: string } {
  try {
    const node = campaign.graph && nodeById(campaign.graph, person.activeNodeId);
    if (node) return { draft: nodeDraft(node, person) };
    return { draft: draftFor(person.step, campaign.sequence, person) };
  } catch (error) {
    return { draft: { subject: "", body: "" }, error: error instanceof Error ? error.message : "Review your template." };
  }
}

/** The LinkedIn page where this step is done. */
function whereToGo(p: Person, node?: SequenceNode): { href: string; label: string } {
  if (p.step === "like_post" || p.step === "comment_post") return { href: p.profileUrl + "/recent-activity/all/", label: "Open their posts" };
  if (p.step === "endorse") return { href: p.profileUrl + "/details/skills/", label: "Open their skills" };
  if (p.step === "withdraw") return { href: "https://www.linkedin.com/mynetwork/invitation-manager/sent/", label: "Open sent requests" };
  if (node?.condition === "replied") return { href: "https://www.linkedin.com/messaging/", label: "Open messages" };
  return { href: p.profileUrl, label: "Open profile" };
}

/** The value a date and time field expects, in the operator's own time zone. */
const localTime = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function PersonPanel({ person: p, campaign, due, now, targetReached, edit, update, onRecorded }: {
  /** Called after an outcome is saved, so the next person can open. */
  onRecorded: () => void;
  person: Person;
  campaign: Summary;
  due: boolean;
  now: number;
  targetReached: boolean;
  edit?: Draft;
  update: (draft: Draft) => void;
}) {
  const [pending, start] = useTransition();
  const [checkingConnection, setCheckingConnection] = useState(false);
  const [when, setWhen] = useState("");
  const [note, setNote] = useState("");
  const [link, setLink] = useState("");
  const [replying, setReplying] = useState(false);
  const [sentiment, setSentiment] = useState<Sentiment>();
  const active = !finished(p);
  const outgoing = campaign.supported && active && (p.step === "invite" || p.step === "message" || p.step === "follow_up");
  const enabled = !p.blocked && !campaign.paused && campaign.supported;
  const graph = campaign.graph;
  const node = graph ? nodeById(graph, p.activeNodeId) : undefined;
  const early = Date.parse(p.dueAt) > now;
  const scheduled = p.step === "follow_up" && early;
  const checking = p.step === "waiting" || p.step === "check";
  const replyCheck = node?.condition === "replied";
  const engaging = isEngagement(p.step);
  const question = node?.condition === "question" || node?.condition === "open_profile";
  const guidance = node ? nodeNote(node, p) : "";
  const ask = active && checking && node?.type === "condition";
  const next = (outcome: "yes" | "no" | "next") => graph && node ? describeNext(graph, node.id, outcome) : "";
  const prepare = enabled && outgoing && due && !targetReached;
  const generated = outgoing ? getDraft(p, campaign) : { draft: { subject: "", body: "" } };
  const draft = edit ?? generated.draft;
  const limit = p.step === "invite" ? 200 : 2000;
  const name = displayName(p);
  const place = whereToGo(p, node);
  const lastAt = p.history.findLast((item) => item.event !== "snooze" && !item.synced)?.at;

  /** Looks up the prospect's live LinkedIn relationship status before you send a request by hand, so you don't
   * ask someone you're already connected to, or re-send to someone who already has a pending invite. */
  function checkConnection() {
    setCheckingConnection(true);
    start(async () => {
      const result = await checkConnectionAction(p.id);
      setCheckingConnection(false);
      if (!result.ok) { toast.error(result.error); return; }
      toast.info(result.message);
    });
  }

  /** Save straight away. A slip is put right with Undo rather than prevented with a question. */
  function record(event: Event, message: string) {
    start(async () => {
      const result = await recordAction({ id: p.id, version: p.version, event, ...(event === "sent" ? draft : {}),
        ...(event === "snooze" ? {} : { note, link, ...(when ? { at: new Date(when).toISOString() } : {}) }),
        ...(event === "replied" ? { sentiment } : {}) });
      if (!result.ok) { toast.error(result.error); return; }
      toast.success(`${name}: ${message}`, { action: { label: "Undo", onClick: async () => {
        const undone = await undoAction(p.id, p.version + 1);
        if (undone.ok) toast.success(undone.message); else toast.error(undone.error);
      } } });
      onRecorded();
    });
  }

  return (
    <article className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="text-lg leading-tight font-semibold wrap-anywhere">{name}</h2>
          <p className="text-sm wrap-anywhere text-muted-foreground">{[p.company, p.email].filter(Boolean).join(" · ")}</p>
          <Pill tone={p.blocked ? "danger" : active ? "brand" : "neutral"}>{stepLabel(p)}</Pill>
          {(lastAt || active) && <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Clock3 className="size-3.5" />
            {lastAt && <span>Last sent {formatRelative(lastAt, new Date(now))}</span>}
            {lastAt && active && <span>·</span>}
            {active && <span>Next: {p.blocked ? "—" : campaign.paused ? "paused" : due ? "ready now" : formatRelative(p.dueAt, new Date(now))}</span>}
          </p>}
        </div>
        {!p.blocked && <div className="flex flex-wrap gap-2">
          {active && place.href !== p.profileUrl && <Button asChild size="sm"><a href={place.href} target="_blank" rel="noopener noreferrer">{place.label} <ExternalLink /></a></Button>}
          <Button asChild variant="outline" size="sm"><a href={p.profileUrl} target="_blank" rel="noopener noreferrer">Open profile <ExternalLink /></a></Button>
        </div>}
      </header>
      {p.blocked && <p role="status" className="rounded-xl bg-destructive/10 p-3 text-sm">This person is excluded or suppressed. Do not send a new request or message.</p>}
      {p.automationError && <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <div>
          <p className="font-medium">Auto-send failed: {p.automationError}</p>
          <p className="mt-1 text-muted-foreground">No request or message went out. Automation backed off a day before retrying — you can also act on them yourself below.</p>
        </div>
      </div>}
      {scheduled && <p role="status" className="rounded-xl bg-muted p-3 text-sm">Follow-up due {formatDateTime(p.dueAt)}. If they replied, record it here first.</p>}
      {outgoing && !prepare && !scheduled && <p role="status" className="rounded-xl bg-warning/10 p-3 text-sm">{targetReached ? "Daily target reached." : campaign.paused ? "Campaign paused." : p.blocked ? "Outreach disabled." : "Task deferred."} You can still record an action already completed on LinkedIn.</p>}
      {ask && node && (
        <div className="space-y-2 rounded-xl border p-3 text-sm">
          <p className="font-medium">{node.label}</p>
          <p className="text-muted-foreground">{node.condition === "question" ? "Check, then answer below." : node.condition === "open_profile" ? "Open their profile. If you can message them without connecting, answer Yes." : replyCheck ? "Check your LinkedIn messages with this person." : "Open their profile and check whether you’re first-degree connections."}{early && ` You can answer No from ${formatDateTime(p.dueAt)}.`}</p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
            <dt className="font-medium">Yes</dt><dd>{next("yes")}</dd>
            <dt className="font-medium">No</dt><dd>{next("no")}</dd>
          </dl>
        </div>
      )}
      {active && node && !ask && (
        <div className="rounded-xl border p-3 text-sm">
          <p className="font-medium">{node.label}</p>
          {early && !scheduled && <p className="text-muted-foreground">Due {formatDateTime(p.dueAt)}</p>}
          {guidance && <div className="my-2 flex items-start justify-between gap-3 rounded-lg bg-muted p-3"><p className="whitespace-pre-wrap wrap-anywhere">{guidance}</p>{p.step === "comment_post" && <CopyButton text={guidance} label="Copy" />}</div>}
          <p className="text-muted-foreground">{node.type === "email" ? "Stops LinkedIn outreach and adds them to your leads. No email is sent." : `Next: ${next("next")}`}</p>
        </div>
      )}
      {p.step === "waiting" && !ask && (
        <div className="space-y-1 text-sm">
          <p>Check the connection on LinkedIn. Confirm when you are first-degree connections.</p>
          {Date.parse(p.dueAt) > now && <p className="text-xs text-muted-foreground">Next check · {formatDateTime(p.dueAt)}</p>}
        </div>
      )}
      {outgoing && (
        <div className="space-y-3">
          {generated.error && !edit && <p className="text-destructive text-sm" role="alert">{generated.error} You can correct the draft here.</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="li-body" className="text-sm font-medium">{p.step === "invite" ? "Invitation note (optional)" : p.step === "follow_up" ? "Follow-up message" : "Personalised message"}</label>
            <CopyButton text={draft.body} label={p.step === "invite" ? "Copy note" : "Copy message"} disabled={!prepare} />
          </div>
          <Textarea id="li-body" className="max-h-64 min-h-24 leading-relaxed" value={draft.body} maxLength={limit}
            placeholder={p.step === "invite" ? "Leave blank for an invitation without a note" : "Write your message"}
            onChange={(e) => update({ ...draft, body: e.target.value })} />
          <div className="flex justify-between gap-3 text-xs text-muted-foreground">
            <span>{prepare || scheduled ? "Edits apply to this lead only." : "Record the exact text you already sent."}</span>
            <span className="tabular">{draft.body.length}/{limit}</span>
          </div>
          {prepare && <p className="text-sm">Send on LinkedIn as <strong>{campaign.senderName}</strong>, then record it here.</p>}
        </div>
      )}
      {(active || p.step === "done") && !campaign.stoppedAt && <details className="group rounded-xl border px-3 py-2 text-sm" open={replying || undefined}>
        <summary className="flex cursor-pointer list-none items-center gap-2 font-medium [&::-webkit-details-marker]:hidden"><CalendarClock className="size-4 text-muted-foreground" />
          {when ? `Happened ${formatDateTime(new Date(when))}` : "Happened just now"}{note && " · note added"}<span className="ml-auto shrink-0 text-brand">Date, note or link</span></summary>
        <div className="mt-3 grid gap-3 pb-1 sm:grid-cols-2">
          <label className="grid gap-1.5 font-medium">Date and time<Input type="datetime-local" className="font-normal" value={when} min={lastAt && localTime(Date.parse(lastAt))} max={localTime(now)} onChange={(e) => setWhen(e.target.value)} /></label>
          <label className="grid gap-1.5 font-medium">Link (optional)<Input type="url" className="font-normal" placeholder="Post or conversation" maxLength={1000} value={link} onChange={(e) => setLink(e.target.value)} /></label>
          {!replying && <label className="grid gap-1.5 font-medium sm:col-span-2">Note (optional)<Textarea className="min-h-16 font-normal" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></label>}
        </div>
      </details>}
      {replying ? <form className="space-y-3 rounded-xl border border-primary/40 p-4 text-sm" onSubmit={(e) => { e.preventDefault(); record("replied", "reply recorded"); }}>
        <h3 className="font-semibold">They replied</h3>
        <SentimentPicker value={sentiment} onChange={setSentiment} />
        <label className="grid gap-1.5 font-medium">What did they say? (optional)<Textarea autoFocus className="min-h-20 font-normal" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <p className="text-muted-foreground">{replyCheck ? `Next: ${next("yes")}.` : graph ? "They’ll move to the next reply path in this sequence. If there isn’t one, their outreach ends." : "This ends outreach for this person."}</p>
        <div className="flex gap-2"><Button type="submit" disabled={pending}><Check /> Save reply</Button><Button type="button" variant="ghost" disabled={pending} onClick={() => setReplying(false)}>Cancel</Button></div>
      </form> : <div className="flex flex-wrap items-center gap-2">
        {outgoing && p.step !== "invite" && (
          <div className="w-full space-y-2 rounded-xl border p-3">
            {enabled && draft.body.trim() && <div className="space-y-1">
              <p className={cn("text-xs font-medium", targetReached ? "text-warning" : "text-muted-foreground")}>
                {prepare ? "Recommended next step" : targetReached ? "Daily target reached — this overrides it" : "Not due yet, but available"}</p>
              {prepare ? (
                <ConfirmButton action={() => sendMessageAction(p.id, p.version, draft.body)} onDone={onRecorded}
                  title={`Send this message to ${name} automatically?`}
                  description="This opens a real, automated browser with your LinkedIn session and sends the message for you. It can't be undone, and only works if LinkedIn currently shows you as connected to them."
                  confirmLabel="Send for real" variant="default" destructive disabled={pending || scheduled}>
                  <Send /> Send automatically</ConfirmButton>
              ) : targetReached ? (
                <ConfirmButton action={() => sendMessageAction(p.id, p.version, draft.body)} onDone={onRecorded}
                  title={`Send to ${name} even though today's message target is already reached?`}
                  description="Your daily message target is already used up for the last 24 hours — that pacing limit exists to keep sending volume looking human to LinkedIn. Sending this one anyway still opens a real automated browser and sends it for real; it can't be undone, and doing this routinely defeats the point of having a target."
                  confirmLabel="Send now anyway" variant="outline" className="border-warning/50 text-warning hover:bg-warning/10" disabled={pending || scheduled}>
                  <AlertTriangle /> Send now anyway</ConfirmButton>
              ) : (
                <ConfirmButton action={() => sendMessageAction(p.id, p.version, draft.body)} onDone={onRecorded}
                  title={`Send this message to ${name} automatically?`}
                  description="This opens a real, automated browser with your LinkedIn session and sends the message for you. It can't be undone, and only works if LinkedIn currently shows you as connected to them."
                  confirmLabel="Send for real" variant="outline" destructive disabled={pending || scheduled}>
                  <Send /> Send automatically</ConfirmButton>
              )}
            </div>}
            <div className="flex flex-wrap items-center gap-2 border-t pt-2">
              <span className="text-xs text-muted-foreground">Already sent this yourself, outside the app?</span>
              <Button size="sm" variant="outline" disabled={pending || scheduled || !draft.body.trim()}
                onClick={() => record("sent", "message sent")}><Check /> I sent it myself</Button>
            </div>
          </div>
        )}
        {outgoing && p.step === "invite" && (
          <div className="w-full space-y-2 rounded-xl border p-3">
            {enabled && <div className="space-y-1">
              <p className={cn("text-xs font-medium", targetReached ? "text-warning" : "text-muted-foreground")}>
                {prepare ? "Recommended next step" : targetReached ? "Daily target reached — this overrides it" : "Not due yet, but available"}</p>
              {prepare ? (
                <ConfirmButton action={() => sendInviteAction(p.id, p.version, draft.body)} onDone={onRecorded}
                  title={`Send a real connection request to ${name}?`}
                  description="This opens a real, automated browser with your LinkedIn session and clicks Connect for you. It can't be undone, and repeated automated sends risk LinkedIn restricting or banning this account."
                  confirmLabel="Send for real" variant="default" destructive disabled={pending || scheduled}>
                  <Send /> Send automatically</ConfirmButton>
              ) : targetReached ? (
                <ConfirmButton action={() => sendInviteAction(p.id, p.version, draft.body)} onDone={onRecorded}
                  title={`Send to ${name} even though today's request target is already reached?`}
                  description="Your daily request target is already used up for the last 24 hours — that pacing limit exists to keep sending volume looking human to LinkedIn. Sending this one anyway still opens a real automated browser and clicks Connect for real; it can't be undone, and doing this routinely defeats the point of having a target."
                  confirmLabel="Send now anyway" variant="outline" className="border-warning/50 text-warning hover:bg-warning/10" disabled={pending || scheduled}>
                  <AlertTriangle /> Send now anyway</ConfirmButton>
              ) : (
                <ConfirmButton action={() => sendInviteAction(p.id, p.version, draft.body)} onDone={onRecorded}
                  title={`Send a real connection request to ${name}?`}
                  description="This opens a real, automated browser with your LinkedIn session and clicks Connect for you. It can't be undone, and repeated automated sends risk LinkedIn restricting or banning this account."
                  confirmLabel="Send for real" variant="outline" destructive disabled={pending || scheduled}>
                  <Send /> Send automatically</ConfirmButton>
              )}
            </div>}
            <div className="flex flex-wrap items-center gap-2 border-t pt-2">
              <span className="text-xs text-muted-foreground">Already handled this yourself on LinkedIn?</span>
              <Button size="sm" variant="outline" disabled={pending || scheduled} onClick={() => record("sent", "request sent")}>
                <Check /> I already sent it</Button>
              <span className="text-xs text-muted-foreground">·</span>
              <Button size="sm" variant="ghost" disabled={checkingConnection} onClick={checkConnection}>
                <Search /> {checkingConnection ? "Checking…" : "Just check their status"}</Button>
            </div>
          </div>
        )}
        {engaging && active && <Button variant={enabled && due ? "default" : "outline"} disabled={pending} onClick={() => record("completed", "done")}><Check /> Done</Button>}
        {p.step === "email" && active && (
          <ConfirmButton action={() => emailAction(p.id, p.version)} onDone={onRecorded} title={`Move ${name} to email?`} description="This ends their LinkedIn outreach and adds them to your leads. No email is sent, and this can’t be undone."
            confirmLabel="Move to email" variant="default" disabled={pending || !enabled}><Mail /> Move to email</ConfirmButton>
        )}
        {(p.step === "invite" || p.step === "waiting" || (active && graph && !p.connected && !replyCheck && !question && !outgoing)) && (
          <Button variant={checking ? "default" : "outline"} disabled={pending} onClick={() => record("accepted", "connected")}>
            <UserCheck /> {p.step === "check" ? "Yes, connected" : p.history.some((h) => h.event === "sent" && h.step === "invite") ? "Accepted" : "Already connected"}</Button>
        )}
        {ask && question && (["yes", "no"] as const).map((answer) => <Button key={answer} variant={answer === "yes" ? "default" : "outline"} disabled={pending}
          onClick={() => record(answer, `answered ${answer === "yes" ? "Yes" : "No"}`)}>{answer === "yes" ? <Check /> : <X />} {answer === "yes" ? "Yes" : "No"}</Button>)}
        {ask && !replyCheck && !question && <Button variant="outline" disabled={pending || early} onClick={() => record("not_accepted", p.step === "waiting" ? "not accepted" : "not connected")}>
          <UserX /> {p.step === "waiting" ? "Not accepted" : "Not connected"}</Button>}
        {ask && replyCheck && <Button variant="outline" disabled={pending || early} onClick={() => record("no_reply", "no reply")}><UserX /> No reply</Button>}
        {!campaign.stoppedAt && (active || p.step === "done") && <Button variant={replyCheck ? "default" : "outline"} disabled={pending} onClick={() => setReplying(true)}><Reply /> They replied</Button>}
        {active && graph && (engaging || (outgoing && p.step !== "invite")) && <Button variant="outline" disabled={pending} onClick={() => record("skipped", "step skipped")}><SkipForward /> Skip step</Button>}
        {enabled && due && p.step !== "inmail" && active && <Button variant="outline" disabled={pending} onClick={() => record("snooze", "moved to tomorrow")}>
          <Clock3 /> {checking ? "Check again tomorrow" : "Do it tomorrow"}</Button>}
        {active && (
          <ConfirmButton action={() => recordAction({ id: p.id, version: p.version, event: "stop", note })} onDone={onRecorded} title="Stop outreach?" destructive variant="ghost"
            description="This ends outreach for this person in this campaign." confirmLabel="Stop outreach" disabled={pending}>Stop</ConfirmButton>
        )}
      </div>}
      <Timeline person={p} campaign={campaign} />
    </article>
  );
}
