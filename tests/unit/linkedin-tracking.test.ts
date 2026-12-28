import { describe, expect, it } from "vitest";
import type { Event, Sequence, Step } from "@/lib/linkedin";
import { buildSequence, factsFor, settle, transition, type Branch, type SequenceGraph } from "@/lib/linkedin-flow";
import { bulkEvents, trackCampaign, trackingGraph, trackPerson } from "@/lib/linkedin-tracking";
import type { HistoryItem, Person } from "@/lib/linkedin-types";

const now = new Date("2026-03-01T10:00:00Z");
const later = (days: number) => new Date(now.getTime() + days * 86_400_000);
const base: Person = {
  id: "p", profileUrl: "https://www.linkedin.com/in/a", firstName: "Al", lastName: "", company: "", email: "", connected: false,
  step: "invite", activeNodeId: null, dueAt: now.toISOString(), version: 0, blocked: false, leadId: null, history: [], handedOffAt: null,
  automationError: null,
};
/** Runs events through the real sequence logic, a month apart so timed checks are always due. */
function run(graph: SequenceGraph, events: Event[]): Person {
  let person: Person = { ...base, ...position(settle(graph, graph.startNodeId, factsFor(base), now)) };
  events.forEach((event, i) => {
    const at = later(i * 30);
    const next = transition(graph, { step: person.step, activeNodeId: person.activeNodeId ?? null, dueAt: new Date(person.dueAt) }, event, factsFor(person), at);
    person = { ...person, ...position(next), connected: person.connected || event === "accepted",
      history: [...person.history, { event, step: person.step, at: at.toISOString(), subject: "", body: "", nodeId: person.activeNodeId ?? undefined }] };
  });
  return person;
}
const position = (p: { step: Step; dueAt: Date; activeNodeId: string | null }) => ({ ...p, dueAt: p.dueAt.toISOString() });
const route = (graph: SequenceGraph, person: Person) => trackPerson(graph, person).map((s) => [s.node.id, s.status, s.answer].filter(Boolean).join(" "));
const replied = (no: Branch = [], yes: Branch = []): Branch[number] => ({ type: "condition", condition: "replied", delayDays: 2, yes, no });
const flow = buildSequence([
  { type: "view_profile" }, { type: "invite" },
  { type: "condition", condition: "accepted", delayDays: 5, yes: [
    { type: "message", body: "One" }, replied([{ type: "message", body: "Two" }, replied()], [{ type: "task", body: "Book" }]),
  ], no: [{ type: "withdraw" }] },
]);
const legacy: Sequence = { invite: "", message: "Hi", followUp: "Again", inmailSubject: "", inmailBody: "", followUpDays: 2, checkDays: 3 };

describe("step tracking", () => {
  it("follows someone through every step", () => {
    const person = run(flow, ["completed", "sent", "accepted", "sent", "no_reply", "sent"]);
    expect(route(flow, person)).toEqual(["s1 done", "s2 done", "s3 done yes", "s4 done", "s5 done no", expect.stringMatching(/done$/), expect.stringMatching(/now$/)]);
    expect(route(flow, run(flow, []))).toEqual(["s1 now"]);
    expect(route(flow, run(flow, ["skipped", "stop"]))).toEqual(["s1 skipped", "s2 stopped"]);
  });

  it("marks steps that were never needed", () => {
    // Already connected, so no request. A reply before the message lands on the reply path.
    const person = run(flow, ["completed", "accepted", "replied"]);
    const steps = trackPerson(flow, person);
    expect(steps.map((s) => s.status)).toEqual(["done", "passed", "done", "passed", "done", "now"]);
    expect(steps[2]).toMatchObject({ answer: "yes", automatic: true });
    expect(steps[4]).toMatchObject({ answer: "yes" });
  });

  it("ignores late acceptances and put-off tasks when settling a step", () => {
    const person = run(flow, ["completed", "sent", "not_accepted", "snooze", "accepted"]);
    expect(route(flow, person)).toEqual(["s1 done", "s2 done", "s3 done no", expect.stringMatching(/passed$/)]);
  });

  it("credits outcomes to the request or message before them", () => {
    const people = [["completed", "sent", "accepted", "sent", "replied"], ["completed", "sent", "accepted", "sent", "no_reply", "sent", "replied"], ["completed", "sent"], []]
      .map((events) => run(flow, events as Event[]));
    const stats = trackCampaign(flow, people, () => true);
    const [view, invite, accepted, first] = stats;
    expect(view).toMatchObject({ reached: 4, done: 3, now: 1, ready: 1 });
    expect(invite).toMatchObject({ reached: 3, done: 3, accepted: 2 });
    expect(accepted).toMatchObject({ yes: 2, no: 0, now: 1 });
    expect(first).toMatchObject({ done: 2, replied: 1 });
    expect(stats.find((s) => s.node.body === "Two")).toMatchObject({ done: 1, replied: 1, branch: "no" });
  });

  it("does not credit a withdrawn request with a later connection", () => {
    const graph = buildSequence([{ type: "invite" }, { type: "condition", condition: "accepted", delayDays: 5,
      no: [{ type: "withdraw" }, { type: "wait", delayDays: 21 }, { type: "invite" }] }]);
    const stats = trackCampaign(graph, [run(graph, ["sent", "not_accepted", "completed", "accepted"])], () => true);
    expect(stats.filter((s) => s.node.type === "invite").map((s) => s.accepted)).toEqual([0, 0]);
  });

  it("asks again about a reply after a skipped message", () => {
    const graph = buildSequence([{ type: "message", body: "One" }, replied([], [{ type: "message", body: "Two" }, replied()])]);
    expect(run(graph, ["sent", "replied", "skipped"])).toMatchObject({ step: "check" });
  });

  it("tracks older campaigns without recorded step IDs", () => {
    const graph = trackingGraph({ graph: null, sequence: legacy });
    const item = (event: Event, step: Step): HistoryItem => ({ event, step, at: now.toISOString(), subject: "", body: "" });
    const start = [item("sent", "invite"), item("accepted", "waiting"), item("sent", "message")];
    const at = (step: Step, history: HistoryItem[]) => route(graph, { ...base, step, history });
    expect(at("invite", [])).toEqual(["s1 now"]);
    expect(at("waiting", start.slice(0, 1))).toEqual(["s1 done", "s2 now"]);
    // The reply check was never recorded, so no answer is claimed.
    expect(at("follow_up", start)).toEqual(["s1 done", "s2 done yes", "s3 done", "s4 passed", "s6 now"]);
    expect(at("replied", [...start, item("replied", "follow_up")])).toEqual(["s1 done", "s2 done yes", "s3 done", "s4 done yes"]);
  });

  it("places a campaign stop on the step the person was on", () => {
    const three = buildSequence([{ type: "message", body: "1" }, replied([{ type: "message", body: "2" }, replied([{ type: "message", body: "3" }])])]);
    const person = run(three, ["sent", "no_reply", "sent", "no_reply"]);
    const stopped: Person = { ...person, step: "stopped", history: [...person.history, { event: "stop", step: "follow_up", at: later(200).toISOString(), subject: "", body: "" }] };
    expect(trackPerson(three, stopped).map((s) => s.status)).toEqual(["done", "done", "done", "done", "stopped"]);
  });

  it("only offers bulk recording where one look settles it", () => {
    const events = (step: Branch[number], old = false) => bulkEvents(buildSequence([step]).nodes[0], old);
    expect(events({ type: "invite" })).toEqual(["sent"]);
    expect(events({ type: "invite", body: "Hi" })).toEqual([]);
    expect(events({ type: "message", body: "Hi" })).toEqual([]);
    expect(events({ type: "comment_post" })).toEqual([]);
    expect(events(replied())).toEqual(["no_reply"]);
    expect(events({ type: "condition", condition: "accepted" }, true)).toEqual(["accepted"]);
  });

  it("counts waits from when something happened", () => {
    const at = transition(flow, { step: "invite", activeNodeId: "s2", dueAt: now }, "sent", factsFor(base), now, later(-2));
    expect(at.dueAt).toEqual(later(3));
  });
});
