"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmailFields } from "@/components/variable-picker";
import { renderTemplate } from "@/lib/template";
import { saveTemplate } from "../templates/actions";

const starter = {
  name: "Introduction · Lead follow-up",
  subject: 'Lead follow-up at {{company | default: "your company"}}',
  body: `Hi {{first_name | default: "there"}},

How does {{company | default: "your team"}} handle enquiries that come in after hours?

I’m putting together a short checklist for assigning each enquiry to one person and making sure it gets a reply the next business day.

Would you like me to send it over?`,
};

export function StarterEmail({ onSaved }: { onSaved: (option: { id: string; label: string }) => void }) {
  const [draft, setDraft] = useState(starter);
  const [pending, start] = useTransition();
  const example = { first_name: "Sam", company: "Northwind", email: "sam@example.com", job_title: "Director", last_name: "Lee", full_name: "Sam Lee", website: "example.com" };

  function save() {
    start(async () => {
      try {
        const result = await saveTemplate(null, draft);
        if (!result.ok) return void toast.error(result.error);
        if (result.id) {
          onSaved({ id: result.id, label: draft.name.trim() });
          toast.success("Template saved and selected");
        }
      } catch {
        toast.error("Couldn’t save the template. Your edits are still here.");
      }
    });
  }

  return (
    <fieldset disabled={pending} className="min-w-0 space-y-4 rounded-xl border bg-muted/30 p-4">
      <div>
        <h3 className="font-semibold">Start with a sample email</h3>
        <p className="text-sm text-muted-foreground">Replace the example offer with your own and add your sign-off. Save a copy to use it in this campaign.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="starter-name">Template name</Label>
        <Input id="starter-name" maxLength={120} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      </div>
      <EmailFields subject={draft.subject} body={draft.body}
        onChange={(part, value) => setDraft((prev) => ({ ...prev, [part]: value }))} />
      <details className="rounded-lg border bg-card p-3 text-sm">
        <summary className="cursor-pointer font-medium">Preview for Sam at Northwind</summary>
        <p className="mt-3 font-medium wrap-anywhere">{renderTemplate(draft.subject, example).output}</p>
        <p className="mt-2 whitespace-pre-wrap wrap-anywhere">{renderTemplate(draft.body, example).output}</p>
      </details>
      <Button type="button" disabled={pending || !draft.name.trim() || !draft.subject.trim() || !draft.body.trim()} onClick={save}>
        {pending ? "Saving…" : "Save and use template"}
      </Button>
    </fieldset>
  );
}
