"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pill } from "@/components/status-badge";
import { formatNumber, pluralize } from "@/lib/format";
import {
  customFieldKey,
  FLAG_LABELS,
  IMPORT_LIMITS,
  isImportable,
  LEAD_FIELDS,
  type ColumnMapping,
  type ColumnTarget,
  type NormalizedLead,
} from "@/lib/leads";
import { cn } from "@/lib/utils";
import type { WorkerRequest, WorkerResponse } from "@/workers/import.worker";
import { checkImportEmails } from "../actions";

type Step = "upload" | "map" | "review" | "importing" | "done";
type Parsed = { fileName: string; fileType: "csv" | "xlsx" | "xls" | "tsv"; headers: string[]; rowCount: number; sample: Record<string, string>[] };
type ReviewFilter = "all" | "ready" | "issues" | "excluded" | "blocked";
type Totals = { created: number; updated: number; unchanged: number; rejected: number };

const PAGE = 50;
const STEPS: { key: Step; label: string }[] = [
  { key: "upload", label: "Upload" },
  { key: "map", label: "Map columns" },
  { key: "review", label: "Review" },
  { key: "importing", label: "Import" },
];

function fileTypeOf(name: string): Parsed["fileType"] | null {
  const ext = name.split(".").pop()?.toLowerCase();
  return ext === "csv" || ext === "xlsx" || ext === "xls" || ext === "tsv" ? ext : ext === "txt" ? "csv" : null;
}

export type EmbeddedImportResult = { importId: string; created: number; updated: number; unchanged: number };

/**
 * `embedded` is used when the wizard is shown inside another page (the new-campaign page). The steps are the same;
 * only the last screen differs: instead of links to other pages it offers to use the imported leads right there.
 */
export function ImportWizard({ embedded }: { embedded?: { actionLabel: string; onDone: (r: EmbeddedImportResult) => void } } = {}) {
  const workerRef = useRef<Worker | null>(null);
  const [step, setStep] = useState<Step>("upload");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [strategy, setStrategy] = useState<"skip" | "update">("skip");
  const [leads, setLeads] = useState<NormalizedLead[]>([]);
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [existing, setExisting] = useState<Set<string>>(new Set());
  const [suppressed, setSuppressed] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [page, setPage] = useState(1);
  const [importId, setImportId] = useState<string | null>(null);
  const [totals, setTotals] = useState<Totals>({ created: 0, updated: 0, unchanged: 0, rejected: 0 });
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const w = new Worker(new URL("../../../../workers/import.worker.ts", import.meta.url), { type: "module" });
    workerRef.current = w;
    return () => w.terminate();
  }, []);

  const ask = useCallback(<T extends WorkerResponse["type"]>(req: WorkerRequest, want: T) => {
    return new Promise<Extract<WorkerResponse, { type: T }>>((resolve, reject) => {
      const w = workerRef.current!;
      const onMessage = (e: MessageEvent<WorkerResponse>) => {
        const m = e.data;
        if (m.type === "progress") return setProgress(Math.round((m.loaded / Math.max(1, m.total)) * 100));
        w.removeEventListener("message", onMessage);
        if (m.type === "error") reject(new Error(m.message));
        else if (m.type === want) resolve(m as Extract<WorkerResponse, { type: T }>);
      };
      w.addEventListener("message", onMessage);
      w.postMessage(req);
    });
  }, []);

  async function onFile(file: File) {
    setError(null);
    const type = fileTypeOf(file.name);
    if (!type) return setError("Upload a .csv, .tsv, .xlsx or .xls file.");
    if (file.size > IMPORT_LIMITS.maxFileBytes) return setError("Files larger than 50 MB are not supported.");
    setBusy("Reading file…");
    setProgress(0);
    try {
      const res = await ask({ type: "parse", file }, "parsed");
      setParsed({ fileName: file.name, fileType: type, headers: res.headers, rowCount: res.rowCount, sample: res.sample });
      setMapping(res.mapping);
      setStep("map");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function setTarget(header: string, target: ColumnTarget) {
    setMapping((prev) => {
      const next = { ...prev };
      if (target !== "custom" && target !== "ignore") {
        for (const [h, t] of Object.entries(next)) if (t === target && h !== header) next[h] = "custom";
      }
      next[header] = target;
      return next;
    });
  }

  async function toReview() {
    setError(null);
    setBusy("Validating rows…");
    try {
      const res = await ask({ type: "normalize", mapping }, "normalized");
      const emails = res.leads.filter((l) => l.email && l.emailValid).map((l) => l.email);
      const ex = new Set<string>();
      const sup = new Set<string>();
      for (let i = 0; i < emails.length; i += 20_000) {
        const r = await checkImportEmails(emails.slice(i, i + 20_000));
        r.existing.forEach((e) => ex.add(e));
        r.suppressed.forEach((e) => sup.add(e));
      }
      setExisting(ex);
      setSuppressed(sup);
      setLeads(res.leads);
      // Suppressed contacts start excluded; the user can still include them deliberately.
      setExcluded(new Set(res.leads.filter((l) => sup.has(l.email)).map((l) => l.rowNumber)));
      setFilter("all");
      setPage(1);
      setStep("review");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const importable = useMemo(() => leads.filter(isImportable), [leads]);
  const toImport = useMemo(() => importable.filter((l) => !excluded.has(l.rowNumber)), [importable, excluded]);
  const blocked = leads.length - importable.length;
  const withIssues = (l: NormalizedLead) => l.flags.some((f) => f !== "email_extracted") || suppressed.has(l.email);

  const filtered = useMemo(() => {
    switch (filter) {
      case "ready":
        return leads.filter((l) => isImportable(l) && !excluded.has(l.rowNumber) && !withIssues(l));
      case "issues":
        return leads.filter((l) => isImportable(l) && withIssues(l));
      case "excluded":
        return leads.filter((l) => isImportable(l) && excluded.has(l.rowNumber));
      case "blocked":
        return leads.filter((l) => !isImportable(l));
      default:
        return leads;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leads, filter, excluded, suppressed]);
  const pageRows = filtered.slice((page - 1) * PAGE, page * PAGE);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));

  function toggle(rowNumbers: number[], exclude: boolean) {
    setExcluded((prev) => {
      const next = new Set(prev);
      rowNumbers.forEach((r) => (exclude ? next.add(r) : next.delete(r)));
      return next;
    });
  }

  async function runImport() {
    if (!parsed) return;
    setStep("importing");
    setError(null);
    setProgress(0);
    const sum: Totals = { created: 0, updated: 0, unchanged: 0, rejected: 0 };
    let id: string | null = null;
    try {
      const res = await fetch("/api/imports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fileName: parsed.fileName,
          fileType: parsed.fileType,
          columnMapping: mapping,
          duplicateStrategy: strategy,
          totalRows: leads.length,
          excludedCount: leads.length - toImport.length,
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Could not start the import");
      id = (await res.json()).id as string;
      setImportId(id);
      for (let i = 0; i < toImport.length; i += IMPORT_LIMITS.chunkSize) {
        const rows = toImport.slice(i, i + IMPORT_LIMITS.chunkSize).map((l) => ({
          rowNumber: l.rowNumber,
          email: l.email,
          firstName: l.firstName,
          lastName: l.lastName,
          fullName: l.fullName,
          company: l.company,
          website: l.website,
          jobTitle: l.jobTitle,
          customFields: l.customFields,
        }));
        let attempt = 0;
        for (;;) {
          const r = await fetch(`/api/imports/${id}/rows`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rows }) });
          if (r.ok) {
            const t = (await r.json()) as Totals;
            sum.created += t.created;
            sum.updated += t.updated;
            sum.unchanged += t.unchanged;
            sum.rejected += t.rejected;
            setTotals({ ...sum });
            break;
          }
          if (r.status < 500 || ++attempt >= 3) throw new Error((await r.json().catch(() => ({}))).error ?? `Upload failed (${r.status})`);
          await new Promise((res) => setTimeout(res, 1000 * attempt));
        }
        setProgress(Math.round(((i + rows.length) / Math.max(1, toImport.length)) * 100));
      }
      await fetch(`/api/imports/${id}/complete`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}) });
      setProgress(100);
      setStep("done");
    } catch (e) {
      setError((e as Error).message);
      if (id) await fetch(`/api/imports/${id}/complete`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ failed: true }) }).catch(() => {});
      setStep("review");
    }
  }

  const stepIndex = STEPS.findIndex((s) => s.key === (step === "done" ? "importing" : step));
  const emailMapped = Object.values(mapping).includes("email");

  return (
    <div className="space-y-6">
      <ol className="flex flex-wrap items-center gap-2 text-xs">
        {STEPS.map((s, i) => (
          <li key={s.key} className="flex items-center gap-2">
            <span
              className={cn(
                "flex size-5 items-center justify-center rounded-full border text-[10px] font-medium tabular",
                i < stepIndex && "border-primary bg-primary text-primary-foreground",
                i === stepIndex && "border-primary text-foreground",
                i > stepIndex && "text-muted-foreground",
              )}
            >
              {i + 1}
            </span>
            <span className={cn(i === stepIndex ? "font-medium" : "text-muted-foreground")}>{s.label}</span>
            {i < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-border" />}
          </li>
        ))}
      </ol>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>Import problem</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {step === "upload" && (
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files[0];
            if (f) void onFile(f);
          }}
          className={cn(
            "flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed bg-card px-6 py-16 text-center transition-colors",
            dragging ? "border-brand bg-brand-muted/40" : "hover:bg-muted/40",
          )}
        >
          <input
            type="file"
            className="sr-only"
            accept=".csv,.tsv,.txt,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onFile(f);
              e.target.value = "";
            }}
            disabled={!!busy}
          />
          {busy ? (
            <div className="w-full max-w-xs space-y-3">
              <Loader2 className="mx-auto size-6 animate-spin text-muted-foreground" />
              <p className="text-sm font-medium">{busy}</p>
              <Progress value={progress} />
            </div>
          ) : (
            <>
              <div className="mb-3 flex size-11 items-center justify-center rounded-full bg-muted">
                <Upload className="size-5 text-muted-foreground" />
              </div>
              <p className="text-sm font-medium">Drop a CSV or Excel file here, or click to browse</p>
              <p className="mt-1 text-xs text-muted-foreground">
                .csv, .tsv, .xlsx, .xls · up to 50 MB and {formatNumber(IMPORT_LIMITS.maxRows)} rows · first row must be column names
              </p>
            </>
          )}
        </label>
      )}

      {step === "map" && parsed && (
        <div className="space-y-4">
          <Card>
            <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-2 py-4 text-sm">
              <span className="flex items-center gap-2 font-medium">
                <FileSpreadsheet className="size-4 text-muted-foreground" />
                {parsed.fileName}
              </span>
              <span className="text-muted-foreground">{pluralize(parsed.rowCount, "row")}</span>
              <span className="text-muted-foreground">{pluralize(parsed.headers.length, "column")}</span>
            </CardContent>
          </Card>
          {!emailMapped && (
            <Alert>
              <AlertTriangle />
              <AlertTitle>No email column selected</AlertTitle>
              <AlertDescription>Emails will be extracted from any column that contains an address. Map the email column if you have one.</AlertDescription>
            </Alert>
          )}
          <div className="overflow-hidden rounded-2xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[28%]">Column in file</TableHead>
                  <TableHead>Sample values</TableHead>
                  <TableHead className="w-[240px]">Import as</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {parsed.headers.map((h) => {
                  const samples = parsed.sample.map((r) => r[h]).filter((v) => v?.trim()).slice(0, 3);
                  const target = mapping[h] ?? "custom";
                  return (
                    <TableRow key={h}>
                      <TableCell className="font-medium">{h}</TableCell>
                      <TableCell className="max-w-0">
                        <div className="truncate text-muted-foreground">{samples.length ? samples.join(" · ") : <em>empty</em>}</div>
                      </TableCell>
                      <TableCell>
                        <Select value={target} onValueChange={(v) => setTarget(h, v as ColumnTarget)}>
                          <SelectTrigger className="w-full" size="sm">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectLabel>Lead fields</SelectLabel>
                              {LEAD_FIELDS.map((f) => (
                                <SelectItem key={f.key} value={f.key}>
                                  {f.label}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                            <SelectSeparator />
                            <SelectItem value="custom">Custom field · {`{{${customFieldKey(h)}}}`}</SelectItem>
                            <SelectItem value="ignore">Don’t import</SelectItem>
                          </SelectContent>
                        </Select>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <Card>
            <CardContent className="space-y-3 py-4">
              <p className="text-sm font-medium">When a lead with the same email already exists</p>
              <RadioGroup value={strategy} onValueChange={(v) => setStrategy(v as "skip" | "update")} className="gap-2">
                <Label className="flex items-start gap-2 font-normal">
                  <RadioGroupItem value="skip" className="mt-0.5" />
                  <span>
                    Keep the existing lead <span className="text-muted-foreground">— link it to this import without changing it</span>
                  </span>
                </Label>
                <Label className="flex items-start gap-2 font-normal">
                  <RadioGroupItem value="update" className="mt-0.5" />
                  <span>
                    Update it <span className="text-muted-foreground">— fill in values from this file; empty cells never erase data</span>
                  </span>
                </Label>
              </RadioGroup>
            </CardContent>
          </Card>
          <div className="flex justify-between">
            <Button variant="ghost" onClick={() => setStep("upload")}>
              <ArrowLeft /> Choose another file
            </Button>
            <Button onClick={toReview} disabled={!!busy}>
              {busy ? <Loader2 className="animate-spin" /> : <ArrowRight />}
              {busy ?? "Validate and preview"}
            </Button>
          </div>
        </div>
      )}

      {(step === "review" || step === "importing" || step === "done") && parsed && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {[
              ["Rows in file", leads.length],
              ["Will be imported", toImport.length],
              ["Already in leads", toImport.filter((l) => existing.has(l.email)).length],
              ["Excluded by you", importable.length - toImport.length],
              ["Cannot import", blocked],
            ].map(([label, n]) => (
              <Card key={label as string} className="py-0">
                <CardContent className="px-4 py-3">
                  <div className="text-xs text-muted-foreground">{label}</div>
                  <div className="mt-0.5 text-lg font-semibold tabular">{formatNumber(n as number)}</div>
                </CardContent>
              </Card>
            ))}
          </div>

          {step === "review" && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-full border bg-card p-1 text-sm">
                  {(
                    [
                      ["all", "All", leads.length],
                      ["ready", "Ready", null],
                      ["issues", "Needs attention", leads.filter((l) => isImportable(l) && withIssues(l)).length],
                      ["excluded", "Excluded", importable.length - toImport.length],
                      ["blocked", "Cannot import", blocked],
                    ] as [ReviewFilter, string, number | null][]
                  ).map(([key, label, n]) => (
                    <button
                      key={key}
                      onClick={() => {
                        setFilter(key);
                        setPage(1);
                      }}
                      className={cn("rounded-full px-3.5 py-1.5 transition-colors", filter === key ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
                    >
                      {label}
                      {n !== null && <span className="ml-1.5 text-xs text-muted-foreground tabular">{formatNumber(n)}</span>}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => toggle(filtered.filter(isImportable).map((l) => l.rowNumber), true)}>
                    Exclude all shown
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => toggle(filtered.filter(isImportable).map((l) => l.rowNumber), false)}>
                    Include all shown
                  </Button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-2xl border bg-card">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10" />
                      <TableHead className="w-14">Row</TableHead>
                      <TableHead>Email</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead>Company</TableHead>
                      <TableHead>Title</TableHead>
                      <TableHead>Checks</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pageRows.map((l) => {
                      const ok = isImportable(l);
                      return (
                        <TableRow key={l.rowNumber} className={cn((!ok || excluded.has(l.rowNumber)) && "text-muted-foreground")}>
                          <TableCell>
                            <Checkbox
                              checked={ok && !excluded.has(l.rowNumber)}
                              disabled={!ok}
                              onCheckedChange={(c) => toggle([l.rowNumber], !c)}
                              aria-label={`Include row ${l.rowNumber}`}
                            />
                          </TableCell>
                          <TableCell className="tabular text-muted-foreground">{l.rowNumber}</TableCell>
                          <TableCell className="font-medium">{l.email || <em className="font-normal">missing</em>}</TableCell>
                          <TableCell>{l.fullName ?? "—"}</TableCell>
                          <TableCell>{l.company ?? "—"}</TableCell>
                          <TableCell>{l.jobTitle ?? "—"}</TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-1">
                              {suppressed.has(l.email) && <Pill tone="danger">{FLAG_LABELS.suppressed}</Pill>}
                              {existing.has(l.email) && <Pill tone="info">{FLAG_LABELS.already_exists}</Pill>}
                              {l.flags.map((f) => (
                                <Pill key={f} tone={["invalid_email", "missing_email", "duplicate_in_file"].includes(f) ? "danger" : f === "email_extracted" ? "neutral" : "warning"}>
                                  {FLAG_LABELS[f]}
                                </Pill>
                              ))}
                              {!l.flags.length && !suppressed.has(l.email) && !existing.has(l.email) && <Pill tone="success">OK</Pill>}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {!pageRows.length && (
                      <TableRow>
                        <TableCell colSpan={7} className="py-10 text-center text-sm text-muted-foreground">
                          Nothing in this view.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="tabular">
                  {filtered.length ? `${formatNumber((page - 1) * PAGE + 1)}–${formatNumber(Math.min(page * PAGE, filtered.length))} of ${formatNumber(filtered.length)}` : "0 rows"}
                </span>
                <div className="flex gap-1">
                  <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    Previous
                  </Button>
                  <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                    Next
                  </Button>
                </div>
              </div>
              <div className="flex justify-between">
                <Button variant="ghost" onClick={() => setStep("map")}>
                  <ArrowLeft /> Back to mapping
                </Button>
                <Button onClick={runImport} disabled={!toImport.length}>
                  Import {pluralize(toImport.length, "lead")}
                </Button>
              </div>
            </>
          )}

          {step === "importing" && (
            <Card>
              <CardContent className="space-y-3 py-6">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Loader2 className="size-4 animate-spin" /> Importing… keep this tab open.
                </div>
                <Progress value={progress} />
                <p className="text-xs text-muted-foreground tabular">
                  {formatNumber(totals.created)} created · {formatNumber(totals.updated)} updated · {formatNumber(totals.unchanged)} unchanged
                </p>
              </CardContent>
            </Card>
          )}

          {step === "done" && (
            <Card>
              <CardContent className="flex flex-col items-start gap-4 py-6 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 size-5 text-success" />
                  <div>
                    <p className="text-sm font-medium">Import complete</p>
                    <p className="text-sm text-muted-foreground tabular">
                      {formatNumber(totals.created)} new · {formatNumber(totals.updated)} updated · {formatNumber(totals.unchanged)} already existed
                      {totals.rejected ? ` · ${formatNumber(totals.rejected)} rejected by server validation` : ""}
                    </p>
                  </div>
                </div>
                {embedded ? (
                  <Button type="button" disabled={!importId} onClick={() => importId && embedded.onDone({ importId, ...totals })}>
                    {embedded.actionLabel}
                  </Button>
                ) : (
                  <div className="flex gap-2">
                    <Button variant="outline" asChild>
                      <Link href={`/leads?import=${importId}`}>View imported leads</Link>
                    </Button>
                    <Button asChild>
                      <Link href={`/campaigns/new?import=${importId}`}>Create campaign from import</Link>
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
