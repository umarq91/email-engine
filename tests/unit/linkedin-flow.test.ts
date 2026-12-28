import { describe, expect, it } from "vitest";
import {
  buildSequence, canInsert, confirmedOpenProfile, describeNext, explainSequence, fillPlaceholder, insertBlock, insertProblem, lastSlot, reachSummary, replySummary, factsFor, insertStep, nextId, nodeById, nodeDraft, removeStep, sequenceForCampaign,
  sequenceGraphFromLegacy, sequenceIssues, settle, transition, validateSequenceGraph,
  type Branch, type Facts, type Position, type SequenceGraph,
} from "@/lib/linkedin-flow";
import { sequenceTemplates } from "@/lib/linkedin-templates";
import { LinkedInError, type Event } from "@/lib/linkedin";

const day = (n: number) => new Date(Date.UTC(2026, 1, 1 + n));
const nobody: Facts = { connected: false, replied: false, messaged: false, email: false, company: false };
const connected = { ...nobody, connected: true };
const issues = (steps: Branch) => sequenceIssues(buildSequence(steps)).map((i) => i.message).join(" | ");
const accepted = (yes: Branch, no: Branch = []): Branch => [
  { type: "invite" }, { type: "condition", condition: "accepted", delayDays: 3, yes, no },
];

describe("sequence validation", () => {
  it.each(sequenceTemplates.filter((t) => t.id !== "blank"))("ships a valid $id template, apart from details to fill in", ({ graph }) => {
    expect(sequenceIssues(graph).filter((i) => !/^Replace \[add /.test(i.message))).toEqual([]);
    // Templates must stay sendable once personalised: 200 characters for a note, and short messages.
    const p = { profileUrl: "", firstName: "Maximiliana", lastName: "", company: "", email: "", connected: false };
    for (const node of graph.nodes) expect(nodeDraft(node, p).body.length).toBeLessThanOrEqual(node.type === "invite" ? 200 : 300);
  });

  it("blocks unfinished template text but not ordinary brackets", () => {
    const send = (body: string) => issues(accepted([{ type: "message", body }]));
    expect(send("See you at [add the event name]")).toMatch(/Replace \[add the event name\]/);
    expect(send("Our guide [PDF] is ready")).toBe("");
  });

  it.each<[string, Branch, RegExp]>([
    ["messages before connecting", [{ type: "message", body: "Hi" }], /only lets you message connections/],
    ["messages on the not accepted path", accepted([], [{ type: "message", body: "Hi" }]), /only lets you message connections/],
    ["a second request", accepted([], [{ type: "invite" }]), /already sends a connection request/],
    ["a request to a connection", accepted([{ type: "invite" }]), /already connected/],
    ["an acceptance check without a request", [{ type: "condition", condition: "accepted", delayDays: 3 }], /connection request earlier/],
    ["a reply check with nothing sent", [{ type: "condition", condition: "replied", delayDays: 3 }], /before checking for a reply/],
    ["no time to respond", [{ type: "invite" }, { type: "condition", condition: "accepted", delayDays: 0 }], /at least 1 day/],
    ["back-to-back messages", accepted([{ type: "message", body: "a" }, { type: "message", body: "b" }]), /Add a wait/],
    ["an empty message", accepted([{ type: "message", body: " " }]), /Write the message/],
    ["a broken variable", accepted([{ type: "message", body: "Hi {{first_name" }]), /Unclosed/],
    ["an out of range wait", [{ type: "view_profile" }, { type: "wait", delayDays: 91 }], /between 1 and 90/],
    ["no actions", [{ type: "wait", delayDays: 1 }], /at least one action/],
  ])("rejects %s", (_, steps, message) => {
    expect(issues(steps)).toMatch(message);
    expect(() => validateSequenceGraph(buildSequence(steps))).toThrow(LinkedInError);
  });

  it("allows a zero-day check when a wait already gave people time", () => {
    expect(issues([{ type: "invite" }, { type: "wait", delayDays: 2 }, { type: "condition", condition: "accepted", delayDays: 0 }])).toBe("");
  });

  it.each<[string, (g: SequenceGraph) => SequenceGraph]>([
    ["missing branch", (g) => ({ ...g, edges: g.edges.filter((e) => e.outcome !== "no") })],
    ["merge", (g) => ({ ...g, edges: g.edges.map((e) => e.outcome === "no" ? { ...e, to: "s3" } : e) })],
    ["loop to start", (g) => ({ ...g, edges: [...g.edges, { from: "s4", to: "s1" }] })],
    ["orphan", (g) => ({ ...g, nodes: [...g.nodes, { id: "x", type: "end", label: "x" }] })],
    ["detached cycle", (g) => ({ ...g, nodes: [...g.nodes, { id: "x", type: "follow", label: "x" }, { id: "y", type: "follow", label: "y" }],
      edges: [...g.edges, { from: "x", to: "y" }, { from: "y", to: "x" }] })],
    ["duplicate ID", (g) => ({ ...g, nodes: [...g.nodes, g.nodes[0]] })],
    ["unknown start", (g) => ({ ...g, startNodeId: "nope" })],
  ])("rejects a malformed graph: %s", (_, mutate) => {
    const graph = buildSequence(accepted([{ type: "message", body: "Hi" }]));
    expect(sequenceIssues(graph)).toEqual([]);
    expect(sequenceIssues(mutate(graph))).toHaveLength(1);
  });
});

describe("sequence runtime", () => {
  const start = (graph: SequenceGraph, facts = nobody, at = day(0)) => settle(graph, graph.startNodeId, facts, at);
  const label = (graph: SequenceGraph, position: Position) => nodeById(graph, position.activeNodeId)?.label;

  it("folds waits into the due date of the next task", () => {
    const graph = buildSequence([{ type: "view_profile" }, { type: "wait", delayDays: 2 }, { type: "wait", delayDays: 1 }, { type: "follow" }]);
    const first = start(graph);
    expect(first).toMatchObject({ step: "view_profile", dueAt: day(0) });
    const second = transition(graph, first, "completed", nobody, day(1));
    expect(second).toMatchObject({ step: "follow", dueAt: day(4) });
    expect(transition(graph, second, "skipped", nobody, day(4)).step).toBe("done");
  });

  it("answers data conditions and known connections without asking", () => {
    const graph = buildSequence([{ type: "condition", condition: "has_email", yes: [{ type: "follow" }], no: [{ type: "view_profile" }] }]);
    expect(start(graph, { ...nobody, email: true }).step).toBe("follow");
    expect(start(graph).step).toBe("view_profile");
    const mixed = sequenceTemplates.find((t) => t.id === "mixed")!.graph;
    expect(start(mixed).step).toBe("check");
    expect(transition(mixed, start(mixed), "accepted", nobody, day(0)).step).toBe("message");
    expect(transition(mixed, start(mixed), "not_accepted", nobody, day(0)).step).toBe("invite");
    expect(start(mixed, connected).step).toBe("message");
  });

  it("holds the No path until the window closes but takes Yes immediately", () => {
    const graph = buildSequence(accepted([{ type: "message", body: "Hi" }], [{ type: "like_post" }]));
    const pending = transition(graph, start(graph), "sent", nobody, day(0));
    expect(pending).toMatchObject({ step: "waiting", dueAt: day(3) });
    expect(() => transition(graph, pending, "not_accepted", nobody, day(2))).toThrow(/not due/);
    expect(() => transition(graph, pending, "snooze", nobody, day(2))).toThrow(/not due/);
    expect(transition(graph, pending, "snooze", nobody, day(3)).dueAt).toEqual(day(4));
    expect(transition(graph, pending, "accepted", nobody, day(1))).toMatchObject({ step: "message", dueAt: day(1) });
    expect(transition(graph, pending, "not_accepted", nobody, day(3)).step).toBe("like_post");
  });

  it("skips the request for someone already connected", () => {
    const graph = buildSequence(accepted([{ type: "message", body: "Hi" }]));
    expect(transition(graph, start(graph), "accepted", nobody, day(0)).step).toBe("message");
  });

  it("remembers a late acceptance for the next check", () => {
    const graph = buildSequence(accepted([], [{ type: "like_post" }, { type: "condition", condition: "accepted", delayDays: 5, yes: [{ type: "message", body: "Hi" }] }]));
    let at = transition(graph, start(graph), "sent", nobody, day(0));
    at = transition(graph, at, "not_accepted", nobody, day(3));
    expect(transition(graph, at, "accepted", nobody, day(4))).toEqual(at);
    expect(transition(graph, at, "completed", connected, day(4)).step).toBe("message");
  });

  const replies = buildSequence(accepted([
    { type: "message", label: "First", body: "Hi" }, { type: "wait", delayDays: 2 },
    { type: "condition", condition: "replied", delayDays: 1,
      yes: [{ type: "message", label: "Book a call", body: "Great" }],
      no: [{ type: "message", label: "Nudge", body: "Still there?" }] },
  ]));

  it("routes a reply to the reply path early, and silence to the other", () => {
    const first = transition(replies, transition(replies, start(replies), "sent", nobody, day(0)), "accepted", nobody, day(1));
    const check = transition(replies, first, "sent", connected, day(1));
    const after = { ...connected, messaged: true };
    expect(check).toMatchObject({ step: "check", dueAt: day(4) });
    const early = transition(replies, check, "replied", after, day(2));
    expect([label(replies, early), early.step, early.dueAt]).toEqual(["Book a call", "follow_up", day(2)]);
    expect(label(replies, transition(replies, check, "no_reply", after, day(4)))).toBe("Nudge");
    // Even before the message was recorded, a reply finds the check further down the path.
    expect(label(replies, transition(replies, first, "replied", connected, day(1)))).toBe("Book a call");
    // No further reply check: a second reply ends outreach.
    expect(transition(replies, early, "replied", after, day(3))).toMatchObject({ step: "replied", activeNodeId: null });
  });

  it("ends on a reply when no reply path applies, so nothing else is sent", () => {
    const pending = transition(replies, start(replies), "sent", nobody, day(0));
    expect(transition(replies, pending, "replied", nobody, day(1)).step).toBe("replied");
    const linear = buildSequence(accepted([{ type: "message", body: "a" }, { type: "wait", delayDays: 2 }, { type: "message", body: "b" }]));
    const first = transition(linear, transition(linear, start(linear), "sent", nobody, day(0)), "accepted", nobody, day(0));
    const next = transition(linear, first, "sent", connected, day(0));
    expect(next).toMatchObject({ step: "follow_up", dueAt: day(2) });
    expect(transition(linear, next, "replied", connected, day(1)).step).toBe("replied");
  });

  it("finishes the email step for people without an address", () => {
    const graph = buildSequence([{ type: "follow" }, { type: "email" }]);
    expect(transition(graph, start(graph), "completed", nobody, day(0)).step).toBe("done");
    expect(transition(graph, start(graph), "completed", { ...nobody, email: true }, day(0)).step).toBe("email");
  });

  it("rejects outcomes that do not fit the current step", () => {
    const at = start(replies);
    for (const event of ["no_reply", "not_accepted", "completed", "skipped"] as Event[]) {
      expect(() => transition(replies, at, event, nobody, day(0))).toThrow(LinkedInError);
    }
    expect(transition(replies, at, "stop", nobody, day(0)).step).toBe("stopped");
    for (const step of ["stopped", "replied"] as const) {
      expect(() => transition(replies, { ...at, step }, "sent", nobody, day(0))).toThrow(/ended/);
    }
    expect(() => transition(replies, { ...at, step: "done" }, "sent", nobody, day(0))).toThrow(/complete/);
    expect(transition(replies, { ...at, step: "done" }, "replied", nobody, day(0)).step).toBe("replied");
  });

  it("only counts replies received since the last send", () => {
    const h = (event: Event, step: "invite" | "message" = "message") => ({ event, step });
    const p = { connected: true, email: " ", company: "Acme" };
    expect(factsFor({ ...p, history: [] })).toEqual({ connected: true, replied: false, messaged: false, email: false, company: true });
    expect(factsFor({ ...p, history: [h("sent"), h("replied")] })).toMatchObject({ replied: true, messaged: true });
    expect(factsFor({ ...p, history: [h("sent"), h("replied"), h("sent")] }).replied).toBe(false);
  });
});

describe("sequence editing", () => {
  const graph = buildSequence(accepted([{ type: "message", body: "Hi" }]));

  it("inserts before the start, between steps and on a branch, staying valid", () => {
    const top = insertStep(graph, { from: null, outcome: "next" }, { type: "view_profile" });
    expect(top.graph.startNodeId).toBe(top.id);
    expect(nextId(top.graph, top.id)).toBe("s1");
    const branch = insertStep(top.graph, { from: "s2", outcome: "no" }, { type: "follow" });
    expect(nextId(branch.graph, "s2", "no")).toBe(branch.id);
    expect(sequenceIssues(branch.graph)).toEqual([]);
  });

  it("keeps existing steps on the Yes path of a new condition", () => {
    const { graph: next, id } = insertStep(graph, { from: "s1", outcome: "next" }, { type: "condition", condition: "has_company" });
    expect(nextId(next, id, "yes")).toBe("s2");
    expect(nodeById(next, nextId(next, id, "no"))?.type).toBe("end");
    expect(sequenceIssues(next)).toEqual([]);
    expect(removeStep(next, id)).toEqual({ ...graph, nodes: expect.arrayContaining(graph.nodes), edges: expect.arrayContaining(graph.edges) });
  });

  it("only offers email where the path ends, and restores the end when removed", () => {
    const slot = { from: "s2", outcome: "no" } as const;
    expect(canInsert(graph, { from: "s1", outcome: "next" }, { type: "email" })).toBe(false);
    expect(canInsert(graph, slot, { type: "email" })).toBe(true);
    const { graph: next, id } = insertStep(graph, slot, { type: "email" });
    expect(sequenceIssues(next)).toEqual([]);
    expect(next.nodes).toHaveLength(graph.nodes.length);
    expect(nodeById(removeStep(next, id), id)?.type).toBe("end");
  });

  it("removes a condition with the path that was not kept", () => {
    const kept = removeStep(graph, "s2", "yes");
    expect(kept.nodes.map((n) => n.type).sort()).toEqual(["end", "invite", "message"]);
    expect(removeStep(graph, "s2", "no").nodes.map((n) => n.type).sort()).toEqual(["end", "invite"]);
    expect(removeStep(graph, "s1").startNodeId).toBe("s2");
  });
});

describe("step library", () => {
  const top = { from: null, outcome: "next" } as const;
  const blank = sequenceTemplates.find((t) => t.id === "blank")!.graph;
  const connect = [{ type: "invite" }, { type: "condition", condition: "accepted" }] as const;

  it("builds from an empty canvas and explains what does not fit", () => {
    expect(sequenceIssues(blank)).toEqual([{ message: "Add at least one action." }]);
    expect(insertProblem(blank, top, [{ type: "message" }])).toMatch(/connected/);
    expect(insertProblem(blank, top, [{ type: "withdraw" }])).toMatch(/pending request/);
    expect(insertProblem(blank, top, [...connect])).toBeNull();
    const { graph, ids } = insertBlock(blank, top, [...connect]);
    expect(sequenceIssues(graph)).toEqual([]);
    const slot = lastSlot(graph);
    expect(slot).toEqual({ from: ids[1], outcome: "yes" });
    expect(insertProblem(graph, slot, [{ type: "message" }])).toBeNull();
    expect(insertProblem(graph, slot, [{ type: "endorse" }])).toBeNull();
    expect(insertProblem(graph, { from: ids[1], outcome: "no" }, [{ type: "withdraw" }])).toBeNull();
    expect(insertProblem(graph, slot, [{ type: "invite" }])).toMatch(/already connected/);
    expect(insertProblem(graph, top, [{ type: "email" }])).toMatch(/end of a path/);
    expect(insertProblem(graph, top, [{ type: "invite" }])).toMatch(/steps after it/);
  });

  it("keeps later steps on the path where they still work", () => {
    const linear = buildSequence(accepted([{ type: "message", body: "a" }, { type: "wait", delayDays: 2 }, { type: "message", body: "b" }]));
    const reply = insertStep(linear, { from: "s4", outcome: "next" }, { type: "condition", condition: "replied" });
    expect(nextId(reply.graph, reply.id, "no")).toBe("s5");
    const start = insertStep(buildSequence([{ type: "invite" }]), top, { type: "condition", condition: "connected" });
    expect(nextId(start.graph, start.id, "no")).toBe("s1");
    expect(sequenceIssues(start.graph)).toEqual([]);
  });

  it("requires three weeks between withdrawing and asking again", () => {
    const again = (delayDays: number) => issues(accepted([], [{ type: "withdraw" }, { type: "wait", delayDays }, { type: "invite" }]));
    expect(again(20)).toMatch(/3 weeks/);
    expect(again(21)).toBe("");
  });

  it("runs questions, tasks, open profiles and withdrawals", () => {
    const at = (graph: SequenceGraph, facts = nobody) => settle(graph, graph.startNodeId, facts, day(0));
    const asked = buildSequence([{ type: "condition", condition: "question", label: "Do they post?", yes: [{ type: "comment_post" }], no: [{ type: "task", body: "Call" }] }]);
    expect(sequenceIssues(asked)).toEqual([]);
    expect(at(asked).step).toBe("check");
    expect(transition(asked, at(asked), "yes", nobody, day(0)).step).toBe("comment_post");
    const task = transition(asked, at(asked), "no", nobody, day(0));
    expect(task.step).toBe("task");
    expect(transition(asked, task, "completed", nobody, day(0)).step).toBe("done");
    expect(() => transition(asked, at(asked), "no_reply", nobody, day(0))).toThrow(LinkedInError);
    const open = buildSequence([{ type: "condition", condition: "open_profile", yes: [{ type: "message", body: "Hi" }], no: [{ type: "invite" }] }]);
    expect(sequenceIssues(open)).toEqual([]);
    expect(transition(open, at(open), "yes", nobody, day(0)).step).toBe("message");
    expect(confirmedOpenProfile(open, [{ event: "yes", nodeId: "s1" }])).toBe(true);
    expect(confirmedOpenProfile(open, [{ event: "no", nodeId: "s1" }])).toBe(false);
    expect(confirmedOpenProfile(null, [{ event: "yes", nodeId: "s1" }])).toBe(false);
    const withdraw = buildSequence([{ type: "withdraw" }, { type: "follow" }]);
    expect(at(withdraw).step).toBe("withdraw");
    expect(at(withdraw, connected).step).toBe("follow");
    expect(transition(withdraw, at(withdraw), "accepted", nobody, day(0)).step).toBe("follow");
  });
});

describe("sequence content", () => {
  const legacy = { invite: "Hey", message: "Hello", followUp: "Again", inmailSubject: "", inmailBody: "", checkDays: 5, followUpDays: 7 };

  it("converts flat sequences both ways", () => {
    const graph = sequenceGraphFromLegacy(legacy);
    expect(sequenceIssues(graph)).toEqual([]);
    expect(sequenceForCampaign(graph)).toEqual(legacy);
    expect(sequenceIssues(sequenceGraphFromLegacy({ ...legacy, followUp: "" }))).toEqual([]);
  });

  it("personalizes per step and describes what follows", () => {
    const p = { profileUrl: "https://www.linkedin.com/in/ana", firstName: "Ana", lastName: "", company: "", email: "", connected: false };
    expect(nodeDraft({ id: "a", type: "message", label: "a", body: "Hi {{first_name}}" }, p).body).toBe("Hi Ana");
    expect(() => nodeDraft({ id: "a", type: "message", label: "a", body: "At {{company}}" }, p)).toThrow(/company/);
    expect(nodeDraft({ id: "a", type: "follow", label: "a" }, p).body).toBe("");
    const graph = buildSequence([{ type: "view_profile" }, { type: "wait", delayDays: 2 }, { type: "follow" }]);
    expect(describeNext(graph, "s1")).toBe("Follow profile after 2 days");
    expect(describeNext(graph, "s3")).toBe("Finish the sequence");
  });

  it("fills a blank everywhere at once and describes what a reply does", () => {
    const event = sequenceTemplates.find((t) => t.id === "event")!.graph;
    const filled = fillPlaceholder(event, "[add the event name]", "Cash $& Carry");
    expect(sequenceIssues(filled)).toEqual([]);
    expect(filled.nodes.filter((n) => n.body?.includes("Cash $& Carry"))).toHaveLength(3);
    expect(replySummary(event)).toMatch(/stops/);
    expect(replySummary(sequenceTemplates.find((t) => t.id === "reconnect")!.graph)).toMatch(/reply path/);
  });

  it("explains a sequence in plain English, following every branch", () => {
    expect(explainSequence(buildSequence([
      { type: "view_profile" }, { type: "wait", delayDays: 1 }, { type: "invite", body: "Hi" },
      { type: "condition", condition: "accepted", delayDays: 5,
        yes: [{ type: "message", label: "Say hi", body: "Hi" }, { type: "condition", condition: "replied", delayDays: 3, no: [{ type: "message", body: "?" }] }] },
    ]))).toEqual([
      { text: "View their profile." }, { text: "Wait 1 day." }, { text: "Send a connection request with a note." },
      { text: "Give them up to 5 days to accept.", branches: [
        { when: "If they accept", steps: [{ text: "Send a message: “Say hi”." }, { text: "Give them up to 3 days to reply.", branches: [
          { when: "If they reply", steps: [{ text: "You take over the conversation." }] },
          { when: "If they don’t", steps: [{ text: "Send a message." }] },
        ] }] },
        { when: "If they don’t", steps: [{ text: "Stop there." }] },
      ] },
    ]);
    expect(reachSummary(sequenceTemplates[0].graph)).toBe("Up to 3 messages · takes up to 18 days");
    expect(reachSummary(buildSequence([{ type: "follow" }]))).toBe("No messages");
  });
});
