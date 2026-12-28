import type { AddressInfo } from "node:net";
import { SMTPServer } from "smtp-server";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { encryptSecret } from "@/server/crypto";
import type { SendingAccount } from "@/server/db/schema";
import { buildMime } from "@/server/sending/mime";
import {
  classifySmtpError,
  describeAuthFailure,
  isValidAppPassword,
  normalizeAppPassword,
  sendViaSmtp,
  setSmtpTargetForTests,
  verifyAppPassword,
} from "@/server/sending/providers/gmail-smtp";
import { gmailProvider } from "@/server/sending/providers/gmail";
import { SendError } from "@/server/sending/providers/types";

const PASSWORD = "abcdefghijklmnop";
const now = new Date("2026-03-03T12:00:00Z");

type Received = { from: string; to: string[]; data: string };
let received: Received[] = [];
let rejectRecipient: string | null = null;
let server: SMTPServer;
let port: number;

beforeAll(async () => {
  server = new SMTPServer({
    authOptional: false,
    allowInsecureAuth: true,
    disabledCommands: ["STARTTLS"],
    logger: false,
    onAuth(auth, _session, cb) {
      if (auth.username === "me@gmail.test" && auth.password === PASSWORD) return cb(null, { user: auth.username });
      const err = Object.assign(new Error("Username and Password not accepted"), { responseCode: 535 });
      cb(err);
    },
    onRcptTo(address, _session, cb) {
      if (rejectRecipient && address.address === rejectRecipient) {
        return cb(Object.assign(new Error("550 5.1.1 The email account that you tried to reach does not exist"), { responseCode: 550 }));
      }
      cb();
    },
    onData(stream, session, cb) {
      const chunks: Buffer[] = [];
      stream.on("data", (c) => chunks.push(c));
      stream.on("end", () => {
        received.push({
          from: session.envelope.mailFrom ? session.envelope.mailFrom.address : "",
          to: session.envelope.rcptTo.map((r) => r.address),
          data: Buffer.concat(chunks).toString("utf8"),
        });
        cb();
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.server.address() as AddressInfo).port;
  setSmtpTargetForTests({ host: "127.0.0.1", port, secure: false, ignoreTLS: true });
});

afterEach(() => {
  received = [];
  rejectRecipient = null;
});

afterAll(async () => {
  setSmtpTargetForTests(null);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function account(password = PASSWORD): SendingAccount {
  return { id: "acc-1", provider: "gmail", authMethod: "app_password", email: "me@gmail.test", encryptedAppPassword: encryptSecret(password) } as SendingAccount;
}

function message() {
  return buildMime({
    messageId: "msg-1",
    from: { email: "me@gmail.test", name: "Me" },
    to: "lead@example.org",
    subject: "Hello there",
    body: "Hi, quick question.",
    footer: { unsubscribeUrl: "https://app.outreach-tests.io/u/x", unsubscribeText: "Unsubscribe", companyName: "Acme", postalAddress: "1 Real Street" },
    unsubscribePostUrl: "https://app.outreach-tests.io/api/unsubscribe/x",
  });
}

describe("app password handling", () => {
  it("accepts Google's spaced format and rejects anything else", () => {
    expect(normalizeAppPassword("abcd efgh ijkl mnop")).toBe(PASSWORD);
    expect(isValidAppPassword("abcd efgh ijkl mnop")).toBe(true);
    expect(isValidAppPassword(PASSWORD.toUpperCase())).toBe(true);
    expect(isValidAppPassword("my normal gmail password")).toBe(false);
    expect(isValidAppPassword("abcd efgh ijkl")).toBe(false);
    expect(isValidAppPassword("abcd efgh ijkl mnop q")).toBe(false);
  });
});

describe("SMTP delivery with an app password", () => {
  it("sends the exact message built by the platform to the right recipient", async () => {
    const built = message();
    const result = await gmailProvider.send(account(), built.raw, { messageId: "msg-1", to: "lead@example.org" });
    expect(result.simulated).toBe(false);
    expect(result.providerMessageId).toBeTruthy();
    expect(received).toHaveLength(1);
    expect(received[0].from).toBe("me@gmail.test");
    expect(received[0].to).toEqual(["lead@example.org"]);
    expect(received[0].data).toContain("Subject: Hello there");
    expect(received[0].data).toContain("List-Unsubscribe: <https://app.outreach-tests.io/api/unsubscribe/x>");
  });

  it("a wrong password is an auth failure that never mentions the password", async () => {
    const err = await sendViaSmtp(account("zzzzzzzzzzzzzzzz"), message().raw, { messageId: "msg-1", to: "lead@example.org" }).catch((e) => e);
    expect(err).toBeInstanceOf(SendError);
    expect(err.kind).toBe("auth");
    expect(JSON.stringify(err)).not.toContain("zzzzzzzzzzzzzzzz");
    expect(received).toHaveLength(0);
  });

  it("a rejected recipient is permanent, not retried", async () => {
    rejectRecipient = "lead@example.org";
    const err = await sendViaSmtp(account(), message().raw, { messageId: "msg-1", to: "lead@example.org" }).catch((e) => e);
    expect(err).toBeInstanceOf(SendError);
    expect(err.kind).toBe("permanent");
    expect(received).toHaveLength(0);
  });

  it("no stored password means reconnect, not a crash", async () => {
    const err = await sendViaSmtp({ ...account(), encryptedAppPassword: null }, message().raw, { messageId: "m", to: "lead@example.org" }).catch((e) => e);
    expect(err.kind).toBe("auth");
  });

  it("an unreachable server is transient: nothing was sent, so retrying is safe", async () => {
    setSmtpTargetForTests({ host: "127.0.0.1", port: 1, secure: false, ignoreTLS: true });
    try {
      const err = await sendViaSmtp(account(), message().raw, { messageId: "m", to: "lead@example.org" }).catch((e) => e);
      expect(err.kind).toBe("transient");
    } finally {
      setSmtpTargetForTests({ host: "127.0.0.1", port, secure: false, ignoreTLS: true });
    }
  });
});

describe("verifying a password when connecting", () => {
  it("accepts a working login", async () => {
    expect(await verifyAppPassword("me@gmail.test", "abcd efgh ijkl mnop")).toEqual({ ok: true });
  });
  it("explains a wrong password in plain words", async () => {
    const r = await verifyAppPassword("me@gmail.test", "zzzzzzzzzzzzzzzz");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toMatch(/app password/i);
      expect(r.error).not.toContain("zzzz");
    }
  });
});

describe("SMTP error classification", () => {
  const kind = (e: object) => classifySmtpError(e, now);
  it("auth failures need a reconnect", () => {
    expect(kind({ code: "EAUTH", responseCode: 535 }).kind).toBe("auth");
    expect(kind({ responseCode: 534, response: "534-5.7.9 Application-specific password required" }).kind).toBe("auth");
  });
  it("daily limit pauses for 24h; throttling pauses for 30 minutes", () => {
    const daily = kind({ responseCode: 550, response: "550 5.4.5 Daily user sending limit exceeded" });
    expect(daily.kind).toBe("rate_limited");
    expect(daily.retryAfter?.toISOString()).toBe("2026-03-04T12:00:00.000Z");
    const slow = kind({ responseCode: 421, response: "421 4.7.0 Try again later" });
    expect(slow.kind).toBe("rate_limited");
    expect(slow.retryAfter?.toISOString()).toBe("2026-03-03T12:30:00.000Z");
  });
  it("bad recipient is permanent; other 4xx is transient", () => {
    expect(kind({ responseCode: 550, response: "550 5.1.1 no such user" }).kind).toBe("permanent");
    expect(kind({ responseCode: 451, response: "451 4.3.0 Temporary problem" }).kind).toBe("transient");
  });
  it("network failures retry only if the body had not started", () => {
    expect(kind({ code: "ECONNECTION", command: "CONN" }).kind).toBe("transient");
    expect(kind({ code: "ETIMEDOUT", command: "RCPT TO" }).kind).toBe("transient");
    expect(kind({ code: "ETIMEDOUT", command: "DATA" }).kind).toBe("unknown_outcome");
    expect(kind({ code: "ESOCKET" }).kind).toBe("unknown_outcome");
  });
});

describe("explaining a refused login", () => {
  const bad = { responseCode: 535, response: "535-5.7.8 Username and Password not accepted. For more information, go to\n5.7.8  https://support.google.com/mail/?p=BadCredentials x - gsmtp" };
  it("quotes Google's own reply and the likely causes", () => {
    const msg = describeAuthFailure("me@gmail.com", bad, "abcdefghijklmnop");
    expect(msg).toContain("535 5.7.8 Username and Password not accepted");
    expect(msg).toMatch(/different Google account/);
    expect(msg).not.toMatch(/Workspace admin/);
  });
  it("points a custom-domain address at Workspace admin settings", () => {
    expect(describeAuthFailure("info@example.com", bad)).toMatch(/Workspace admin/);
  });
  it("tells apart an app-password-required reply and a browser sign-in request", () => {
    expect(describeAuthFailure("a@gmail.com", { responseCode: 534, response: "534-5.7.9 Application-specific password required." })).toMatch(/apppasswords/);
    expect(describeAuthFailure("a@gmail.com", { responseCode: 534, response: "534-5.7.14 Please log in via your web browser" })).toMatch(/browser/);
  });
  it("never echoes the password", () => {
    const msg = describeAuthFailure("a@gmail.com", { responseCode: 535, response: "535 5.7.8 bad abcdefghijklmnop" }, "abcdefghijklmnop");
    expect(msg).not.toContain("abcdefghijklmnop");
  });
});
