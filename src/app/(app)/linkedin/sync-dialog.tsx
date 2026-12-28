"use client";

import { useState, useTransition } from "react";
import { FileUp } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { LinkedInError } from "@/lib/linkedin";
import { matchLinkedInExport, type SyncUpdate } from "@/lib/linkedin-sync";
import type { Person, Summary } from "@/lib/linkedin-types";
import { syncAction } from "./actions";

export function SyncDialog({ campaign, people }: { campaign: Summary; people: Person[] }) {
  const [open, setOpen] = useState(false);
  const [matches, setMatches] = useState<SyncUpdate[] | null>(null);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const byId = new Map(people.map((p) => [p.id, p]));
  const updates = matches?.filter(({ id }) => !excluded.includes(id)) ?? [];
  const stale = updates.some(({ id, version }) => byId.get(id)?.version !== version || byId.get(id)?.blocked);

  function read(file?: File) {
    setError("");
    setMatches(null);
    setExcluded([]);
    if (!file) return;
    start(async () => {
      try {
        if (file.size > 25 * 1024 * 1024) throw new LinkedInError("Choose a CSV smaller than 25 MB.");
        setMatches(matchLinkedInExport(await file.text(), campaign.senderUrl, people));
      } catch (err) {
        setError(err instanceof LinkedInError ? err.message : "Could not read this CSV.");
      }
    });
  }

  function apply() {
    if (!updates.length || stale) return;
    start(async () => {
      try {
        const result = await syncAction(campaign.id, updates);
        if (!result.ok) return setError(result.error);
        toast.success(result.message ?? "LinkedIn queue updated");
        setOpen(false);
      } catch {
        setError("Could not confirm the update. Refresh the queue and check before retrying.");
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(value) => {
      if (pending) return;
      setOpen(value);
      setError("");
      setMatches(null);
    }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline"><FileUp /> Update from file</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Update from a LinkedIn file</DialogTitle>
          <DialogDescription>
            LinkedIn lets you download your data. Choose Connections.csv or messages.csv from {campaign.senderName}’s download and we’ll tick off who connected or replied.
            The file stays in this browser. Only the changes you confirm are saved.
          </DialogDescription>
        </DialogHeader>
        <Input type="file" accept=".csv,text/csv" aria-label="LinkedIn export" disabled={pending}
          onChange={(e) => read(e.target.files?.[0])} />
        {matches && (matches.length ? (
          <>
            <p>Matched connections and replies update lead status only. Nothing will be sent.</p>
            <ul className="max-h-60 divide-y overflow-y-auto rounded-xl border px-3">
              {matches.map(({ id, event }) => {
                const person = byId.get(id);
                return (
                  <li key={id}>
                    <label className="flex cursor-pointer items-center gap-3 py-2">
                      <input type="checkbox" className="size-4 accent-primary" disabled={pending} checked={!excluded.includes(id)}
                        onChange={() => setExcluded((ids) => ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id])} />
                      <span className="min-w-0 grow truncate" title={person?.profileUrl}>
                        {[person?.firstName, person?.lastName].filter(Boolean).join(" ") || person?.profileUrl || "Unavailable"}
                      </span>
                      <span className="text-xs font-medium text-primary">{event === "accepted" ? "Connected" : "Replied"}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        ) : <p role="status">No new matches. Check the sender profile and campaign. Only direct replies after the last recorded send qualify.</p>)}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {stale && !pending && <p role="alert">The queue changed. Close this and open it again to see fresh matches.</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="button" disabled={pending || !updates.length || stale} onClick={apply}>
            {pending ? "Working…" : updates.length ? `Apply ${updates.length} update${updates.length === 1 ? "" : "s"}` : "Apply updates"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
