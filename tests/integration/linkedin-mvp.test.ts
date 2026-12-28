import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb } from "@/server/db";
import { createLinkedInCampaign, deleteLinkedInSequence, handOffToEmail, getWorkspace, saveLinkedInSequence, pauseLinkedInCampaign, recordLinkedIn, recordLinkedInBulk, stopLinkedInCampaign, syncLinkedIn, undoLinkedIn, updateLinkedInDetails, updateLinkedInTargets } from "@/server/linkedin";
import { buildSequence } from "@/lib/linkedin-flow";
import { sequenceTemplates } from "@/lib/linkedin-templates";
import type { Event } from "@/lib/linkedin";
import type { CreateInput } from "@/lib/linkedin-types";
import { createUser, resetDb } from "./helpers";

// This suite exercises real database writes, not the external identity flow.
vi.mock("server-only", () => ({}));

function campaign(slug: string, overrides: Partial<CreateInput> = {}): CreateInput {
  return {
    name: slug, senderName: "Owner", senderUrl: "https://www.linkedin.com/in/owner",
    plan: "basic", mode: "connect", importId: "",
    sequence: { invite: "", message: "Hi {{first_name}}, nice to connect.", followUp: "", inmailSubject: "", inmailBody: "", followUpDays: 1, checkDays: 1 },
    csv: `profile_url,first_name\nhttps://www.linkedin.com/in/${slug},Alex`,
    ...overrides,
  };
}

beforeEach(resetDb);
afterAll(closeDb);

describe("LinkedIn MVP", () => {
  it("saves reusable sequences per owner and keeps campaign snapshots unchanged", async () => {
    const owner = await createUser();
    const other = await createUser();
    const flow = (body: string) => buildSequence([
      { type: "invite", body: "" },
      { type: "condition", condition: "accepted", delayDays: 3, yes: [{ type: "message", body }] },
    ]);
    const original = flow("Hi {{first_name}}");
    const sequenceId = await saveLinkedInSequence(owner.id, { name: "Founder intro", graph: original });
    expect((await getWorkspace(owner.id)).sequences).toMatchObject([{ id: sequenceId, name: "Founder intro", graph: original }]);
    expect((await getWorkspace(other.id)).sequences).toEqual([]);

    const { id: campaignId } = await createLinkedInCampaign(owner.id, campaign("alex", { sequenceId }));
    const changed = flow("Updated message for {{first_name}}.");
    await saveLinkedInSequence(owner.id, { id: sequenceId, name: "Founder intro", graph: changed });
    expect((await getWorkspace(owner.id)).sequences[0].graph).toEqual(changed);
    expect((await getWorkspace(owner.id, campaignId)).selected?.graph).toEqual(original);

    await expect(saveLinkedInSequence(other.id, { id: sequenceId, name: "Hijacked", graph: changed })).rejects.toThrow(/unavailable/i);
    await expect(createLinkedInCampaign(other.id, campaign("sam", { sequenceId }))).rejects.toThrow(/your saved sequences/);
    await expect(deleteLinkedInSequence(other.id, sequenceId)).rejects.toThrow(/unavailable/i);
    await expect(saveLinkedInSequence(owner.id, { name: "Founder intro", graph: changed })).rejects.toThrow(/this name/);
    await expect(saveLinkedInSequence(owner.id, { name: "No message", graph: flow(" ") })).rejects.toThrow(/Write the message/);
    await deleteLinkedInSequence(owner.id, sequenceId);
    expect((await getWorkspace(owner.id, campaignId)).selected?.graph).toEqual(original);
  });

  it("allows a message without a connection only after confirming an open profile", async () => {
    const owner = await createUser();
    const graph = buildSequence([{ type: "condition", condition: "open_profile", yes: [{ type: "message", body: "Hi" }], no: [{ type: "invite" }] }]);
    const { id } = await createLinkedInCampaign(owner.id, campaign("alex", { graph }));
    const person = async () => (await getWorkspace(owner.id, id)).people[0];
    const first = await person();
    await expect(recordLinkedIn(owner.id, { id: first.id, version: first.version, event: "sent", body: "Hi" })).rejects.toThrow();
    await recordLinkedIn(owner.id, { id: first.id, version: first.version, event: "yes" });
    const open = await person();
    expect(open).toMatchObject({ step: "message", connected: false });
    await recordLinkedIn(owner.id, { id: open.id, version: open.version, event: "sent", body: "Hi" });
    expect((await person()).step).toBe("done");
  });

  it("records when a step happened with notes, and undoes the latest record exactly", async () => {
    const owner = await createUser();
    const other = await createUser();
    const graph = buildSequence([{ type: "invite" }, { type: "condition", condition: "accepted", delayDays: 5, yes: [
      { type: "message", body: "Hi" }, { type: "condition", condition: "replied", delayDays: 3 }] }]);
    const { id } = await createLinkedInCampaign(owner.id, campaign("alex", { graph }));
    const person = async () => (await getWorkspace(owner.id, id)).people[0];
    const record = async (event: Event, extra: object = {}) => {
      const { id: personId, version } = await person();
      return recordLinkedIn(owner.id, { id: personId, version, event, ...extra });
    };
    const before = await person();
    const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
    await expect(record("sent", { at: ago(-2) })).rejects.toThrow(/future/);
    await expect(record("sent", { link: "javascript:alert(1)" })).rejects.toThrow();
    const at = ago(48);
    await record("sent", { at, note: "Met at a meetup", link: "https://www.linkedin.com/feed/", sentiment: "interested" });
    const sent = await person();
    expect(sent.dueAt).toBe(new Date(Date.parse(at) + 5 * 86_400_000).toISOString());
    expect(sent.history[0]).toMatchObject({ at, note: "Met at a meetup", link: "https://www.linkedin.com/feed/", recordedAt: expect.any(String) });
    expect(sent.history[0]).not.toHaveProperty("sentiment");
    // Sent two days ago, so it does not count towards today.
    expect((await getWorkspace(owner.id, id)).targets.requestsSent).toBe(0);
    await expect(record("accepted", { at: ago(72) })).rejects.toThrow(/after the last record/);

    await expect(undoLinkedIn(other.id, { id: sent.id, version: sent.version })).rejects.toThrow(/unavailable/);
    await undoLinkedIn(owner.id, { id: sent.id, version: sent.version });
    expect(await person()).toEqual({ ...before, version: before.version + 2 });
    await expect(undoLinkedIn(owner.id, { id: before.id, version: before.version + 2 })).rejects.toThrow(/can’t be undone/);

    await record("sent");
    expect((await getWorkspace(owner.id, id)).targets.requestsSent).toBe(1);
    await record("accepted");
    await record("sent", { body: "Hi" });
    await record("replied", { sentiment: "interested", note: "Call me" });
    let current = await getWorkspace(owner.id, id);
    expect(current.selected).toMatchObject({ replies: 1, interested: 1 });
    const { version } = current.people[0];
    await updateLinkedInDetails(owner.id, { id: before.id, version, index: 3, note: "", link: "", sentiment: "not_now" });
    current = await getWorkspace(owner.id, id);
    expect(current.selected).toMatchObject({ replies: 1, interested: 0 });
    expect(current.people[0].history[3]).toMatchObject({ event: "replied", sentiment: "not_now" });
    expect(current.people[0].history[3]).not.toHaveProperty("note");
    await undoLinkedIn(owner.id, { id: before.id, version: version + 1 });
    expect(await person()).toMatchObject({ step: "check", connected: true });
    await stopLinkedInCampaign(owner.id, id);
    const stopped = await person();
    await expect(undoLinkedIn(owner.id, { id: stopped.id, version: stopped.version })).rejects.toThrow(/stopped/);
  });

  it("records one outcome for several people, all or nothing", async () => {
    const owner = await createUser();
    const graph = buildSequence([
      { type: "view_profile" }, { type: "invite", body: "Hello" }, { type: "condition", condition: "accepted", delayDays: 5 }]);
    const { id } = await createLinkedInCampaign(owner.id, campaign("alex", { graph,
      csv: "profile_url\nhttps://linkedin.com/in/alex\nhttps://linkedin.com/in/sam" }));
    const people = async () => (await getWorkspace(owner.id, id)).people;
    const keys = async () => (await people()).map(({ id, version }) => ({ id, version }));
    const bulk = async (nodeId: string, event: Event, list?: { id: string; version: number }[]) =>
      recordLinkedInBulk(owner.id, { campaignId: id, nodeId, event, people: list ?? await keys() });
    const [a, b] = await keys();
    await expect(bulk("s1", "completed", [a, { ...b, version: 9 }])).rejects.toThrow(/changed/);
    expect((await people()).map((p) => p.step)).toEqual(["view_profile", "view_profile"]);
    expect(await bulk("s1", "completed")).toBe(2);
    expect((await getWorkspace(owner.id, id)).targets.tasksDone).toBe(2);
    // Requests with a personal note keep their exact text, so they are recorded one by one.
    await expect(bulk("s2", "sent")).rejects.toThrow(/moved on/);
    for (const key of await keys()) await recordLinkedIn(owner.id, { ...key, event: "sent", body: "Hello" });
    await expect(bulk("s1", "completed")).rejects.toThrow(/moved on/);
    await expect(bulk("s3", "not_accepted")).rejects.toThrow(/not due/);
    await bulk("s3", "accepted");
    expect((await people()).every((p) => p.connected)).toBe(true);
  });

  it("allows an earlier date after an import from LinkedIn", async () => {
    const owner = await createUser();
    const { id } = await createLinkedInCampaign(owner.id, campaign("alex"));
    const person = async () => (await getWorkspace(owner.id, id)).people[0];
    const first = await person();
    await syncLinkedIn(owner.id, id, [{ id: first.id, version: first.version, event: "accepted" }]);
    const synced = await person();
    expect(synced.history[0].synced).toBe(true);
    await recordLinkedIn(owner.id, { id: synced.id, version: synced.version, event: "sent", body: "Hi", at: new Date(Date.now() - 3_600_000).toISOString() });
    expect((await person()).step).toBe("done");
  });

  it("runs a branching sequence through each path a person can take", async () => {
    const owner = await createUser();
    const graph = sequenceTemplates.find((t) => t.id === "warm")!.graph;
    const { id } = await createLinkedInCampaign(owner.id, campaign("x", {
      graph, csv: "profile_url,first_name,email\nhttps://linkedin.com/in/alex,Alex,\nhttps://linkedin.com/in/sam,Sam,sam@example.org",
    }));
    const person = async (first: string) => (await getWorkspace(owner.id, id)).people.find((p) => p.firstName === first)!;
    const record = async (first: string, event: Event, body?: string) => {
      const p = await person(first);
      await recordLinkedIn(owner.id, { id: p.id, version: p.version, event, body });
      return person(first);
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    const wait = (days: number) => vi.setSystemTime(Date.now() + days * 86_400_000);
    try {
      for (const first of ["Alex", "Sam"]) {
        expect((await person(first)).step).toBe("view_profile");
        const like = await record(first, "completed");
        expect(like).toMatchObject({ step: "like_post", dueAt: new Date(Date.now() + 86_400_000).toISOString() });
      }
      wait(1);
      for (const first of ["Alex", "Sam"]) expect((await record(first, "skipped")).step).toBe("invite");
      wait(1);
      for (const first of ["Alex", "Sam"]) expect((await record(first, "sent")).step).toBe("waiting");
      await expect(record("Sam", "not_accepted")).rejects.toThrow(/not due/);

      // Alex accepts, ignores the first message, then replies to the follow-up.
      expect((await record("Alex", "accepted")).step).toBe("message");
      expect((await record("Alex", "sent", "Hello")).step).toBe("check");
      wait(4);
      expect((await record("Alex", "no_reply")).step).toBe("follow_up");
      await record("Alex", "sent", "Again");
      expect((await record("Alex", "replied")).step).toBe("replied");

      // Sam never accepts and moves to email.
      wait(7);
      expect((await record("Sam", "not_accepted")).step).toBe("like_post");
      expect((await record("Sam", "completed")).step).toBe("waiting");
      wait(7);
      const sam = await record("Sam", "not_accepted");
      expect(sam.step).toBe("email");
      await handOffToEmail(owner.id, sam.id, sam.version);
      expect(await person("Sam")).toMatchObject({ step: "stopped", handedOffAt: expect.any(String) });
      expect((await getWorkspace(owner.id, id)).selected).toMatchObject({ requested: 2, accepted: 1, messaged: 1, replies: 1, due: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("requires confirmation before skipping invalid import rows", async () => {
    const owner = await createUser();
    const input = campaign("ready", {
      csv: "profile_url,first_name\nhttps://linkedin.com/company/invalid,Wrong\nhttps://linkedin.com/in/ready,Alex",
    });
    await expect(createLinkedInCampaign(owner.id, input)).rejects.toThrow(/Row 2/);
    expect((await getWorkspace(owner.id)).campaigns).toHaveLength(0);
    const result = await createLinkedInCampaign(owner.id, { ...input, skipInvalid: true });
    expect(result.added).toBe(1);
    expect((await getWorkspace(owner.id, result.id)).people.map((p) => p.profileUrl))
      .toEqual(["https://www.linkedin.com/in/ready"]);
    await expect(createLinkedInCampaign(owner.id, campaign("empty", {
      csv: "profile_url\ninvalid", skipInvalid: true,
    }))).rejects.toThrow(/No import-ready/);
  });

  it("tracks manual confirmations and rolling targets across campaigns", async () => {
    const owner = await createUser();
    await updateLinkedInTargets(owner.id, { requests: 2, messages: 1 });
    const first = await createLinkedInCampaign(owner.id, campaign("alex"));
    const second = await createLinkedInCampaign(owner.id, campaign("sam"));
    let workspace = await getWorkspace(owner.id, first.id);
    let person = workspace.people[0];
    expect(person.step).toBe("invite");
    await recordLinkedIn(owner.id, { id: person.id, version: person.version, event: "sent", body: "" });
    workspace = await getWorkspace(owner.id, first.id);
    person = workspace.people[0];
    expect(person.step).toBe("waiting");
    expect(workspace.targets.requestsSent).toBe(1);
    await recordLinkedIn(owner.id, { id: person.id, version: person.version, event: "accepted" });
    workspace = await getWorkspace(owner.id, first.id);
    person = workspace.people[0];
    expect(person.step).toBe("message");
    await recordLinkedIn(owner.id, { id: person.id, version: person.version, event: "sent", body: "Hi Alex, nice to connect." });
    workspace = await getWorkspace(owner.id, first.id);
    expect(workspace.people[0].step).toBe("done");
    expect(workspace.selected).toMatchObject({ requested: 1, accepted: 1, messaged: 1 });
    const other = await getWorkspace(owner.id, second.id);
    expect(other.targets).toMatchObject({ requests: 2, messages: 1, requestsSent: 1, messagesSent: 1 });
    const anotherUser = await createUser();
    expect((await getWorkspace(anotherUser.id)).targets).toMatchObject({ requestsSent: 0, messagesSent: 0 });
  });

  it("rejects paid campaigns and protects against stale duplicate confirmations", async () => {
    const owner = await createUser();
    await expect(createLinkedInCampaign(owner.id, campaign("paid", { plan: "premium" }))).rejects.toThrow();
    const { id } = await createLinkedInCampaign(owner.id, campaign("alex"));
    const [person] = (await getWorkspace(owner.id, id)).people;
    const input = { id: person.id, version: person.version, event: "sent", body: "" };
    const anotherUser = await createUser();
    await expect(recordLinkedIn(anotherUser.id, input)).rejects.toThrow();
    await recordLinkedIn(owner.id, input);
    await expect(recordLinkedIn(owner.id, input)).rejects.toThrow();
    expect((await getWorkspace(owner.id, id)).targets.requestsSent).toBe(1);
    await expect(createLinkedInCampaign(owner.id, campaign("alex"))).rejects.toThrow();
  });

  it("keeps factual confirmations possible after a pause or target change", async () => {
    const owner = await createUser();
    const { id } = await createLinkedInCampaign(owner.id, campaign("alex"));
    const [person] = (await getWorkspace(owner.id, id)).people;
    await updateLinkedInTargets(owner.id, { requests: 0, messages: 0 });
    await pauseLinkedInCampaign(owner.id, id, true);
    await recordLinkedIn(owner.id, { id: person.id, version: person.version, event: "sent", body: "" });
    expect((await getWorkspace(owner.id, id)).targets).toMatchObject({ requests: 0, requestsSent: 1 });
  });

  it("requires manual verification of a previously imported connection", async () => {
    const owner = await createUser();
    const { id } = await createLinkedInCampaign(owner.id, campaign("alex", {
      csv: "profile_url,first_name,connected\nhttps://www.linkedin.com/in/alex,Alex,yes",
    }));
    const [person] = (await getWorkspace(owner.id, id)).people;
    expect(person.step).toBe("invite");
    await recordLinkedIn(owner.id, { id: person.id, version: person.version, event: "accepted" });
    const confirmed = await getWorkspace(owner.id, id);
    expect(confirmed.people[0]).toMatchObject({ step: "message", connected: true });
    expect(confirmed.selected).toMatchObject({ requested: 0, accepted: 0 });
  });

  it("schedules a follow-up from the first send confirmation and cancels it on reply", async () => {
    const owner = await createUser();
    const { sequence } = campaign("alex");
    const { id } = await createLinkedInCampaign(owner.id, campaign("alex", {
      sequence: { ...sequence, followUp: "Do you have time to chat, {{first_name}}?", followUpDays: 2 },
      csv: "profile_url,first_name\nhttps://linkedin.com/in/alex,Alex\nhttps://linkedin.com/in/sam,Sam",
    }));

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const firstSentAt = new Date();
      const { people } = await getWorkspace(owner.id, id);
      for (const person of people) {
        await recordLinkedIn(owner.id, { id: person.id, version: person.version, event: "accepted" });
        await recordLinkedIn(owner.id, { id: person.id, version: person.version + 1, event: "sent", body: `Hi ${person.firstName}.` });
      }

      const scheduled = await getWorkspace(owner.id, id);
      const alex = scheduled.people.find((person) => person.firstName === "Alex")!;
      const sam = scheduled.people.find((person) => person.firstName === "Sam")!;
      const due = new Date(firstSentAt.getTime() + 2 * 86_400_000);
      const followUp = { event: "sent", body: "Do you have time to chat, Alex?" };
      expect(alex).toMatchObject({ step: "follow_up", dueAt: due.toISOString() });
      await expect(recordLinkedIn(owner.id, { id: alex.id, version: alex.version, ...followUp })).rejects.toThrow(/not due yet/);
      await recordLinkedIn(owner.id, { id: sam.id, version: sam.version, event: "replied" });

      vi.setSystemTime(due);
      await recordLinkedIn(owner.id, { id: alex.id, version: alex.version, ...followUp });
      await expect(recordLinkedIn(owner.id, { id: sam.id, version: sam.version + 1, ...followUp })).rejects.toThrow();
      const completed = await getWorkspace(owner.id, id);
      expect(completed.people.find((person) => person.id === alex.id)).toMatchObject({
        step: "done",
        history: expect.arrayContaining([expect.objectContaining({ step: "follow_up", event: "sent", at: due.toISOString(), body: followUp.body })]),
      });
      expect(completed.people.find((person) => person.id === sam.id)).toMatchObject({ step: "replied" });
      expect(completed.targets.messagesSent).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("permanently stops a campaign, rejecting stale confirmations and preserving completed history", async () => {
    const owner = await createUser();
    const otherUser = await createUser();
    const { id } = await createLinkedInCampaign(owner.id, campaign("alex", {
      csv: "profile_url,first_name\nhttps://linkedin.com/in/alex,Alex\nhttps://linkedin.com/in/sam,Sam",
    }));
    const { people } = await getWorkspace(owner.id, id);
    const alex = people.find((person) => person.firstName === "Alex")!;
    const sam = people.find((person) => person.firstName === "Sam")!;
    await recordLinkedIn(owner.id, { id: alex.id, version: alex.version, event: "accepted" });
    await recordLinkedIn(owner.id, { id: alex.id, version: alex.version + 1, event: "sent", body: "Hi Alex." });
    await expect(stopLinkedInCampaign(otherUser.id, id)).rejects.toThrow(/unavailable/);
    await Promise.all([stopLinkedInCampaign(owner.id, id), stopLinkedInCampaign(owner.id, id)]);

    const stopped = await getWorkspace(owner.id, id);
    expect(stopped.selected).toMatchObject({ paused: true, stoppedAt: expect.any(String), due: 0 });
    expect(stopped.people.find((person) => person.id === alex.id)).toMatchObject({ step: "done", version: alex.version + 2 });
    expect(stopped.people.find((person) => person.id === sam.id)).toMatchObject({
      step: "stopped", version: sam.version + 1,
      history: [expect.objectContaining({ event: "stop", step: "invite" })],
    });
    await expect(pauseLinkedInCampaign(owner.id, id, false)).rejects.toThrow(/stopped permanently/);
    await expect(recordLinkedIn(owner.id, { id: sam.id, version: sam.version, event: "sent" })).rejects.toThrow(/task changed/i);
    await expect(recordLinkedIn(owner.id, { id: sam.id, version: sam.version + 1, event: "sent" })).rejects.toThrow(/stopped permanently/);
  });
});
