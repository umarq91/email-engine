import { bodyToHtml, footerHtml, type Footer } from "@/lib/body";
import { cn } from "@/lib/utils";

/**
 * Renders a message the way recipients see it. Uses the same body→HTML conversion as the MIME
 * builder, which escapes everything except a small allow-list of tags.
 */
export function EmailPreview({
  from,
  to,
  subject,
  body,
  footer,
  className,
}: {
  from?: string;
  to?: string;
  subject: string;
  body: string;
  footer?: Footer | null;
  className?: string;
}) {
  return (
    <div className={cn("overflow-hidden rounded-2xl border bg-card", className)}>
      <div className="space-y-1 border-b px-4 py-3 text-sm">
        {from && (
          <div className="flex gap-2">
            <span className="w-14 shrink-0 text-muted-foreground">From</span>
            <span className="truncate">{from}</span>
          </div>
        )}
        {to && (
          <div className="flex gap-2">
            <span className="w-14 shrink-0 text-muted-foreground">To</span>
            <span className="truncate">{to}</span>
          </div>
        )}
        <div className="flex gap-2">
          <span className="w-14 shrink-0 text-muted-foreground">Subject</span>
          <span className="font-medium">{subject || <em className="font-normal text-muted-foreground">No subject</em>}</span>
        </div>
      </div>
      <div
        className="email-body px-4 py-4 text-sm leading-relaxed break-words [&_a]:text-brand [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_li]:ml-5 [&_ol]:list-decimal [&_p]:mb-3 [&_ul]:list-disc"
        dangerouslySetInnerHTML={{ __html: bodyToHtml(body) + (footer ? footerHtml(footer) : "") }}
      />
    </div>
  );
}
