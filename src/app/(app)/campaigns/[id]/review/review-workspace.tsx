"use client";

import { motion } from "framer-motion";
import { SPRING, Swap } from "@/components/motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { AlertTriangle, Check, CheckCheck, Keyboard, Loader2, Pencil, RotateCcw, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm-button";
import { EmailPreview } from "@/components/email-preview";
import { EmptyState } from "@/components/empty-state";
import { MessageStatusBadge, Pill } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ActionResult } from "@/lib/action-result";
import type { Footer } from "@/lib/body";
import { bodyToText } from "@/lib/body";
import { formatDateTime, formatNumber, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { MessageStatus } from "@/server/db/schema";
import type { ReviewFilter } from "@/server/campaigns";
import { approveAction, editMessageAction, rejectAction, resetMessageAction, retryMessageAction, unreviewAction } from "../../actions";

type Message = {
  id: string;
  toEmail: string;
  name: string | null;
  company: string | null;
  jobTitle: string | null;
  subject: string;
  body: string;
  status: MessageStatus;
  statusReason: string | null;
  isEdited: boolean;
  isTest: boolean;
  missingVariables: string[];
  lastError: string | null;
  lastErrorCode: string | null;
  sentAt: string | null;
};

const REVIEWABLE: MessageStatus[] = ["pending", "approved", "rejected"];
const REASONS: Record<string, string> = {
  suppressed: "Recipient is on the suppression list",
  invalid_email: "Invalid email address",
  excluded: "Lead is excluded",
  campaign_cancelled: "Campaign was cancelled",
  unsubscribed: "Recipient unsubscribed",
};

export function ReviewWorkspace({
  campaignId,
  canReview,
  filter,
  q,
  total,
  pendingWithoutIssues,
  messages: initial,
  footer,
  from,
}: {
  campaignId: string;
  canReview: boolean;
  filter: ReviewFilter;
  q?: string;
  total: number;
  pendingWithoutIssues: number;
  messages: Message[];
  footer: Footer;
  from?: string;
}) {
  const router = useRouter();
  const [messages, setMessages] = useState(initial);
  const [focus, setFocus] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  // Editing belongs to one message, so moving focus elsewhere ends it without an effect.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState({ subject: "", body: "" });
  const [pending, start] = useTransition();
  const listRef = useRef<HTMLDivElement>(null);
  const current = messages[focus];
  const editing = !!current && editingId === current.id;

  const patch = (ids: string[], status: MessageStatus) =>
    setMessages((prev) => prev.map((m) => (ids.includes(m.id) && REVIEWABLE.includes(m.status) && (status !== "approved" || !m.missingVariables.length) ? { ...m, status } : m)));

  const runAction = useCallback(
    (fn: () => Promise<ActionResult>, optimistic?: () => void, after?: () => void) => {
      optimistic?.();
      start(async () => {
        const res = await fn();
        if (res.ok) {
          if (res.message) toast.success(res.message);
          after?.();
        } else toast.error(res.error);
        router.refresh();
      });
    },
    [router],
  );

  const advance = useCallback(() => setFocus((f) => Math.min(f + 1, messages.length - 1)), [messages.length]);

  const approveOne = useCallback(
    (m: Message) => {
      if (!canReview || !REVIEWABLE.includes(m.status)) return;
      if (m.missingVariables.length) return void toast.error("Edit this message first: it has missing data.");
      runAction(() => approveAction(campaignId, { ids: [m.id] }), () => patch([m.id], "approved"), undefined);
      advance();
    },
    [advance, campaignId, canReview, runAction],
  );
  const rejectOne = useCallback(
    (m: Message) => {
      if (!canReview || !REVIEWABLE.includes(m.status)) return;
      runAction(() => rejectAction(campaignId, { ids: [m.id] }), () => patch([m.id], "rejected"));
      advance();
    },
    [advance, campaignId, canReview, runAction],
  );

  const startEdit = useCallback(() => {
    if (!current || !canReview || !REVIEWABLE.includes(current.status)) return;
    setDraft({ subject: current.subject, body: current.body });
    setEditingId(current.id);
  }, [current, canReview]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (editing || t.closest("input, textarea, [role=dialog], [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!current) return;
      const k = e.key.toLowerCase();
      if (k === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setFocus((f) => Math.min(f + 1, messages.length - 1));
      } else if (k === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setFocus((f) => Math.max(f - 1, 0));
      } else if (k === "a") approveOne(current);
      else if (k === "r") rejectOne(current);
      else if (k === "e") {
        e.preventDefault();
        startEdit();
      } else if (k === "x") {
        setSelected((prev) => {
          const next = new Set(prev);
          if (next.has(current.id)) next.delete(current.id);
          else next.add(current.id);
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, editing, messages.length, approveOne, rejectOne, startEdit]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${focus}"]`)?.scrollIntoView({ block: "nearest" });
  }, [focus]);

  const selection = allMatching ? { filter, q } : { ids: [...selected] };
  const count = allMatching ? total : selected.size;
  const clearSel = () => {
    setSelected(new Set());
    setAllMatching(false);
  };

  if (!messages.length) {
    return (
      <EmptyState
        icon={CheckCheck}
        title={filter === "pending" ? "Nothing waiting for review" : "No messages here"}
        description={filter === "pending" ? "Every message has been reviewed. Check the Approved tab or go back to the campaign to start sending." : "Try another filter."}
        action={
          <Button variant="outline" asChild>
            <Link href={`/campaigns/${campaignId}`}>Back to campaign</Link>
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex min-h-10 flex-wrap items-center gap-2 rounded-2xl border bg-card px-3 py-1.5 text-sm">
        {count ? (
          <>
            <span className="font-medium tabular">{pluralize(count, "message")} selected</span>
            {!allMatching && selected.size === messages.length && total > messages.length && (
              <button className="text-brand hover:underline" onClick={() => setAllMatching(true)}>
                Select all {formatNumber(total)} in this view
              </button>
            )}
            <div className="ml-auto flex flex-wrap gap-1.5">
              <Button size="sm" disabled={!canReview || pending} onClick={() => runAction(() => approveAction(campaignId, selection), () => patch([...selected], "approved"), clearSel)}>
                <Check /> Approve
              </Button>
              <Button size="sm" variant="outline" disabled={!canReview || pending} onClick={() => runAction(() => rejectAction(campaignId, selection), () => patch([...selected], "rejected"), clearSel)}>
                <X /> Reject
              </Button>
              <Button size="sm" variant="outline" disabled={!canReview || pending} onClick={() => runAction(() => unreviewAction(campaignId, selection), () => patch([...selected], "pending"), clearSel)}>
                <Undo2 /> Back to pending
              </Button>
              <Button size="icon-sm" variant="ghost" onClick={clearSel} aria-label="Clear selection">
                <X />
              </Button>
            </div>
          </>
        ) : (
          <>
            <Checkbox
              checked={false}
              onCheckedChange={() => setSelected(new Set(messages.map((m) => m.id)))}
              aria-label="Select all on this page"
            />
            <span className="text-muted-foreground">Select messages for bulk actions</span>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="ml-2 hidden items-center gap-1 text-xs text-muted-foreground md:inline-flex">
                  <Keyboard className="size-3.5" /> j/k move · a approve · r reject · e edit · x select
                </span>
              </TooltipTrigger>
              <TooltipContent>Keyboard shortcuts work when no field is focused.</TooltipContent>
            </Tooltip>
            {canReview && pendingWithoutIssues > 0 && (
              <div className="ml-auto">
                <ConfirmButton
                  size="sm"
                  variant="default"
                  title={`Approve ${pluralize(pendingWithoutIssues, "pending message")}?`}
                  description="Every pending message without missing data is approved for sending. Messages with missing data stay pending until you edit them."
                  confirmLabel="Approve all"
                  action={() => approveAction(campaignId, { filter: "pending" })}
                  onDone={() => router.refresh()}
                >
                  <CheckCheck /> Approve all pending ({formatNumber(pendingWithoutIssues)})
                </ConfirmButton>
              </div>
            )}
          </>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <motion.div ref={listRef} layoutScroll className="max-h-[calc(100svh-15rem)] overflow-y-auto rounded-2xl border bg-card">
          <ul className="divide-y">
            {messages.map((m, i) => (
              <li
                key={m.id}
                data-index={i}
                onClick={() => setFocus(i)}
                className={cn("group relative isolate flex cursor-pointer gap-3 px-3 py-2.5 transition-colors", i !== focus && "hover:bg-muted/40")}
              >
                {i === focus && (
                  <>
                    <motion.span layoutId="review-focus" transition={SPRING} className="absolute inset-0 -z-10 bg-muted/70" />
                    <motion.span layoutId="review-focus-bar" transition={SPRING} className="absolute inset-y-0 left-0 w-0.5 bg-brand" />
                  </>
                )}
                <div onClick={(e) => e.stopPropagation()} className="pt-0.5">
                  <Checkbox
                    checked={allMatching || selected.has(m.id)}
                    onCheckedChange={(c) => {
                      setAllMatching(false);
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (c) next.add(m.id);
                        else next.delete(m.id);
                        return next;
                      });
                    }}
                    aria-label={`Select ${m.toEmail}`}
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{m.name || m.toEmail}</span>
                    {m.company && <span className="truncate text-xs text-muted-foreground">· {m.company}</span>}
                    <span className="ml-auto shrink-0">
                      <MessageStatusBadge status={m.status} isTest={m.isTest} />
                    </span>
                  </div>
                  <div className="truncate text-sm">{m.subject}</div>
                  <div className="truncate text-xs text-muted-foreground">{bodyToText(m.body).slice(0, 140)}</div>
                  {(m.missingVariables.length > 0 || m.isEdited) && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {m.missingVariables.length > 0 && <Pill tone="warning">Missing {m.missingVariables.join(", ")}</Pill>}
                      {m.isEdited && <Pill tone="info">Edited</Pill>}
                    </div>
                  )}
                </div>
                {canReview && REVIEWABLE.includes(m.status) && (
                  <div className="flex shrink-0 flex-col gap-1 opacity-0 transition-opacity group-hover:opacity-100" onClick={(e) => e.stopPropagation()}>
                    <Button size="icon-xs" variant="ghost" onClick={() => approveOne(m)} disabled={!!m.missingVariables.length} aria-label="Approve">
                      <Check />
                    </Button>
                    <Button size="icon-xs" variant="ghost" onClick={() => rejectOne(m)} aria-label="Reject">
                      <X />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </motion.div>

        {current && (
          <Swap id={current.id} className="space-y-3 lg:sticky lg:top-6 lg:self-start">
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">
                  {current.name || current.toEmail}
                  {current.jobTitle && <span className="font-normal text-muted-foreground"> · {current.jobTitle}</span>}
                </div>
                <div className="truncate text-xs text-muted-foreground">{current.toEmail}</div>
              </div>
              {canReview && REVIEWABLE.includes(current.status) && !editing && (
                <>
                  <Button size="sm" variant="ghost" onClick={startEdit}>
                    <Pencil /> Edit
                  </Button>
                  {current.isEdited && (
                    <ConfirmButton
                      size="sm"
                      variant="ghost"
                      title="Reset to template?"
                      description="Your edits to this email are discarded and it is re-rendered from the campaign template and the lead’s current data. It will need approval again."
                      confirmLabel="Reset"
                      action={() => resetMessageAction(campaignId, current.id)}
                      onDone={() => router.refresh()}
                    >
                      <RotateCcw /> Reset
                    </ConfirmButton>
                  )}
                  {current.status !== "rejected" && (
                    <Button size="sm" variant="outline" onClick={() => rejectOne(current)} disabled={pending}>
                      <X /> Reject
                    </Button>
                  )}
                  {current.status !== "approved" ? (
                    <Button size="sm" onClick={() => approveOne(current)} disabled={pending || current.missingVariables.length > 0}>
                      <Check /> Approve
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => runAction(() => unreviewAction(campaignId, { ids: [current.id] }), () => patch([current.id], "pending"))}>
                      <Undo2 /> Unapprove
                    </Button>
                  )}
                </>
              )}
            </div>

            {current.missingVariables.length > 0 && (
              <div className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-xs">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                <span>
                  No value for {current.missingVariables.map((v) => `{{${v}}}`).join(", ")} — the text below has gaps. Edit this email, or{" "}
                  <Link className="underline" href={`/leads?q=${encodeURIComponent(current.toEmail)}`}>
                    fix the lead
                  </Link>{" "}
                  and reset it to the template.
                </span>
              </div>
            )}
            {current.status === "failed" && (
              <div className="space-y-2 rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <p>{current.lastError ?? "Sending failed."}</p>
                {canReview && (
                  <ConfirmButton
                    size="xs"
                    variant="outline"
                    title="Approve this message for another attempt?"
                    description={
                      current.lastErrorCode === "outcome_unknown"
                        ? "We could not confirm whether the earlier attempt was delivered. Check the sender’s Sent folder first — retrying may send a duplicate."
                        : "The message goes back into the queue and is sent within the campaign’s normal limits."
                    }
                    confirmLabel="Retry"
                    action={() => retryMessageAction(campaignId, current.id)}
                    onDone={() => router.refresh()}
                  >
                    Retry
                  </ConfirmButton>
                )}
              </div>
            )}
            {current.status === "skipped" && current.statusReason && (
              <p className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">{REASONS[current.statusReason] ?? current.statusReason}</p>
            )}
            {current.status === "sent" && (
              <p className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">
                {current.isTest ? "Simulated (test mode, not delivered)" : "Sent"} {formatDateTime(current.sentAt)}
              </p>
            )}

            {editing ? (
              <form
                className="space-y-3 rounded-2xl border bg-card p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  runAction(
                    () => editMessageAction(campaignId, current.id, draft),
                    () =>
                      setMessages((prev) =>
                        prev.map((m) => (m.id === current.id ? { ...m, ...draft, isEdited: true, missingVariables: [], status: "pending" } : m)),
                      ),
                    () => setEditingId(null),
                  );
                }}
              >
                <div className="space-y-1.5">
                  <Label htmlFor="edit-subject">Subject</Label>
                  <Input id="edit-subject" value={draft.subject} onChange={(e) => setDraft((d) => ({ ...d, subject: e.target.value.replace(/[\r\n]/g, " ") }))} autoFocus />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-body">Body</Label>
                  <Textarea id="edit-body" value={draft.body} onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))} rows={14} className="font-mono text-[13px] leading-relaxed" />
                </div>
                <p className="text-xs text-muted-foreground">Only this email changes. The template stays as it is. Saving moves the email back to pending.</p>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={() => setEditingId(null)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={pending}>
                    {pending && <Loader2 className="animate-spin" />}
                    Save email
                  </Button>
                </div>
              </form>
            ) : (
              <EmailPreview from={from} to={current.toEmail} subject={current.subject} body={current.body} footer={footer} />
            )}
          </Swap>
        )}
      </div>
    </div>
  );
}
