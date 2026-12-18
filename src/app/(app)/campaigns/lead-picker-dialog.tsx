"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Loader2, Search } from "lucide-react";
import { ListRowsSkeleton } from "@/components/skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { Pill } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatNumber, pluralize } from "@/lib/format";
import type { LeadChip } from "@/lib/campaign-leads";
import { searchLeadsAction } from "./actions";

/** Pick specific leads from the workspace. Leads already in the campaign are shown ticked and cannot be added twice. */
export function LeadPickerDialog({
  open,
  onOpenChange,
  already,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  already: Set<string>;
  onAdd: (chips: LeadChip[]) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl" onSubmit={(e) => e.stopPropagation()}>
        {/* The body is mounted only while the dialog is open, so every opening starts with a clean search and selection. */}
        <PickerBody close={() => onOpenChange(false)} already={already} onAdd={onAdd} />
      </DialogContent>
    </Dialog>
  );
}

function PickerBody({ close, already, onAdd }: { close: () => void; already: Set<string>; onAdd: (chips: LeadChip[]) => void }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<LeadChip[]>([]);
  const [total, setTotal] = useState(0);
  const [picked, setPicked] = useState<Map<string, LeadChip>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [loading, start] = useTransition();
  const seq = useRef(0);

  // Load a page whenever the search or page changes. A counter keeps a slow older answer from overwriting a newer one.
  useEffect(() => {
    const mine = ++seq.current;
    const t = setTimeout(() => {
      start(async () => {
        try {
          const res = await searchLeadsAction({ q: q.trim() || undefined, page });
          if (mine !== seq.current) return;
          setRows(res.rows);
          setTotal(res.total);
          setError(null);
        } catch {
          if (mine === seq.current) setError("Could not load your leads. Try again.");
        }
      });
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, page]);

  const pages = Math.max(1, Math.ceil(total / 25));
  const selectable = rows.filter((r) => !already.has(r.id));
  const allOnPage = selectable.length > 0 && selectable.every((r) => picked.has(r.id));

  function toggle(chip: LeadChip, on: boolean) {
    setPicked((p) => {
      const next = new Map(p);
      if (on) next.set(chip.id, chip);
      else next.delete(chip.id);
      return next;
    });
  }

  return (
    <>
        <DialogHeader>
          <DialogTitle>Choose from your leads</DialogTitle>
          <DialogDescription>Tick the people to include. Invalid, excluded and suppressed leads are not listed because they are never emailed.</DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Search name, email or company…"
            aria-label="Search leads"
            className="pl-9"
          />
        </div>

        <div className="rounded-2xl border">
          <div className="flex items-center gap-3 border-b px-3 py-2 text-xs text-muted-foreground">
            <Checkbox
              checked={allOnPage}
              disabled={!selectable.length}
              onCheckedChange={(c) => selectable.forEach((r) => toggle(r, !!c))}
              aria-label="Select everyone on this page"
            />
            <span>
              {loading ? <Skeleton className="h-3.5 w-20" /> : `${formatNumber(total)} ${total === 1 ? "lead" : "leads"}${q ? " match" : ""}`}
            </span>
          </div>
          {error ? (
            <p className="px-3 py-6 text-center text-sm text-destructive">{error}</p>
          ) : loading && !rows.length ? (
            <div role="status" aria-busy="true">
              <span className="sr-only">Loading leads</span>
              <ListRowsSkeleton rows={6} />
            </div>
          ) : rows.length ? (
            <ul className={cn("divide-y transition-opacity", loading && "pointer-events-none opacity-50")} aria-busy={loading}>
              {rows.map((r) => {
                const inCampaign = already.has(r.id);
                return (
                  <li key={r.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-muted/40">
                      <Checkbox
                        checked={inCampaign || picked.has(r.id)}
                        disabled={inCampaign}
                        onCheckedChange={(c) => toggle(r, !!c)}
                        aria-label={`Select ${r.email}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{r.name || r.email}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {r.name ? `${r.email}` : ""}
                          {r.company ? `${r.name ? " · " : ""}${r.company}` : ""}
                        </span>
                      </span>
                      {inCampaign ? <Pill tone="brand">Already added</Pill> : r.status === "missing_data" ? <Pill tone="warning">{r.note}</Pill> : null}
                    </label>
                  </li>
                );
              })}
            </ul>
          ) : (
            !loading && <p className="px-3 py-8 text-center text-sm text-muted-foreground">{q ? "No leads match that search." : "You have no leads yet. Import a file or add one by hand instead."}</p>
          )}
        </div>

        {pages > 1 && (
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <Button type="button" size="sm" variant="outline" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <span className="tabular">
              Page {page} of {pages}
            </span>
            <Button type="button" size="sm" variant="outline" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>
              Next
            </Button>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!picked.size}
            onClick={() => {
              onAdd([...picked.values()]);
              close();
            }}
          >
            {loading && <Loader2 className="animate-spin" />}
            {picked.size ? `Add ${pluralize(picked.size, "lead")}` : "Add leads"}
          </Button>
        </DialogFooter>
    </>
  );
}
