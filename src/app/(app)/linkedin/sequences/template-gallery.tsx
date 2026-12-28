"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight, CalendarDays, ChevronRight, Flame, Gift, History, Mail, PenLine, Plus, UserRoundPlus, Users, type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { pluralize } from "@/lib/format";
import { nodeDraft, placeholders, reachSummary } from "@/lib/linkedin-flow";
import { sequenceTemplates, type SequenceTemplate } from "@/lib/linkedin-templates";
import { cn } from "@/lib/utils";
import { SequenceCanvas } from "./sequence-canvas";
import { SequenceExplained } from "./sequence-explained";

const choices = sequenceTemplates.filter((t) => t.id !== "blank");
const groups = [...new Set(choices.map((t) => t.group))];
const hints: Record<string, string> = {
  "New people": "You’re not connected yet",
  "People you know": "You’ve met or are already connected",
  "Imported lists": "A bit of everything",
};
const icons: Record<string, LucideIcon> = {
  connect: UserRoundPlus, note: PenLine, warm: Flame, value: Gift, event: CalendarDays, reconnect: History, mixed: Users, email: Mail,
};
const views = [["diagram", "Diagram"], ["steps", "Step by step"], ["messages", "Messages"]];
const sample = { firstName: "Alex", lastName: "Morgan", company: "Example Co.", email: "alex@example.com", profileUrl: "https://www.linkedin.com/in/example", connected: false };

/** Show the example text with the parts the operator still has to write picked out. */
function Draft({ body }: { body: string }) {
  return <p className="max-w-prose whitespace-pre-wrap wrap-anywhere">{body.split(/(\[add [^\]\n]+\])/gi).map((part, i) =>
    i % 2 ? <mark key={i} className="rounded bg-warning/20 px-1 text-foreground">{part}</mark> : part)}</p>;
}

function Preview({ template, href, view, setView }: { template: SequenceTemplate; href: string; view: string; setView: (view: string) => void }) {
  const messages = template.graph.nodes.filter((n) => n.type === "message" || n.type === "invite");
  const blanks = new Set(messages.flatMap((n) => placeholders(n.body))).size;
  return <>
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div className="min-w-0 flex-1 basis-72">
        <h3 className="text-xl font-semibold tracking-tight">{template.name}</h3>
        <p className="mt-2 max-w-prose leading-relaxed">{template.summary}</p>
      </div>
      <Button asChild><Link href={href}>Use this template <ArrowRight /></Link></Button>
    </div>
    <dl className="mt-5 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
      <dt className="font-medium">Best for</dt><dd className="max-w-prose text-muted-foreground">{template.bestFor}</dd>
      <dt className="font-medium">Good to know</dt><dd className="max-w-prose text-muted-foreground">{template.why}</dd>
      <dt className="font-medium">Length</dt><dd className="text-muted-foreground">{reachSummary(template.graph)}{blanks > 0 && ` · ${pluralize(blanks, "blank")} to fill in`}</dd>
    </dl>
    <Tabs value={view} onValueChange={setView} className="mt-6">
      <TabsList>{views.map(([value, label]) => <TabsTrigger key={value} value={value}
        className="px-4 data-active:hover:text-primary-foreground dark:data-active:hover:text-foreground">{label}</TabsTrigger>)}</TabsList>
      <TabsContent value="steps" className="pt-4"><SequenceExplained graph={template.graph} /></TabsContent>
      <TabsContent value="messages" className="pt-4">
        <ul className="divide-y">{messages.map((node) => <li key={node.id} className="space-y-1 py-3 first:pt-0">
          <p className="font-semibold">{node.label}</p>
          {node.body ? <Draft body={nodeDraft(node, sample).body} /> : <p className="text-muted-foreground">Sent without a note.</p>}
        </li>)}</ul>
        <p className="mt-2 text-xs text-muted-foreground">Shown for an example person named Alex.</p>
      </TabsContent>
      <TabsContent value="diagram" className="min-w-0 pt-4"><SequenceCanvas graph={template.graph} zoom={0.8} className="h-[60dvh] min-h-96" /></TabsContent>
    </Tabs>
  </>;
}

export function TemplateGallery({ forCampaign }: { forCampaign?: boolean }) {
  const [id, setId] = useState(choices[0].id);
  // Kept while browsing, so templates can be compared in the same view.
  const [view, setView] = useState("diagram");
  const preview = useRef<HTMLElement>(null);
  const template = choices.find((t) => t.id === id) ?? choices[0];
  const href = (templateId: string) => `/linkedin/sequences/new?template=${templateId}${forCampaign ? "&campaign=1" : ""}`;
  const choose = (next: string) => {
    setId(next);
    // On small screens the preview sits below the list.
    if (window.matchMedia("(min-width: 64rem)").matches) return;
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    requestAnimationFrame(() => preview.current?.scrollIntoView({ behavior }));
  };
  return <div className="grid items-start gap-4 lg:grid-cols-[21rem_minmax(0,1fr)]">
    <nav aria-label="Sequence templates" className="space-y-4">
      {groups.map((group) => <section key={group} aria-label={group} className="overflow-hidden rounded-2xl border border-foreground/15 bg-card">
        <header className="border-b border-foreground/15 bg-secondary px-4 py-3">
          <h3 className="text-sm font-semibold">{group}</h3>
          <p className="text-xs text-muted-foreground">{hints[group]}</p>
        </header>
        <ul className="divide-y divide-foreground/10">{choices.filter((t) => t.group === group).map((t) => {
          const active = t.id === id;
          const Icon = icons[t.id];
          return <li key={t.id}>
            <button type="button" aria-pressed={active} onClick={() => choose(t.id)}
              className={cn("flex w-full items-center gap-3 px-4 py-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
                active ? "bg-brand-muted" : "hover:bg-muted/60")}>
              <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", active ? "bg-primary text-primary-foreground" : "bg-brand-muted text-brand")}><Icon className="size-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{t.name}</span>
                <span className={cn("mt-0.5 block text-xs leading-relaxed", active ? "text-foreground/80" : "text-muted-foreground")}>{t.bestFor}</span>
              </span>
              <ChevronRight className={cn("size-4 shrink-0", active ? "text-brand" : "text-muted-foreground/60")} />
            </button>
          </li>;
        })}</ul>
      </section>)}
      <Button asChild variant="outline" className="w-full"><Link href={href("blank")}><Plus /> Start from blank instead</Link></Button>
    </nav>
    <section ref={preview} aria-label={`${template.name} preview`} className="min-w-0 scroll-mt-4 rounded-2xl border border-foreground/15 bg-card p-5 sm:p-7">
      <Preview key={template.id} view={view} setView={setView} template={template} href={href(template.id)} />
    </section>
  </div>;
}
