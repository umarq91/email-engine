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

export function deliverabilityIssues(input: { appUrl: string; postalAddress: string; accountsWithoutName: number }): DeliverabilityIssue[] {
  const out: DeliverabilityIssue[] = [];
  if (!isPublicHttpsUrl(input.appUrl)) {
    out.push({
      id: "public_url",
      title: "Unsubscribe links do not work for recipients",
      detail:
        "APP_URL is not a public https address, so the unsubscribe link would point at your own computer. Emails go out without the one-click unsubscribe header and say to reply “unsubscribe” instead. Deploy the app on a public https address and set APP_URL in .env to it, then restart.",
    });
  }
  if (looksLikePlaceholderAddress(input.postalAddress)) {
    out.push({
      id: "placeholder_address",
      title: "The postal address looks like a placeholder",
      detail: "A made-up address in the footer reads as spam to filters and breaks the rules on commercial email. Use the real address of your business.",
      href: "/settings",
      cta: "Edit the address",
    });
  }
  if (input.accountsWithoutName > 0) {
    out.push({
      id: "sender_name",
      title: input.accountsWithoutName === 1 ? "A sending account has no display name" : `${input.accountsWithoutName} sending accounts have no display name`,
      detail: "Mail from a bare address looks less personal and is judged harder. Add the name people will recognise, such as “Umar at Clipweavr”.",
      href: "/accounts",
      cta: "Open accounts",
    });
  }
  return out;
}
