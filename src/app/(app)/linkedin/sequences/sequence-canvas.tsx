"use client";

import { createElement, useEffect, useRef, useState } from "react";
import {
  Award, Building2, CircleHelp, CirclePlus, CircleStop, ClipboardCheck, Clock3, Eye, Link2, LockOpen, Mail, MessageSquareQuote,
  MessageSquareText, Plus, Reply, ThumbsUp, TriangleAlert, Undo2, UserCheck, UserRoundPlus, type LucideIcon,
} from "lucide-react";
import {
  isTimed, nextId, nodeById, type NewStep, type Outcome, type SequenceGraph,
  type SequenceNode, type Slot,
} from "@/lib/linkedin-flow";
import { pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";

const icons: Record<string, LucideIcon> = {
  invite: UserRoundPlus, message: MessageSquareText, view_profile: Eye, follow: CirclePlus, like_post: ThumbsUp,
  comment_post: MessageSquareQuote, endorse: Award, withdraw: Undo2, task: ClipboardCheck, open_profile: LockOpen, question: CircleHelp, email: Mail,
  wait: Clock3, end: CircleStop, connected: Link2, accepted: UserCheck, replied: Reply, has_email: Mail, has_company: Building2,
};
export function NodeIcon({ node, className }: { node: NewStep; className?: string }) {
  return createElement(icons[(node.type === "condition" && node.condition) || node.type] ?? CircleStop, { className });
}

/** "Hi {{first_name | default: "there"}}" reads as "Hi [first name]" on a card. */
const readable = (body = "") => body.trim().replace(/\{\{\s*([^|}]+?)\s*(?:\|[^}]*)?\}\}/g, (_, name: string) => `[${name.replaceAll("_", " ")}]`);

export function nodeSummary(node: SequenceNode): string {
  const days = pluralize(node.delayDays ?? 0, "day");
  if (node.type === "invite") return readable(node.body) || "Without a note";
  if (node.type === "message") return readable(node.body) || "No message yet";
  if (node.type === "wait") return days;
  if (node.type === "end") return "Path finished";
  if (node.type === "email") return "Continue as an email lead";
  if (isTimed(node)) return node.delayDays ? `Allow up to ${days}` : "Check when due";
  if (node.type === "condition") return ["connected", "open_profile", "question"].includes(node.condition ?? "") ? "You check on LinkedIn" : "Checked from their details";
  return readable(node.body) || (node.type === "task" ? "No instructions yet" : "You do this on LinkedIn");
}

type CanvasProps = {
  graph: SequenceGraph;
  selectedId?: string;
  onSelect?: (id: string) => void;
  /** Turns on editing: choose where the next step goes. */
  onSlot?: (slot: Slot) => void;
  activeSlot?: Slot;
  /** Set while a step is being dragged from the library. */
  canDrop?: (slot: Slot) => boolean;
  onDrop?: (slot: Slot) => void;
  /** Node IDs with a problem to fix. */
  invalid?: Set<string>;
  /** People currently on each step. */
  counts?: Map<string, number>;
  /** Replaces the text under each step, for example with its results. */
  details?: Map<string, string>;
  zoom?: number;
};

const line = "w-px bg-foreground/20";

function AddStep({ slot, ...props }: CanvasProps & { slot: Slot }) {
  const { graph, onSlot, activeSlot, canDrop, onDrop } = props;
  const [over, setOver] = useState(false);
  if (!onSlot) return <span aria-hidden className={cn(line, "h-6")} />;
  const from = nodeById(graph, slot.from);
  const place = !from ? "at the start" : `after ${from.label}${slot.outcome === "next" ? "" : `, ${slot.outcome} path`}`;
  const active = activeSlot?.from === slot.from && activeSlot.outcome === slot.outcome;
  const droppable = canDrop?.(slot);
  const open = canDrop ? droppable : active;
  return <>
    <span aria-hidden className={cn(line, "h-3")} />
    <button type="button" aria-label={`Add a step ${place}`} aria-pressed={active} data-active-slot={active || undefined} onClick={() => onSlot(slot)}
      onDragOver={(event) => { if (droppable) { event.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => { event.preventDefault(); setOver(false); if (droppable) onDrop?.(slot); }}
      className={cn("flex items-center justify-center gap-1.5 rounded-full border text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        open ? "h-9 border-dashed border-primary bg-brand-muted px-4 text-brand" : "size-7 border-foreground/20 bg-card text-muted-foreground hover:border-primary hover:bg-primary hover:text-primary-foreground",
        canDrop && !droppable && "opacity-30",
        over && "border-solid bg-primary text-primary-foreground")}>
      <Plus className="size-4" />{open && (canDrop ? "Drop here" : "Add step here")}
    </button>
    <span aria-hidden className={cn(line, "h-3")} />
  </>;
}

function Card({ node, selectedId, onSelect, invalid, counts, details }: CanvasProps & { node: SequenceNode }) {
  const bad = invalid?.has(node.id);
  const count = counts?.get(node.id);
  const small = node.type === "wait" || node.type === "end";
  const className = cn(
    "relative flex items-center gap-3 border bg-card text-left",
    small ? "rounded-full px-4 py-2" : "w-60 rounded-2xl p-3",
    node.type === "condition" && "border-dashed border-foreground/30 bg-secondary",
    node.type === "end" && "bg-transparent text-muted-foreground",
    selectedId === node.id && "border-solid border-primary ring-2 ring-primary/25",
    bad && "border-destructive",
  );
  const content = <>
    {small ? <NodeIcon node={node} className="size-4 shrink-0 text-muted-foreground" />
      : <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-muted text-brand"><NodeIcon node={node} className="size-4" /></span>}
    {small ? <span className="text-sm font-medium">{node.type === "wait" ? `Wait ${nodeSummary(node)}` : node.label}</span>
      : <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{node.label}</span>
        <span className="block truncate text-xs text-muted-foreground">{details?.get(node.id) ?? nodeSummary(node)}</span>
      </span>}
    {bad && <TriangleAlert aria-label="Needs attention" className="size-4 shrink-0 text-destructive" />}
    {Boolean(count) && <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground tabular">{count}<span className="sr-only"> here now</span></span>}
  </>;
  if (!onSelect || node.type === "end" || (details && node.type === "wait")) return <div className={className}>{content}</div>;
  return <button type="button" aria-pressed={selectedId === node.id} data-selected={selectedId === node.id} onClick={() => onSelect(node.id)}
    className={cn(className, "transition-colors hover:border-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none")}>{content}</button>;
}

function Path({ id, ...props }: CanvasProps & { id: string }) {
  const node = nodeById(props.graph, id);
  if (!node) return null;
  const next = nextId(props.graph, id);
  return <>
    <Card {...props} node={node} />
    {next && <><AddStep {...props} slot={{ from: id, outcome: "next" }} /><Path {...props} id={next} /></>}
    {node.type === "condition" && <>
      <span aria-hidden className={cn(line, "h-5")} />
      <div className="flex items-start">
        {(["yes", "no"] as Outcome[]).map((outcome) => {
          const target = nextId(props.graph, id, outcome);
          return <div key={outcome} role="group" aria-label={`${node.label} ${outcome}`} className="relative flex flex-col items-center px-4">
            <span aria-hidden className={cn("absolute top-0 h-px bg-foreground/20", outcome === "yes" ? "right-0 left-1/2" : "right-1/2 left-0")} />
            <span aria-hidden className={cn(line, "h-4")} />
            <span className={cn("rounded-full px-3 py-0.5 text-xs font-semibold", outcome === "yes" ? "bg-primary text-primary-foreground" : "border bg-card text-foreground")}>{outcome === "yes" ? "Yes" : "No"}</span>
            <AddStep {...props} slot={{ from: id, outcome }} />
            {target && <Path {...props} id={target} />}
          </div>;
        })}
      </div>
    </>}
  </>;
}

/** The sequence drawn as a tree. Read-only unless `onSlot` is given. */
export function SequenceCanvas({ className, ...props }: CanvasProps & { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Wide trees open on the first step rather than the far left.
    if (ref.current) ref.current.scrollLeft = (ref.current.scrollWidth - ref.current.clientWidth) / 2;
  }, []);
  const { activeSlot, selectedId } = props;
  const mounted = useRef(false);
  useEffect(() => {
    // Keep the place being worked on in view as the tree grows.
    if (!mounted.current) { mounted.current = true; return; }
    const box = ref.current;
    const target = box?.querySelector('[data-selected="true"]') ?? box?.querySelector("[data-active-slot]");
    if (!box || !target) return;
    const a = box.getBoundingClientRect();
    const b = target.getBoundingClientRect();
    if (b.top > a.top + 60 && b.bottom < a.bottom - 60 && b.left > a.left + 40 && b.right < a.right - 40) return;
    box.scrollBy({ left: b.left + b.width / 2 - a.left - a.width / 2, top: b.top + b.height / 2 - a.top - a.height / 2,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [activeSlot?.from, activeSlot?.outcome, selectedId]);
  return (
    <div ref={ref} className={cn("overflow-auto rounded-2xl border bg-muted/40", className)} role="region" aria-label="Sequence steps" tabIndex={0}>
      <div className="mx-auto flex w-max min-w-full flex-col items-center p-8" style={{ zoom: props.zoom ?? 1 }}>
        <span className="rounded-full bg-foreground px-3 py-1 text-xs font-semibold text-background">Start</span>
        <AddStep {...props} slot={{ from: null, outcome: "next" }} />
        <Path {...props} id={props.graph.startNodeId} />
      </div>
    </div>
  );
}
