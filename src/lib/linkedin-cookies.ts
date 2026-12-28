// Parses a pasted LinkedIn cookie export. Pure (no I/O), so it is shared by the client preview and the server.

/** Only these cookies are kept; everything else in the export is discarded before storage. */
export const KEPT_COOKIES = ["li_at", "JSESSIONID", "li_rm", "lidc", "bcookie", "bscookie", "liap"] as const;
export const MAX_COOKIE_JSON = 32_000;

export type StoredCookie = { name: string; value: string; domain: string; path: string; expires: number | null; secure: boolean; httpOnly: boolean };
export type ParsedCookies = { cookies: StoredCookie[]; expiresAt: Date | null };

export class CookieParseError extends Error {}

function isLinkedInDomain(domain: string) {
  const d = domain.replace(/^\./, "").toLowerCase();
  return d === "linkedin.com" || d.endsWith(".linkedin.com");
}

/**
 * Accepts the JSON array exported by cookie-manager extensions (Cookie-Editor, EditThisCookie) or a plain
 * `{ "li_at": "..." }` object. Requires a `li_at` session cookie.
 */
export function parseCookieJson(input: string): ParsedCookies {
  const text = input.trim();
  if (!text) throw new CookieParseError("Paste the cookie JSON exported from your logged-in LinkedIn tab.");
  if (text.length > MAX_COOKIE_JSON) throw new CookieParseError("That is too large to be a cookie export. Export only linkedin.com cookies.");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new CookieParseError("That isn't valid JSON. Export the cookies as JSON and paste the whole thing.");
  }

  const entries: Record<string, unknown>[] = Array.isArray(raw)
    ? raw.filter((c): c is Record<string, unknown> => typeof c === "object" && c !== null)
    : raw && typeof raw === "object" && Array.isArray((raw as { cookies?: unknown }).cookies)
      ? (raw as { cookies: Record<string, unknown>[] }).cookies
      : raw && typeof raw === "object"
        ? Object.entries(raw).map(([name, value]) => ({ name, value }))
        : [];

  const kept = new Map<string, StoredCookie>();
  for (const e of entries) {
    const name = typeof e.name === "string" ? e.name : "";
    const value = typeof e.value === "string" ? e.value.replace(/^"|"$/g, "") : "";
    if (!(KEPT_COOKIES as readonly string[]).includes(name) || !value || /[\s;\r\n]/.test(value)) continue;
    const domain = typeof e.domain === "string" && e.domain ? e.domain : ".linkedin.com";
    if (!isLinkedInDomain(domain)) continue;
    const exp = typeof e.expirationDate === "number" ? e.expirationDate : typeof e.expires === "number" ? e.expires : null;
    kept.set(name, {
      name, value, domain, path: typeof e.path === "string" ? e.path : "/",
      expires: exp && exp > 0 ? Math.floor(exp) : null,
      secure: e.secure !== false, httpOnly: e.httpOnly === true,
    });
  }

  const liAt = kept.get("li_at");
  if (!liAt) throw new CookieParseError("No li_at cookie found for linkedin.com. Export while logged in and include it.");
  if (liAt.value.length < 20) throw new CookieParseError("The li_at cookie looks truncated. Copy its full value.");
  if (liAt.expires && liAt.expires * 1000 <= Date.now()) throw new CookieParseError("The li_at cookie has already expired. Log in again and re-export.");
  return { cookies: [...kept.values()], expiresAt: liAt.expires ? new Date(liAt.expires * 1000) : null };
}
