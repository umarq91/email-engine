/**
 * Column detection and row normalisation for lead imports. Pure functions: they run in the
 * browser's import worker (for the preview) and again on the server (authoritative).
 */
import { extractEmails, isRoleAccount, isValidEmail, normalizeEmail } from "./email";
import { normalizeVariableName } from "./template";

export const LEAD_FIELDS = [
  { key: "email", label: "Email" },
  { key: "first_name", label: "First name" },
  { key: "last_name", label: "Last name" },
  { key: "full_name", label: "Full name" },
  { key: "company", label: "Company" },
  { key: "website", label: "Website" },
  { key: "job_title", label: "Job title" },
] as const;

export type LeadField = (typeof LEAD_FIELDS)[number]["key"];

/** What a source column maps to: a standard field, a custom field, or nothing. */
export type ColumnTarget = LeadField | "custom" | "ignore";
export type ColumnMapping = Record<string, ColumnTarget>;

const SYNONYMS: Record<LeadField, string[]> = {
  email: ["email", "emailaddress", "mail", "workemail", "businessemail", "contactemail", "emails", "emailid", "primaryemail"],
  first_name: ["firstname", "first", "givenname", "fname", "forename"],
  last_name: ["lastname", "last", "surname", "familyname", "lname"],
  full_name: ["name", "fullname", "contactname", "contact", "person", "displayname", "leadname"],
  company: ["company", "companyname", "organization", "organisation", "org", "account", "accountname", "business", "employer"],
  website: ["website", "url", "site", "domain", "web", "companywebsite", "homepage", "companydomain", "websiteurl", "companyurl"],
  job_title: ["title", "jobtitle", "position", "role", "designation", "job", "jobrole"],
};

const compact = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Custom-field key for a column header: "Favourite Product" → "favourite_product". */
export function customFieldKey(header: string): string {
  return normalizeVariableName(header) || "field";
}

/**
 * Guess a mapping from headers (and a sample of rows, to find an email column with an unhelpful
 * header). Each standard field is assigned to at most one column; the rest become custom fields.
 */
export function detectMapping(headers: string[], sample: Record<string, string>[] = []): ColumnMapping {
  const mapping: ColumnMapping = {};
  const taken = new Set<LeadField>();

  for (const h of headers) {
    const c = compact(h);
    const hit = (Object.keys(SYNONYMS) as LeadField[]).find((f) => !taken.has(f) && SYNONYMS[f].includes(c));
    if (hit) {
      mapping[h] = hit;
      taken.add(hit);
    } else {
      mapping[h] = h.trim() ? "custom" : "ignore";
    }
  }

  // Fuzzy header pass ("Work E-mail", "Company / Account").
  for (const h of headers) {
    if (mapping[h] !== "custom") continue;
    const c = compact(h);
    if (c.includes("linkedin") || c === "profileurl") continue;
    const fuzzy: [LeadField, RegExp][] = [
      ["email", /e?mail/],
      ["first_name", /first/],
      ["last_name", /(last|sur)name/],
      ["company", /(company|organi[sz]ation)/],
      ["website", /(website|domain|url)/],
      ["job_title", /(title|position)/],
    ];
    const hit = fuzzy.find(([f, re]) => !taken.has(f) && re.test(c));
    if (hit) {
      mapping[h] = hit[0];
      taken.add(hit[0]);
    }
  }

  // Content pass: a column where most sampled values are email addresses.
  if (!taken.has("email") && sample.length) {
    let best: { h: string; score: number } | null = null;
    for (const h of headers) {
      const values = sample.map((r) => r[h] ?? "").filter((v) => v.trim());
      if (!values.length) continue;
      const score = values.filter((v) => extractEmails(v).length > 0).length / values.length;
      if (score >= 0.5 && (!best || score > best.score)) best = { h, score };
    }
    if (best) {
      mapping[best.h] = "email";
      taken.add("email");
    }
  }
  return mapping;
}

export type LeadFlag =
  | "missing_email"
  | "invalid_email"
  | "email_extracted"
  | "role_account"
  | "missing_first_name"
  | "missing_company"
  | "duplicate_in_file";

export const FLAG_LABELS: Record<LeadFlag | "already_exists" | "suppressed", string> = {
  missing_email: "No email",
  invalid_email: "Invalid email",
  email_extracted: "Email found in other text",
  role_account: "Shared address (info@, sales@…)",
  missing_first_name: "No first name",
  missing_company: "No company",
  duplicate_in_file: "Duplicate in file",
  already_exists: "Already in leads",
  suppressed: "Do not email",
};

export type NormalizedLead = {
  rowNumber: number;
  email: string;
  emailValid: boolean;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  company: string | null;
  website: string | null;
  jobTitle: string | null;
  customFields: Record<string, string>;
  flags: LeadFlag[];
};

const HONORIFICS = new Set(["mr", "mrs", "ms", "miss", "mx", "dr", "prof", "sir"]);

function clean(v: string | undefined | null): string | null {
  if (v === undefined || v === null) return null;
  const s = String(v).replace(/\s+/g, " ").trim();
  return s ? s : null;
}

/** Fix ALL-CAPS / all-lower names only; leave mixed-case names ("McDonald", "de Vries") alone. */
export function tidyName(v: string | null): string | null {
  if (!v) return v;
  if (v !== v.toUpperCase() && v !== v.toLowerCase()) return v;
  return v.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

export function splitFullName(full: string): { first: string | null; last: string | null } {
  const parts = full.split(" ").filter(Boolean);
  while (parts.length > 1 && HONORIFICS.has(parts[0].toLowerCase().replace(/\.$/, ""))) parts.shift();
  if (!parts.length) return { first: null, last: null };
  return { first: parts[0], last: parts.length > 1 ? parts.slice(1).join(" ") : null };
}

export function normalizeWebsite(v: string | null): string | null {
  if (!v) return null;
  const raw = v.trim();
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) return raw;
    const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
    return `${url.protocol}//${url.hostname.toLowerCase()}${path}${url.search}`;
  } catch {
    return raw;
  }
}

/** Turn one raw row into a normalised lead with data-quality flags. */
export function normalizeRow(row: Record<string, string>, mapping: ColumnMapping, rowNumber: number): NormalizedLead {
  const std: Partial<Record<LeadField, string | null>> = {};
  const customFields: Record<string, string> = {};
  for (const [header, target] of Object.entries(mapping)) {
    const value = clean(row[header]);
    if (target === "ignore") continue;
    if (target === "custom") {
      if (value) customFields[customFieldKey(header)] = value;
      continue;
    }
    if (std[target] == null) std[target] = value;
  }

  const flags: LeadFlag[] = [];

  // Email: the mapped column first (also handles "Jane <jane@x.com>"), then any other column.
  let email = "";
  let emailValid = false;
  const mapped = std.email ?? "";
  const fromMapped = extractEmails(mapped);
  if (fromMapped.length) {
    email = fromMapped[0];
    emailValid = true;
    if (normalizeEmail(mapped) !== email) flags.push("email_extracted");
  } else if (mapped) {
    email = normalizeEmail(mapped);
    emailValid = isValidEmail(email);
  }
  if (!email) {
    for (const v of Object.values(row)) {
      const found = extractEmails(String(v ?? ""));
      if (found.length) {
        email = found[0];
        emailValid = true;
        flags.push("email_extracted");
        break;
      }
    }
  }
  if (!email) flags.push("missing_email");
  else if (!emailValid) flags.push("invalid_email");
  else if (isRoleAccount(email)) flags.push("role_account");

  let firstName = tidyName(std.first_name ?? null);
  let lastName = tidyName(std.last_name ?? null);
  let fullName = tidyName(std.full_name ?? null);
  if (fullName && !firstName) {
    const split = splitFullName(fullName);
    firstName = tidyName(split.first);
    lastName = lastName ?? tidyName(split.last);
  }
  if (!fullName && (firstName || lastName)) fullName = [firstName, lastName].filter(Boolean).join(" ");
  if (!firstName) flags.push("missing_first_name");

  const company = std.company ?? null;
  if (!company) flags.push("missing_company");

  return {
    rowNumber,
    email,
    emailValid,
    firstName,
    lastName,
    fullName,
    company,
    website: normalizeWebsite(std.website ?? null),
    jobTitle: std.job_title ?? null,
    customFields,
    flags,
  };
}

/** Normalise all rows and flag in-file duplicates (first occurrence wins). */
export function normalizeRows(rows: Record<string, string>[], mapping: ColumnMapping, firstRowNumber = 2): NormalizedLead[] {
  const seen = new Set<string>();
  return rows.map((r, i) => {
    const lead = normalizeRow(r, mapping, firstRowNumber + i);
    if (lead.email && lead.emailValid) {
      if (seen.has(lead.email)) lead.flags.push("duplicate_in_file");
      else seen.add(lead.email);
    }
    return lead;
  });
}

/** Rows that can never be imported (no usable address or a repeat of an earlier row). */
export function isImportable(lead: NormalizedLead): boolean {
  return Boolean(lead.email) && lead.emailValid && !lead.flags.includes("duplicate_in_file");
}

export const IMPORT_LIMITS = {
  maxFileBytes: 50 * 1024 * 1024,
  maxRows: 100_000,
  chunkSize: 1_000,
  maxColumns: 200,
  maxCellLength: 5_000,
} as const;
