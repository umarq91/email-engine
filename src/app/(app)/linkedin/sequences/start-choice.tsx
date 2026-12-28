import Link from "next/link";
import { ArrowRight, Plus } from "lucide-react";
import { sequenceTemplates } from "@/lib/linkedin-templates";
import type { NewStep } from "@/lib/linkedin-flow";
import { NodeIcon } from "./sequence-canvas";

const steps: NewStep[] = [{ type: "invite" }, { type: "condition", condition: "accepted" }, { type: "message" }, { type: "condition", condition: "replied" }];
const card = "group flex flex-col overflow-hidden rounded-2xl border border-foreground/15 bg-card transition-colors hover:border-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";
const picture = "flex h-40 items-center justify-center border-b border-foreground/10 bg-secondary";

/** The first decision when creating a sequence. */
export function StartChoice({ forCampaign }: { forCampaign?: boolean }) {
  const suffix = forCampaign ? "&campaign=1" : "";
  return <div className="grid gap-4 md:grid-cols-2">
    <Link href={`/linkedin/sequences/new?from=templates${suffix}`} className={card}>
      <span aria-hidden className={picture}>
        {steps.map((step, i) => <span key={i} className="flex items-center">
          {i > 0 && <span className="h-px w-5 bg-foreground/25 sm:w-7" />}
          <span className="grid size-12 place-items-center rounded-2xl border bg-card text-brand"><NodeIcon node={step} className="size-5" /></span>
        </span>)}
      </span>
      <span className="flex flex-1 items-start gap-4 p-5">
        <span className="min-w-0 flex-1"><span className="block text-lg font-semibold">Use a template</span>
          <span className="mt-1 block text-sm leading-relaxed text-muted-foreground">Pick from {sequenceTemplates.length - 1} ready-made sequences with messages already written, then change what you like. The quickest way to start.</span></span>
        <ArrowRight className="mt-1 size-5 shrink-0 text-muted-foreground group-hover:text-brand" />
      </span>
    </Link>
    <Link href={`/linkedin/sequences/new?template=blank${suffix}`} className={card}>
      <span aria-hidden className={picture}>
        <span className="grid size-16 place-items-center rounded-2xl border-2 border-dashed border-foreground/25 text-muted-foreground group-hover:border-primary group-hover:text-brand"><Plus className="size-6" /></span>
      </span>
      <span className="flex flex-1 items-start gap-4 p-5">
        <span className="min-w-0 flex-1"><span className="block text-lg font-semibold">Start from blank</span>
          <span className="mt-1 block text-sm leading-relaxed text-muted-foreground">Build your own on an empty canvas. Add steps one at a time, and we’ll show which ones fit next.</span></span>
        <ArrowRight className="mt-1 size-5 shrink-0 text-muted-foreground group-hover:text-brand" />
      </span>
    </Link>
  </div>;
}
