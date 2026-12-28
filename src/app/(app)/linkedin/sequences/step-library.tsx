"use client";

import { insertProblem, type NewStep, type SequenceGraph, type Slot, type StepBlock } from "@/lib/linkedin-flow";
import { cn } from "@/lib/utils";
import { NodeIcon } from "./sequence-canvas";

type Entry = { title: string; text: string; block: StepBlock; icon?: NewStep };

const groups: { title: string; entries: Entry[] }[] = [
  { title: "Quick add", entries: [
    { title: "Connect and wait", text: "Request, then check if they accepted", icon: { type: "invite" },
      block: [{ type: "invite" }, { type: "condition", condition: "accepted" }] },
    { title: "Message and wait", text: "Message, then check for a reply", icon: { type: "message" },
      block: [{ type: "message" }, { type: "condition", condition: "replied", then: "no" }] },
  ] },
  { title: "LinkedIn actions", entries: [
    { title: "Connection request", text: "Ask to connect, with or without a note", block: [{ type: "invite" }] },
    { title: "Send message", text: "Send a LinkedIn message", block: [{ type: "message" }] },
    { title: "View profile", text: "Visit their profile", block: [{ type: "view_profile" }] },
    { title: "Follow profile", text: "Follow them for updates", block: [{ type: "follow" }] },
    { title: "Like post", text: "Like something they posted", block: [{ type: "like_post" }] },
    { title: "Comment on a post", text: "Join a conversation they started", block: [{ type: "comment_post" }] },
    { title: "Endorse a skill", text: "Endorse a connection’s skill", block: [{ type: "endorse" }] },
    { title: "Withdraw request", text: "Take back an unanswered request", block: [{ type: "withdraw" }] },
  ] },
  { title: "Yes or no questions", entries: [
    { title: "If accepted", text: "Did they accept your request?", block: [{ type: "condition", condition: "accepted" }] },
    { title: "If replied", text: "Did they reply to you?", block: [{ type: "condition", condition: "replied" }] },
    { title: "If connected", text: "Are you already connected?", block: [{ type: "condition", condition: "connected" }] },
    { title: "Open to messages", text: "Can you message without connecting?", block: [{ type: "condition", condition: "open_profile" }] },
    { title: "Has email", text: "Do you have their address?", block: [{ type: "condition", condition: "has_email" }] },
    { title: "Has company", text: "Do you know their company?", block: [{ type: "condition", condition: "has_company" }] },
    { title: "Your own question", text: "Any yes or no you can check", block: [{ type: "condition", condition: "question" }] },
  ] },
  { title: "Waiting and other", entries: [
    { title: "Wait", text: "Pause for a number of days", block: [{ type: "wait" }] },
    { title: "Your own task", text: "Anything else, such as a call", block: [{ type: "task" }] },
    { title: "Move to email", text: "Finish here and add to leads", block: [{ type: "email" }] },
  ] },
];

/** Everything that can be added. Click to add at the marked place, or drag onto the canvas. */
export function StepLibrary({ graph, slot, add, onDrag }: {
  graph: SequenceGraph; slot: Slot; add: (block: StepBlock) => void; onDrag: (block: StepBlock | null) => void;
}) {
  return <div className="space-y-5">
    {groups.map((group) => <section key={group.title} aria-label={group.title}>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">{group.title}
        <span className="rounded-md border bg-card px-1.5 text-xs font-medium text-muted-foreground tabular">{group.entries.length}</span>
      </h3>
      <ul className="grid gap-2 sm:grid-cols-2">{group.entries.map((entry) => {
        const problem = insertProblem(graph, slot, entry.block);
        return <li key={entry.title}>
          <button type="button" aria-disabled={Boolean(problem)} draggable onClick={() => { if (!problem) add(entry.block); }}
            onDragStart={(event) => {
              event.dataTransfer.setData("text/plain", entry.title);
              event.dataTransfer.effectAllowed = "copy";
              onDrag(entry.block);
            }} onDragEnd={() => onDrag(null)}
            className={cn("flex h-full w-full items-center gap-2.5 rounded-xl border border-foreground/12 bg-card p-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              problem ? "cursor-default border-dashed bg-transparent" : "cursor-grab hover:border-primary hover:bg-brand-muted/40 active:cursor-grabbing")}>
            <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg border bg-card", problem ? "text-muted-foreground" : "text-brand")}>
              <NodeIcon node={entry.icon ?? entry.block[0]} className="size-4" />
            </span>
            <span className="min-w-0">
              <span className={cn("block text-sm leading-tight font-semibold", problem && "text-muted-foreground")}>{entry.title}</span>
              <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{problem ?? entry.text}</span>
            </span>
          </button>
        </li>;
      })}</ul>
    </section>)}
  </div>;
}
