"use client";

import { useRef, useState } from "react";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { changeText, displayFields, fieldLabel, fieldToken, replaceField } from "@/lib/email-fields";
import { STANDARD_VARIABLES } from "@/lib/template";

type Part = "subject" | "body";
const defaults: Record<string, string> = { first_name: "there", company: "your team" };
const shortcuts = ["first_name", "company", "job_title", "email"];

// Paint only the backgrounds. The native input still draws text, selection and caret.
function FieldHighlights({ view, multiline = false }: {
  view: ReturnType<typeof displayFields>;
  multiline?: boolean;
}) {
  const first = view.fields[0]?.offset ?? view.text.length;
  const parts = view.fields.map(({ offset, label }, index) => {
    const after = view.text.slice(offset + label.length, view.fields[index + 1]?.offset);
    return (
      <span key={offset}>
        <span data-detail={offset} className="rounded-sm bg-yellow-200/80 dark:bg-yellow-400/25">{label}</span>{after}
      </span>
    );
  });
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl border border-transparent bg-card text-base text-transparent md:text-sm">
      <div className={multiline
        ? "px-3 py-2 leading-relaxed wrap-break-word whitespace-pre-wrap"
        : "flex h-full items-center px-3 whitespace-pre"}>
        <div>{view.text.slice(0, first)}{parts}</div>
      </div>
    </div>
  );
}

function syncHighlights({ currentTarget }: React.UIEvent<HTMLInputElement | HTMLTextAreaElement>) {
  const layer = currentTarget.previousElementSibling?.firstElementChild;
  if (layer instanceof HTMLElement) {
    layer.style.transform = `translate(${-currentTarget.scrollLeft}px, ${-currentTarget.scrollTop}px)`;
  }
}

export function EmailFields({ subject, body, customFields = [], onChange }: {
  subject: string;
  body: string;
  customFields?: string[];
  onChange: (part: Part, value: string) => void;
}) {
  const [part, setPart] = useState<Part>("body");
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const values = { subject, body };
  const views = { subject: displayFields(subject), body: displayFields(body) };
  const fields = (["subject", "body"] as const).flatMap((key) =>
    views[key].fields.map((field) => ({ ...field, key })));
  const more = [...STANDARD_VARIABLES, ...customFields].filter((name) => !shortcuts.includes(name));

  type Detail = (typeof fields)[number];
  const [editing, setEditing] = useState<{ field: Detail; name: string; fallback: string } | null>(null);
  const [undo, setUndo] = useState<{ key: Part; original: string; updated: string } | null>(null);

  function openDetail(field: Detail) {
    setEditing({ field, name: field.name, fallback: field.fallback });
  }

  function fieldEvents(key: Part) {
    type Event = React.MouseEvent<HTMLInputElement | HTMLTextAreaElement>;
    function hit(event: Event) {
      const el = event.currentTarget;
      const pos = el.selectionStart ?? 0;
      const field = fields.find((f) => f.key === key && pos >= f.offset && pos <= f.offset + f.label.length);
      if (!field) return;
      if (pos > field.offset && pos < field.offset + field.label.length) return field;
      const mark = el.previousElementSibling?.querySelector(`[data-detail="${field.offset}"]`);
      if (mark && Array.from(mark.getClientRects()).some((r) =>
        event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom)) return field;
    }
    return {
      onClick(event: Event) {
        if (event.currentTarget.selectionStart !== event.currentTarget.selectionEnd) return;
        const field = hit(event);
        if (field) openDetail(field);
      },
      onMouseMove(event: Event) {
        const marks = event.currentTarget.previousElementSibling?.querySelectorAll("[data-detail]");
        const over = marks && Array.from(marks).some((mark) => Array.from(mark.getClientRects()).some((r) =>
          event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom));
        event.currentTarget.style.cursor = over ? "pointer" : "text";
      },
    };
  }

  function apply(token: string) {
    if (!editing) return;
    const { field } = editing;
    const original = values[field.key];
    const { value, caret } = replaceField(original, field, token);
    setUndo({ key: field.key, original, updated: value });
    onChange(field.key, value);
    setEditing(null);
    requestAnimationFrame(() => {
      const target = field.key === "subject" ? subjectRef.current : bodyRef.current;
      target?.focus();
      target?.setSelectionRange(caret, caret);
    });
  }

  const invalid = editing && /["{}⟦⟧]/.test(editing.fallback);

  function edit(key: Part, el: HTMLInputElement | HTMLTextAreaElement, text: string, caret: number) {
    setUndo(null);
    const result = changeText(values[key], text, caret);
    onChange(key, result.value);
    if (result.caret !== caret || el.value !== text) {
      requestAnimationFrame(() => el.setSelectionRange(result.caret, result.caret));
    }
  }

  function insert(name: string) {
    const el = part === "subject" ? subjectRef.current : bodyRef.current;
    if (!el) return;
    const token = fieldToken(name, Object.hasOwn(defaults, name) ? defaults[name] : "");
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    edit(part, el, el.value.slice(0, start) + token + el.value.slice(end), start + token.length);
    el.focus();
  }

  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor="email-subject">Subject</Label>
        <div className="relative">
          <FieldHighlights view={views.subject} />
          <Input id="email-subject" {...fieldEvents("subject")} onScroll={syncHighlights} className="relative bg-transparent dark:bg-transparent" ref={subjectRef} value={views.subject.text} placeholder="What would you like to talk about?"
            onFocus={() => setPart("subject")}
            onChange={({ target }) => edit("subject", target, target.value, target.selectionStart ?? 0)} />
        </div>
      </div>
      <div className="space-y-2 rounded-xl border bg-card p-3">
        <p className="text-sm font-medium">Add to {part === "body" ? "email body" : "subject"}</p>
        <p className="text-xs text-muted-foreground">Click in your email, then pick a detail. Click a yellow detail to change or remove it.</p>
        <div className="flex flex-wrap gap-1.5">
          {shortcuts.map((name) => (
            <Button key={name} type="button" size="sm" variant="outline" onClick={() => insert(name)}>
              <Plus /> {fieldLabel(name)}
            </Button>
          ))}
          <select aria-label="More lead details" className="max-w-full rounded-lg border bg-background px-2 text-sm" value=""
            onChange={(e) => { if (e.target.value) insert(e.target.value); }}>
            <option value="">More details…</option>
            {more.map((name) => <option key={name} value={name}>{fieldLabel(name)}</option>)}
          </select>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="email-body">Email body</Label>
        <div className="relative">
          <FieldHighlights view={views.body} multiline />
          <Textarea id="email-body" {...fieldEvents("body")} onScroll={syncHighlights} className="relative bg-transparent dark:bg-transparent min-h-52 leading-relaxed" ref={bodyRef} rows={10}  value={views.body.text}
            onFocus={() => setPart("body")}
            onChange={({ target }) => edit("body", target, target.value, target.selectionStart)} />
        </div>
      </div>
      {undo && values[undo.key] === undo.updated && (
        <div role="status" className="flex items-center justify-between rounded-xl bg-muted px-3 py-1 text-sm">
          Detail updated
          <Button type="button" variant="ghost" size="sm" onClick={() => {
            onChange(undo.key, undo.original);
            setUndo(null);
          }}>Undo</Button>
        </div>
      )}
      {!!fields.length && (
        <div className="space-y-2 text-sm">
          <p className="font-medium">Edit personal details</p>
          {(["subject", "body"] as const).map((key) => views[key].fields.length > 0 && (
            <div key={key} className="flex flex-wrap items-center gap-2">
              <span className="w-14 text-xs text-muted-foreground">{key === "body" ? "Body" : "Subject"}</span>
              {fields.filter((f) => f.key === key).map((field, i) => (
                <button type="button" key={field.offset} onClick={() => openDetail(field)}
                  aria-label={`Edit ${fieldLabel(field.name)} in ${key}, detail ${i + 1}`}
                  className="inline-flex items-center gap-1 rounded-lg bg-yellow-100 px-2 py-1 text-xs text-yellow-950 hover:bg-yellow-200 dark:bg-yellow-400/20 dark:text-yellow-100">
                  {fieldLabel(field.name)} <Pencil className="size-3" />
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      <Dialog open={!!editing} onOpenChange={(open) => { if (!open) setEditing(null); }}>
        {editing && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit {fieldLabel(editing.field.name).toLowerCase()}</DialogTitle>
              <DialogDescription>Only this spot in the {editing.field.key === "body" ? "email body" : "subject"} will change.</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="detail-choice">What should go here?</Label>
              <select id="detail-choice" className="h-10 w-full rounded-xl border bg-background px-3" value={editing.name}
                onChange={(e) => {
                  const name = e.target.value;
                  const fallback = name === editing.field.name ? editing.field.fallback : Object.hasOwn(defaults, name) ? defaults[name] : "";
                  setEditing({ ...editing, name, fallback });
                }}>
                {[...new Set([...STANDARD_VARIABLES, ...customFields, editing.field.name])].map((name) =>
                  <option key={name} value={name}>{fieldLabel(name)}</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="detail-default">If this is missing, say</Label>
              <Input id="detail-default" value={editing.fallback} placeholder="Flag for review"
                onChange={(e) => setEditing({ ...editing, fallback: e.target.value })} />
              <p className="text-xs text-muted-foreground">{invalid ? "Remove double quotes or brackets to continue." : "Leave blank to flag missing information for review."}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="ghost" className="mr-auto text-destructive" onClick={() => apply("")}><Trash2 /> Remove</Button>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="button" disabled={!!invalid} onClick={() => apply(fieldToken(editing.name, editing.fallback))}>Apply</Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
