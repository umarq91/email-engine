/**
 * Things in the workspace that make real mail look untrustworthy to Gmail and to people.
 * Pure functions, so the setup guide, the campaign page and the email builder all judge the same way.
 */

/** True for an https address on a public-looking host. Localhost, private ranges and bare hostnames are not. */
export function isPublicHttpsUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host.includes(".") && !host.includes(":")) return false; // "localhost", "intranet"
  if (/(^|\.)(localhost|local|internal|lan|home|test|invalid|example)$/.test(host)) return false;
  if (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) return false;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return false;
  }
  return true;
}

/** An address that is obviously a stand-in ("1 Example Street"), which reads as fake to filters and to recipients. */
export function looksLikePlaceholderAddress(address: string): boolean {
  const a = address.toLowerCase();
  if (!a.trim()) return false;
  return /\b(example|sample|placeholder|dummy|lorem|ipsum|your (street|address)|123 (main|fake|test))\b/.test(a);
}

export type DeliverabilityIssue = {
  id: "public_url" | "placeholder_address" | "sender_name";
  title: string;
  detail: string;
  /** Where to fix it in the app. Absent when the fix is outside it (an environment variable). */
  href?: string;
  cta?: string;
};

export function deliverabilityIssues(input: { appUrl: string; postalAddress: string; accountsWithoutName: number; unsubscribeLine?: boolean }): DeliverabilityIssue[] {
  const out: DeliverabilityIssue[] = [];
  if (!isPublicHttpsUrl(input.appUrl) && input.unsubscribeLine === false) {
    out.push({
      id: "public_url",
      title: "Emails carry no way to unsubscribe",
      detail:
        "The unsubscribe line in Settings is empty and Email Engine isn’t on a public web address, so people have no way to opt out. Email providers and anti-spam laws expect one.",
      href: "/settings",
      cta: "Open settings",
    });
  } else if (!isPublicHttpsUrl(input.appUrl)) {
    out.push({
      id: "public_url",
      title: "Unsubscribe links do not work for recipients",
      detail:
        "Email Engine isn’t on a public web address yet, so the link wouldn’t open for anyone else. Emails ask people to reply “unsubscribe” instead. Your technical person can fix this by hosting it on a public https address and setting APP_URL to match.",
    });
  }
  if (looksLikePlaceholderAddress(input.postalAddress)) {
    out.push({
      id: "placeholder_address",
      title: "The postal address looks like a placeholder",
      detail: "A made-up address makes emails look like spam and breaks the rules on business email. Use the real address of your business.",
      href: "/settings",
      cta: "Edit the address",
    });
  }
  if (input.accountsWithoutName > 0) {
    out.push({
      id: "sender_name",
      title: input.accountsWithoutName === 1 ? "An email account has no sender name" : `${input.accountsWithoutName} email accounts have no sender name`,
      detail: "Emails without a name look less personal and land in spam more often. Add the name people will recognise, such as “Umar at Clipweavr”.",
      href: "/accounts",
      cta: "Open accounts",
    });
  }
  return out;
}
