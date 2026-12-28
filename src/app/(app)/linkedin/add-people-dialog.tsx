"use client";

import { useMemo, useState, useTransition } from "react";
import { Loader2, UserRoundPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { reviewProspects, prospectIssueLabels } from "@/lib/linkedin";
import { pluralize } from "@/lib/format";
import type { AddPeopleInput, Summary, Workspace } from "@/lib/linkedin-types";
import { addPeopleAction } from "./actions";
import { selectClass } from "./new-campaign";

const hint = "text-xs leading-relaxed text-muted-foreground";

function readAudience(csv: string) {
  try {
    return { ...reviewProspects(csv), error: "" };
  } catch (err) {
    return { rows: [], skipped: [], error: err instanceof Error ? err.message : "Check your CSV." };
  }
}

export function AddPeopleDialog({ campaign, imports }: { campaign: Summary; imports: Workspace["imports"] }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [input, setInput] = useState<AddPeopleInput>({ csv: "", importId: "" });
  const patch = (change: Partial<AddPeopleInput>) => {
    setInput((prev) => ({ ...prev, ...change, ...(("csv" in change || "importId" in change) ? { skipInvalid: false } : {}) }));
    setError("");
  };
  const { rows, skipped, error: parseError } = useMemo(() => readAudience(input.csv), [input.csv]);

  async function readFile(file: File) {
    setReading(true);
    try {
      if (file.size > 500000) return setError("Choose a CSV smaller than 500 KB.");
      patch({ csv: await file.text() });
    } catch {
      setError("Couldn’t open this file. Paste the CSV below instead.");
    } finally {
      setReading(false);
    }
  }

  function submit() {
    if (!input.importId && (!rows.length || parseError)) return setError(parseError || "Add at least one profile.");
    if (!input.importId && skipped.length && !input.skipInvalid) {
      return setError("Confirm skipping the rows listed below before continuing.");
    }
    start(async () => {
      const result = await addPeopleAction(campaign.id, input);
      if (!result.ok) return setError(result.error);
      if (result.message) toast.success(result.message);
      setInput({ csv: "", importId: "" });
      setOpen(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setError(""); }}>
      <DialogTrigger asChild><Button size="sm" variant="outline"><UserRoundPlus /> Add people</Button></DialogTrigger>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!pending}
        onEscapeKeyDown={(event) => pending && event.preventDefault()} onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Add people to {campaign.name}</DialogTitle>
          <DialogDescription>They’ll join this campaign’s existing step-by-step plan, starting at the first step.</DialogDescription>
        </DialogHeader>
        <fieldset disabled={pending} className="min-w-0 space-y-4 [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:font-medium [&_textarea]:font-normal [&_input]:font-normal">
          <label>Where are the people?
            <select className={selectClass} value={input.importId} onChange={(e) => patch({ importId: e.target.value })}>
              <option value="">Upload a file or paste profile links</option>
              <option value="all">All my leads who have a LinkedIn profile</option>
              {imports.map((item) => <option key={item.id} value={item.id}>{item.fileName}</option>)}
            </select>
          </label>
          {input.importId ? <p className={hint}>We’ll use the leads that have a LinkedIn link and aren’t already in one of your campaigns, up to 500.</p> : <>
            <label>Upload a spreadsheet (CSV)
              <Input type="file" accept=".csv,text/csv" disabled={reading} onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void readFile(file);
                e.target.value = "";
              }} />
            </label>
            <label>Or paste LinkedIn profile links, one per line
              <Textarea className="max-h-48 min-h-28 font-mono text-xs md:text-xs" maxLength={500000} disabled={reading}
                placeholder="https://www.linkedin.com/in/profile-name" value={input.csv} onChange={(e) => patch({ csv: e.target.value })} />
            </label>
            {input.csv.trim() && (parseError
              ? <p role="alert" className="text-sm text-destructive">{parseError}</p>
              : <div className="space-y-3 rounded-xl border p-3 text-sm">
                <p role="status" className="font-medium text-brand">{pluralize(rows.length, "profile")} ready to add · {pluralize(skipped.length, "row")} to skip</p>
                {Object.entries(prospectIssueLabels).map(([category, label]) => {
                  const issues = skipped.filter((issue) => issue.category === category);
                  if (!issues.length) return null;
                  return <details key={category} className="rounded-lg border p-2">
                    <summary className="cursor-pointer font-medium">{label} ({issues.length})</summary>
                    <ul className="mt-2 max-h-40 space-y-2 overflow-y-auto">
                      {issues.map((issue) => <li key={issue.row} className="wrap-anywhere text-xs">
                        <p>{issue.message}</p>
                        {issue.profileUrl && <p className="text-muted-foreground">{issue.profileUrl}</p>}
                      </li>)}
                    </ul>
                  </details>;
                })}
                {skipped.length > 0 && (rows.length > 0 ? <label className="flex! items-start gap-2! text-sm font-normal!">
                  <input type="checkbox" className="mt-1" checked={Boolean(input.skipInvalid)} onChange={(e) => patch({ skipInvalid: e.target.checked })} />
                  <span>Skip these {pluralize(skipped.length, "row")} and continue with {pluralize(rows.length, "ready profile")}.</span>
                </label> : <p role="alert" className="text-destructive">No profiles are ready. Fix the rows above and upload or paste them again.</p>)}
              </div>)}
          </>}
        </fieldset>
        {error && <p role="alert" className="text-sm wrap-anywhere text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" disabled={pending || reading} onClick={submit}>
            {pending && <Loader2 className="animate-spin" />} Add to campaign</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
