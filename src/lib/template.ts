/**
 * Deterministic template engine.
 *
 *   {{first_name}}                      → lead value, or "" (reported as missing)
 *   {{ first_name | default: "there" }} → lead value, or the fallback
 *   {{Company Name}}                    → normalised to company_name
 *
 * No logic, loops or code execution: a template is text plus variable slots.
 */

export const STANDARD_VARIABLES = [
  "first_name",
  "last_name",
  "full_name",
  "email",
  "company",
  "website",
  "job_title",
] as const;

export type StandardVariable = (typeof STANDARD_VARIABLES)[number];

export type TemplateSegment =
  | { type: "text"; value: string }
  | { type: "variable"; name: string; fallback?: string; raw: string; start: number };

export type TemplateError = { message: string; index: number };

export type ParsedTemplate = { segments: TemplateSegment[]; errors: TemplateError[] };

export type RenderResult = {
  output: string;
  /** Variables that resolved to nothing and had no fallback (deduplicated, in order of appearance). */
  missing: string[];
  /** Every variable referenced (deduplicated). */
  used: string[];
  errors: TemplateError[];
};

const NAME_RE = /^[a-z_][a-z0-9_]*$/;
const INNER_RE = /^\s*([^|]+?)\s*(?:\|\s*([a-zA-Z_]+)\s*(?::\s*(?:"([^"]*)"|'([^']*)'))?\s*)?$/;

/** "First Name" / "first-name" / "FIRST_NAME" → "first_name". */
export function normalizeVariableName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s\-.]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function parseTemplate(source: string): ParsedTemplate {
  const segments: TemplateSegment[] = [];
  const errors: TemplateError[] = [];
  let i = 0;
  let textStart = 0;

  const pushText = (end: number) => {
    if (end > textStart) segments.push({ type: "text", value: source.slice(textStart, end) });
  };

  while (i < source.length) {
    const open = source.indexOf("{{", i);
    if (open === -1) break;
    const close = source.indexOf("}}", open + 2);
    const nextOpen = source.indexOf("{{", open + 2);
    if (close === -1 || (nextOpen !== -1 && nextOpen < close)) {
      errors.push({ message: "Unclosed variable: '{{' without a matching '}}'", index: open });
      i = open + 2;
      continue;
    }
    const raw = source.slice(open, close + 2);
    const inner = source.slice(open + 2, close);
    const m = INNER_RE.exec(inner);
    if (!m) {
      errors.push({ message: `Invalid variable "${raw}"`, index: open });
      i = close + 2;
      continue;
    }
    const name = normalizeVariableName(m[1]);
    const filter = m[2];
    const fallback = m[3] ?? m[4];
    if (!name || !NAME_RE.test(name)) {
      errors.push({ message: `Invalid variable name in "${raw}"`, index: open });
      i = close + 2;
      continue;
    }
    if (filter !== undefined && filter !== "default") {
      errors.push({ message: `Unknown filter "${filter}" in "${raw}" (only "default" is supported)`, index: open });
      i = close + 2;
      continue;
    }
    if (filter === "default" && fallback === undefined) {
      errors.push({ message: `"default" needs a quoted value, e.g. {{${name} | default: "there"}}`, index: open });
      i = close + 2;
      continue;
    }
    pushText(open);
    segments.push({ type: "variable", name, fallback, raw, start: open });
    i = close + 2;
    textStart = i;
  }
  pushText(source.length);
  return { segments, errors };
}

export type VariableValues = Record<string, string | null | undefined>;

export type RenderOptions = {
  /** Applied to substituted values only (e.g. HTML escaping); template text is left untouched. */
  escape?: (value: string) => string;
};

export function renderTemplate(source: string, values: VariableValues, options: RenderOptions = {}): RenderResult {
  const { segments, errors } = parseTemplate(source);
  const missing: string[] = [];
  const used: string[] = [];
  let output = "";

  // Keep invalid tags visible instead of silently dropping text.
  if (errors.length) {
    return { output: source, missing, used: listVariables(source), errors };
  }

  for (const seg of segments) {
    if (seg.type === "text") {
      output += seg.value;
      continue;
    }
    if (!used.includes(seg.name)) used.push(seg.name);
    const value = (values[seg.name] ?? "").toString().trim();
    if (value) {
      output += options.escape ? options.escape(value) : value;
    } else if (seg.fallback !== undefined) {
      output += options.escape ? options.escape(seg.fallback) : seg.fallback;
    } else if (!missing.includes(seg.name)) {
      missing.push(seg.name);
    }
  }
  return { output, missing, used, errors };
}

/** Names of all variables referenced by a template (normalised, deduplicated). */
export function listVariables(source: string): string[] {
  const out: string[] = [];
  for (const seg of parseTemplate(source).segments) {
    if (seg.type === "variable" && !out.includes(seg.name)) out.push(seg.name);
  }
  return out;
}

/** Variables with no fallback: these must have data for every lead or the message is flagged. */
export function requiredVariables(source: string): string[] {
  const out: string[] = [];
  for (const seg of parseTemplate(source).segments) {
    if (seg.type === "variable" && seg.fallback === undefined && !out.includes(seg.name)) out.push(seg.name);
  }
  return out;
}

export type LeadLike = {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  company?: string | null;
  website?: string | null;
  jobTitle?: string | null;
  customFields?: Record<string, string> | null;
};

/** Variable map for a lead: standard fields plus every custom field (keys normalised). */
export function leadVariables(lead: LeadLike): VariableValues {
  const full =
    lead.fullName?.trim() || [lead.firstName?.trim(), lead.lastName?.trim()].filter(Boolean).join(" ") || "";
  const vars: VariableValues = {};
  for (const [k, v] of Object.entries(lead.customFields ?? {})) {
    vars[normalizeVariableName(k)] = v;
  }
  // Standard fields win over custom fields with the same name.
  Object.assign(vars, {
    first_name: lead.firstName ?? "",
    last_name: lead.lastName ?? "",
    full_name: full,
    email: lead.email,
    company: lead.company ?? "",
    website: lead.website ?? "",
    job_title: lead.jobTitle ?? "",
  });
  return vars;
}

/** Render subject and body for one lead. */
export function personalize(
  template: { subject: string; body: string },
  lead: LeadLike,
): { subject: string; body: string; missing: string[]; errors: TemplateError[] } {
  const values = leadVariables(lead);
  const s = renderTemplate(template.subject, values);
  const b = renderTemplate(template.body, values);
  const missing = [...s.missing];
  for (const m of b.missing) if (!missing.includes(m)) missing.push(m);
  return {
    subject: s.output.replace(/\s+/g, " ").trim(),
    body: b.output,
    missing,
    errors: [...s.errors, ...b.errors],
  };
}
