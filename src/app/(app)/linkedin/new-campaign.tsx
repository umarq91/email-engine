"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowLeft, ChevronDown, Eye, GitBranch, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { canonicalProfile, reviewProspects, prospectIssueLabels, type Sequence, type Prospect } from "@/lib/linkedin";
import { nodeDraft, placeholders, reachSummary, type SequenceGraph } from "@/lib/linkedin-flow";
import { sequenceTemplates } from "@/lib/linkedin-templates";
import type { CreateInput, Workspace } from "@/lib/linkedin-types";
import { pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createAction } from "./actions";
import { SequenceCanvas } from "./sequences/sequence-canvas";
import { SequenceSummary } from "./sequences/sequence-explained";

export const selectClass = "h-9 w-full min-w-0 truncate rounded-xl border border-input bg-card px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring";
const hint = "text-xs leading-relaxed text-muted-foreground";
/** The server derives this from the chosen sequence. */
const noSequence: Sequence = { invite: "", message: "", followUp: "", inmailSubject: "", inmailBody: "", checkDays: 3, followUpDays: 4 };
// Keeps the form while the operator leaves to create or edit a sequence. Cleared once used.
const draftKey = "linkedin-campaign-draft";
const sections = ["You", "People", "Sequence"];

function readAudience(csv: string) {
  try {
    return { ...reviewProspects(csv), error: "" };
  } catch (err) {
    return { rows: [], skipped: [], error: err instanceof Error ? err.message : "Check your CSV." };
  }
}

function Sample({ people, graph, senderName }: { people: Prospect[]; graph: SequenceGraph; senderName: string }) {
  const [selectedUrl, setSelectedUrl] = useState("");
  const person = people.find((p) => p.profileUrl === selectedUrl) ?? people[0] ?? {
    firstName: "Alex", lastName: "Morgan", company: "Example Co.", email: "alex@example.com",
    profileUrl: "https://www.linkedin.com/in/example", connected: false,
  };
  const recipient = [person.firstName, person.lastName].filter(Boolean).join(" ") || person.profileUrl.split("/in/")[1];
  const steps = graph.nodes.filter((node) => node.type === "invite" || node.type === "message");
  return (
    <details className="group rounded-xl border bg-muted/20">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <Eye className="size-4 shrink-0 text-brand" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium group-open:hidden">Show message preview</span>
          <span className="hidden text-sm font-medium group-open:block">Hide message preview</span>
          <span className={hint}>See how your messages will look with a person’s details filled in.</span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-4 border-t p-4">
        {people.length > 1 && <label>Preview for
          <select className={selectClass} value={person.profileUrl} onChange={(event) => setSelectedUrl(event.target.value)}>
            {people.map((p) => <option key={p.profileUrl} value={p.profileUrl}>
              {[p.firstName, p.lastName].filter(Boolean).join(" ") || p.profileUrl.split("/in/")[1]}{p.company ? ` · ${p.company}` : ""}
            </option>)}
          </select>
        </label>}
        <div className="flex items-center gap-3">
          <div aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-brand">{recipient.slice(0, 1).toUpperCase()}</div>
          <div className="min-w-0">
            <p className="wrap-anywhere text-sm font-medium">{recipient}</p>
            <p className={hint}>{people.length ? (person.company || "From your audience") : "Example person · sample details"}</p>
          </div>
        </div>
        <p className={hint}>{people.length ? "Using this person’s imported details. Edit the sequence to change a message." : "This example uses sample details. Your messages will use each lead’s information."}</p>
        {steps.map((step) => {
          let body = "";
          let error = "";
          try {
            body = nodeDraft(step, person).body;
          } catch (err) {
            error = err instanceof Error ? err.message : "Check the message.";
          }
          return <div key={step.id} className="space-y-2">
            <p className="text-sm font-medium">{step.label}</p>
            {error ? <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              <p>{error}</p>
              <p className="mt-1">Edit the sequence, or choose another person to check their details.</p>
            </div> : <div className="rounded-xl border bg-card p-3 text-sm">
              <p className="mb-2 text-xs font-medium text-muted-foreground">{senderName || "You"} → {recipient}</p>
              <p className={cn("whitespace-pre-wrap wrap-anywhere leading-relaxed", !body && "text-muted-foreground")}>{body || "Your connection request will be sent without a note."}</p>
            </div>}
          </div>;
        })}
        <p className={hint}>Preview only. You send each invitation and message on LinkedIn.</p>
      </div>
    </details>
  );
}

type Setup = { input: CreateInput; index: number; choice: string };

function SequencePicker({ data, choice, choose, edit }: {
  data: Workspace; choice: string; choose: (choice: string) => void; edit: (href: string) => void;
}) {
  const saved = data.sequences.map((s) => ({ id: s.id, name: s.name, detail: reachSummary(s.graph), href: `/linkedin/sequences/${s.id}?campaign=1`, action: "Edit" }));
  const templates = sequenceTemplates.filter((t) => t.id !== "blank").map((t) => ({
    id: t.id, name: t.name, detail: t.bestFor, href: `/linkedin/sequences/new?template=${t.id}&campaign=1`, action: "Customize",
  }));
  const groups = [{ title: "Your sequences", options: saved }, { title: "Templates", options: templates }].filter((g) => g.options.length);
  return <div role="radiogroup" aria-label="Sequence" className="max-h-72 overflow-y-auto rounded-xl border">
    {groups.map((group) => <div key={group.title} role="group" aria-label={group.title}>
      <p className="sticky top-0 z-10 border-b bg-muted px-3 py-1.5 text-xs font-medium text-muted-foreground">{group.title}</p>
      {group.options.map((option) => <div key={option.id} className={cn("flex items-center gap-3 border-b p-3", choice === option.id && "bg-brand-muted/50")}>
        <label className="flex! min-w-0 flex-1 cursor-pointer items-start gap-3!">
          <input type="radio" name="sequence" className="mt-1 accent-primary" checked={choice === option.id} onChange={() => choose(option.id)} />
          <span className="min-w-0"><span className="block text-sm font-medium wrap-anywhere">{option.name}</span><span className={cn(hint, "font-normal")}>{option.detail}</span></span>
        </label>
        <Button type="button" size="sm" variant="ghost" onClick={() => edit(option.href)}>{option.action}</Button>
      </div>)}
    </div>)}
  </div>;
}

export function NewCampaign({ data, newSequence }: { data: Workspace; newSequence?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(Boolean(newSequence));
  return (
    <Dialog open={open} onOpenChange={(next) => {
      setOpen(next);
      if (!next && newSequence) router.replace("/linkedin");
    }}>
      <DialogTrigger asChild><Button><Plus /> New LinkedIn campaign</Button></DialogTrigger>
      {open && <Builder data={data} newSequence={newSequence} close={() => setOpen(false)} />}
    </Dialog>
  );
}

function readSetup(): Setup | null {
  if (typeof window === "undefined") return null;
  try {
    return JSON.parse(sessionStorage.getItem(draftKey) ?? "null");
  } catch {
    return null;
  }
}

function Builder({ data, newSequence, close }: { data: Workspace; newSequence?: string; close: () => void }) {
  const router = useRouter();
  const last = data.campaigns.find((c) => c.supported) ?? data.campaigns[0];
  const [saved] = useState(() => newSequence ? readSetup() : null);
  const [index, setIndex] = useState(saved?.index ?? 0);
  const [choice, setChoice] = useState(() => {
    const preferred = data.sequences.find((s) => s.id === newSequence)?.id ?? saved?.choice;
    return preferred ?? data.sequences[0]?.id ?? sequenceTemplates[0].id;
  });
  const [pending, start] = useTransition();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [input, setInput] = useState<CreateInput>(saved?.input ?? {
    name: "",
    senderName: last?.senderName || data.identity?.name || "",
    senderUrl: last?.senderUrl || "",
    plan: "basic",
    mode: "connect",
    csv: "",
    importId: "",
    sequence: noSequence,
  });
  const chosen = data.sequences.find((s) => s.id === choice);
  const graph = chosen?.graph ?? sequenceTemplates.find((t) => t.id === choice)?.graph;
  const blanks = [...new Set((graph?.nodes ?? []).flatMap((node) => placeholders(node.body)))];
  const leaveToEdit = (href: string) => {
    try {
      sessionStorage.setItem(draftKey, JSON.stringify({ input, index, choice } satisfies Setup));
    } catch {
      return setError("Your audience is too large to keep while you edit. Create the sequence first, then set up the campaign.");
    }
    close();
    router.push(href);
  };
  const patch = (change: Partial<CreateInput>) => {
    setInput((prev) => ({ ...prev, ...change, ...(("csv" in change || "importId" in change) ? { skipInvalid: false } : {}) }));
    setError("");
  };
  const { rows, skipped, error: parseError } = useMemo(() => readAudience(input.csv), [input.csv]);

  function next() {
    if (index === 0 && !canonicalProfile(input.senderUrl)) {
      return setError("Enter your personal profile URL, such as https://www.linkedin.com/in/your-name.");
    }
    if (index === 1 && !input.importId && (!rows.length || Boolean(parseError))) return setError(parseError || "Add at least one profile.");
    if (!input.importId && skipped.length && !input.skipInvalid && index >= 1) {
      return setError("Confirm skipping the rows listed in the audience review before continuing.");
    }
    if (index < 2) {
      setError("");
      setIndex(index + 1);
      return;
    }
    if (!graph) return setError("Choose a sequence.");
    if (blanks.length) return setError("Select Customize to fill in this template’s blanks first.");
    start(async () => {
      try {
        const result = await createAction({ ...input, ...(chosen ? { sequenceId: chosen.id } : { graph }), csv: input.importId ? "" : input.csv });
        if (!result.ok) return setError(result.error);
        sessionStorage.removeItem(draftKey);
        if (result.message) toast.success(result.message);
        router.push("/linkedin?campaign=" + result.id);
        close();
      } catch {
        setError("Couldn’t confirm creation. Check your campaigns before trying again.");
      }
    });
  }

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

  return (
    <DialogContent className="max-h-[92dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-2xl" showCloseButton={!pending}
      onEscapeKeyDown={(event) => pending && event.preventDefault()} onInteractOutside={(event) => event.preventDefault()}>
      <DialogHeader>
        <DialogTitle>New LinkedIn campaign</DialogTitle>
        <DialogDescription>We prepare the messages and remind you what to do. You send each one on LinkedIn.</DialogDescription>
      </DialogHeader>
      <ol className="flex gap-2">
        {sections.map((label, i) => (
          <li key={label} aria-current={index === i ? "step" : undefined}
            className={cn("flex-1 border-t-2 pt-2 text-xs font-medium", index >= i ? "border-primary text-brand" : "text-muted-foreground")}>
            {i + 1}. {label}
          </li>
        ))}
      </ol>
      <form onSubmit={(event) => { event.preventDefault(); next(); }} className="min-w-0 space-y-4">
        <fieldset key={index} disabled={pending} className="min-w-0 space-y-4 [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:font-medium [&_textarea]:font-normal [&_input]:font-normal">
          {index === 0 && <>
            <label>Campaign name
              <Input required maxLength={120} placeholder="Agency founders" value={input.name} onChange={(e) => patch({ name: e.target.value })} />
            </label>
            <label>Your name
              <Input required maxLength={120} value={input.senderName} onChange={(e) => patch({ senderName: e.target.value })} />
            </label>
            <label>Link to your LinkedIn profile
              <Input required maxLength={500} placeholder="https://www.linkedin.com/in/your-name" value={input.senderUrl} onChange={(e) => patch({ senderUrl: e.target.value })} />
            </label>
            <p className={hint}>So we know who is sending. This link doesn’t give us access to your account.</p>
          </>}
          {index === 1 && <>
            <label>Where are the people?
              <select className={selectClass} value={input.importId} onChange={(e) => patch({ importId: e.target.value })}>
                <option value="">Upload a file or paste profile links</option>
                <option value="all">All my leads who have a LinkedIn profile</option>
                {data.imports.map((item) => <option key={item.id} value={item.id}>{item.fileName}</option>)}
              </select>
            </label>
            {input.importId ? <p className={hint}>We’ll use the leads that have a LinkedIn link, up to 500 per campaign.</p> : <>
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
              <details className={hint}><summary className="cursor-pointer font-medium">How should my file look?</summary><p className="mt-1">Name the first row of your columns <code>profile_url</code>, and any of <code>first_name</code>, <code>last_name</code>, <code>company</code>, <code>email</code> and <code>connected</code> (yes or no). Up to 500 people.</p></details>
              {input.csv.trim() && (parseError
                ? <p role="alert" className="text-sm text-destructive">{parseError}</p>
                : <div className="space-y-3 rounded-xl border p-3 text-sm">
                  <p role="status" className="font-medium text-brand">{pluralize(rows.length, "profile")} ready to import · {pluralize(skipped.length, "row")} to skip</p>
                  <p className={hint}>{rows.filter((p) => p.connected).length} marked as already connected (check on LinkedIn first)</p>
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
                  {skipped.length > 0 && <>
                    <p className={hint}>Skipped rows will not be added. Fix them in your file and import them later.</p>
                    {rows.length > 0 ? <label className="flex! items-start gap-2! text-sm font-normal!">
                      <input type="checkbox" className="mt-1" checked={Boolean(input.skipInvalid)} onChange={(e) => patch({ skipInvalid: e.target.checked })} />
                      <span>Skip these {pluralize(skipped.length, "row")} and continue with {pluralize(rows.length, "ready profile")}.</span>
                    </label> : <p role="alert" className="text-destructive">No profiles are ready. Fix the rows above and upload or paste them again.</p>}
                  </>}
                </div>)}
            </>}
          </>}
          {index === 2 && <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">Choose your step-by-step plan</p>
              <Button type="button" size="sm" variant="outline" onClick={() => leaveToEdit("/linkedin/sequences/new?campaign=1")}><GitBranch /> Create new</Button>
            </div>
            <SequencePicker data={data} choice={choice} choose={(next) => { setChoice(next); setError(""); }} edit={leaveToEdit} />
            {graph && <>
              {blanks.length > 0 && <div role="status" className="rounded-xl bg-warning/10 p-3 text-sm">
                <p className="font-medium">This template needs {pluralize(blanks.length, "detail")} from you</p>
                <p className="mt-1">You’ll add {blanks.map((b) => b.slice(5, -1)).join(" and ")}.</p>
                <Button type="button" size="sm" className="mt-3" onClick={() => leaveToEdit(`/linkedin/sequences/new?template=${choice}&campaign=1`)}>Customize template</Button>
              </div>}
              <SequenceSummary graph={graph} lead={sequenceTemplates.find((t) => t.id === choice)?.summary} />
              <SequenceCanvas graph={graph} zoom={0.8} className="max-h-80" />
              <Sample graph={graph} senderName={input.senderName} people={input.importId ? [] : rows} />
            </>}
            <p className={hint}>This campaign keeps its own copy. Later changes to a saved sequence won’t affect it.</p>
          </>}
        </fieldset>
        {error && <p role="alert" className="text-sm wrap-anywhere text-destructive">{error}</p>}
        <DialogFooter>
          {index > 0 && <Button type="button" variant="outline" disabled={pending || reading} onClick={() => { setError(""); setIndex(index - 1); }}><ArrowLeft /> Back</Button>}
          <Button type="submit" disabled={pending || reading || (index === 1 && !input.importId && (!rows.length || Boolean(parseError) || (skipped.length > 0 && !input.skipInvalid)))}>
            {pending && <Loader2 className="animate-spin" />}{index === 2 ? "Create campaign" : "Continue"}<ArrowRight />
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
