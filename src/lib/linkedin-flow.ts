import { LinkedInError, renderDraft, type Draft, type Event, type Prospect, type Sequence, type Step } from "./linkedin";
import { parseTemplate, personalize } from "./template";

/**
 * Branching LinkedIn sequences: format, validation, editing and runtime.
 *
 * A sequence is a tree. Actions and waits have one next step, conditions have a Yes and a No path,
 * and every path finishes on an "end" or "email" step. Nothing here talks to LinkedIn: the operator
 * performs each action and records the outcome, and `transition` decides what comes next.
 */

export const nodeTypes = [
  "invite", "message", "view_profile", "follow", "like_post", "comment_post", "endorse", "withdraw", "task",
  "email", "wait", "condition", "end",
] as const;
export const conditions = ["connected", "accepted", "replied", "has_email", "has_company", "open_profile", "question"] as const;
export type SequenceNodeType = (typeof nodeTypes)[number];
export type SequenceCondition = (typeof conditions)[number];
export type SequenceNode = {
  id: string;
  type: SequenceNodeType;
  label: string;
  body?: string;
  /** Length of a wait, or how long an accepted/replied check gives the person to respond. */
  delayDays?: number;
  condition?: SequenceCondition;
};
export type Outcome = "yes" | "no" | "next";
export type SequenceEdge = { from: string; to: string; outcome?: Outcome };
export type SequenceGraph = { version: 1; startNodeId: string; nodes: SequenceNode[]; edges: SequenceEdge[] };

export const MAX_NODES = 100;
const DAY = 86_400_000;

export const nodeLabels: Record<Exclude<SequenceNodeType, "condition">, string> = {
  invite: "Connection request",
  message: "Send message",
  view_profile: "View profile",
  follow: "Follow profile",
  like_post: "Like post",
  comment_post: "Comment on a post",
  endorse: "Endorse a skill",
  withdraw: "Withdraw request",
  task: "Your own task",
  email: "Move to email",
  wait: "Wait",
  end: "End",
};
export const conditionLabels: Record<SequenceCondition, string> = {
  connected: "Already connected?",
  accepted: "Accepted the request?",
  replied: "Replied?",
  has_email: "Has an email address?",
  has_company: "Has a company?",
  open_profile: "Open profile?",
  question: "Your own question?",
};
/** These wait for the person to do something, so they carry a time window. */
export const isTimed = (node: Pick<SequenceNode, "type" | "condition">) =>
  node.type === "condition" && (node.condition === "accepted" || node.condition === "replied");
/** Things done on LinkedIn that are marked done or skipped, rather than sent. */
export const engagementTypes = ["view_profile", "follow", "like_post", "comment_post", "endorse", "withdraw", "task"] as const;
export const isEngagement = (type: string) => (engagementTypes as readonly string[]).includes(type);
export const isTerminal = (node: Pick<SequenceNode, "type">) => node.type === "end" || node.type === "email";

// ---------------------------------------------------------------------------------------------
// Lookup and validation

export function nodeById(graph: SequenceGraph, id: string | null | undefined): SequenceNode | undefined {
  return graph.nodes.find((node) => node.id === id);
}

export function nextId(graph: SequenceGraph, from: string, outcome: Outcome = "next"): string | undefined {
  return graph.edges.find((edge) => edge.from === from && (edge.outcome ?? "next") === outcome)?.to;
}

/** `hint` marks a step that is in the wrong place, with a short reason for the step library. */
export type SequenceIssue = { nodeId?: string; message: string; hint?: string };

/** Problems with how steps are joined. The editor cannot produce these; a hand-made request can. */
function structureIssue(graph: SequenceGraph): SequenceIssue | null {
  if (graph.version !== 1 || graph.nodes.length < 1 || graph.nodes.length > MAX_NODES) {
    return { message: `A sequence can have up to ${MAX_NODES} steps.` };
  }
  const nodes = new Map<string, SequenceNode>();
  for (const node of graph.nodes) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(node.id) || nodes.has(node.id)) return { message: "Every sequence step needs a unique ID." };
    nodes.set(node.id, node);
  }
  if (!nodes.has(graph.startNodeId)) return { message: "Choose a starting step." };
  const incoming = new Set([graph.startNodeId]);
  const outgoing = new Map<string, Outcome[]>();
  for (const edge of graph.edges) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) return { message: "Every connection must join two sequence steps." };
    if (incoming.has(edge.to)) return { nodeId: edge.to, message: "Each step can only be reached from one place. Sequences cannot loop or merge." };
    incoming.add(edge.to);
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.outcome ?? "next"]);
  }
  for (const node of graph.nodes) {
    const found = (outgoing.get(node.id) ?? []).sort().join();
    if (isTerminal(node) && found) return { nodeId: node.id, message: "This step finishes the path and cannot connect to another step." };
    if (node.type === "condition" && found !== "no,yes") return { nodeId: node.id, message: "Each condition needs one Yes path and one No path." };
    if (!isTerminal(node) && node.type !== "condition" && found !== "next") return { nodeId: node.id, message: "Connect each step to exactly one next step." };
  }
  // One incoming edge per node still permits a detached cycle, so check everything is reachable.
  let reached = 0;
  const queue = [graph.startNodeId];
  while (queue.length) {
    const id = queue.pop()!;
    reached++;
    for (const edge of graph.edges) if (edge.from === id) queue.push(edge.to);
  }
  return reached === graph.nodes.length ? null : { message: "Connect every step to the starting path." };
}

/** What is certain on the path to a step. */
type PathState = { connected: boolean; open: boolean; invited: boolean; contacted: boolean; waited: number; withdrawn: number | null };

export function sequenceIssues(graph: SequenceGraph): SequenceIssue[] {
  const broken = structureIssue(graph);
  if (broken) return [broken];
  const issues: SequenceIssue[] = [];
  const visit = (id: string, state: PathState): void => {
    const node = nodeById(graph, id)!;
    const add = (message: string, hint?: string) => issues.push({ nodeId: id, message, hint });
    const follow = (outcome: Outcome, next: PathState) => visit(nextId(graph, id, outcome)!, next);
    const days = node.delayDays ?? 0;
    if (!node.label.trim() || node.label.length > 100) add("Use a step name of 1–100 characters.");

    if (node.type === "task" && !node.body?.trim()) add("Describe what needs doing.");
    if (node.type === "condition" && node.condition === "question" && node.label === conditionLabels.question) add("Write your yes or no question.");
    if (node.type === "invite" || node.type === "message") {
      const body = node.body ?? "";
      const invite = node.type === "invite";
      if (!invite && !body.trim()) add("Write the message for this step.");
      if (body.length > (invite ? 500 : 4000)) add(`Shorten this template to ${invite ? 500 : 4000} characters.`);
      const error = parseTemplate(body).errors[0];
      if (error) add(error.message);
      for (const text of placeholders(body)) add(`Replace ${text} with your own words.`);
    }
    const misplaced = placementIssue(node, state);
    if (misplaced) add(...misplaced);

    if (node.type === "wait") {
      if (!Number.isInteger(days) || days < 1 || days > 90) add("Wait between 1 and 90 days.");
      return follow("next", { ...state, waited: state.waited + (days || 0),
        withdrawn: state.withdrawn === null ? null : state.withdrawn + (days || 0) });
    }
    if (node.type === "condition") {
      const kind = node.condition;
      if (!kind || !conditions.includes(kind)) add("Choose what this condition checks.");
      if (isTimed(node)) {
        if (!Number.isInteger(days) || days < 0 || days > 90) add("Give people between 0 and 90 days.");
        else if (state.waited + days < 1) add("Give people at least 1 day to respond before checking.");
      }
      if (kind === "accepted" && !state.invited) add("Send a connection request earlier on this path first.", "Needs a connection request first");
      if ((kind === "accepted" || kind === "connected") && state.connected) add("People here are already connected, so this check always answers Yes.", "They’re already connected here");
      if (kind === "replied" && !state.contacted) add("Send a request or message earlier on this path before checking for a reply.", "Needs a request or message first");
      const links = kind === "accepted" || kind === "connected";
      const waited = isTimed(node) ? state.waited + days : state.waited;
      follow("yes", { ...state, waited, connected: state.connected || links, open: state.open || kind === "open_profile", contacted: kind === "replied" ? false : state.contacted });
      return follow("no", { ...state, waited });
    }
    if (isTerminal(node)) return;
    if (node.type === "invite") return follow("next", { ...state, invited: true, contacted: true, waited: 0, withdrawn: null });
    if (node.type === "withdraw") return follow("next", { ...state, invited: false, contacted: false, withdrawn: 0 });
    if (node.type === "message") return follow("next", { ...state, contacted: true, waited: 0 });
    return follow("next", state);
  };
  visit(graph.startNodeId, { connected: false, open: false, invited: false, contacted: false, waited: 0, withdrawn: null });
  if (graph.nodes.every((node) => node.type === "wait" || node.type === "condition" || node.type === "end")) {
    issues.push({ message: "Add at least one action." });
  }
  return issues;
}

function placementIssue(node: SequenceNode, state: PathState): [message: string, hint: string] | null {
  if (node.type === "message" && !state.connected && !state.open) {
    return ["LinkedIn only lets you message connections. Move this to the Yes path of “Accepted the request?” or “Already connected?”, or of “Open profile?”.", "Only after they’re connected"];
  }
  if (node.type === "message" && state.contacted && state.waited < 1) {
    return ["Add a wait or a reply check so this doesn’t arrive straight after the previous message.", "Add a wait or reply check first"];
  }
  if (node.type === "endorse" && !state.connected) return ["You can only endorse connections. Move this to a path where they’re connected.", "Only after they’re connected"];
  if (node.type === "withdraw" && (state.connected || !state.invited)) {
    return ["There’s no pending request to withdraw here. Use this after someone hasn’t accepted.", "Needs a pending request"];
  }
  if (node.type !== "invite") return null;
  if (state.connected) return ["People here are already connected. Remove this request.", "They’re already connected here"];
  if (state.invited) return ["This path already sends a connection request. LinkedIn doesn’t allow a second one while it’s pending.", "A request is already pending"];
  if (state.withdrawn !== null && state.withdrawn < 21) {
    return ["After withdrawing a request, LinkedIn can make you wait up to 3 weeks. Add at least 21 days of waiting first.", "Wait 21 days after withdrawing"];
  }
  return null;
}

export function validateSequenceGraph(graph: SequenceGraph): SequenceGraph {
  const [issue] = sequenceIssues(graph);
  if (!issue) return graph;
  const label = nodeById(graph, issue.nodeId)?.label;
  throw new LinkedInError(label ? `${label}: ${issue.message}` : issue.message);
}

// ---------------------------------------------------------------------------------------------
// Runtime

export type Facts = {
  connected: boolean;
  /** They replied since the last request or message, sent or skipped. */
  replied: boolean;
  messaged: boolean;
  email: boolean;
  company: boolean;
};
export type Position = { step: Step; dueAt: Date; activeNodeId: string | null };

export function factsFor(p: { connected: boolean; email: string; company: string; history: { event: Event; step: Step }[] }): Facts {
  const last = (test: (item: { event: Event; step: Step }) => boolean) => p.history.map(test).lastIndexOf(true);
  return {
    connected: p.connected,
    replied: last((h) => h.event === "replied") >
      last((h) => h.event === "sent" || (h.event === "skipped" && (h.step === "message" || h.step === "follow_up"))),
    messaged: p.history.some((h) => h.event === "sent" && (h.step === "message" || h.step === "follow_up")),
    email: Boolean(p.email.trim()),
    company: Boolean(p.company.trim()),
  };
}

/** Open profiles accept messages from anyone, so confirming one allows a message without a connection. */
export function confirmedOpenProfile(graph: SequenceGraph | null, history: { event: Event; nodeId?: string }[]): boolean {
  return Boolean(graph) && history.some((h) => h.event === "yes" && nodeById(graph!, h.nodeId)?.condition === "open_profile");
}

/** The answer when it is already known. Undefined means the operator has to look on LinkedIn. */
function known(condition: SequenceCondition | undefined, facts: Facts): "yes" | "no" | undefined {
  if (condition === "has_email") return facts.email ? "yes" : "no";
  if (condition === "has_company") return facts.company ? "yes" : "no";
  if (condition === "replied") return facts.replied ? "yes" : undefined;
  if (condition === "question" || condition === "open_profile") return undefined;
  return facts.connected ? "yes" : undefined;
}

/**
 * Find the next task starting from a node. Waits only push the due date out, so no background
 * process is needed to move people along, and conditions with a known answer are passed through.
 */
export function settle(graph: SequenceGraph, startId: string, facts: Facts, now: Date): Position {
  let id: string | undefined = startId;
  let due = now.getTime();
  while (id) {
    const node = nodeById(graph, id);
    if (!node) break;
    const land = (step: Step, days = 0): Position => ({ step, dueAt: new Date(due + days * DAY), activeNodeId: node.id });
    if (node.type === "end" || (node.type === "email" && !facts.email)) {
      return { step: facts.replied ? "replied" : "done", dueAt: now, activeNodeId: node.id };
    }
    if (node.type === "wait") due += (node.delayDays ?? 0) * DAY;
    else if (node.type === "condition") {
      const answer = known(node.condition, facts);
      if (!answer) return land(node.condition === "accepted" ? "waiting" : "check", node.delayDays);
      id = nextId(graph, id, answer);
      continue;
    } else if (node.type === "message") return land(facts.messaged ? "follow_up" : "message");
    else if (!facts.connected || (node.type !== "invite" && node.type !== "withdraw")) return land(node.type);
    id = nextId(graph, id);
  }
  throw new LinkedInError("This sequence has a missing step.");
}

/** Follow the path ahead to the next reply check, so a reply takes its Yes path straight away. */
function replyTarget(graph: SequenceGraph, from: string, facts: Facts): string | undefined {
  let id: string | undefined = from;
  while (id) {
    const node = nodeById(graph, id);
    if (!node) return undefined;
    if (node.type === "condition") {
      if (node.condition === "replied") return nextId(graph, id, "yes");
      const answer = known(node.condition, facts);
      if (!answer) return undefined;
      id = nextId(graph, id, answer);
    } else id = nextId(graph, id);
  }
  return undefined;
}

/**
 * Work out where a recorded outcome leads. `facts` describe the person before the event. `at` is when
 * it happened, which can be earlier than `now`; the next due date counts from there.
 */
export function transition(
  graph: SequenceGraph, current: Position, event: Event, facts: Facts, now: Date, at = now,
): Position {
  if (current.step === "replied" || current.step === "stopped") throw new LinkedInError("This sequence has ended.");
  if (event === "replied") {
    const target = current.step !== "done" && current.activeNodeId
      ? replyTarget(graph, current.activeNodeId, facts) : undefined;
    return target ? settle(graph, target, { ...facts, replied: true }, at) : { step: "replied", dueAt: at, activeNodeId: null };
  }
  if (current.step === "done") throw new LinkedInError("This sequence is complete.");
  if (event === "stop") return { ...current, step: "stopped", dueAt: now };

  const node = nodeById(graph, current.activeNodeId);
  if (!node) throw new LinkedInError("This sequence has a missing step.");
  const notDue = current.dueAt > now;
  const go = (outcome: Outcome, next = facts) => {
    const id = nextId(graph, node.id, outcome);
    if (!id) throw new LinkedInError("This sequence has a missing step.");
    return settle(graph, id, next, at);
  };
  if (event === "snooze") {
    if (notDue) throw new LinkedInError("This task is not due yet.");
    return { ...current, dueAt: new Date(now.getTime() + DAY) };
  }
  if (event === "accepted" && !facts.connected) {
    const next = { ...facts, connected: true };
    if (node.type === "invite" || node.type === "withdraw") return go("next", next);
    if (node.condition === "accepted" || node.condition === "connected") return go("yes", next);
    return current; // A late acceptance: keep the task, later checks will answer Yes.
  }
  if (event === "not_accepted" && (node.condition === "accepted" || node.condition === "connected")) {
    if (notDue) throw new LinkedInError("This check is not due yet. Give them time to accept.");
    return go("no");
  }
  if (event === "no_reply" && node.condition === "replied") {
    if (notDue) throw new LinkedInError("This check is not due yet. Give them time to reply.");
    return go("no");
  }
  if ((event === "yes" || event === "no") && (node.condition === "question" || node.condition === "open_profile")) return go(event);
  if (event === "sent" && node.type === "invite") return go("next", { ...facts, replied: false });
  if (event === "sent" && node.type === "message") return go("next", { ...facts, replied: false, messaged: true });
  if ((event === "completed" || event === "skipped") && isEngagement(node.type)) return go("next");
  if (event === "skipped" && node.type === "message") return go("next", { ...facts, replied: false });
  throw new LinkedInError("This action is unavailable for the current step.");
}

export function nodeDraft(node: SequenceNode, p: Prospect): Draft {
  if (node.type !== "invite" && node.type !== "message") return { subject: "", body: "" };
  return renderDraft(node.type === "invite" ? "invite" : "message", { subject: "", body: node.body ?? "" }, p);
}

/** Notes on a task or suggested comment. Guidance only, so a missing detail is not an error. */
export function nodeNote(node: SequenceNode, p: Prospect): string {
  return isEngagement(node.type) ? personalize({ subject: "", body: node.body ?? "" }, p).body.trim() : "";
}

/** Plain-language description of what an outcome leads to, for the review panel. */
export function describeNext(graph: SequenceGraph, from: string, outcome: Outcome = "next"): string {
  let id = nextId(graph, from, outcome);
  let days = 0;
  for (let node = nodeById(graph, id); node; node = nodeById(graph, id)) {
    if (node.type !== "wait") {
      const after = days ? ` after ${days} day${days === 1 ? "" : "s"}` : "";
      return node.type === "end" ? "Finish the sequence" : node.label + after;
    }
    days += node.delayDays ?? 0;
    id = nextId(graph, node.id);
  }
  return "Finish the sequence";
}

// ---------------------------------------------------------------------------------------------
// Building and editing

export type Branch = (Partial<SequenceNode> & { type: SequenceNodeType; yes?: Branch; no?: Branch })[];

export function buildSequence(steps: Branch): SequenceGraph {
  const nodes: SequenceNode[] = [];
  const edges: SequenceEdge[] = [];
  const add = (branch: Branch): string => {
    let first = "";
    let previous = "";
    const link = (id: string) => {
      if (previous) edges.push({ from: previous, to: id });
      first ||= id;
      previous = id;
    };
    for (const { yes, no, ...step } of branch) {
      const id = `s${nodes.length + 1}`;
      nodes.push({ label: step.type === "condition" ? conditionLabels[step.condition!] : nodeLabels[step.type], ...step, id });
      link(id);
      if (step.type === "condition") {
        edges.push({ from: id, to: add(yes ?? []), outcome: "yes" }, { from: id, to: add(no ?? []), outcome: "no" });
        return first;
      }
      if (isTerminal(step)) return first;
    }
    const id = `s${nodes.length + 1}`;
    nodes.push({ id, type: "end", label: nodeLabels.end });
    link(id);
    return first;
  };
  return { startNodeId: add(steps), version: 1, nodes, edges };
}

const newId = () => "n" + Math.random().toString(36).slice(2, 12);

/** A slot on the canvas: after a step's outcome, or before the first step when `from` is null. */
export type Slot = { from: string | null; outcome: Outcome };
export type NewStep = Pick<SequenceNode, "type" | "condition">;

function targetOf(graph: SequenceGraph, slot: Slot) {
  return slot.from === null ? graph.startNodeId : nextId(graph, slot.from, slot.outcome)!;
}

function relink(graph: SequenceGraph, from: string, to: string): SequenceGraph {
  return {
    ...graph,
    startNodeId: graph.startNodeId === from ? to : graph.startNodeId,
    edges: graph.edges.map((edge) => edge.to === from ? { ...edge, to } : edge),
  };
}

function edge(from: string, to: string, outcome: Outcome): SequenceEdge {
  return outcome === "next" ? { from, to } : { from, to, outcome };
}

/** Moving to email finishes a path, so it only fits where nothing follows. */
export function canInsert(graph: SequenceGraph, slot: Slot, step: NewStep): boolean {
  if (graph.nodes.length + (step.type === "condition" ? 2 : 1) > MAX_NODES) return false;
  return step.type !== "email" || nodeById(graph, targetOf(graph, slot))?.type === "end";
}

/** Steps after a new condition go where they still make sense: follow-ups belong on the No path of a reply check. */
function insertStepOn(graph: SequenceGraph, slot: Slot, step: NewStep, keep: "yes" | "no"): { graph: SequenceGraph; id: string } {
  const id = newId();
  const target = targetOf(graph, slot);
  const node: SequenceNode = {
    id, type: step.type, ...(step.condition ? { condition: step.condition } : {}),
    label: step.type === "condition" ? conditionLabels[step.condition!] : nodeLabels[step.type],
    ...(step.type === "invite" || step.type === "message" || step.type === "task" || step.type === "comment_post" ? { body: "" } : {}),
    ...(step.type === "wait" ? { delayDays: 2 } : isTimed(step) ? { delayDays: step.condition === "accepted" ? 7 : 4 } : {}),
  };
  const next = relink(graph, target, id);
  if (step.type === "email") return { id, graph: { ...next, nodes: next.nodes.map((n) => n.id === target ? node : n) } };
  if (step.type !== "condition") {
    return { id, graph: { ...next, nodes: [...next.nodes, node], edges: [...next.edges, edge(id, target, "next")] } };
  }
  const end: SequenceNode = { id: newId(), type: "end", label: nodeLabels.end };
  return { id, graph: {
    ...next, nodes: [...next.nodes, node, end],
    edges: [...next.edges, edge(id, target, keep), edge(id, end.id, keep === "yes" ? "no" : "yes")],
  } };
}

const misplacedCount = (graph: SequenceGraph) => sequenceIssues(graph).filter((issue) => issue.hint).length;

export function insertStep(graph: SequenceGraph, slot: Slot, step: NewStep): { graph: SequenceGraph; id: string } {
  if (step.type !== "condition") return insertStepOn(graph, slot, step, "yes");
  const [first, second] = (step.condition === "replied" ? ["no", "yes"] as const : ["yes", "no"] as const)
    .map((keep) => insertStepOn(graph, slot, step, keep));
  return misplacedCount(second.graph) < misplacedCount(first.graph) ? second : first;
}

/** One library entry: a single step, or a few that belong together. `then` picks the path to continue on. */
export type StepBlock = (NewStep & { then?: Outcome })[];

export function insertBlock(graph: SequenceGraph, slot: Slot, block: StepBlock): { graph: SequenceGraph; ids: string[] } {
  const ids: string[] = [];
  let at = slot;
  for (const { then, ...step } of block) {
    const next = insertStep(graph, at, step);
    graph = next.graph;
    ids.push(next.id);
    at = { from: next.id, outcome: then ?? (step.type === "condition" ? "yes" : "next") };
  }
  return { graph, ids };
}

/** Why an entry does not fit in a slot, or null when it does. */
export function insertProblem(graph: SequenceGraph, slot: Slot, block: StepBlock): string | null {
  if (graph.nodes.length + block.length * 2 > MAX_NODES) return "This sequence is full";
  if (!block.every((step) => canInsert(graph, slot, step))) return "Only fits at the end of a path";
  const before = new Set(sequenceIssues(graph).filter((i) => i.hint).map((i) => i.nodeId + i.message));
  const added = insertBlock(graph, slot, block);
  const found = sequenceIssues(added.graph).filter((i) => i.hint && !before.has(i.nodeId + i.message));
  if (!found.length) return null;
  return found.find((i) => added.ids.includes(i.nodeId!))?.hint ?? "Doesn’t fit with the steps after it";
}

export function isSlot(graph: SequenceGraph, slot: Slot): boolean {
  return slot.from === null || Boolean(nodeById(graph, slot.from) && nextId(graph, slot.from, slot.outcome));
}

/** Where someone building top to bottom would add next: the end of the main path. */
export function lastSlot(graph: SequenceGraph, from: Slot = { from: null, outcome: "next" }): Slot {
  let slot = from;
  for (;;) {
    const node = nodeById(graph, targetOf(graph, slot));
    if (!node || isTerminal(node)) return slot;
    slot = { from: node.id, outcome: node.type !== "condition" ? "next" : node.condition === "replied" ? "no" : "yes" };
  }
}

/** Remove a step and close the gap. For a condition, `keep` picks which path survives. */
export function removeStep(graph: SequenceGraph, id: string, keep: "yes" | "no" = "yes"): SequenceGraph {
  const node = nodeById(graph, id);
  if (!node || node.type === "end") return graph;
  if (node.type === "email") {
    return { ...graph, nodes: graph.nodes.map((n) => n.id === id ? { id, type: "end", label: nodeLabels.end } : n) };
  }
  const drop = new Set([id]);
  if (node.type === "condition") {
    const queue = [nextId(graph, id, keep === "yes" ? "no" : "yes")!];
    while (queue.length) {
      const next = queue.pop()!;
      drop.add(next);
      for (const e of graph.edges) if (e.from === next) queue.push(e.to);
    }
  }
  const next = relink(graph, id, nextId(graph, id, node.type === "condition" ? keep : "next")!);
  return {
    ...next, nodes: next.nodes.filter((n) => !drop.has(n.id)), edges: next.edges.filter((e) => !drop.has(e.from)),
  };
}

// ---------------------------------------------------------------------------------------------
// Conversions and starting points

export function sequenceGraphFromLegacy(sequence: Sequence): SequenceGraph {
  const followUp: Branch = sequence.followUp.trim() ? [{
    type: "condition", condition: "replied", delayDays: sequence.followUpDays,
    no: [{ type: "message", label: "Send follow-up", body: sequence.followUp }],
  }] : [];
  return buildSequence([
    { type: "invite", body: sequence.invite },
    { type: "condition", condition: "accepted", delayDays: sequence.checkDays,
      yes: [{ type: "message", label: "Send first message", body: sequence.message }, ...followUp] },
  ]);
}

/** Flat summary stored beside the graph for screens and rules that predate branching. */
export function sequenceForCampaign(graph: SequenceGraph): Sequence {
  const messages = graph.nodes.filter((node) => node.type === "message");
  const window = (condition: SequenceCondition) => graph.nodes.find((node) => node.condition === condition)?.delayDays;
  return {
    invite: graph.nodes.find((node) => node.type === "invite")?.body ?? "",
    message: messages[0]?.body ?? "", followUp: messages[1]?.body ?? "",
    inmailSubject: "", inmailBody: "", checkDays: window("accepted") || 3, followUpDays: window("replied") || 4,
  };
}

// ---------------------------------------------------------------------------------------------
// Plain-English explanation

/** Text a template leaves for the operator to fill in, such as "[add the event name]". */
export const placeholders = (body = ""): string[] => [...new Set(body.match(/\[add [^\]\n]+\]/gi) ?? [])];

/** Fill in a blank once, wherever it appears in the sequence. */
export function fillPlaceholder(graph: SequenceGraph, text: string, value: string): SequenceGraph {
  return { ...graph, nodes: graph.nodes.map((n) => n.body?.includes(text) ? { ...n, body: n.body.replaceAll(text, () => value) } : n) };
}

/** What happens on a reply: either a path of its own, or the end of outreach. */
export function replySummary(graph: SequenceGraph): string {
  const planned = graph.nodes.some((n) => n.condition === "replied" && nodeById(graph, nextId(graph, n.id, "yes"))?.type !== "end");
  return planned ? "A reply moves them to your reply path." : "Outreach stops as soon as they reply.";
}

export type Explained = { text: string; branches?: { when: string; steps: Explained[] }[] };

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const questions: Record<SequenceCondition, { ask: (days: number, label: string) => string; yes: string; no: string }> = {
  accepted: { ask: (d) => d ? `Give them up to ${plural(d, "day")} to accept.` : "Check whether they’ve accepted.", yes: "If they accept", no: "If they don’t" },
  replied: { ask: (d) => d ? `Give them up to ${plural(d, "day")} to reply.` : "Check whether they’ve replied.", yes: "If they reply", no: "If they don’t" },
  connected: { ask: () => "Check whether you’re already connected.", yes: "If you are", no: "If you’re not" },
  has_email: { ask: () => "See whether you have their email address.", yes: "If you do", no: "If you don’t" },
  open_profile: { ask: () => "Check whether they have an open profile, which anyone can message.", yes: "If they do", no: "If they don’t" },
  question: { ask: (_, label) => `Answer: “${label}”`, yes: "If yes", no: "If no" },
  has_company: { ask: () => "See whether you know their company.", yes: "If you do", no: "If you don’t" },
};

/** Describe a sequence in everyday words. Built from the steps themselves, so it cannot go out of date. */
export function explainSequence(graph: SequenceGraph): Explained[] {
  const path = (start: string | undefined): Explained[] => {
    const steps: Explained[] = [];
    let id = start;
    for (let node = nodeById(graph, id); node; node = nodeById(graph, id)) {
      if (node.type === "condition") {
        const q = questions[node.condition ?? "connected"];
        const branch = (outcome: "yes" | "no") => {
          const found = path(nextId(graph, node.id, outcome));
          const stop = outcome === "yes" && node.condition === "replied" ? "You take over the conversation." : "Stop there.";
          return { when: q[outcome], steps: found.length ? found : [{ text: stop }] };
        };
        steps.push({ text: q.ask(node.delayDays ?? 0, node.label), branches: [branch("yes"), branch("no")] });
        return steps;
      }
      if (node.type === "end") return steps;
      steps.push({ text: {
        invite: node.body?.trim() ? "Send a connection request with a note." : "Send a connection request without a note.",
        message: node.label.trim() && node.label !== nodeLabels.message ? `Send a message: “${node.label.trim()}”.` : "Send a message.",
        view_profile: "View their profile.",
        follow: "Follow them.",
        like_post: "Like one of their recent posts.",
        comment_post: "Comment on one of their posts.",
        endorse: "Endorse one of their skills.",
        withdraw: "Withdraw your connection request.",
        task: node.label !== nodeLabels.task ? `Do your task: “${node.label.trim()}”.` : "Do your own task.",
        email: "Move them to your email leads. Nothing is sent yet.",
        wait: `Wait ${plural(node.delayDays ?? 0, "day")}.`,
      }[node.type] });
      id = nextId(graph, node.id);
    }
    return steps;
  };
  return path(graph.startNodeId);
}

/** The most messages one person can get, and the longest the sequence can take. */
export function sequenceReach(graph: SequenceGraph): { messages: number; days: number } {
  const walk = (id: string | undefined): { messages: number; days: number } => {
    const node = nodeById(graph, id);
    if (!node) return { messages: 0, days: 0 };
    const ahead = (["next", "yes", "no"] as Outcome[]).map((outcome) => nextId(graph, node.id, outcome)).filter(Boolean).map(walk);
    return {
      messages: Math.max(0, ...ahead.map((a) => a.messages)) + (node.type === "message" ? 1 : 0),
      days: Math.max(0, ...ahead.map((a) => a.days)) + (node.delayDays ?? 0),
    };
  };
  return walk(graph.startNodeId);
}

export function reachSummary(graph: SequenceGraph): string {
  const { messages, days } = sequenceReach(graph);
  return `${messages ? `Up to ${plural(messages, "message")}` : "No messages"}${days ? ` · takes up to ${plural(days, "day")}` : ""}`;
}
