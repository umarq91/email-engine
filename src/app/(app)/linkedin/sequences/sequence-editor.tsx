"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, Minus, Plus, Save, Trash2, TriangleAlert, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm-button";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  fillPlaceholder, insertBlock, insertProblem, isEngagement, isSlot, isTimed, lastSlot, nextId, conditionLabels, nodeById, nodeDraft, placeholders, removeStep, sequenceIssues, type Outcome, type SequenceGraph, type SequenceNode, type Slot,
  type StepBlock,
} from "@/lib/linkedin-flow";
import { sequenceTemplates } from "@/lib/linkedin-templates";
import { cn } from "@/lib/utils";
import type { SavedSequence } from "@/lib/linkedin-types";
import { pluralize } from "@/lib/format";
import { saveSequenceAction } from "../actions";
import { SequenceSummary } from "./sequence-explained";
import { StepLibrary } from "./step-library";
import { NodeIcon, SequenceCanvas } from "./sequence-canvas";

const hint = "text-xs leading-relaxed text-muted-foreground";
const field = "grid gap-1.5 text-sm font-medium";
const sample = { firstName: "Alex", lastName: "Morgan", company: "Example Co.", email: "alex@example.com", profileUrl: "https://www.linkedin.com/in/example", connected: false };
const variables = [
  ["First name", '{{first_name | default: "there"}}'], ["Last name", "{{last_name}}"], ["Company", '{{company | default: "your company"}}'],
];
const help: Partial<Record<string, string>> = {
  view_profile: "Open their profile on LinkedIn, then mark this done. They may see that you visited.",
  follow: "Follow them on LinkedIn, then mark this done.",
  like_post: "Like a recent, relevant post, then mark this done. Skip it if there’s nothing suitable.",
  comment_post: "Leave a genuine comment on a recent post, then mark this done.",
  endorse: "Endorse a skill you can vouch for, then mark this done.",
  withdraw: "Withdraw the pending request on LinkedIn, then mark this done. LinkedIn can make you wait up to 3 weeks before asking again.",
  task: "Anything you do yourself, such as a call or an introduction. Mark it done when finished.",
  open_profile: "Some Premium members let anyone message them. If you see Message on their profile without connecting, answer Yes. You can message them on that path.",
  question: "Ask anything you can answer by looking, for example “Do they post on LinkedIn?”. You answer Yes or No for each person.",
  email: "Stops LinkedIn outreach and adds the person to your leads, ready for an email campaign. No email is sent. People without an email address finish here.",
  wait: "The next task appears once this time has passed.",
  connected: "You check their profile and answer. If you already confirmed a connection, the Yes path is taken for you.",
  accepted: "Yes as soon as you record that they accepted. If time runs out, you confirm the No path.",
  replied: "Yes as soon as you record a reply, skipping any steps in between. If time runs out, you confirm the No path.",
  has_email: "Answered automatically from the person’s details.",
  has_company: "Answered automatically from the person’s details.",
};

const starters = [
  ["Introduce yourself", 'Hi {{first_name | default: "there"}}, thanks for connecting. What are you focused on at the moment?'],
  ["Ask a question", 'Hi {{first_name | default: "there"}}, quick question: how is your team handling this today?'],
  ["Follow up", 'Hi {{first_name | default: "there"}}, just checking whether my last message was useful.'],
  ["Say goodbye", 'Hi {{first_name | default: "there"}}, I’ll leave it here. If the timing is better later, just reply.'],
];

function MessageFields({ node, patch }: { node: SequenceNode; patch: (change: Partial<SequenceNode>) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const body = node.body ?? "";
  const invite = node.type === "invite";
  const limit = invite ? 200 : 2000;
  let preview = "";
  let error = "";
  try {
    preview = nodeDraft(node, sample).body;
  } catch (err) {
    error = err instanceof Error ? err.message : "Check this message.";
  }
  return <div className="space-y-3">
    <label className={field}>{invite ? "Invitation note (optional)" : "Message"}
      <Textarea ref={ref} className="min-h-32 font-normal" maxLength={invite ? 500 : 4000} value={body}
        placeholder={invite ? "Leave blank to send without a note" : "Write your message"} onChange={(e) => patch({ body: e.target.value })} />
    </label>
    {!invite && !body.trim() && <div>
      <p className="mb-1.5 text-sm">Start with an example</p>
      <div className="flex flex-wrap gap-1.5">{starters.map(([label, text]) => <Button key={label} type="button" size="sm" variant="secondary" onClick={() => patch({ body: text })}>{label}</Button>)}</div>
    </div>}
    <div className="flex flex-wrap gap-1.5">
      {variables.map(([label, value]) => <Button key={label} type="button" size="sm" variant="outline" onClick={() => {
        const { selectionStart: from = body.length, selectionEnd: to = body.length } = ref.current ?? {};
        patch({ body: body.slice(0, from) + value + body.slice(to) });
        requestAnimationFrame(() => {
          ref.current?.focus();
          ref.current?.setSelectionRange(from + value.length, from + value.length);
        });
      }}><Plus /> {label}</Button>)}
    </div>
    {error ? (body.trim() || invite) && <p role="alert" className="text-sm text-destructive">{error}</p>
      : preview && <div className="rounded-xl bg-muted p-3 text-sm">
        <p className="mb-1 flex justify-between text-xs text-muted-foreground"><span>Example for Alex</span><span className="tabular">{preview.length}/{limit}</span></p>
        <p className="whitespace-pre-wrap wrap-anywhere">{preview}</p>
      </div>}
  </div>;
}

function Inspector({ node, problems, patch, remove, addAfter }: {
  addAfter: (outcome: Outcome) => void;
  node: SequenceNode;
  problems: string[];
  patch: (change: Partial<SequenceNode>) => void;
  remove: (keep?: "yes" | "no") => void;
}) {
  const timed = isTimed(node);
  const note = help[(node.type === "condition" && node.condition) || node.type];
  return <div className="space-y-4">
    <div className="flex items-center gap-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-muted text-brand"><NodeIcon node={node} className="size-4" /></span>
      <h2 className="min-w-0 font-semibold wrap-anywhere">{node.label || "Step"}</h2>
    </div>
    {problems.length > 0 && <ul role="alert" className="space-y-1 rounded-xl bg-destructive/10 p-3 text-sm">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
    {note && <p className="text-sm leading-relaxed text-muted-foreground">{note}</p>}
    {node.type !== "wait" && <label className={field}>{node.condition === "question" ? "Your yes or no question" : "Step name"}
      <Input className="font-normal" maxLength={100} value={node.condition === "question" && node.label === conditionLabels.question ? "" : node.label}
        placeholder={node.condition === "question" ? "Do they post on LinkedIn?" : undefined} onChange={(e) => patch({ label: e.target.value })} />
    </label>}
    {(node.type === "invite" || node.type === "message") && <MessageFields node={node} patch={patch} />}
    {(node.type === "task" || node.type === "comment_post") && <label className={field}>{node.type === "task" ? "What needs doing?" : "Suggested comment (optional)"}
      <Textarea className="min-h-24 font-normal" maxLength={1000} value={node.body ?? ""} onChange={(e) => patch({ body: e.target.value })} />
    </label>}
    {(node.type === "wait" || timed) && <label className={field}>{timed ? "Days to respond" : "Days to wait"}
      <Input className="w-28 font-normal" type="number" min={timed ? 0 : 1} max={90} step={1} value={node.delayDays || (timed ? 0 : "")}
        onChange={(e) => patch({ delayDays: Math.trunc(Number(e.target.value)) })} />
    </label>}
    {node.type === "condition" ? <div className="grid grid-cols-2 gap-2">
      <Button variant="outline" onClick={() => addAfter("yes")}><Plus /> Add to Yes</Button>
      <Button variant="outline" onClick={() => addAfter("no")}><Plus /> Add to No</Button>
    </div> : node.type !== "email" && <Button className="w-full" onClick={() => addAfter("next")}><Plus /> Add next step</Button>}
    <div className="border-t pt-4">
      {node.type === "condition" ? <div className="space-y-2">
        <p className="text-sm font-medium">Remove condition</p>
        <p className={hint}>Choose the path to keep. The other path and its steps are deleted.</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => remove("yes")}>Keep Yes path</Button>
          <Button size="sm" variant="outline" onClick={() => remove("no")}>Keep No path</Button>
        </div>
      </div> : <Button size="sm" variant="outline" onClick={() => remove()}><Trash2 /> Remove step</Button>}
    </div>
  </div>;
}

/** Ask for each missing detail once and put it into every message that needs it. */
function Blanks({ blanks, fill }: { blanks: string[]; fill: (values: [string, string][]) => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const ready = blanks.flatMap((b): [string, string][] => values[b]?.trim() ? [[b, values[b].trim()]] : []);
  return <form className="mb-4 rounded-2xl bg-warning/10 p-5" onSubmit={(event) => { event.preventDefault(); fill(ready); }}>
    <h2 className="font-semibold">Fill in the blanks</h2>
    <p className="mt-1 text-sm">Each answer goes into every message that needs it. Write it as it should read mid-sentence.</p>
    <div className="mt-4 flex flex-wrap items-end gap-3">
      {blanks.map((blank) => {
        const label = blank.slice(5, -1);
        return <label key={blank} className={`${field} min-w-0 flex-1 basis-60`}>{label[0].toUpperCase() + label.slice(1)}
          <Input className="bg-card font-normal" maxLength={150} value={values[blank] ?? ""} onChange={(e) => setValues({ ...values, [blank]: e.target.value })} />
        </label>;
      })}
      <Button type="submit" disabled={!ready.length}>Add to messages</Button>
    </div>
  </form>;
}

export function SequenceEditor({ initial, templateId, forCampaign }: { initial?: SavedSequence; templateId?: string; forCampaign?: boolean }) {
  const router = useRouter();
  const template = sequenceTemplates.find((t) => t.id === templateId) ?? sequenceTemplates[0];
  const original = initial ?? { name: template.id === "blank" ? "" : template.name, graph: template.graph };
  const [name, setName] = useState(original.name);
  const [graph, setGraph] = useState<SequenceGraph>(original.graph);
  const [history, setHistory] = useState<SequenceGraph[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [chosenSlot, setSlot] = useState<Slot | null>(null);
  const [dragging, setDragging] = useState<StepBlock | null>(null);
  const panel = useRef<HTMLElement>(null);
  const [zoom, setZoom] = useState(1);
  const [dirty, setDirty] = useState(false);
  const [pending, start] = useTransition();
  const issues = useMemo(() => sequenceIssues(graph), [graph]);
  const invalid = useMemo(() => new Set(issues.flatMap((i) => i.nodeId && i.nodeId !== selectedId ? i.nodeId : [])), [issues, selectedId]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const setup = forCampaign ? "/linkedin?newSequence=" + (initial?.id ?? "back") : "/linkedin/sequences";
  const blank = template.id === "blank";
  const query = [!blank && "from=templates", forCampaign && "campaign=1"].filter(Boolean).join("&");
  const back = initial ? setup : "/linkedin/sequences/new" + (query && "?" + query);
  const backLabel = !initial ? (blank ? "New sequence" : "Templates") : forCampaign ? "Campaign setup" : "Sequences";
  const reset = () => { setDirty(false); setHistory([]); setSelectedId(""); setSlot(null); setGraph(original.graph); setName(original.name); };

  const blanks = [...new Set(graph.nodes.flatMap((n) => placeholders(n.body)))];
  const selected = nodeById(graph, selectedId);
  const change = (next: SequenceGraph) => {
    setHistory((past) => [...past.slice(-49), graph]);
    setGraph(next);
    setDirty(true);
  };
  // Typing is not added to the undo history; only structural changes are.
  const patch = (id: string, value: Partial<SequenceNode>) => {
    setGraph({ ...graph, nodes: graph.nodes.map((n) => n.id === id ? { ...n, ...value } : n) });
    setDirty(true);
  };
  const slot = chosenSlot && isSlot(graph, chosenSlot) ? chosenSlot : lastSlot(graph);
  const empty = graph.nodes.length === 1;
  const showPanel = () => {
    if (window.matchMedia("(min-width: 64rem)").matches) return;
    requestAnimationFrame(() => panel.current?.scrollIntoView({ block: "start" }));
  };
  const openLibrary = (next: Slot) => { setSlot(next); setSelectedId(""); showPanel(); };
  const add = (block: StepBlock, at = slot) => {
    const next = insertBlock(graph, at, block);
    const first = nodeById(next.graph, next.ids[0])!;
    const last = nodeById(next.graph, next.ids[next.ids.length - 1])!;
    const { then } = block[block.length - 1];
    change(next.graph);
    setSlot(last.type === "email" ? null : { from: last.id, outcome: then ?? (last.type === "condition" ? (nodeById(next.graph, nextId(next.graph, last.id, "yes"))?.type === "end" ? "yes" : "no") : "next") });
    // Steps with something to write open straight away. Simple ones keep the library open for the next step.
    const simple = isEngagement(first.type) && first.type !== "task" && first.type !== "comment_post";
    setSelectedId(simple || first.type === "email" ? "" : first.id);
    setDragging(null);
  };
  const save = () => start(async () => {
    const result = await saveSequenceAction({ id: initial?.id, name, graph });
    if (!result.ok) { toast.error(result.error); return; }
    toast.success(result.message);
    if (initial) setDirty(false);
    else reset();
    router.push(forCampaign ? "/linkedin?newSequence=" + result.id : "/linkedin/sequences");
  });

  return <>
    {dirty && <div className="mb-3"><ConfirmButton size="sm" action={async () => {}} title="Leave without saving?" description="Your changes to this sequence will be lost." confirmLabel="Leave" destructive
      onDone={() => { reset(); router.push(back); }}>
      <ChevronLeft /> {backLabel}
    </ConfirmButton></div>}
    <PageHeader back={dirty ? undefined : { href: back, label: backLabel }} title={initial ? "Edit sequence" : "Create sequence"}
      description="You do each step on LinkedIn and record the result here."
      actions={<Button disabled={pending || !name.trim() || issues.length > 0} onClick={save}><Save /> {pending ? "Saving…" : "Save sequence"}</Button>} />
    {blanks.length > 0 && <Blanks blanks={blanks} fill={(values) => change(values.reduce((g, [text, value]) => fillPlaceholder(g, text, value), graph))} />}
    {!empty && <SequenceSummary graph={graph} lead={!initial && graph.nodes.length === template.graph.nodes.length ? template.summary : undefined} />}
    <div className="my-4 flex flex-wrap items-end gap-3">
      <label className={`${field} w-full sm:w-80`}>Sequence name
        <Input className="bg-card font-normal" maxLength={120} placeholder="Agency founders" value={name} onChange={(e) => { setName(e.target.value); setDirty(true); }} />
      </label>
      {issues.length > 0 && !empty && <Button variant="outline" className="text-destructive" onClick={() => setSelectedId(issues.find((i) => i.nodeId && i.nodeId !== selectedId)?.nodeId ?? issues[0].nodeId ?? "")}>
        <TriangleAlert /> {pluralize(issues.length, "thing")} to fix
      </Button>}
      <div className="flex items-center gap-1 sm:ml-auto">
        <Button size="sm" variant="ghost" disabled={!history.length} onClick={() => {
          setGraph(history[history.length - 1]);
          setHistory(history.slice(0, -1));
        }}><Undo2 /> Undo</Button>
        <Button size="sm" variant="ghost" aria-label="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom(Math.max(0.5, zoom - 0.1))}><Minus /></Button>
        <button type="button" className="w-12 text-center text-xs tabular" aria-label="Reset zoom" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
        <Button size="sm" variant="ghost" aria-label="Zoom in" disabled={zoom >= 1.3} onClick={() => setZoom(Math.min(1.3, zoom + 0.1))}><Plus /></Button>
      </div>
    </div>
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem] xl:grid-cols-[minmax(0,1fr)_27rem]">
      <SequenceCanvas className={cn("lg:h-[72dvh] lg:min-h-96", empty ? "h-56" : "h-[60dvh] min-h-96")} graph={graph} zoom={zoom} selectedId={selectedId} invalid={invalid}
        onSelect={(id) => { setSelectedId(id); showPanel(); }} activeSlot={selectedId ? undefined : slot} onSlot={openLibrary}
        canDrop={dragging ? (at) => !insertProblem(graph, at, dragging) : undefined} onDrop={(at) => dragging && add(dragging, at)} />
      <aside ref={panel} aria-label={selected ? "Step settings" : "Add a step"} className="scroll-mt-4 rounded-2xl border border-foreground/15 bg-card p-5 lg:max-h-[72dvh] lg:overflow-y-auto">
        {selected && selected.type !== "end" ? <>
          <Button size="sm" variant="ghost" className="mb-3 -ml-2" onClick={() => setSelectedId("")}><ChevronLeft /> All steps</Button>
          <Inspector key={selected.id} node={selected} problems={issues.filter((i) => i.nodeId === selected.id).map((i) => i.message)}
            patch={(value) => patch(selected.id, value)} addAfter={(outcome) => openLibrary({ from: selected.id, outcome })}
            remove={(keep) => { change(removeStep(graph, selected.id, keep)); setSelectedId(""); }} />
        </> : <>
          <h2 className="text-lg font-semibold">{empty ? "Add your first step" : "Add a step"}</h2>
          <p className="mt-1 mb-4 text-sm text-muted-foreground">Click to add it at the green marker, or drag it onto the canvas.</p>
          <StepLibrary graph={graph} slot={slot} add={(block) => add(block)} onDrag={setDragging} />
        </>}
      </aside>
    </div>
  </>;
}
