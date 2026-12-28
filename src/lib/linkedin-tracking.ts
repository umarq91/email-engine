import type { Event, Step } from "./linkedin";
import { nextId, nodeById, sequenceGraphFromLegacy, type Outcome, type SequenceGraph, type SequenceNode } from "./linkedin-flow";
import type { HistoryItem, Person, Summary } from "./linkedin-types";

/**
 * Tracking for LinkedIn sequences, derived from each person's recorded history.
 *
 * Every step has a single step before it, so the route someone took is simply the chain of steps
 * leading to where they are now. Nothing extra is stored.
 */

/** Campaigns from before branching sequences are tracked against the equivalent sequence. */
export const trackingGraph = (campaign: Pick<Summary, "graph" | "sequence">): SequenceGraph =>
  campaign.graph ?? sequenceGraphFromLegacy(campaign.sequence);

const ended = (step: Step) => step === "done" || step === "replied" || step === "stopped";

/** The step a record belongs to. Older records only hold the kind of step. */
export function nodeFor(graph: SequenceGraph, at: { nodeId?: string | null; step: Step }): SequenceNode | undefined {
  if (at.nodeId) return nodeById(graph, at.nodeId);
  if (at.step === "invite") return graph.nodes.find((n) => n.type === "invite");
  if (at.step === "waiting") return graph.nodes.find((n) => n.condition === "accepted");
  const messages = graph.nodes.filter((n) => n.type === "message");
  return at.step === "message" ? messages[0] : at.step === "follow_up" ? messages[1] : undefined;
}

/** The step a record was made on. */
export function recordNode(graph: SequenceGraph, person: Pick<Person, "activeNodeId">, item: HistoryItem): SequenceNode | undefined {
  if (item.nodeId) return nodeById(graph, item.nodeId);
  // Stopping a whole campaign did not always note the step, but the person never left it.
  if (item.event === "stop" && person.activeNodeId) return nodeById(graph, person.activeNodeId);
  // In older campaigns a reply before the follow-up is the answer to the reply check.
  if (item.event === "replied" && item.step === "follow_up") return graph.nodes.find((n) => n.condition === "replied");
  return nodeFor(graph, item);
}

/** `passed` steps were never needed, for example a follow-up after someone replied. */
export type StepStatus = "done" | "skipped" | "passed" | "now" | "stopped";
export type TrackedStep = {
  node: SequenceNode;
  status: StepStatus;
  /** Which path a check took. */
  answer?: "yes" | "no";
  /** Answered from known details rather than by the operator. */
  automatic?: boolean;
  item?: HistoryItem;
  /** Position of `item` in the person's history. */
  index?: number;
};

const checks = ["accepted", "connected"];
/** Whether a record settled the step it was made on. A late acceptance, for example, does not. */
function settles(node: SequenceNode, item: HistoryItem) {
  if (item.event === "snooze") return false;
  if (item.event === "accepted") return node.type === "invite" || node.type === "withdraw" || checks.includes(node.condition ?? "");
  return true;
}

const answers: Partial<Record<Event, "yes" | "no">> = {
  accepted: "yes", replied: "yes", yes: "yes", not_accepted: "no", no_reply: "no", no: "no",
};
function recordedAnswer(node: SequenceNode, item?: HistoryItem) {
  if (!item || (item.event === "replied" && node.condition !== "replied")) return undefined;
  return answers[item.event];
}

/** The steps someone has been through, in order, ending with where they are now. */
export function trackPerson(graph: SequenceGraph, person: Pick<Person, "step" | "activeNodeId" | "history">): TrackedStep[] {
  const { history } = person;
  const latest = history.map((item) => recordNode(graph, person, item)).findLast(Boolean);
  const last = nodeFor(graph, { nodeId: person.activeNodeId, step: person.step }) ?? latest;
  if (!last) return [];
  const parents = new Map(graph.edges.map((edge) => [edge.to, edge]));
  const route: { node: SequenceNode; taken?: Outcome }[] = [];
  let taken: Outcome | undefined;
  for (let id: string | undefined = last.id; id;) {
    route.unshift({ node: nodeById(graph, id)!, taken });
    const edge = parents.get(id);
    taken = edge?.outcome ?? "next";
    id = edge?.from;
  }
  return route.filter(({ node }) => node.type !== "wait" && node.type !== "end").map(({ node, taken }): TrackedStep => {
    const index = history.findLastIndex((item) => recordNode(graph, person, item)?.id === node.id && settles(node, item));
    const item = history[index];
    const answer = taken === "yes" || taken === "no" ? taken : recordedAnswer(node, item);
    const record = item && { item, index };
    if (node.id === last.id && !ended(person.step)) return { node, status: "now" };
    if (item?.event === "stop") return { node, status: "stopped", ...record };
    if (item?.event === "skipped") return { node, status: "skipped", ...record };
    if (node.type === "condition") {
      // Follow-ups in older campaigns came due without anyone recording "no reply".
      if (answer && (item || node.condition !== "replied" || answer === "yes")) return { node, status: "done", answer, ...(record || { automatic: true }) };
      return { node, status: "passed", ...record };
    }
    if (!item || item.event === "replied" || (item.event === "accepted" && node.type !== "invite")) return { node, status: "passed", ...record };
    // Marked "already connected", so no request was needed.
    if (item.event === "accepted") return { node, status: "passed", ...record };
    return { node, status: "done", ...record };
  });
}

export type StepPerson = { person: Person; tracked: TrackedStep };
export type StepStats = {
  node: SequenceNode;
  /** How deep the step sits, and the answer that leads to it, for listing the tree in order. */
  depth: number;
  branch?: "yes" | "no";
  people: StepPerson[];
  reached: number;
  done: number;
  skipped: number;
  now: number;
  ready: number;
  yes: number;
  no: number;
  /** Outcomes credited to the request or message that came just before them. */
  accepted: number;
  replied: number;
};

/** Numbers for every step, in reading order. */
export function trackCampaign(graph: SequenceGraph, people: Person[], isReady: (person: Person) => boolean): StepStats[] {
  const stats = new Map<string, StepStats>();
  const visit = (id: string | undefined, depth: number, branch?: "yes" | "no") => {
    const node = nodeById(graph, id);
    if (!node) return;
    const listed = node.type !== "wait" && node.type !== "end";
    if (listed) {
      stats.set(node.id, { node, depth, branch, people: [], reached: 0, done: 0, skipped: 0, now: 0, ready: 0, yes: 0, no: 0, accepted: 0, replied: 0 });
    }
    if (node.type === "condition") {
      visit(nextId(graph, node.id, "yes"), depth + 1, "yes");
      visit(nextId(graph, node.id, "no"), depth + 1, "no");
    } else visit(nextId(graph, node.id), depth, listed ? undefined : branch);
  };
  visit(graph.startNodeId, 0);

  for (const person of people) {
    for (const tracked of trackPerson(graph, person)) {
      const step = stats.get(tracked.node.id);
      if (!step) continue;
      step.people.push({ person, tracked });
      if (tracked.status !== "passed") step.reached++;
      if (tracked.status === "done") step.done++;
      if (tracked.status === "skipped") step.skipped++;
      if (tracked.status === "now") { step.now++; if (isReady(person)) step.ready++; }
      if (tracked.answer) step[tracked.answer]++;
    }
    let request: StepStats | undefined;
    let send: StepStats | undefined;
    for (const item of person.history) {
      const step = stats.get(recordNode(graph, person, item)?.id ?? "");
      if (item.event === "sent") { send = step; if (item.step === "invite") request = step; }
      if (item.event === "completed" && item.step === "withdraw") request = undefined;
      if (item.event === "accepted" && request) { request.accepted++; request = undefined; }
      if (item.event === "replied" && send) { send.replied++; send = undefined; }
    }
  }
  return [...stats.values()];
}

/**
 * Outcomes that can honestly be recorded for many people at once: those one look on LinkedIn can
 * settle. Messages keep their exact text and replies need reading, so those stay one by one.
 */
export function bulkEvents(node: SequenceNode, legacy: boolean): Event[] {
  if (node.type === "invite") return node.body?.trim() ? [] : ["sent"];
  if (["view_profile", "follow", "like_post", "endorse", "withdraw"].includes(node.type)) return ["completed", "skipped"];
  if (checks.includes(node.condition ?? "")) return legacy ? ["accepted"] : ["accepted", "not_accepted"];
  return node.condition === "replied" && !legacy ? ["no_reply"] : [];
}

/** Good news can be recorded at any time. Everything else waits until the step is due. */
export const recordableEarly = (event: Event) => event === "accepted";
