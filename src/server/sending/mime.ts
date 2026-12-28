import { randomBytes } from "node:crypto";
import sanitizeHtml from "sanitize-html";
import { bodyToHtml as renderBodyHtml, bodyToText, escapeHtml, footerHtml, footerText, type Footer } from "@/lib/body";
import { emailDomain } from "@/lib/email";

export { bodyToText, escapeHtml, footerHtml, footerText, type Footer };

export function bodyToHtml(body: string): string {
  return sanitizeEmailHtml(renderBodyHtml(body));
}

/** Tags a template body may use. Everything else is stripped; attributes are allow-listed. */
const ALLOWED_TAGS = ["a", "b", "strong", "i", "em", "u", "br", "p", "ul", "ol", "li", "blockquote"];

export function sanitizeEmailHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: { a: ["href"] },
    allowedSchemes: ["http", "https", "mailto"],
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, target: "_blank", rel: "noopener" } }),
    },
    disallowedTagsMode: "discard",
  });
}

/** RFC 2047 encoded-word for non-ASCII header values. */
export function encodeHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ");
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

function formatAddress(name: string, email: string): string {
  const n = name.replace(/[\r\n"]/g, "").trim();
  if (!n) return email;
  return `${encodeHeader(n).includes("=?") ? encodeHeader(n) : `"${n}"`} <${email}>`;
}

function base64Lines(s: string): string {
  return Buffer.from(s, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");
}

export type BuildMimeInput = {
  messageId: string;
  from: { email: string; name: string };
  to: string;
  subject: string;
  body: string;
  /** Null for system messages such as an account test email: no unsubscribe or identity footer. */
  footer: Footer | null;
  /** The one-click endpoint. Null when it would not be reachable by recipients: the headers are then left out rather than pointing somewhere broken. */
  unsubscribePostUrl: string | null;
  date?: Date;
};

export type BuiltMime = { raw: string; rfcMessageId: string; text: string; html: string };

/** Build a multipart/alternative RFC 5322 message with unsubscribe headers. */
export function buildMime(input: BuildMimeInput): BuiltMime {
  if (/[\r\n]/.test(input.to) || /[\r\n]/.test(input.from.email)) throw new Error("Header injection attempt");
  const rfcMessageId = `<${input.messageId}.${randomBytes(4).toString("hex")}@${emailDomain(input.from.email) || "email-engine.local"}>`;
  const text = input.footer ? `${bodyToText(input.body)}\n\n${footerText(input.footer)}\n` : `${bodyToText(input.body)}\n`;
  const html =
    `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#111827">` +
    bodyToHtml(input.body) +
    (input.footer ? footerHtml(input.footer) : "") +
    `</body></html>`;
  const boundary = `ee_${randomBytes(12).toString("hex")}`;
  const headers = [
    `From: ${formatAddress(input.from.name, input.from.email)}`,
    `To: ${input.to}`,
    `Subject: ${encodeHeader(input.subject)}`,
    `Date: ${(input.date ?? new Date()).toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: ${rfcMessageId}`,
    ...(input.unsubscribePostUrl ? [`List-Unsubscribe: <${input.unsubscribePostUrl}>`, `List-Unsubscribe-Post: List-Unsubscribe=One-Click`] : []),
    `MIME-Version: 1.0`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const raw = [
    ...headers,
    "",
    `--${boundary}`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
    "",
    base64Lines(text),
    `--${boundary}`,
    `Content-Type: text/html; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
    "",
    base64Lines(html),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  return { raw, rfcMessageId, text, html };
}
