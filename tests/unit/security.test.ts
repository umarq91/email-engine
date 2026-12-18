import { describe, expect, it } from "vitest";
import { bodyToHtml as rawBodyToHtml, bodyToText, containsUrl } from "@/lib/body";
import { decryptSecret, encryptSecret, hashPassword, sha256, signValue, verifySignedValue, verifyPassword } from "@/server/crypto";
import { buildMime, encodeHeader, sanitizeEmailHtml } from "@/server/sending/mime";
import { matchesSuppression, parseSuppressionInput } from "@/server/suppression";

describe("token encryption", () => {
  it("round-trips and never contains the plaintext", () => {
    const enc = encryptSecret("1//refresh-token-value");
    expect(enc).not.toContain("refresh-token-value");
    expect(enc.startsWith("v1.")).toBe(true);
    expect(decryptSecret(enc)).toBe("1//refresh-token-value");
  });
  it("uses a fresh IV each time", () => {
    expect(encryptSecret("x")).not.toBe(encryptSecret("x"));
  });
  it("rejects tampered ciphertext and wrong keys", () => {
    const enc = encryptSecret("secret");
    const parts = enc.split(".");
    const ct = Buffer.from(parts[3], "base64url");
    ct[0] ^= 1;
    parts[3] = ct.toString("base64url");
    expect(() => decryptSecret(parts.join("."))).toThrow();
    expect(() => decryptSecret(enc, Buffer.alloc(32, 9))).toThrow();
  });
});

describe("signed values", () => {
  it("verifies only for the same purpose and untampered values", () => {
    const t = signValue("unsubscribe", "msg-1");
    expect(verifySignedValue("unsubscribe", t)).toBe("msg-1");
    expect(verifySignedValue("oauth", t)).toBeNull();
    expect(verifySignedValue("unsubscribe", t.slice(0, -2) + "xx")).toBeNull();
    expect(verifySignedValue("unsubscribe", "garbage")).toBeNull();
  });
});

describe("passwords", () => {
  it("hashes with a salt and verifies", async () => {
    const a = await hashPassword("correct horse battery");
    const b = await hashPassword("correct horse battery");
    expect(a).not.toBe(b);
    expect(await verifyPassword("correct horse battery", a)).toBe(true);
    expect(await verifyPassword("wrong", a)).toBe(false);
    expect(sha256("x")).toHaveLength(64);
  });
});

describe("email body rendering", () => {
  it("escapes lead values and strips unsafe markup, keeping simple formatting", () => {
    const html = rawBodyToHtml('Hi <b>A&B <Co></b>\n\n<script>alert(1)</script><img src=x onerror=alert(1)> <a href="javascript:alert(1)">x</a> <a href="https://acme.io">site</a>');
    expect(html).toContain("<b>A&amp;B &lt;Co&gt;</b>");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toMatch(/href="javascript/);
    expect(html).toContain('<a href="https://acme.io"');
  });
  it("sanitises arbitrary HTML", () => {
    const html = sanitizeEmailHtml('<p onclick="x()">Hi</p><iframe src="https://evil"></iframe><style>*{}</style>');
    expect(html).toBe("<p>Hi</p>");
  });
  it("produces a plain-text alternative", () => {
    expect(bodyToText("Hello <b>there</b><br>bye")).toBe("Hello there\nbye");
    expect(containsUrl("see https://acme.io")).toBe(true);
    expect(containsUrl("no links")).toBe(false);
  });
});

describe("MIME builder", () => {
  const base = {
    messageId: "abc",
    from: { email: "me@sender.io", name: "Me, Sender" },
    to: "ana@acme.io",
    subject: "Quick question — über",
    body: "Hi Ana",
    footer: { unsubscribeUrl: "https://app.example.test/u/t", unsubscribeText: "Unsubscribe", companyName: "Co", postalAddress: "1 Main St" },
    unsubscribePostUrl: "https://app.example.test/api/unsubscribe/t",
  };

  it("includes one-click unsubscribe headers, footer and a Message-ID", () => {
    const m = buildMime(base);
    expect(m.raw).toContain("List-Unsubscribe: <https://app.example.test/api/unsubscribe/t>");
    expect(m.raw).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
    expect(m.rfcMessageId).toMatch(/^<abc\.[0-9a-f]{8}@sender\.io>$/);
    expect(m.text).toContain("1 Main St");
    expect(m.html).toContain("https://app.example.test/u/t");
    expect(m.raw).toContain(`Subject: ${encodeHeader(base.subject)}`);
    expect(encodeHeader(base.subject)).toMatch(/^=\?UTF-8\?B\?/);
    expect(encodeHeader("plain")).toBe("plain");
  });

  it("refuses header injection", () => {
    expect(() => buildMime({ ...base, to: "a@b.io\r\nBcc: x@y.io" })).toThrow();
    const m = buildMime({ ...base, subject: "Hi\r\nBcc: x@y.io" });
    expect(m.raw).not.toMatch(/^Bcc:/m);
  });
});

describe("suppression matching", () => {
  const list = [
    { kind: "email" as const, value: "ana@acme.io" },
    { kind: "domain" as const, value: "blocked.com" },
  ];
  it("matches addresses case-insensitively, domains and subdomains", () => {
    expect(matchesSuppression("ANA@acme.io", list)?.value).toBe("ana@acme.io");
    expect(matchesSuppression("bob@blocked.com", list)?.kind).toBe("domain");
    expect(matchesSuppression("bob@mail.blocked.com", list)?.kind).toBe("domain");
    expect(matchesSuppression("bob@notblocked.com", list)).toBeNull();
    expect(matchesSuppression("bob@acme.io", list)).toBeNull();
  });
  it("parses pasted lists", () => {
    const r = parseSuppressionInput("Ana@Acme.io, @blocked.com\nexample.org; not@valid");
    expect(r.entries).toEqual([
      { kind: "email", value: "ana@acme.io" },
      { kind: "domain", value: "blocked.com" },
      { kind: "domain", value: "example.org" },
    ]);
    expect(r.invalid).toEqual(["not@valid"]);
  });
});
