import { describe, expect, it } from "vitest";
import { matchLinkedInExport } from "@/lib/linkedin-sync";
import type { Person } from "@/lib/linkedin-types";

const sender = "https://www.linkedin.com/in/sender";
const lead = "https://www.linkedin.com/in/lead";
const second = "https://www.linkedin.com/in/second";
const p: Person = {
  profileUrl: lead, firstName: "", lastName: "", company: "", email: "", connected: false,
  id: "person", step: "waiting", dueAt: "2026-01-03T00:00:00Z", version: 6, blocked: false,
  leadId: null, handedOffAt: null, automationError: null,
  history: [{ step: "invite", event: "sent", at: "2026-01-01T12:00:00Z", subject: "", body: "" }],
};
const now = Date.parse("2026-01-03T00:00:00Z");
const messages = "CONVERSATION ID,SENDER PROFILE URL,RECIPIENT PROFILE URLS,DATE,CONTENT";
const reply = `A,${lead},${sender},2026-01-01 12:00:01 UTC,"private,\nreply"`;
const sync = (csv: string, person = p) => matchLinkedInExport(csv, sender, [person], now);

describe("LinkedIn activity export reconciliation", () => {
  it("skips intro notes and previews a single update per waiting or uninvited person", () => {
    const csv = `\ufeffNotes:\r\nExport instructions, ignore.\r\n\r\nFirst Name,URL,Connected On\r\nTest,linkedin.com/in/LEAD/?a=1,2 Jan 2026\r\nTest,${lead},2 Jan 2026`;
    const expected = [{ id: "person", version: 6, event: "accepted" }];
    expect(sync(csv)).toEqual(expected);
    expect(sync(csv, { ...p, step: "invite" })).toEqual(expected);
    expect(sync(csv, { ...p, step: "message" })).toEqual([]);
    expect(sync(csv, { ...p, blocked: true })).toEqual([]);
    expect(sync(`URL,Connected On\n${lead},`)).toEqual([]);
  });

  it("matches incoming replies once without exposing content", () => {
    const csv = [messages, reply, reply].join("\n");
    expect(sync(csv, { ...p, step: "done" })).toEqual([{ id: "person", version: 6, event: "replied" }]);
    expect(sync(csv.replace("DATE", "DATE (UTC)").replaceAll(" UTC", ""))).toHaveLength(1);
    expect(sync(csv, { ...p, history: [] })).toEqual([]);
    expect(sync(csv, { ...p, history: [...p.history, { ...p.history[0], at: "2026-01-02T00:00:00Z" }] })).toEqual([]);
    expect(sync(csv, { ...p, blocked: true })).toEqual([]);
    expect(sync(csv, { ...p, step: "replied" })).toEqual([]);
    expect(sync(csv, { ...p, step: "stopped" })).toEqual([]);
    expect(sync(csv, { ...p, handedOffAt: "2026-01-02T00:00:00Z" })).toEqual([]);
  });

  it("rejects stale, missing, malformed or future timestamps", () => {
    for (const date of ["", "2026-01-01 12:00:00 UTC", "2026-01-01 12:00:01 PST", "bad", "2026-01-04T12:00:00Z"]) {
      expect(sync(messages + "\n" + reply.replace("2026-01-01 12:00:01 UTC", date))).toEqual([]);
    }
  });

  it("ignores outgoing, unrelated or multi-person messages, including other rows in a group", () => {
    for (const row of [
      reply.replace(lead + "," + sender, sender + "," + lead),
      reply.replace(sender, second),
      reply.replace(sender, '"' + sender + "," + second + '"'),
      reply.replace(sender, sender + "?a=1;" + second),
      reply + "\n" + reply.replace(lead, second),
      reply + "\n" + reply.replace(sender, sender + " " + second),
    ]) expect(sync(messages + "\n" + row)).toEqual([]);
  });

  it("fails with a header hint for an unrelated CSV and rejects malformed data", () => {
    expect(() => sync("name,email\nJohn,private")).toThrow("Connected On");
    expect(() => sync(messages + "\nA,B,C")).toThrow("same number");
  });
});
