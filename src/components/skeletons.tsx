import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * Placeholders shaped like the real pages, so nothing jumps when the data arrives.
 * They only hold space: no text, no fake numbers. Screen readers get one "Loading" status
 * from the wrapper instead of a hundred empty boxes.
 */

export function PageSkeleton({ label = "Loading", className, children }: { label?: string; className?: string; children: React.ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** Matches PageHeader: optional back pill, a title, a description line and action buttons. */
export function HeaderSkeleton({ back, actions = 1, description = true }: { back?: boolean; actions?: number; description?: boolean }) {
  return (
    <div className="mb-6 space-y-3" aria-hidden>
      {back && <Skeleton className="h-6 w-28 rounded-full" />}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-2.5">
          <Skeleton className="h-8 w-56 max-w-full" />
          {description && <Skeleton className="h-4 w-96 max-w-full" />}
        </div>
        {actions > 0 && (
          <div className="flex gap-2">
            {Array.from({ length: actions }, (_, i) => (
              <Skeleton key={i} className="h-9 w-28 rounded-full" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function StatsSkeleton({ count = 4, className }: { count?: number; className?: string }) {
  return (
    <div className={cn("grid grid-cols-2 gap-4 lg:grid-cols-4", className)} aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <Card key={i}>
          <CardContent className="space-y-3">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-9 w-20" />
            <Skeleton className="h-3 w-32" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/** A row of filter pills and a search box, as on the leads, review and campaign lists. */
export function ToolbarSkeleton({ pills = 5 }: { pills?: number }) {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between" aria-hidden>
      <div className="flex gap-2 overflow-hidden">
        {Array.from({ length: pills }, (_, i) => (
          <Skeleton key={i} className="h-8 w-20 rounded-full" />
        ))}
      </div>
      <Skeleton className="h-9 w-full rounded-full md:w-72" />
    </div>
  );
}

/** A table card: header cells plus rows with varied widths so it reads as real data. */
export function TableSkeleton({ columns = 5, rows = 8, className }: { columns?: number; rows?: number; className?: string }) {
  const widths = ["w-40", "w-24", "w-32", "w-20", "w-28", "w-16"];
  return (
    <Card className={cn("gap-0 py-0", className)} aria-hidden>
      <div className="flex items-center gap-6 border-b px-5 py-3.5">
        {Array.from({ length: columns }, (_, c) => (
          <Skeleton key={c} className={cn("h-3.5", c === 0 ? "w-36" : "w-16", c === 0 ? "flex-none" : "")} />
        ))}
      </div>
      <div className="divide-y">
        {Array.from({ length: rows }, (_, r) => (
          <div key={r} className="flex items-center gap-6 px-5 py-4">
            {Array.from({ length: columns }, (_, c) => (
              <Skeleton key={c} className={cn("h-4", c === 0 ? "w-36 flex-none" : widths[(r + c) % widths.length])} />
            ))}
          </div>
        ))}
      </div>
    </Card>
  );
}

/** A grid of cards with a title, a couple of lines and a footer row. */
export function CardGridSkeleton({ count = 6, className }: { count?: number; className?: string }) {
  return (
    <div className={cn("grid gap-3 sm:grid-cols-2 xl:grid-cols-3", className)} aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <Card key={i}>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-3/4" />
            <div className="flex gap-2 pt-1">
              <Skeleton className="h-6 w-20 rounded-full" />
              <Skeleton className="h-6 w-16 rounded-full" />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/** Stacked form cards: a heading, a description and a few labelled fields each. */
export function FormCardsSkeleton({ cards = 3, fields = 3 }: { cards?: number; fields?: number }) {
  return (
    <div className="space-y-6" aria-hidden>
      {Array.from({ length: cards }, (_, i) => (
        <Card key={i}>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-3.5 w-80 max-w-full" />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {Array.from({ length: fields }, (_, f) => (
                <div key={f} className={cn("space-y-2", f === 0 && fields % 2 === 1 && "md:col-span-2")}>
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="h-9 w-full rounded-lg" />
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/** Rows with a checkbox, two text lines and an optional trailing pill, for pickers and lists. */
export function ListRowsSkeleton({ rows = 6, className }: { rows?: number; className?: string }) {
  return (
    <ul className={cn("divide-y", className)} aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3 px-3 py-3">
          <Skeleton className="size-4 rounded-[4px]" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className={cn("h-3.5", i % 3 === 0 ? "w-40" : i % 3 === 1 ? "w-32" : "w-48")} />
            <Skeleton className={cn("h-3", i % 2 === 0 ? "w-56" : "w-44")} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A list of checklist-style steps, for the setup guide. */
export function StepsSkeleton({ steps = 5 }: { steps?: number }) {
  return (
    <div className="space-y-3" aria-hidden>
      {Array.from({ length: steps }, (_, i) => (
        <Card key={i}>
          <CardContent className="flex items-start gap-4">
            <Skeleton className="size-8 shrink-0 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-5 w-56" />
              <Skeleton className="h-3.5 w-full max-w-lg" />
            </div>
            <Skeleton className="h-8 w-24 rounded-full" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/** Wide panel for a chart or an email preview. */
export function PanelSkeleton({ className }: { className?: string }) {
  return (
    <Card className={className} aria-hidden>
      <CardContent className="space-y-4">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-56 w-full rounded-xl" />
      </CardContent>
    </Card>
  );
}

/** Conversation rows: avatar, name with a time, one line of preview. */
export function ThreadRowsSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="space-y-1 p-2" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 p-2.5">
          <Skeleton className="size-10 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <Skeleton className={cn("h-3.5", ["w-28", "w-36", "w-24"][i % 3])} />
              <Skeleton className="h-3 w-12" />
            </div>
            <Skeleton className={cn("h-3", ["w-full", "w-3/4", "w-5/6"][i % 3])} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Message bubbles on alternating sides. */
export function BubblesSkeleton() {
  const bubbles = ["h-10 w-1/2", "h-16 w-2/3", "ml-auto h-10 w-2/5", "h-10 w-1/3", "ml-auto h-16 w-3/5"];
  return (
    <div className="space-y-3 p-4" aria-hidden>
      {bubbles.map((b, i) => <Skeleton key={i} className={cn("rounded-2xl", b)} />)}
    </div>
  );
}

/** The two-pane inbox. Uses the same frame as the real one (INBOX_FRAME), so nothing moves when it loads. */
export const INBOX_FRAME = "grid h-[calc(100dvh-17rem)] min-h-[28rem] gap-0 overflow-hidden py-0 lg:grid-cols-[21rem_minmax(0,1fr)]";
export function InboxSkeleton() {
  return (
    <Card className={INBOX_FRAME} aria-hidden>
      <div className="min-h-0 overflow-hidden lg:border-r"><ThreadRowsSkeleton /></div>
      <div className="hidden min-h-0 flex-col lg:flex">
        <div className="flex items-center gap-3 border-b p-4">
          <Skeleton className="size-10 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3 w-20" />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden"><BubblesSkeleton /></div>
        <div className="border-t p-4"><Skeleton className="h-16 w-full rounded-lg" /></div>
      </div>
    </Card>
  );
}

/** The template editor: fields on the left, a live preview on the right. */
export function EditorSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-2" aria-hidden>
      <Card>
        <CardContent className="space-y-5">
          {["h-9", "h-9", "h-64"].map((h, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className={cn("w-full rounded-lg", h)} />
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-4">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-9 w-full rounded-lg" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </CardContent>
      </Card>
    </div>
  );
}

/** Message review: the list of people beside the open email. */
export function ReviewSkeleton() {
  return (
    <div className="space-y-3" aria-hidden>
      <Skeleton className="h-11 w-full rounded-2xl" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card className="py-0"><ListRowsSkeleton rows={8} /></Card>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-52" />
            </div>
            <div className="flex gap-2">
              <Skeleton className="h-8 w-20 rounded-full" />
              <Skeleton className="h-8 w-24 rounded-full" />
            </div>
          </div>
          <Skeleton className="h-96 w-full rounded-2xl" />
        </div>
      </div>
    </div>
  );
}

/** One LinkedIn campaign: numbers, daily progress, then the list of people. */
export function LinkedInQueueSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <div className="flex flex-wrap items-center gap-3">
        <Skeleton className="h-9 w-64 rounded-xl" />
        <Skeleton className="h-6 w-20 rounded-full" />
        <Skeleton className="h-8 w-44 rounded-full sm:ml-auto" />
      </div>
      <div className="grid grid-cols-2 gap-3 rounded-2xl border bg-card p-4 sm:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-7 w-12" />
          </div>
        ))}
      </div>
      <Skeleton className="h-11 w-full rounded-xl" />
      <div className="flex gap-6 border-b pb-3">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-5 w-28" />
      </div>
      <div className="overflow-hidden rounded-2xl border bg-card">
        <div className="flex gap-2 border-b p-4">
          {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-8 w-24 rounded-full" />)}
        </div>
        <ul className="divide-y">
          {Array.from({ length: 5 }, (_, i) => (
            <li key={i} className="flex items-center gap-4 px-4 py-3">
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className={cn("h-3.5", i % 2 ? "w-32" : "w-40")} />
                <Skeleton className="h-3 w-24" />
              </div>
              <Skeleton className="h-6 w-24 rounded-full" />
              <Skeleton className="h-8 w-20 rounded-full" />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** The rounded filter bar on its own, without a search box. */
export function TabsSkeleton({ className = "w-full max-w-xl" }: { className?: string }) {
  return <Skeleton className={cn("h-10 rounded-full", className)} aria-hidden />;
}
