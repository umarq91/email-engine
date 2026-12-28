"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, CheckCircle2, ChevronLeft, Inbox as InboxIcon, Loader2, Lock, MessageSquareDashed, RefreshCw, Send, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { Swap } from "@/components/motion";
import { PageHeader } from "@/components/page-header";
import { BubblesSkeleton, INBOX_FRAME, InboxSkeleton } from "@/components/skeletons";
import { Pill } from "@/components/status-badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { formatRelative, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Inbox, InboxThread } from "@/server/linkedin-inbox";
import { replyAction, syncInboxAction } from "../actions";

const POLL_MS = 3_000;
const FOCUS_REFRESH_MS = 30_000;

export function InboxView({ inbox: loaded }: { inbox: Inbox }) {
  const router = useRouter();
  // What a running sync has stored so far. Dropped once the page's own data catches up.
  const [live, setLive] = useState<Inbox | null>(null);
  const inbox = live ?? loaded;
  // Pinned from the start, so new activity can reorder the list without swapping the open conversation.
  const [selectedId, setSelectedId] = useState<string | null>(loaded.threads[0]?.id ?? null);
  const [openOnMobile, setOpenOnMobile] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sending, setSending] = useState<{ id: string; body: string } | null>(null);
  const [syncPending, startSync] = useTransition();
  const [sendPending, startSend] = useTransition();
  const [refreshPending, startRefresh] = useTransition();
  const pending = syncPending || sendPending;
  const full = inbox.accessLevel === "full";
  const selected = inbox.threads.find((t) => t.id === selectedId) ?? inbox.threads[0] ?? null;

  // Show conversations as the sync stores them. A plain fetch, because router.refresh() waits behind the running action.
  useEffect(() => {
    if (!syncPending) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const res = await fetch("/api/linkedin/inbox", { signal: abort.signal, cache: "no-store" });
        if (res.ok) {
          const next = (await res.json()) as Inbox;
          if (!abort.signal.aborted) setLive(next);
        }
      } catch { /* The sync itself reports failures; a missed poll is retried. */ }
      if (!abort.signal.aborted) timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, POLL_MS);
    return () => { abort.abort(); clearTimeout(timer); };
  }, [syncPending]);

  // Coming back to the tab re-reads what is stored here. It never contacts LinkedIn.
  const lastRefresh = useRef(0);
  useEffect(() => {
    lastRefresh.current = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== "visible" || pending || Date.now() - lastRefresh.current < FOCUS_REFRESH_MS) return;
      lastRefresh.current = Date.now();
      startRefresh(() => router.refresh());
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [pending, router]);

  const sync = () => startSync(async () => {
    try {
      const r = await syncInboxAction();
      if (!r.ok) toast.error(r.error); else toast.success(r.message ?? "Synced");
      // A failed sync may still have stored some conversations.
      startSync(() => { if (!r.ok) router.refresh(); setLive(null); });
    } catch {
      toast.error("The connection dropped during the sync. Check your inbox before syncing again.");
      startSync(() => { router.refresh(); setLive(null); });
    }
  });

  const send = (thread: InboxThread) => {
    const body = (drafts[thread.id] ?? "").trim();
    if (!body || pending) return;
    setSending({ id: thread.id, body });
    startSend(async () => {
      try {
        const r = await replyAction(thread.id, body);
        if (!r.ok) toast.error(r.error);
        else {
          toast.success(r.message ?? "Sent");
          startSend(() => setDrafts((d) => ({ ...d, [thread.id]: "" })));
        }
      } catch {
        toast.error("Couldn't confirm the reply was sent. Check LinkedIn before sending it again.");
      }
      startSend(() => setSending(null));
    });
  };

  return (
    <>
      <PageHeader title="LinkedIn inbox"
        description={full ? "Your LinkedIn conversations, plus messages recorded in this platform."
          : "Messages recorded in this platform. Switch to full access in Account & targets to see your LinkedIn inbox."}
        actions={full ? (
          <Button variant="outline" onClick={sync} disabled={pending}>
            <RefreshCw className={cn(syncPending && "animate-spin motion-reduce:animate-none")} /> {syncPending ? "Syncing…" : "Sync from LinkedIn"}
          </Button>
        ) : undefined} />

      {!inbox.connected && <p className="mb-4 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
        No LinkedIn session is connected. Connect one in <Link className="underline" href="/linkedin">Account & targets</Link>.</p>}

      {full && (syncPending ? <SyncProgress count={inbox.threads.length} />
        : <SyncStatus lastSync={inbox.lastSync} refreshing={refreshPending} />)}

      {!inbox.threads.length ? (
        syncPending ? <InboxSkeleton /> : (
          <EmptyState icon={InboxIcon} title="No conversations yet"
            description={full ? "Sync to load your latest LinkedIn conversations." : "Messages you record as sent from a LinkedIn campaign appear here."}
            action={full ? <Button onClick={sync} disabled={pending}><RefreshCw /> Sync from LinkedIn</Button> : undefined} />
        )
      ) : (
        <Card className={INBOX_FRAME}>
          <ul aria-label="Conversations" className={cn("min-h-0 space-y-1 overflow-y-auto p-2 lg:block lg:border-r", openOnMobile && "hidden")}>
            {inbox.threads.map((t) => (
              <li key={t.id} className="animate-in-fade">
                <ThreadRow thread={t} active={selected?.id === t.id} onSelect={() => { setSelectedId(t.id); setOpenOnMobile(true); }} />
              </li>
            ))}
          </ul>
          {selected && (
            <Swap id={selected.id} className={cn("min-h-0 min-w-0 flex-col lg:flex", openOnMobile ? "flex" : "hidden")}>
              <Conversation thread={selected} canReply={full && selected.origin === "linkedin"} syncing={syncPending} busy={pending}
                sending={sending?.id === selected.id ? sending.body : null} draft={drafts[selected.id] ?? ""}
                onDraft={(text) => setDrafts((d) => ({ ...d, [selected.id]: text }))}
                onSend={() => send(selected)} onBack={() => setOpenOnMobile(false)} />
            </Swap>
          )}
        </Card>
      )}
    </>
  );
}

/** Shown for the whole sync: LinkedIn is read slowly on purpose, so a moving bar and a running clock prove it is alive. */
function SyncProgress({ count }: { count: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="animate-in-fade mb-4 overflow-hidden rounded-xl border bg-card">
      <div className="flex items-start gap-3 px-4 py-3 text-sm">
        <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
        <div className="min-w-0 flex-1" role="status">
          <p className="font-medium">Syncing from LinkedIn</p>
          <p className="text-muted-foreground">
            {count ? `${pluralize(count, "conversation")} here so far. ` : ""}Messages are read at a careful pace, so this can take a minute or two.
          </p>
        </div>
        <span className="tabular shrink-0 text-muted-foreground" aria-hidden>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>
      </div>
      <div className="h-0.5 overflow-hidden bg-brand-muted" aria-hidden>
        <div className="sync-bar h-full w-1/3 bg-primary" />
      </div>
    </div>
  );
}

function SyncStatus({ lastSync, refreshing }: { lastSync: Inbox["lastSync"]; refreshing: boolean }) {
  if (lastSync?.error && !refreshing) return (
    <div className="mb-4 flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <p><span className="font-medium">Last sync failed {formatRelative(lastSync.at)}.</span> <span className="text-muted-foreground">{lastSync.error}</span></p>
    </div>
  );
  return (
    <p className="mb-3 flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
      {refreshing ? <><Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> Refreshing…</>
        : lastSync ? <><CheckCircle2 className="size-3.5 text-success" aria-hidden /> Synced {formatRelative(lastSync.at)}</>
        : "Not synced yet"}
    </p>
  );
}

function PersonAvatar({ name }: { name: string }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => Array.from(p)[0]).join("").toUpperCase();
  return (
    <Avatar size="lg" aria-hidden>
      <AvatarFallback className="bg-brand-muted text-xs font-semibold text-primary dark:text-brand">{initials}</AvatarFallback>
    </Avatar>
  );
}

function ThreadRow({ thread: t, active, onSelect }: { thread: InboxThread; active: boolean; onSelect: () => void }) {
  return (
    <button type="button" onClick={onSelect} aria-current={active || undefined}
      className={cn("flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition-colors outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring", active && "bg-muted hover:bg-muted")}>
      <PersonAvatar name={t.name} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn("truncate text-sm", t.unread ? "font-semibold" : "font-medium")}>{t.name}</span>
          {t.at && <span className="shrink-0 text-xs text-muted-foreground">{formatRelative(t.at)}</span>}
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          <span className={cn("min-w-0 flex-1 truncate text-xs", t.unread ? "text-foreground" : "text-muted-foreground")}>{t.snippet || "No preview"}</span>
          {t.unread && <span className="size-2 shrink-0 rounded-full bg-primary"><span className="sr-only">Unread</span></span>}
        </span>
        {t.origin === "platform" && <Pill className="mt-1.5 h-5 px-2 text-[11px]" dot={false}>Recorded here</Pill>}
      </span>
    </button>
  );
}

function Conversation({ thread, canReply, syncing, busy, sending, draft, onDraft, onSend, onBack }: {
  thread: InboxThread; canReply: boolean; syncing: boolean; busy: boolean; sending: string | null; draft: string;
  onDraft: (text: string) => void; onSend: () => void; onBack: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  // Keep the newest message in view, unless the reader has scrolled up to older ones.
  const atEnd = useRef(true);
  useEffect(() => {
    const el = scroller.current;
    if (el && (atEnd.current || sending)) el.scrollTo({ top: el.scrollHeight });
  }, [thread.messages.length, sending]);
  // The pane changes height when the sync banner appears, and goes from hidden to shown on small screens.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => { if (atEnd.current) el.scrollTo({ top: el.scrollHeight }); });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section aria-label={`Conversation with ${thread.name}`} className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b p-4">
        <Button type="button" variant="ghost" size="icon" className="-ml-2 lg:hidden" onClick={onBack} aria-label="Back to conversations"><ChevronLeft /></Button>
        <PersonAvatar name={thread.name} />
        <div className="min-w-0">
          <h2 className="truncate font-semibold">{thread.name}</h2>
          {thread.url && <a className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground hover:underline" href={thread.url} target="_blank" rel="noreferrer">
            View profile <ArrowUpRight className="size-3" aria-hidden /></a>}
        </div>
      </header>

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => { const el = e.currentTarget; if (el.clientHeight) atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48; }}>
        {!thread.messages.length && !sending ? (
          syncing ? <><span className="sr-only">Loading messages</span><BubblesSkeleton /></> : (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
              <MessageSquareDashed className="size-6" aria-hidden />
              <p className="max-w-xs">No text messages are stored for this conversation. {canReply && "Syncing again may load them."}</p>
            </div>
          )
        ) : (
          <ol className="space-y-3 p-4">
            {thread.messages.map((m) => (
              <li key={m.id} className={cn("flex w-fit max-w-[85%] flex-col gap-1", m.direction === "out" && "ml-auto items-end")}>
                <p className={cn("rounded-2xl px-3.5 py-2 text-sm break-words whitespace-pre-wrap [overflow-wrap:anywhere]",
                  m.direction === "out" ? "rounded-br-md bg-primary text-primary-foreground" : "rounded-bl-md bg-muted")}>{m.body}</p>
                <span className="px-1 text-[11px] text-muted-foreground">{formatRelative(m.at)}</span>
              </li>
            ))}
            {sending && (
              <li className="ml-auto flex w-fit max-w-[85%] flex-col items-end gap-1">
                <p className="rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm whitespace-pre-wrap text-primary-foreground opacity-60 [overflow-wrap:anywhere]">{sending}</p>
                <span className="flex items-center gap-1 px-1 text-[11px] text-muted-foreground" role="status">
                  <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden /> Sending…</span>
              </li>
            )}
          </ol>
        )}
      </div>

      {canReply ? (
        <form className="border-t p-4" onSubmit={(e) => { e.preventDefault(); onSend(); }}>
          <div className="flex items-end gap-2">
            <Textarea value={sending ? "" : draft} onChange={(e) => onDraft(e.target.value)} disabled={Boolean(sending)} rows={2} maxLength={3000}
              className="max-h-40" aria-label={`Reply to ${thread.name}`} placeholder="Write a reply. It is sent from your LinkedIn account." />
            <Button type="submit" disabled={busy || !draft.trim()}><Send /> Send</Button>
          </div>
          {syncing && <p className="mt-2 text-xs text-muted-foreground">You can write now and send when the sync finishes.</p>}
        </form>
      ) : (
        <p className="flex items-center gap-1.5 border-t p-4 text-xs text-muted-foreground"><Lock className="size-3.5" aria-hidden />
          {thread.origin === "platform" ? "Recorded in this platform. Reply on LinkedIn." : "Replies need full access."}</p>
      )}
    </section>
  );
}
