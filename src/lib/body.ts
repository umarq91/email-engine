/**
 * Email body rendering shared by the review UI preview and the MIME builder, so what a reviewer
 * approves is exactly what is sent. The server additionally runs the HTML through sanitize-html.
 */

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;

const SIMPLE_TAGS = "b|strong|i|em|u|br|p|ul|ol|li|blockquote";

/**
 * Message body → safe HTML. The body is plain text in which a small set of tags is recognised
 * (<b>, <i>, <a href>, <p>, lists…). Everything else — including any markup inside lead data —
 * is shown literally. Newlines become paragraphs/line breaks; bare URLs become links.
 */
export function bodyToHtml(body: string): string {
  let html = escapeHtml(body.replace(/\r\n/g, "\n"));
  html = html
    .replace(new RegExp(`&lt;(\\/?)(${SIMPLE_TAGS})\\s*\\/?&gt;`, "gi"), "<$1$2>")
    .replace(/&lt;a\s+href=(?:&quot;|&#39;)(https?:\/\/[^\s]*?|mailto:[^\s]*?)(?:&quot;|&#39;)\s*&gt;/gi, '<a href="$1">')
    .replace(/&lt;\/a&gt;/gi, "</a>");
  if (!/<(p|ul|ol|blockquote)>/i.test(html)) {
    html = html
      .split(/\n{2,}/)
      .map((para) => `<p>${para.replace(/\n/g, "<br>")}</p>`)
      .join("");
  } else {
    html = html.replace(/\n/g, "<br>");
  }
  // Autolink bare URLs that are not already inside an anchor.
  html = html.replace(/(<a\b[^>]*>.*?<\/a>)|(\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/gi, (m, anchor, url) =>
    anchor ? m : `<a href="${url}">${url}</a>`,
  );
  return html;
}

/** Message body → plain text: recognised tags removed, links kept as "text (url)". */
export function bodyToText(body: string): string {
  return body
    .replace(/\r\n/g, "\n")
    .replace(/<a\s+href=["']([^"']*)["']\s*>(.*?)<\/a>/gi, (_m, href: string, text: string) =>
      text.trim() && text.trim() !== href ? `${text} (${href})` : href,
    )
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\s*>/gi, "- ")
    .replace(/<\/(p|li|blockquote)\s*>/gi, "\n")
    .replace(new RegExp(`<\\/?(${SIMPLE_TAGS})\\s*\\/?>`, "gi"), "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}


export function containsUrl(body: string): boolean {
  URL_RE.lastIndex = 0;
  return URL_RE.test(body);
}

/** `unsubscribeUrl` is null when there is no public address to link to; the footer then asks people to reply instead of linking to a page they cannot open. */
export type Footer = { unsubscribeUrl: string | null; unsubscribeText: string; companyName: string; postalAddress: string };

const REPLY_TO_UNSUBSCRIBE = "If you’d prefer not to hear from us again, just reply with “unsubscribe”.";

/** An empty unsubscribe line in Settings leaves the visible opt-out line out of the footer. */
const showsUnsubscribe = (f: Footer) => f.unsubscribeText.trim() !== "";

export function footerText(f: Footer): string {
  const lines = ["--"];
  if (showsUnsubscribe(f)) lines.push(f.unsubscribeUrl ? `${f.unsubscribeText} ${f.unsubscribeUrl}` : REPLY_TO_UNSUBSCRIBE);
  const identity = [f.companyName, f.postalAddress].map((s) => s.trim()).filter(Boolean).join(", ");
  if (identity) lines.push(identity);
  return lines.join("\n");
}

export function footerHtml(f: Footer): string {
  const identity = [f.companyName, f.postalAddress].map((s) => s.trim()).filter(Boolean).join(", ");
  const parts: string[] = [];
  if (showsUnsubscribe(f)) {
    parts.push(f.unsubscribeUrl ? `${escapeHtml(f.unsubscribeText)} <a href="${escapeHtml(f.unsubscribeUrl)}" style="color:#6b7280">Unsubscribe</a>` : escapeHtml(REPLY_TO_UNSUBSCRIBE));
  }
  if (identity) parts.push(escapeHtml(identity).replace(/\n/g, ", "));
  if (!parts.length) return "";
  return `<p style="margin-top:24px;color:#6b7280;font-size:12px;line-height:1.5">${parts.join("<br>")}</p>`;
}

