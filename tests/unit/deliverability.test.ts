import { describe, expect, it } from "vitest";
import { footerHtml, footerText } from "@/lib/body";
import { deliverabilityIssues, isPublicHttpsUrl, looksLikePlaceholderAddress } from "@/lib/deliverability";
import { buildMime } from "@/server/sending/mime";

describe("isPublicHttpsUrl", () => {
  it.each(["https://app.clipweavr.com", "https://mail.example-corp.io/path", "https://8.8.8.8"])("accepts %s", (u) => expect(isPublicHttpsUrl(u)).toBe(true));
  it.each([
    "http://localhost:3000",
    "https://localhost",
    "http://app.clipweavr.com",
    "https://intranet",
    "https://127.0.0.1",
    "https://192.168.1.20",
    "https://10.0.0.5",
    "https://172.20.1.1",
    "https://app.local",
    "https://thing.test",
    "https://[::1]",
    "not a url",
  ])("rejects %s", (u) => expect(isPublicHttpsUrl(u)).toBe(false));
});

describe("looksLikePlaceholderAddress", () => {
  it("flags stand-ins and leaves real addresses alone", () => {
    expect(looksLikePlaceholderAddress("1 Example Street, London EC1A 1AA, United Kingdom")).toBe(true);
    expect(looksLikePlaceholderAddress("123 Main St, Springfield")).toBe(true);
    expect(looksLikePlaceholderAddress("Lorem ipsum")).toBe(true);
    expect(looksLikePlaceholderAddress("221 Baker Street, London NW1 6XE")).toBe(false);
    expect(looksLikePlaceholderAddress("")).toBe(false);
  });
});

describe("deliverabilityIssues", () => {
  it("reports each problem and nothing else", () => {
    const bad = deliverabilityIssues({ appUrl: "http://localhost:3000", postalAddress: "1 Example Street", accountsWithoutName: 2 });
    expect(bad.map((i) => i.id)).toEqual(["public_url", "placeholder_address", "sender_name"]);
    expect(deliverabilityIssues({ appUrl: "https://app.clipweavr.com", postalAddress: "221 Baker Street, London", accountsWithoutName: 0 })).toEqual([]);
  });
});

describe("emails without a public unsubscribe address", () => {
  const footer = { unsubscribeUrl: null, unsubscribeText: "Unsubscribe here:", companyName: "Co", postalAddress: "221 Baker Street" };
  const m = buildMime({ messageId: "abc", from: { email: "me@gmail.com", name: "" }, to: "ana@acme.io", subject: "Hi", body: "Hello", footer, unsubscribePostUrl: null });

  it("leaves out the unsubscribe headers instead of pointing at an unreachable page", () => {
    expect(m.raw).not.toContain("List-Unsubscribe");
  });
  it("asks people to reply rather than linking to a page they cannot open", () => {
    expect(footerText(footer)).toContain("reply with “unsubscribe”");
    expect(footerHtml(footer)).not.toContain("<a ");
    expect(m.text).toContain("221 Baker Street");
    expect(m.html).not.toContain("localhost");
  });
});
