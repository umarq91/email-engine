"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { AlertTriangle, CheckCircle2, Copy, Loader2, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm-button";
import { EmailPreview } from "@/components/email-preview";
import { Pill } from "@/components/status-badge";
import { EmailFields } from "@/components/variable-picker";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { fieldLabel } from "@/lib/email-fields";
import type { Footer } from "@/lib/body";
import { formatNumber } from "@/lib/format";
import { listVariables, parseTemplate, personalize, STANDARD_VARIABLES, type LeadLike } from "@/lib/template";
import { checkCoverage, deleteTemplate, duplicateTemplate, previewFooter, saveTemplate, searchPreviewLeads } from "./actions";

type PreviewLead = LeadLike & { id: string };

const SAMPLE_LEAD: PreviewLead = {
  id: "sample",
  email: "alex.morgan@example.com",
  firstName: "Alex",
  lastName: "Morgan",
  fullName: "Alex Morgan",
  company: "Northwind",
  website: "https://northwind.example",
  jobTitle: "Head of Operations",
  customFields: {},
};

export function TemplateEditor({
  template,
  customFields,
}: {
  template: { id: string; name: string; subject: string; body: string } | null;
  customFields: string[];
}) {
  const router = useRouter();
  const [name, setName] = useState(template?.name ?? "");
  const [subject, setSubject] = useState(template?.subject ?? "");
  const [body, setBody] = useState(
    template?.body ??
      `Hi {{first_name | default: "there"}},\n\nI noticed {{company}} is growing quickly and wanted to reach out.\n\nWould it make sense to talk for 15 minutes next week?\n\nBest,\nYour name`,
  );
  const [saving, startSave] = useTransition();
  const [lead, setLead] = useState<PreviewLead>(SAMPLE_LEAD);
  const [leadQuery, setLeadQuery] = useState("");
  const [leadResults, setLeadResults] = useState<PreviewLead[] | null>(null);
  const [footer, setFooter] = useState<Footer | null>(null);
  const [coverage, setCoverage] = useState<{ total: number; vars: { name: string; missing: number }[] } | null>(null);
  const dirty = !template || name !== template.name || subject !== template.subject || body !== template.body;

  useEffect(() => {
    void previewFooter().then(setFooter);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void searchPreviewLeads(leadQuery).then(setLeadResults, () => setLeadResults([])), 250);
    return () => clearTimeout(t);
  }, [leadQuery]);

  useEffect(() => {
    const t = setTimeout(() => void checkCoverage({ subject, body }).then(setCoverage), 600);
    return () => clearTimeout(t);
  }, [subject, body]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const syntaxErrors = useMemo(
    () => [...parseTemplate(subject).errors.map((e) => `Subject: ${e.message}`), ...parseTemplate(body).errors.map((e) => `Body: ${e.message}`)],
    [subject, body],
  );
  const used = useMemo(() => [...new Set([...listVariables(subject), ...listVariables(body)])], [subject, body]);
  const unknown = used.filter((v) => !STANDARD_VARIABLES.includes(v as never) && !customFields.includes(v));
  const rendered = useMemo(() => personalize({ subject, body }, lead), [subject, body, lead]);

  function save() {
    startSave(async () => {
      const res = await saveTemplate(template?.id ?? null, { name, subject, body });
      if (!res.ok) return void toast.error(res.error);
      toast.success(res.message ?? "Saved");
      if (!template && res.id) router.replace(`/templates/${res.id}`);
      else router.refresh();
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card>
          <CardContent className="space-y-4 pt-1">
            <div className="space-y-1.5">
              <Label htmlFor="name">Template name</Label>
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Intro — operations leaders" />
            </div>
            <EmailFields subject={subject} body={body} customFields={customFields}
              onChange={(part, value) => part === "subject" ? setSubject(value) : setBody(value)} />
            <p className="text-xs text-muted-foreground">An unsubscribe footer is added automatically.</p>
          </CardContent>
        </Card>

        {(syntaxErrors.length > 0 || unknown.length > 0) && (
          <Alert variant={syntaxErrors.length ? "destructive" : "default"}>
            <AlertTriangle />
            <AlertDescription>
              <ul className="list-disc space-y-0.5 pl-4">
                {syntaxErrors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
                {unknown.map((v) => (
                  <li key={v}>
                    {fieldLabel(v)} isn’t saved for any of your leads yet, so it will be blank until you import it.
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            {template && (
              <>
                <Button variant="ghost" size="sm" onClick={() => void duplicateTemplate(template.id)}>
                  <Copy /> Duplicate
                </Button>
                <ConfirmButton
                  variant="ghost"
                  size="sm"
                  destructive
                  title="Delete this template?"
                  description="Campaigns that already used it keep their own copy of the text."
                  confirmLabel="Delete template"
                  action={() => deleteTemplate(template.id)}
                >
                  <Trash2 /> Delete
                </ConfirmButton>
              </>
            )}
          </div>
          <Button onClick={save} disabled={saving || !dirty || syntaxErrors.length > 0 || !name.trim() || !subject.trim() || !body.trim()}>
            {saving && <Loader2 className="animate-spin" />}
            {template ? (dirty ? "Save changes" : "Saved") : "Create template"}
          </Button>
        </div>
      </div>

      <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <Card>
          <CardHeader className="pb-0">
            <CardTitle className="text-sm">See how it looks for a real person</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="relative">
              <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={leadQuery} onChange={(e) => setLeadQuery(e.target.value)} placeholder="Search your leads…" className="pl-8" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => setLead(SAMPLE_LEAD)}
                className={`rounded-full border px-2.5 py-0.5 text-xs ${lead.id === "sample" ? "border-foreground" : "text-muted-foreground"}`}
              >
                Sample lead
              </button>
              {!leadResults && [0, 1, 2].map((i) => <Skeleton key={i} className="h-6 w-24 rounded-full" />)}
              {leadResults?.map((l) => (
                <button
                  key={l.id}
                  onClick={() => setLead(l)}
                  className={`max-w-56 truncate rounded-full border px-2.5 py-0.5 text-xs ${lead.id === l.id ? "border-foreground" : "text-muted-foreground"}`}
                >
                  {l.fullName || l.email}
                </button>
              ))}
            </div>
            {rendered.missing.length > 0 ? (
              <div className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-xs">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                <span>
                  We don’t have this person’s {rendered.missing.map((v) => fieldLabel(v).toLowerCase()).join(", ")}, so their email would be held for you to fix. Click a yellow detail to choose what to say instead.
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <CheckCircle2 className="size-3.5 text-success" /> All personal details are filled in.
              </div>
            )}
            <EmailPreview to={lead.email} subject={rendered.subject} body={rendered.body} footer={footer} />
          </CardContent>
        </Card>

        {coverage && coverage.vars.length > 0 && (
          <Card>
            <CardHeader className="pb-0">
              <CardTitle className="flex items-center gap-1.5 text-sm">
                Do your leads have these details?
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p className="text-xs text-muted-foreground">Checked across the {formatNumber(coverage.total)} leads you can email.</p>
              {coverage.vars.map((v) => (
                <div key={v.name} className="flex items-center justify-between">
                  <span>{fieldLabel(v.name)}</span>
                  {v.missing ? <Pill tone="warning">{formatNumber(v.missing)} missing</Pill> : <Pill tone="success">All have it</Pill>}
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
