"use client";

import { useId, useMemo, useState, useTransition } from "react";
import { ChevronDown, FileUp, Loader2, Search, UserPlus, Users, X } from "lucide-react";
import { toast } from "sonner";
import { Pill } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatNumber, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import { MAX_LEADS_AT_CREATE, type LeadChip } from "@/lib/campaign-leads";
import { AddLeadDialog } from "../leads/add-lead-dialog";
import { leadChipsAction, previewLeadsAction } from "./actions";
import { ImportLeadsDialog } from "./import-leads-dialog";
import { LeadPickerDialog } from "./lead-picker-dialog";

type ImportOption = { id: string; label: string; hint?: string };
const PAGE = 25;

const STATUS_TONE = { ready: "success", missing_data: "warning", suppressed: "danger", excluded: "neutral", invalid: "neutral" } as const;
const STATUS_LABEL = { ready: "Ready", missing_data: "Missing data", suppressed: "Suppressed", excluded: "Excluded", invalid: "Invalid" } as const;

function Option({ icon: Icon, title, text, children }: { icon: React.ComponentType<{ className?: string }>; title: string; text: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-muted text-primary">
          <Icon className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">{text}</p>
        </div>
      </div>
      <div className="mt-auto">{children}</div>
    </div>
  );
}

/**
 * Everything about who a new campaign will email, in one place: three ways to add people, and a collapsible list of
 * exactly who is included so far. The list is the single source of truth: it is what the campaign is created with.
 */
export function CampaignLeads({ leads, onChange, imports }: { leads: LeadChip[]; onChange: (next: LeadChip[]) => void; imports: ImportOption[] }) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [open, setOpen] = useState(true);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [busy, startBusy] = useTransition();
  const [earlier, setEarlier] = useState("");
  const panelId = useId();

  const included = useMemo(() => new Set(leads.map((l) => l.id)), [leads]);
  const counts = useMemo(() => {
    const c = { ready: 0, missing_data: 0, suppressed: 0, excluded: 0, invalid: 0 };
    for (const l of leads) c[l.status]++;
    return c;
  }, [leads]);
  const skipped = counts.suppressed + counts.excluded + counts.invalid;

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? leads.filter((l) => `${l.email} ${l.name ?? ""} ${l.company ?? ""}`.toLowerCase().includes(t)) : leads;
  }, [leads, q]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const rows = filtered.slice((Math.min(page, pages) - 1) * PAGE, Math.min(page, pages) * PAGE);

  /** Merge new people into the list, skipping anyone already there and respecting the size limit. */
  function add(chips: LeadChip[], where: string) {
    const fresh = chips.filter((c) => !included.has(c.id));
    const room = Math.max(0, MAX_LEADS_AT_CREATE - leads.length);
    const take = fresh.slice(0, room);
    if (take.length) onChange([...leads, ...take]);
    const already = chips.length - fresh.length;
    if (!take.length && !fresh.length) toast.info(already ? "Everyone from that list is already in this campaign." : "No leads to add.");
    else if (take.length < fresh.length) toast.warning(`${pluralize(take.length, "lead")} added from ${where}. A new campaign holds up to ${formatNumber(MAX_LEADS_AT_CREATE)}; add the rest after creating it.`);
    else toast.success(`${pluralize(take.length, "lead")} added from ${where}${already ? ` (${already} already in)` : ""}`);
    setOpen(true);
    setPage(1);
    setQ("");
  }

  function addSource(source: { kind: "all_ready" } | { kind: "import"; importId: string }, where: string) {
    startBusy(async () => {
      try {
        const res = await previewLeadsAction(source);
        add(res.chips, where);
      } catch {
        toast.error("Could not load those leads. Try again.");
      }
    });
  }

  function remove(id: string) {
    onChange(leads.filter((l) => l.id !== id));
  }

  function clearAll() {
    const before = leads;
    onChange([]);
    toast(`Removed ${pluralize(before.length, "lead")} from this campaign`, { action: { label: "Undo", onClick: () => onChange(before) } });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Option icon={Users} title="Choose from my leads" text="Tick people already in your workspace.">
          <Button id="choose-leads" type="button" variant="outline" className="w-full" onClick={() => setPickerOpen(true)}>
            Choose leads
          </Button>
        </Option>
        <Option icon={FileUp} title="Import a file" text="Upload a CSV or Excel file. The leads are added here.">
          <Button type="button" variant="outline" className="w-full" onClick={() => setImportOpen(true)}>
            <FileUp /> Import a file
          </Button>
        </Option>
        <Option icon={UserPlus} title="Type one in" text="Add a single person by hand.">
          <div className="[&_button]:w-full">
            <AddLeadDialog
              variant="outline"
              label="Add one by hand"
              onCreated={(l) =>
                startBusy(async () => {
                  const [chip] = await leadChipsAction([l.id]);
                  if (chip) add([chip], "your entry");
                })
              }
            />
          </div>
        </Option>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Or quickly:</span>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => addSource({ kind: "all_ready" }, "your workspace")}>
          {busy && <Loader2 className="animate-spin" />} Add every ready lead
        </Button>
        {imports.length > 0 && (
          <Select
            value={earlier}
            onValueChange={(id) => {
              setEarlier("");
              const picked = imports.find((i) => i.id === id);
              addSource({ kind: "import", importId: id }, picked ? `“${picked.label}”` : "that import");
            }}
          >
            <SelectTrigger size="sm" className="w-56" aria-label="Add leads from an earlier import">
              <SelectValue placeholder="Add from an earlier import" />
            </SelectTrigger>
            <SelectContent>
              {imports.map((i) => (
                <SelectItem key={i.id} value={i.id}>
                  {i.label} <span className="text-muted-foreground">{i.hint}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {/* What is already in this campaign. Collapsible, but it opens whenever people are added. */}
      <section className="rounded-2xl border">
        <button
          type="button"
          className="flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((o) => !o)}
        >
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", !open && "-rotate-90")} />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">
              Leads in this campaign <span className="tabular text-muted-foreground">· {formatNumber(leads.length)}</span>
            </span>
            <span className="block text-xs text-muted-foreground">
              {leads.length
                ? `${formatNumber(counts.ready + counts.missing_data)} will be emailed${skipped ? ` · ${formatNumber(skipped)} left out (suppressed, excluded or invalid)` : ""}${counts.missing_data ? ` · ${formatNumber(counts.missing_data)} with missing data` : ""}`
                : "Nobody yet. Use one of the options above."}
            </span>
          </span>
        </button>

        <div id={panelId} className={cn("grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
          <div className="overflow-hidden" inert={!open}>
            <div className="space-y-3 border-t px-4 py-3">
              {leads.length === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  No one is in this campaign yet. Choose leads, import a file or type one in. You can also create the campaign now and add people later.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-48 flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={q}
                        onChange={(e) => {
                          setQ(e.target.value);
                          setPage(1);
                        }}
                        placeholder="Search this list…"
                        aria-label="Search the leads in this campaign"
                        className="h-9 pl-9"
                      />
                    </div>
                    <Button type="button" size="sm" variant="ghost" onClick={clearAll}>
                      Remove everyone
                    </Button>
                  </div>
                  {rows.length ? (
                    <ul className="divide-y rounded-xl border">
                      {rows.map((l) => (
                        <li key={l.id} className="flex items-center gap-3 px-3 py-2">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{l.name || l.email}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {l.name ? l.email : ""}
                              {l.company ? `${l.name ? " · " : ""}${l.company}` : ""}
                            </span>
                          </span>
                          {l.status !== "ready" && (
                            <Pill tone={STATUS_TONE[l.status]} className="hidden sm:inline-flex">
                              {l.note ?? STATUS_LABEL[l.status]}
                            </Pill>
                          )}
                          <Button type="button" size="icon-xs" variant="ghost" aria-label={`Remove ${l.email}`} onClick={() => remove(l.id)}>
                            <X />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="py-4 text-center text-sm text-muted-foreground">No one in this campaign matches that search.</p>
                  )}
                  {pages > 1 && (
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <Button type="button" size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                        Previous
                      </Button>
                      <span className="tabular">
                        Page {Math.min(page, pages)} of {pages}
                      </span>
                      <Button type="button" size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                        Next
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      <LeadPickerDialog open={pickerOpen} onOpenChange={setPickerOpen} already={included} onAdd={(chips) => add(chips, "your leads")} />
      <ImportLeadsDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onDone={(r) => {
          setImportOpen(false);
          addSource({ kind: "import", importId: r.importId }, "your file");
        }}
      />
    </div>
  );
}
