"use client";

import { useTransition } from "react";
import Link from "next/link";
import { Copy, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm-button";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import type { SavedSequence } from "@/lib/linkedin-types";
import { deleteSequenceAction, saveSequenceAction } from "../actions";
import { reachSummary } from "@/lib/linkedin-flow";
import { StartChoice } from "./start-choice";

function copyName(name: string, sequences: SavedSequence[]) {
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? " copy" : ` copy ${n}`;
    const next = name.slice(0, 120 - suffix.length) + suffix;
    if (!sequences.some((s) => s.name === next)) return next;
  }
}

export function SequenceList({ sequences }: { sequences: SavedSequence[] }) {
  const [pending, start] = useTransition();
  const create = <Button asChild><Link href="/linkedin/sequences/new"><Plus /> New sequence</Link></Button>;
  return <>
    <PageHeader back={{ href: "/linkedin", label: "LinkedIn outreach" }} title="Sequences"
      description="A sequence is a step-by-step plan for reaching someone: connect, wait, message, follow up." actions={sequences.length > 0 && create} />
    {sequences.length ? <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
      {sequences.map((item) => <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1 basis-52">
          <Link href={`/linkedin/sequences/${item.id}`} className="font-semibold wrap-anywhere hover:underline">{item.name}</Link>
          <p className="text-xs text-muted-foreground">{reachSummary(item.graph)}</p>
        </div>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(async () => {
          const result = await saveSequenceAction({ name: copyName(item.name, sequences), graph: item.graph });
          if (result.ok) toast.success("Sequence duplicated");
          else toast.error(result.error);
        })}><Copy /> Duplicate</Button>
        <ConfirmButton size="sm" variant="ghost" destructive action={() => deleteSequenceAction(item.id)} title={`Delete ${item.name}?`}
          description="Campaigns already using it keep their own copy." confirmLabel="Delete sequence"><Trash2 /> Delete</ConfirmButton>
        <Button asChild size="sm" variant="outline"><Link href={`/linkedin?newSequence=${item.id}`}>Use in campaign</Link></Button>
      </li>)}
    </ul> : <section>
      <h2 className="mb-4 text-lg font-semibold">Create your first sequence</h2>
      <StartChoice />
    </section>}
  </>;
}
