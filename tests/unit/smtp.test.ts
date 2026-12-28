import type { AddressInfo } from "node:net";
import { SMTPServer } from "smtp-server";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { encryptSecret } from "@/server/crypto";
import type { SendingAccount } from "@/server/db/schema";
import { buildMime } from "@/server/sending/mime";
import { getProvider, SendError } from "@/server/sending/providers";
import { describeSmtpFailure, setSmtpTransportOverrideForTests, validateSmtpHost, verifySmtpLogin } from "@/server/sending/providers/smtp";

const PASSWORD = "Correct Horse 9!";
let received: { from: string; to: string[]; data: string }[] = [];
let server: SMTPServer;
let port: number;
let seenAuth: { username: string; password: string }[] = [];

beforeAll(async () => {
  server = new SMTPServer({
    authOptional: false,
    allowInsecureAuth: true,
    disabledCommands: ["STARTTLS"],
    logger: false,
    onAuth(auth, _s, cb) {
      seenAuth.push({ username: String(auth.username), password: String(auth.password) });
      if (auth.username === "info@clip.test" && auth.password === PASSWORD) return cb(null, { user: auth.username });
      cb(Object.assign(new Error("Authentication failed"), { responseCode: 535 }));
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
});

afterEach(() => {
  received = [];
  seenAuth = [];
  setSmtpTransportOverrideForTests(null);
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Plain-text local server: stands in for a host that offers TLS. */
const plaintext = () => setSmtpTransportOverrideForTests({ host: "127.0.0.1", port, secure: false, requireTLS: false, ignoreTLS: true });
const settings = { host: "mail.clip.test", port: 587, username: "info@clip.test" };

function account(over: Partial<SendingAccount> = {}): SendingAccount {
  return {
    id: "acc-1",
    provider: "smtp",
    authMethod: "password",
    email: "info@clip.test",
    smtpHost: "mail.clip.test",
    smtpPort: 587,
    smtpUsername: null,
    encryptedAppPassword: encryptSecret(PASSWORD),
    ...over,
  } as SendingAccount;
}

const message = () =>
  buildMime({
    messageId: "m-1",
    from: { email: "info@clip.test", name: "Clip" },
    to: "lead@example.org",
    subject: "Hello there",
    body: "Hi.",
    footer: { unsubscribeUrl: "https://app.outreach-tests.io/u/x", unsubscribeText: "Unsubscribe", companyName: "Acme", postalAddress: "1 Real Street" },
    unsubscribePostUrl: "https://app.outreach-tests.io/api/unsubscribe/x",
  });

describe("mail server name", () => {
  it("accepts ordinary hostnames and normalises them", () => {
    expect(validateSmtpHost(" SMTP.Zoho.com. ")).toEqual({ ok: true, host: "smtp.zoho.com" });
    expect(validateSmtpHost("mail.my-company.co.uk")).toEqual({ ok: true, host: "mail.my-company.co.uk" });
  });
  it("refuses IP addresses and internal names so the server cannot be pointed inward", () => {
    for (const bad of ["127.0.0.1", "10.0.0.5", "localhost", "db.internal", "printer.local", "http://smtp.zoho.com", "smtp.zoho.com:465", "no spaces.com", "", "[::1]"]) {
      expect(validateSmtpHost(bad).ok, bad).toBe(false);
    }
  });
});

describe("checking a login when connecting", () => {
  it("accepts a working login and sends nothing", async () => {
    plaintext();
    expect(await verifySmtpLogin(settings, PASSWORD)).toEqual({ ok: true });
    expect(received).toHaveLength(0);
  });
  it("sends the username exactly as given, passwords with spaces and symbols intact", async () => {
    plaintext();
    await verifySmtpLogin(settings, PASSWORD);
    expect(seenAuth).toEqual([{ username: "info@clip.test", password: PASSWORD }]);
  });
  it("a wrong password is explained, quotes the server, and never repeats the password", async () => {
    plaintext();
    const r = await verifySmtpLogin(settings, "hunter2-secret");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain("mail.clip.test did not accept this login");
      expect(r.error).toContain("535");
      expect(r.error).not.toContain("hunter2-secret");
    }
  });
  it("an unreachable server says so instead of calling it a bad password", async () => {
    setSmtpTransportOverrideForTests({ host: "127.0.0.1", port: 1, secure: false, requireTLS: false, ignoreTLS: true });
    const r = await verifySmtpLogin(settings, PASSWORD);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Could not connect to mail\.clip\.test on port 587/);
  });
  it("never sends the login over an unencrypted connection on port 587", async () => {
    // The server offers no STARTTLS and the override leaves requireTLS on: the client must give up before AUTH.
    setSmtpTransportOverrideForTests({ host: "127.0.0.1", port });
    const r = await verifySmtpLogin(settings, PASSWORD);
    expect(r.ok).toBe(false);
    expect(seenAuth).toHaveLength(0);
  });
});

describe("explaining failures", () => {
  it("tells apart a missing host, a certificate mismatch and a wrong port", () => {
    expect(describeSmtpFailure(settings, { code: "EDNS", message: "getaddrinfo ENOTFOUND mail.clip.test" })).toMatch(/Could not find a mail server called mail\.clip\.test/);
    expect(describeSmtpFailure(settings, { code: "ESOCKET", message: "Hostname/IP does not match certificate's altnames" })).toMatch(/certificate/);
    expect(describeSmtpFailure(settings, { code: "ESOCKET", message: "wrong version number" })).toMatch(/465.*587/);
  });
});

describe("sending through a custom-domain mailbox", () => {
  it("delivers the exact message the platform built, from the mailbox address", async () => {
    plaintext();
    const built = message();
    const res = await getProvider("smtp").send(account(), built.raw, { messageId: "m-1", to: "lead@example.org" });
    expect(res.simulated).toBe(false);
    expect(received).toHaveLength(1);
    expect(received[0].from).toBe("info@clip.test");
    expect(received[0].to).toEqual(["lead@example.org"]);
    expect(received[0].data).toContain("List-Unsubscribe: <https://app.outreach-tests.io/api/unsubscribe/x>");
  });
  it("uses a separate username when one was stored", async () => {
    plaintext();
    const err = await getProvider("smtp").send(account({ smtpUsername: "info" }), message().raw, { messageId: "m", to: "lead@example.org" }).catch((e) => e);
    expect(err).toBeInstanceOf(SendError);
    expect(err.kind).toBe("auth");
    expect(seenAuth[0]?.username).toBe("info");
  });
  it("a changed password is an auth failure that never leaks it", async () => {
    plaintext();
    const err = await getProvider("smtp").send(account({ encryptedAppPassword: encryptSecret("old-password-1") }), message().raw, { messageId: "m", to: "lead@example.org" }).catch((e) => e);
    expect(err.kind).toBe("auth");
    expect(JSON.stringify(err)).not.toContain("old-password-1");
    expect(received).toHaveLength(0);
  });
  it("missing server details mean reconnect, not a crash", async () => {
    for (const over of [{ smtpHost: null }, { smtpPort: null }, { encryptedAppPassword: null }] as Partial<SendingAccount>[]) {
      const err = await getProvider("smtp").send(account(over), message().raw, { messageId: "m", to: "lead@example.org" }).catch((e) => e);
      expect(err.kind).toBe("auth");
    }
  });
});
