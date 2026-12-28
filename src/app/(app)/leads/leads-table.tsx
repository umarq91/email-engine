"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { ArrowDown, ArrowUp, Ban, Download, EyeOff, Eye, Loader2, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm-button";
import { Pill } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ActionResult } from "@/lib/action-result";
import { formatDate, formatNumber, pluralize } from "@/lib/format";
import { fieldLabel } from "@/lib/email-fields";
import { FLAG_LABELS, type LeadFlag } from "@/lib/leads";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  addLeadsToCampaign,
  deleteLeads,
  listDraftCampaigns,
  setLeadsExcluded,
  suppressLeads,
  updateLead,
  type LeadSelection,
} from "./actions";

export type LeadRow = {
  id: string;
  email: string;
  emailValid: boolean;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  company: string | null;
  website: string | null;
  jobTitle: string | null;
  customFields: Record<string, string>;
  flags: string[];
  excluded: boolean;
  suppressed: boolean;
  campaignCount: number;
  createdAt: string;
};

type Sort = { sort: string; dir: "asc" | "desc" };

export function LeadsTable({
  rows,
  total,
  filter,
  sort,
}: {
  rows: LeadRow[];
  total: number;
  filter: Record<string, string>;
  sort: Sort;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [editing, setEditing] = useState<LeadRow | null>(null);
  const [campaignDialog, setCampaignDialog] = useState(false);

  const pageIds = rows.map((r) => r.id);
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const count = allMatching ? total : selected.size;
  const selection: LeadSelection = allMatching ? { filter } : { ids: [...selected] };

  const clear = () => {
    setSelected(new Set());
    setAllMatching(false);
  };
  const done = () => {
    clear();
    router.refresh();
  };

  const sortHref = (key: string) => {
    const p = new URLSearchParams(filter);
    p.set("sort", key);
    p.set("dir", sort.sort === key && sort.dir === "asc" ? "desc" : "asc");
    return `/leads?${p}`;
  };
  const sortHead = (k: string, children: React.ReactNode, className?: string) => (
    <TableHead className={className}>
      <Link href={sortHref(k)} scroll={false} className="inline-flex items-center gap-1 hover:text-foreground">
        {children}
        {sort.sort === k && (sort.dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
      </Link>
    </TableHead>
  );

  const exportHref = () => {
    const p = new URLSearchParams(filter);
    if (!allMatching && selected.size) p.set("ids", [...selected].join(","));
    return `/api/leads/export?${p}`;
  };

  return (
    <div className="space-y-3">
      <div
        className={cn(
          "flex min-h-10 flex-wrap items-center gap-2 rounded-2xl border bg-card px-3 py-1.5 text-sm transition-opacity",
          count ? "opacity-100" : "pointer-events-none h-0 min-h-0 overflow-hidden border-0 p-0 opacity-0",
        )}
      >
        <span className="font-medium tabular">{pluralize(count, "lead")} selected</span>
        {!allMatching && allOnPage && total > rows.length && (
          <button className="text-brand hover:underline" onClick={() => setAllMatching(true)}>
            Select all {formatNumber(total)} matching
          </button>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" onClick={() => setCampaignDialog(true)}>
            <Plus /> Add to campaign
          </Button>
          <BulkButton label="Leave out" icon={<EyeOff />} run={() => setLeadsExcluded(selection, true)} onDone={done} />
          <BulkButton label="Put back" icon={<Eye />} run={() => setLeadsExcluded(selection, false)} onDone={done} />
          <Button size="sm" variant="outline" asChild>
            <a href={exportHref()}>
              <Download /> Export
            </a>
          </Button>
          <ConfirmButton
            size="sm"
            title={`Never email ${pluralize(count, "lead")}?`}
            description="They go on the do-not-email list. No campaign will email them, and any unsent emails to them are skipped."
            confirmLabel="Do not email"
            action={() => suppressLeads(selection)}
            onDone={done}
          >
            <Ban /> Do not email
          </ConfirmButton>
          <ConfirmButton
            size="sm"
            destructive
            title={`Delete ${pluralize(count, "lead")}?`}
            description="This cannot be undone. Leads that belong to a campaign are kept (use Leave out instead)."
            confirmLabel="Delete"
            action={() => deleteLeads(selection)}
            onDone={done}
          >
            <Trash2 /> Delete
          </ConfirmButton>
          <Button size="icon-sm" variant="ghost" onClick={clear} aria-label="Clear selection">
            <X />
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <Checkbox
                  checked={allOnPage}
                  onCheckedChange={(c) => {
                    setAllMatching(false);
                    setSelected((prev) => {
                      const next = new Set(prev);
                      pageIds.forEach((id) => (c ? next.add(id) : next.delete(id)));
                      return next;
                    });
                  }}
                  aria-label="Select page"
                />
              </TableHead>
              {sortHead("email", "Email")}
              {sortHead("name", "Name")}
              {sortHead("company", "Company")}
              <TableHead>Title</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Campaigns</TableHead>
              {sortHead("created", "Added", "text-right")}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow
                key={r.id}
                data-state={selected.has(r.id) || allMatching ? "selected" : undefined}
                className={cn("cursor-pointer", r.excluded && "text-muted-foreground")}
                onClick={() => setEditing(r)}
              >
                <TableCell onClick={(e) => e.stopPropagation()}>
                  <Checkbox
                    checked={allMatching || selected.has(r.id)}
                    onCheckedChange={(c) => {
                      setAllMatching(false);
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (c) next.add(r.id);
                        else next.delete(r.id);
                        return next;
                      });
                    }}
                    aria-label={`Select ${r.email}`}
                  />
                </TableCell>
                <TableCell className="font-medium">{r.email}</TableCell>
                <TableCell>{r.fullName ?? <span className="text-muted-foreground">—</span>}</TableCell>
                <TableCell>{r.company ?? <span className="text-muted-foreground">—</span>}</TableCell>
                <TableCell className="max-w-48 truncate">{r.jobTitle ?? <span className="text-muted-foreground">—</span>}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {r.suppressed && <Pill tone="danger">Do not email</Pill>}
                    {r.excluded && <Pill tone="neutral">Left out</Pill>}
                    {!r.emailValid && <Pill tone="danger">Wrong address</Pill>}
                    {r.flags
                      .filter((f) => f !== "invalid_email")
                      .map((f) => (
                        <Pill key={f} tone="warning">
                          {FLAG_LABELS[f as LeadFlag] ?? f}
                        </Pill>
                      ))}
                    {!r.suppressed && !r.excluded && r.emailValid && !r.flags.length && <Pill tone="success">Ready</Pill>}
                  </div>
                </TableCell>
                <TableCell className="text-right tabular">{r.campaignCount || "—"}</TableCell>
                <TableCell className="text-right whitespace-nowrap text-muted-foreground">{formatDate(r.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <EditLeadSheet lead={editing} onClose={() => setEditing(null)} onSaved={() => router.refresh()} />
      {campaignDialog && <AddToCampaignDialog open onOpenChange={setCampaignDialog} selection={selection} count={count} onDone={done} />}
    </div>
  );
}

function BulkButton({ label, icon, run, onDone }: { label: string; icon: React.ReactNode; run: () => Promise<ActionResult>; onDone: () => void }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await run();
          if (res.ok) {
            toast.success(res.message ?? "Done");
            onDone();
          } else toast.error(res.error);
        })
      }
    >
      {pending ? <Loader2 className="animate-spin" /> : icon}
      {label}
    </Button>
  );
}

const EDIT_FIELDS = [
  ["firstName", "First name"],
  ["lastName", "Last name"],
  ["fullName", "Full name"],
  ["company", "Company"],
  ["jobTitle", "Job title"],
  ["website", "Website"],
] as const;

function EditLeadSheet({ lead, onClose, onSaved }: { lead: LeadRow | null; onClose: () => void; onSaved: () => void }) {
  const [pending, start] = useTransition();
  return (
    <Sheet open={!!lead} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {lead && (
          <form
            key={lead.id}
            className="flex h-full flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              const custom: Record<string, string> = {};
              for (const k of Object.keys(lead.customFields)) {
                const v = String(fd.get(`custom:${k}`) ?? "").trim();
                if (v) custom[k] = v;
              }
              const input = Object.fromEntries(EDIT_FIELDS.map(([k]) => [k, String(fd.get(k) ?? "")]));
              start(async () => {
                const res = await updateLead(lead.id, { ...input, customFields: custom });
                if (res.ok) {
                  toast.success("Lead updated");
                  onSaved();
                  onClose();
                } else toast.error(res.error);
              });
            }}
          >
            <SheetHeader>
              <SheetTitle className="truncate">{lead.email}</SheetTitle>
              <SheetDescription>
                New emails will use these details. If a campaign already prepared an email for this person, choose Refresh emails there.
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-3 px-4">
              {EDIT_FIELDS.map(([k, label]) => (
                <div key={k} className="space-y-1.5">
                  <Label htmlFor={k}>{label}</Label>
                  <Input id={k} name={k} defaultValue={lead[k] ?? ""} />
                </div>
              ))}
              {Object.keys(lead.customFields).length > 0 && (
                <div className="space-y-3 border-t pt-3">
                  <p className="text-xs font-medium text-muted-foreground">Other details</p>
                  {Object.entries(lead.customFields).map(([k, v]) => (
                    <div key={k} className="space-y-1.5">
                      <Label htmlFor={`custom:${k}`} className="text-xs">{fieldLabel(k)}</Label>
                      <Input id={`custom:${k}`} name={`custom:${k}`} defaultValue={v} />
                    </div>
                  ))}
                </div>
              )}
            </div>
            <SheetFooter>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="animate-spin" />}
                Save changes
              </Button>
            </SheetFooter>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}

function AddToCampaignDialog({
  open,
  onOpenChange,
  selection,
  count,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  selection: LeadSelection;
  count: number;
  onDone: () => void;
}) {
  const [campaigns, setCampaigns] = useState<{ id: string; name: string }[] | null>(null);
  const [campaignId, setCampaignId] = useState("");
  const [pending, start] = useTransition();

  const router = useRouter();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void listDraftCampaigns().then(
      (rows) => { if (active) setCampaigns(rows); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, []);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add {pluralize(count, "lead")} to a campaign</DialogTitle>
          <DialogDescription>Choose a campaign that hasn’t started sending. Duplicates, wrong addresses and people you left out are skipped.</DialogDescription>
        </DialogHeader>
        {failed ? <p role="alert">Couldn’t load campaigns. Close and reopen to retry.</p> : campaigns === null ? (
          <div role="status" aria-busy="true" className="space-y-3 py-2">
            <span className="sr-only">Loading campaigns</span>
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : campaigns.length ? (
          <Select disabled={pending} value={campaignId} onValueChange={setCampaignId}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Choose a campaign" />
            </SelectTrigger>
            <SelectContent>
              {campaigns.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="text-sm text-muted-foreground">
            You have no draft campaigns yet. Create one below.
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" asChild>
            <Link prefetch={false} href={`/campaigns/new?${new URLSearchParams("ids" in selection
              ? { ids: selection.ids.join(",") }
              : { ...selection.filter, audience: "matching" })}`}>
              New campaign
            </Link>
          </Button>
          <Button
            disabled={!campaignId || pending}
            onClick={() =>
              start(async () => {
                const res = await addLeadsToCampaign(selection, campaignId);
                if (res.ok) {
                  toast.success(res.message ?? "Added", {
                    action: { label: "View campaign", onClick: () => router.push(`/campaigns/${campaignId}`) },
                  });
                  onOpenChange(false);
                  onDone();
                } else toast.error(res.error);
              })
            }
          >
            {pending && <Loader2 className="animate-spin" />}
            Add leads
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
