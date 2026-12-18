"use client";

import { useRef, useState, useTransition } from "react";
import { Loader2, Plus, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { customFieldKey } from "@/lib/leads";
import { createLeadAction } from "./actions";

export type CreatedLead = { id: string; email: string };

const FIELDS = [
  ["firstName", "First name", "Jane"],
  ["lastName", "Last name", "Smith"],
  ["company", "Company", "Acme Ltd"],
  ["jobTitle", "Job title", "Founder"],
] as const;

type Extra = { id: number; name: string; value: string };

/** Add one lead by hand. Same validation as an import: valid address, no duplicates, suppression respected. */
export function AddLeadDialog({
  variant = "default",
  label = "Add lead",
  onCreated,
}: {
  variant?: "default" | "outline";
  label?: string;
  /** Called with the new lead, so a caller (for example the new-campaign page) can use it straight away. */
  onCreated?: (lead: CreatedLead) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [extras, setExtras] = useState<Extra[]>([]);
  const [error, setError] = useState<string | null>(null);
  const nextId = useRef(1);
  const formRef = useRef<HTMLFormElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  function reset() {
    formRef.current?.reset();
    setExtras([]);
    setError(null);
  }

  function submit(another: boolean) {
    const form = formRef.current;
    if (!form) return;
    const fd = new FormData(form);
    const input = {
      email: String(fd.get("email") ?? ""),
      ...Object.fromEntries(FIELDS.map(([k]) => [k, String(fd.get(k) ?? "")])),
      website: String(fd.get("website") ?? ""),
      customFields: extras.map(({ name, value }) => ({ name, value })),
    };
    start(async () => {
      const res = await createLeadAction(input);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.success(res.message);
      onCreated?.({ id: res.id, email: res.email });
      reset();
      if (another) emailRef.current?.focus();
      else setOpen(false);
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant={variant}>
          <UserPlus /> {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a lead</DialogTitle>
          <DialogDescription>Only the email is required. Anything else you fill in can be used to personalise the message.</DialogDescription>
        </DialogHeader>
        <form
          ref={formRef}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            // This dialog can be opened from inside another form (a campaign). Its submit must stay its own.
            e.stopPropagation();
            submit(false);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="lead-email">Email</Label>
            <Input
              ref={emailRef}
              id="lead-email"
              name="email"
              type="email"
              required
              autoFocus
              autoComplete="off"
              placeholder="jane@acme.com"
              aria-invalid={!!error}
              aria-describedby={error ? "lead-error" : undefined}
              onChange={() => error && setError(null)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {FIELDS.map(([k, label, ph]) => (
              <div key={k} className="space-y-1.5">
                <Label htmlFor={`lead-${k}`}>{label}</Label>
                <Input id={`lead-${k}`} name={k} placeholder={ph} autoComplete="off" />
              </div>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lead-website">Website</Label>
            <Input id="lead-website" name="website" placeholder="acme.com" autoComplete="off" />
          </div>

          <div className="space-y-2 border-t pt-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">Extra fields</p>
                <p className="text-xs text-muted-foreground">Add your own, such as “Hook” or “City”, then use them in a template as {"{{hook}}"}.</p>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => setExtras((x) => [...x, { id: nextId.current++, name: "", value: "" }])}>
                <Plus /> Add field
              </Button>
            </div>
            {extras.map((x) => (
              <div key={x.id} className="grid grid-cols-[1fr_1.4fr_auto] items-start gap-2">
                <div className="space-y-1">
                  <Input
                    aria-label="Field name"
                    placeholder="Field name"
                    value={x.name}
                    onChange={(e) => setExtras((all) => all.map((a) => (a.id === x.id ? { ...a, name: e.target.value } : a)))}
                  />
                  {x.name.trim() && <p className="font-mono text-[11px] text-muted-foreground">{`{{${customFieldKey(x.name)}}}`}</p>}
                </div>
                <Input
                  aria-label="Field value"
                  placeholder="Value"
                  value={x.value}
                  onChange={(e) => setExtras((all) => all.map((a) => (a.id === x.id ? { ...a, value: e.target.value } : a)))}
                />
                <Button type="button" size="icon" variant="ghost" aria-label="Remove field" onClick={() => setExtras((all) => all.filter((a) => a.id !== x.id))}>
                  <X />
                </Button>
              </div>
            ))}
          </div>

          {error && (
            <p id="lead-error" role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2 sm:justify-end">
            <Button type="button" variant="outline" disabled={pending} onClick={() => submit(true)}>
              Save and add another
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="animate-spin" />}
              Add lead
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
