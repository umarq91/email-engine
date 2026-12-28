import { describe, expect, it } from "vitest";
import { CookieParseError, parseCookieJson } from "@/lib/linkedin-cookies";

const liAt = "AQEDAT".padEnd(40, "x");
const future = Math.floor(Date.now() / 1000) + 86_400;

describe("parseCookieJson", () => {
  it("keeps only allow-listed linkedin.com cookies from an extension export", () => {
    const out = parseCookieJson(JSON.stringify([
      { name: "li_at", value: liAt, domain: ".www.linkedin.com", expirationDate: future, httpOnly: true },
      { name: "JSESSIONID", value: '"ajax:123"', domain: ".www.linkedin.com" },
      { name: "_ga", value: "tracking", domain: ".linkedin.com" },
      { name: "li_rm", value: "evil", domain: ".example.com" },
    ]));
    expect(out.cookies.map((c) => c.name).sort()).toEqual(["JSESSIONID", "li_at"]);
    expect(out.cookies.find((c) => c.name === "JSESSIONID")!.value).toBe("ajax:123");
    expect(out.expiresAt?.getTime()).toBe(future * 1000);
  });

  it("accepts a plain name/value object", () => {
    expect(parseCookieJson(JSON.stringify({ li_at: liAt })).cookies).toHaveLength(1);
  });

  it.each([
    ["", /Paste/],
    ["not json", /valid JSON/],
    [JSON.stringify([{ name: "JSESSIONID", value: "ajax:1" }]), /li_at/],
    [JSON.stringify({ li_at: "short" }), /truncated/],
    [JSON.stringify([{ name: "li_at", value: liAt, expirationDate: 1000 }]), /expired/],
  ])("rejects %s", (input, message) => {
    expect(() => parseCookieJson(input)).toThrow(CookieParseError);
    expect(() => parseCookieJson(input)).toThrow(message);
  });

  it("rejects values that could inject into a Cookie header", () => {
    expect(() => parseCookieJson(JSON.stringify({ li_at: liAt + "; evil=1" }))).toThrow(/li_at/);
  });
});
