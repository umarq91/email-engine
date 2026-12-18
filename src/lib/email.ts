/** Local, deterministic email checks. No network lookups, no paid verification. */

const ATEXT = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]";
const LOCAL_RE = new RegExp(`^${ATEXT}+(?:\\.${ATEXT}+)*$`);
const LABEL_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;
const EXTRACT_RE = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

const ROLE_LOCAL_PARTS = new Set([
  "admin", "administrator", "billing", "careers", "contact", "enquiries", "hello", "help", "hr",
  "info", "inquiries", "jobs", "marketing", "media", "news", "no-reply", "noreply", "office",
  "postmaster", "press", "privacy", "sales", "security", "support", "team", "webmaster",
]);

/** Trim, drop "mailto:" and angle brackets, lower-case. Does not validate. */
export function normalizeEmail(input: string): string {
  let v = (input ?? "").trim();
  const angle = /<([^<>]+)>/.exec(v);
  if (angle) v = angle[1];
  v = v.replace(/^mailto:/i, "").trim();
  return v.toLowerCase();
}

export function isValidEmail(input: string): boolean {
  const email = normalizeEmail(input);
  if (!email || email.length > 254) return false;
  const at = email.lastIndexOf("@");
  if (at <= 0 || at !== email.indexOf("@")) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > 64 || !LOCAL_RE.test(local)) return false;
  const labels = domain.split(".");
  if (labels.length < 2) return false;
  if (!labels.every((l) => LABEL_RE.test(l))) return false;
  return TLD_RE.test(labels[labels.length - 1]);
}

/** All syntactically valid addresses found in free text, normalised and deduplicated. */
export function extractEmails(text: string): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const m of text.matchAll(EXTRACT_RE)) {
    const e = normalizeEmail(m[0].replace(/^[.'-]+|[.'-]+$/g, ""));
    if (isValidEmail(e) && !out.includes(e)) out.push(e);
  }
  return out;
}

export function emailDomain(email: string): string {
  const e = normalizeEmail(email);
  return e.slice(e.lastIndexOf("@") + 1);
}

export function isRoleAccount(email: string): boolean {
  const e = normalizeEmail(email);
  return ROLE_LOCAL_PARTS.has(e.slice(0, e.indexOf("@")));
}

/** Bare domain from user input like "https://www.Example.com/path" → "example.com". */
export function normalizeDomain(input: string): string {
  let v = (input ?? "").trim().toLowerCase();
  v = v.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "");
  v = v.split(/[/?#]/)[0].replace(/^@/, "");
  return v;
}
