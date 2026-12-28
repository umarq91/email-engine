import { ChevronDown } from "lucide-react";
import { explainSequence, reachSummary, replySummary, type Explained, type SequenceGraph } from "@/lib/linkedin-flow";
import { cn } from "@/lib/utils";

function Steps({ steps, nested }: { steps: Explained[]; nested?: boolean }) {
  return <ol className={cn("space-y-2", nested && "mt-1")}>
    {steps.map((step, i) => <li key={i}>
      <p className="max-w-prose">{step.text}</p>
      {step.branches && <ul className="mt-2 ml-1.5 space-y-3 border-l border-foreground/15 pl-4">
        {step.branches.map((branch) => <li key={branch.when}>
          <p className="font-semibold">{branch.when}</p>
          <Steps steps={branch.steps} nested />
        </li>)}
      </ul>}
    </li>)}
  </ol>;
}

/** Every step and branch as short sentences. */
export function SequenceExplained({ graph }: { graph: SequenceGraph }) {
  return <div className="text-sm leading-relaxed"><Steps steps={explainSequence(graph)} /></div>;
}

/** One line on top of a sequence that opens into the full explanation. */
export function SequenceSummary({ graph, lead }: { graph: SequenceGraph; lead?: string }) {
  return <details className="group rounded-2xl border bg-card">
    <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-5 py-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&::-webkit-details-marker]:hidden">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">What this sequence does</span>
        {lead && <span className="mt-0.5 block text-sm">{lead}</span>}
        <span className="mt-0.5 block text-sm text-muted-foreground">{reachSummary(graph)}. {replySummary(graph)}</span>
      </span>
      <span className="shrink-0 text-sm font-medium text-brand"><span className="group-open:hidden">Explain</span><span className="hidden group-open:inline">Hide</span></span>
      <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" />
    </summary>
    <div className="max-h-80 overflow-y-auto border-t px-5 py-4"><SequenceExplained graph={graph} /></div>
  </details>;
}
