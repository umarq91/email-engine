"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { ArrowRight, Check, ChevronsUpDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { AccountStatusBadge, TestModeBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/action-result";
import type { LeadChip } from "@/lib/campaign-leads";
import { formatNumber } from "@/lib/format";
import { senderKind } from "@/lib/pacing";
import { deliveryPreview, scheduledInstant, hhmmToMinute, WEEKDAY_LABELS } from "@/lib/schedule";
import { cn } from "@/lib/utils";
import { StarterEmail } from "./starter-email";
import { CampaignLeads } from "./campaign-leads";
import { PacingGuidance } from "./pacing-guidance";

export type CampaignFormValues = {
  name: string;
  description: string;
  templateId: string | null;
  sendingAccountIds: string[];
  timezone: string;
  windowStart: string;
  windowEnd: string;
  sendDays: number[];
  dailyLimit: number;
  intervalSeconds: number;
  scheduledAt: string;
  delayMinutes?: number;
};

type Option = { id: string; label: string; hint?: string };
type AccountOption = { id: string; email: string; displayName: string; provider: "gmail" | "smtp" | "test"; status: string; dailyLimit: number };

function TimezonePicker({ value, onChange }: { value: string; onChange: (tz: string) => void }) {
  const [open, setOpen] = useState(false);
  const zones = useMemo(() => Intl.supportedValuesOf("timeZone"), []);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className="w-full justify-between font-normal">
          {value}
          <ChevronsUpDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search timezones…" />
          <CommandList>
            <CommandEmpty>No timezone found.</CommandEmpty>
            {["UTC", ...zones.filter((z) => z !== "UTC")].map((z) => (
              <CommandItem
                key={z}
                value={z}
                onSelect={() => {
                  onChange(z);
                  setOpen(false);
                }}
              >
                <Check className={cn("size-4", value === z ? "opacity-100" : "opacity-0")} />
                {z}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** People think in minutes; the campaign stores seconds. Keeps what was typed ("1.") until the value changes elsewhere. */
function MinutesInput({ id, seconds, onChange }: { id: string; seconds: number; onChange: (seconds: number) => void }) {
  const toSeconds = (text: string) => Math.round(Number(text) * 60);
  const [text, setText] = useState(String(+(seconds / 60).toFixed(2)));
  const shown = toSeconds(text) === seconds ? text : String(+(seconds / 60).toFixed(2));
  return (
    <Input id={id} type="number" inputMode="decimal" min={0} max={1440} step="any" value={shown} required
      onChange={(e) => { setText(e.target.value); onChange(toSeconds(e.target.value)); }} />
  );
}

type StartMode = "now" | "delay" | "later";

function useClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, 1000);
    const initial = setTimeout(tick, 0);
    return () => { clearInterval(timer); clearTimeout(initial); };
  }, []);
  return now;
}

function DeliveryClock({ timezone, delay }: { timezone: string; delay?: number }) {
  const now = useClock();
  if (!now) return null;
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const target = delay ? new Date(now.getTime() + delay * 60000) : null;
  return (
    <div className="grid gap-3 rounded-xl bg-muted/60 p-3 sm:grid-cols-2">
      {(timezone === local ? [local] : [local, timezone]).map((zone) => (
        <div key={zone}>
          <p className="text-xs text-muted-foreground">{zone === local ? "Your local time" : "Campaign time"} · {zone}</p>
          <p className="font-semibold tabular-nums">{now.toLocaleString("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" })}</p>
          {target && <p className="mt-1 text-xs">If saved now · {target.toLocaleString("en-US", { timeZone: zone, dateStyle: "medium", timeStyle: "short" })}</p>}
        </div>
      ))}
    </div>
  );
}

function DeliveryPreview({ values, mode, delay }: { values: CampaignFormValues; mode: StartMode; delay: number }) {
  const now = useClock();
  const { timezone, sendDays } = values;
  const windowStartMinute = hhmmToMinute(values.windowStart);
  const windowEndMinute = hhmmToMinute(values.windowEnd);
  const scheduled = mode === "delay" && now && delay ? new Date(now.getTime() + delay * 60000) : mode === "later" ? scheduledInstant(values.scheduledAt, timezone) : null;
  if (!sendDays.length || windowStartMinute === null || windowEndMinute === null || windowStartMinute >= windowEndMinute) {
    return <p role="alert" className="text-sm text-destructive">Choose at least one day and an end time after the start time.</p>;
  }
  if (mode === "delay" && !delay) return <p role="alert">Enter a positive whole number up to 10 years.</p>;
  if (mode === "later" && !scheduled) return <p role="status">Choose a valid start date and time in {timezone}.</p>;
  if (!now) return null;
  const { next, outsideHours, delayed } = deliveryPreview(now, { timezone, sendDays, windowStartMinute, windowEndMinute }, scheduled);
  const formatted = next?.toLocaleString("en-US", {
    timeZone: timezone, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  });
  return (
    <div role="status" className="space-y-1 rounded-xl border bg-brand/5 p-4 text-sm">
      <p className="text-xs font-medium text-muted-foreground">First email could go out</p>
      <p className="text-lg font-semibold">{!next ? "No available time" : next <= now ? "Now" : formatted} · {timezone}</p>
      {scheduled && !delayed && <p>The chosen time has passed. Your regular hours apply.</p>}
      <p>{outsideHours
        ? delayed ? "Your chosen time falls outside sending hours. Emails wait until the next opening." : "Sending hours are closed. Emails wait until the next opening."
        : delayed ? "Your chosen time falls within sending hours." : "Sending hours are open."}</p>
      <p className="text-xs text-muted-foreground">Only approved emails can go out. Daily limits may make some wait longer.</p>
    </div>
  );
}

const KIND_LABEL = { personal_gmail: "Personal Gmail", custom_domain: "Own domain", test: "" } as const;

type Source = { kind: "none" } | { kind: "ids"; ids: string[] };

export function CampaignForm({
  initial,
  templates,
  accounts,
  imports,
  mode,
  submit,
  lockTemplate,
  initialLeads,
  leadCount,
}: {
  initial: CampaignFormValues;
  templates: Option[];
  accounts: AccountOption[];
  imports?: Option[];
  mode: "create" | "edit";
  submit: (values: CampaignFormValues, source: Source, options?: { generate?: boolean }) => Promise<ActionResult>;
  lockTemplate?: boolean;
  /** Leads already chosen when the page opens (for example after importing a file and choosing "create campaign"). */
  initialLeads?: LeadChip[];
  /** Edit mode: how many leads the campaign already has, for the pace estimate. */
  leadCount?: number;
}) {
  const [step, setStep] = useState(0);
  const creating = mode === "create";
  const [v, setV] = useState(initial);
  const [leads, setLeads] = useState<LeadChip[]>(initialLeads ?? []);
  const [startMode, setStartMode] = useState<StartMode>(initial.scheduledAt ? "later" : "now");
  const [amount, setAmount] = useState("30");
  const [unit, setUnit] = useState<"minutes" | "hours">("minutes");
  const minutes = Number(amount) * (unit === "hours" ? 60 : 1);
  const delay = Number.isInteger(Number(amount)) && minutes > 0 && minutes <= 5256000 ? minutes : 0;
  const [pending, start] = useTransition();
  const [which, setWhich] = useState<"generate" | "create" | null>(null);
  const set = <K extends keyof CampaignFormValues>(k: K, val: CampaignFormValues[K]) => setV((p) => ({ ...p, [k]: val }));

  const windowMinutes = (hhmmToMinute(v.windowEnd) ?? 0) - (hhmmToMinute(v.windowStart) ?? 0);
  const selectedAccounts = accounts.filter((a) => v.sendingAccountIds.includes(a.id));
  const sendable = leads.filter((l) => l.status === "ready" || l.status === "missing_data").length;

  const steps = ["People", "Email", "Sending"];
  const [saved, setSaved] = useState<Option[]>([]);
  const choices = [...saved.filter((item) => !templates.some((t) => t.id === item.id)), ...templates];
  const template = choices.find((t) => t.id === v.templateId);
  const [serverError, setServerError] = useState("");
  type Issue = { step: number; id: string; message: string; reviewOnly?: boolean };
  const missing: Issue[] = [];
  if (!v.name.trim() || v.name.trim().length > 120)
    missing.push({ step: 0, id: "name", message: v.name.trim() ? "Shorten the name to 120 characters" : "Enter a campaign name" });
  if (creating && !sendable)
    missing.push({ step: 0, id: "choose-leads", message: leads.length ? "Add at least one person who can be emailed" : "Add at least one lead", reviewOnly: true });
  if (v.description.trim().length > 2000)
    missing.push({ step: 1, id: "description", message: "Shorten the description to 2,000 characters" });
  if (creating && !template)
    missing.push({ step: 1, id: choices.length ? "choose-template" : "starter-name", message: choices.length ? "Choose a template or save the sample" : "Select “Save and use template” below the sample", reviewOnly: true });
  if (v.sendingAccountIds.length > 20)
    missing.push({ step: 2, id: "sending-accounts", message: "Select no more than 20 senders" });
  if (startMode === "later" && !scheduledInstant(v.scheduledAt, v.timezone))
    missing.push({ step: 2, id: "scheduled-start", message: "Set a valid start date and time" });
  if (startMode === "delay" && !delay)
    missing.push({ step: 2, id: "delay-amount", message: "Enter a positive whole number of minutes or hours, up to 10 years" });
  if (!v.sendDays.length)
    missing.push({ step: 2, id: "weekday-1", message: "Pick at least one sending day" });
  if (hhmmToMinute(v.windowStart) === null || hhmmToMinute(v.windowEnd) === null || windowMinutes <= 0)
    missing.push({ step: 2, id: v.windowStart ? "windowEnd" : "windowStart", message: "Set an end time after the start time" });
  if (!Number.isInteger(v.dailyLimit) || v.dailyLimit < 1 || v.dailyLimit > 2000)
    missing.push({ step: 2, id: "dailyLimit", message: "Set a daily limit from 1 to 2,000" });
  if (!Number.isInteger(v.intervalSeconds) || v.intervalSeconds < 10 || v.intervalSeconds > 86400)
    missing.push({ step: 2, id: "intervalSeconds", message: "Leave between 10 seconds and 24 hours between emails" });

  function fix(issue: Issue) {
    if (creating) setStep(issue.step);
    requestAnimationFrame(() => {
      const target = document.getElementById(issue.id);
      target?.scrollIntoView({ block: "center" });
      target?.focus({ preventScroll: true });
    });
    toast.info(issue.message);
  }

  function navigate(index: number) {
    setStep(index);
    document.getElementById("campaign-steps")?.scrollIntoView({ block: "start" });
  }

  function go(generate: boolean) {
    if (pending) return;
    setServerError("");
    const blocker = missing.find((issue) => generate || !issue.reviewOnly);
    if (blocker) return fix(blocker);
    const values = { ...v, delayMinutes: startMode === "delay" ? delay : undefined, scheduledAt: startMode === "later" ? v.scheduledAt : "" };
    const source: Source = mode === "create" && leads.length ? { kind: "ids", ids: leads.map((l) => l.id) } : { kind: "none" };
    setWhich(generate ? "generate" : "create");
    start(async () => {
      const res = await submit(values, source, { generate });
      if (res && !res.ok) {
        setServerError(res.error);
        toast.error(res.error);
      }
      else if (res?.message) toast.success(res.message);
      setWhich(null);
    });
  }

  return (
    <form
      className={creating ? "grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]" : ""}
      noValidate
      onChangeCapture={() => setServerError("")}
      onSubmit={(e) => {
        e.preventDefault();

        go(creating);
      }}
    >
      <div className="min-w-0 space-y-5">
        {creating && (
          <nav id="campaign-steps" aria-label="Campaign setup" className="grid scroll-mt-20 grid-cols-3 gap-1 rounded-2xl border bg-card p-1.5">
            {steps.map((label, i) => (
              <button key={label} type="button" aria-current={step === i ? "step" : undefined}
                onClick={() => navigate(i)}
                className={cn("flex flex-col items-center justify-center gap-2 rounded-xl py-3 text-xs font-medium sm:flex-row sm:text-sm",
                  step === i ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}>
                <span className="grid size-6 place-items-center rounded-full border border-current text-xs">{i + 1}</span>
                {label}
              </button>
            ))}
          </nav>
        )}
      {mode === "create" && (
        <Card className={step !== 0 ? "hidden" : ""}>
          <CardHeader>
            <CardTitle className="text-lg">Who do you want to email?</CardTitle>
            <CardDescription>
              Pick from your leads or upload a file. Anyone who can’t or shouldn’t be emailed is skipped for you.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="name">Campaign name</Label>
            <Input id="name" value={v.name} onChange={(e) => set("name", e.target.value)} required placeholder="Q1 — Ops leaders, UK" />
          </div>

            <CampaignLeads leads={leads} onChange={setLeads} imports={imports ?? []} />
          </CardContent>
        </Card>
      )}

      <Card className={creating && step !== 1 ? "hidden" : ""}>
        <CardHeader>
          <CardTitle className="text-lg">{creating ? "What do you want to say?" : "Basics"}</CardTitle>
          {creating && <CardDescription>Each lead gets a personalised copy. You check each one before it is sent.</CardDescription>}
        </CardHeader>
        <CardContent className="space-y-4">
          {!creating && (
          <div className="space-y-1.5">
            <Label htmlFor="name">Campaign name</Label>
            <Input id="name" value={v.name} onChange={(e) => set("name", e.target.value)} required placeholder="Q1 — Ops leaders, UK" />
          </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="description">Description</Label>
            <Textarea id="description" value={v.description} onChange={(e) => set("description", e.target.value)} rows={2} placeholder="Optional notes for your team" />
          </div>
          <div className="space-y-1.5">
            <Label>Template</Label>
            <Select value={v.templateId ?? ""} onValueChange={(t) => set("templateId", t)} disabled={lockTemplate || !choices.length}>
              <SelectTrigger id="choose-template" aria-label="Template" className="w-full">
                <SelectValue placeholder={choices.length ? "Choose a template" : "Use the sample below"} />
              </SelectTrigger>
              <SelectContent>
                {choices.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {creating && !template && (
              <StarterEmail onSaved={(option) => {
                setSaved((prev) => [option, ...prev]);
                set("templateId", option.id);
              }} />
            )}
            {lockTemplate && <p className="text-xs text-muted-foreground">The template is locked once sending has started.</p>}
          </div>
        </CardContent>
      </Card>

      <div className={creating && step !== 2 ? "hidden" : "space-y-5"}>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Who sends the emails?</CardTitle>
          <CardDescription>Choose one or more accounts. With more than one, we share the emails between them.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {accounts.length ? (
            accounts.map((a) => {
              const kind = senderKind(a);
              return (
                <Label key={a.id} className="flex items-center gap-3 rounded-xl border px-3 py-2.5 font-normal">
                  <Checkbox
                    id={a.id === accounts[0]?.id ? "sending-accounts" : undefined}
                    checked={v.sendingAccountIds.includes(a.id)}
                    onCheckedChange={(c) => set("sendingAccountIds", c ? [...v.sendingAccountIds, a.id] : v.sendingAccountIds.filter((x) => x !== a.id))}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{a.email}</span>
                    <span className="text-xs text-muted-foreground">
                      up to {formatNumber(a.dailyLimit)} a day{KIND_LABEL[kind] ? ` · ${KIND_LABEL[kind]}` : ""}
                    </span>
                  </span>
                  {a.provider === "test" && <TestModeBadge />}
                  {a.status !== "active" && <AccountStatusBadge status={a.status as never} />}
                </Label>
              );
            })
          ) : (
            <p className="text-sm text-muted-foreground">No sending accounts yet. You can finish this campaign now and connect one later under Email accounts.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">When should they go out?</CardTitle>
          <CardDescription>Emails go out only during the days and hours you choose, once you press start.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {(!creating || step === 2) && <DeliveryClock timezone={v.timezone} delay={startMode === "delay" ? delay : undefined} />}
          <RadioGroup aria-label="Earliest start" value={startMode} onValueChange={(m) => setStartMode(m as StartMode)} className="grid gap-3 sm:grid-cols-3">
            {(["now", "delay", "later"] as const).map((mode) => (
              <Label key={mode} className={cn("flex cursor-pointer items-start gap-2 rounded-xl border p-3", startMode === mode && "border-primary bg-brand/5")}>
                <RadioGroupItem value={mode} />
                <span className="space-y-1">
                  <span className="block">{mode === "now" ? "Next available time" : mode === "delay" ? "Start in…" : "Choose a start date"}</span>
                  <span className="block text-xs leading-relaxed font-normal text-muted-foreground">
                    {mode === "now" ? "Send during open hours, or wait until they reopen." : mode === "delay" ? "Wait a few minutes or hours from now." : "Pick a date and time in the campaign time zone."}
                  </span>
                </span>
              </Label>
            ))}
          </RadioGroup>
          {startMode === "delay" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Label htmlFor="delay-amount">Start in</Label>
                <Input id="delay-amount" type="number" inputMode="numeric" min={1} step={1} className="w-24" value={amount} onChange={(e) => setAmount(e.target.value)} />
                <select aria-label="Delay unit" className="h-9 rounded-xl border bg-card px-3 text-sm" value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)}>
                  <option value="minutes">Minutes</option>
                  <option value="hours">Hours</option>
                </select>
              </div>
              <div className="flex flex-wrap gap-2">
                {[15, 30, 60, 120].map((n) => (
                  <Button key={n} type="button" size="sm" variant={delay === n ? "default" : "outline"} aria-pressed={delay === n}
                    onClick={() => { setUnit(n < 60 ? "minutes" : "hours"); setAmount(String(n < 60 ? n : n / 60)); }}>
                    {n < 60 ? n + " min" : n === 60 ? "1 hour" : "2 hours"}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">The timer starts when you save. If it ends before you approve and start the campaign, the next open sending time applies.</p>
            </div>
          )}
          {startMode === "later" && (
            <div className="space-y-2">
              <Label htmlFor="scheduled-start">Send no earlier than · {v.timezone}</Label>
              <Input id="scheduled-start" type="datetime-local" value={v.scheduledAt} onChange={(e) => set("scheduledAt", e.target.value)} />
            </div>
          )}
          <div className="space-y-4 border-t pt-4">
            <div>
              <p className="text-sm font-medium">Weekly sending hours</p>
              <p className="text-xs text-muted-foreground">Every week, sending pauses at closing time and resumes on the next selected day.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-1">
                <Label>Time zone</Label>
                <TimezonePicker value={v.timezone} onChange={(tz) => set("timezone", tz)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="windowStart">From</Label>
                <Input id="windowStart" type="time" value={v.windowStart} onChange={(e) => set("windowStart", e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="windowEnd">Until</Label>
                <Input id="windowEnd" type="time" value={v.windowEnd} onChange={(e) => set("windowEnd", e.target.value)} required />
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium">Sending days</span>
                <div className="flex gap-3">
                  <button type="button" className="text-xs font-medium text-brand" onClick={() => set("sendDays", [1,2,3,4,5])}>Weekdays</button>
                  <button type="button" className="text-xs font-medium text-brand" onClick={() => set("sendDays", [1,2,3,4,5,6,7])}>Every day</button>
                </div>
              </div>
              <div className="grid grid-cols-7 gap-1">
                {WEEKDAY_LABELS.map((d, i) => {
                  const day = i + 1;
                  const on = v.sendDays.includes(day);
                  return (
                    <button
                      key={d}
                      id={`weekday-${day}`}
                      type="button"
                      onClick={() => set("sendDays", on ? v.sendDays.filter((x) => x !== day) : [...v.sendDays, day].sort())}
                      className={cn("h-10 rounded-xl border text-xs sm:text-sm transition-colors", on ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
                      aria-pressed={on}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          {(!creating || step === 2) && <DeliveryPreview values={v} mode={startMode} delay={delay} />}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">How fast should we send?</CardTitle>
          <CardDescription>Slower is safer. If you’re not sure, keep the recommended option.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <PacingGuidance
            input={{
              dailyLimit: v.dailyLimit,
              intervalSeconds: v.intervalSeconds,
              windowMinutes,
              sendDayCount: v.sendDays.length,
              weekend: v.sendDays.some((d) => d >= 6),
              accounts: selectedAccounts.map((a) => ({ kind: senderKind(a), dailyLimit: a.dailyLimit })),
              leadCount: mode === "create" ? sendable : (leadCount ?? 0),
            }}
            onPreset={(p) => setV((prev) => ({ ...prev, ...p }))}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="dailyLimit">Most emails per day</Label>
              <Input id="dailyLimit" type="number" min={1} max={2000} value={v.dailyLimit} onChange={(e) => set("dailyLimit", Number(e.target.value))} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="intervalSeconds">Minutes between emails</Label>
              <MinutesInput id="intervalSeconds" seconds={v.intervalSeconds} onChange={(n) => set("intervalSeconds", n)} />
            </div>
          </div>

        </CardContent>
      </Card>

      </div>
      {creating && (
        <div className="flex justify-between gap-3">
          <Button type="button" variant="outline" disabled={!step} onClick={() => navigate(step - 1)}>Back</Button>
          {step < 2 && <Button type="button" onClick={() => navigate(step + 1)}>Continue to {steps[step + 1]} <ArrowRight /></Button>}
        </div>
      )}
      </div>
      {creating ? (
        <aside className="space-y-4 rounded-2xl border bg-card p-5 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto">
          <h2 className="text-xs font-semibold tracking-widest text-muted-foreground uppercase">Campaign summary</h2>
          <p className="break-words text-xl font-semibold">{v.name.trim() || "Untitled campaign"}</p>
          <button type="button" onClick={() => navigate(0)} className="block w-full rounded-xl bg-brand/10 p-4 text-left">
            <strong className="block text-3xl tabular">{formatNumber(sendable)}</strong>
            <span className="text-sm">{sendable === 1 ? "person" : "people"} will get this email{leads.length > sendable ? ` · ${formatNumber(leads.length - sendable)} skipped` : ""}</span>
          </button>
          <div className="space-y-2">
            <div id="review-readiness" aria-live="polite">
              {missing.length ? (
                <div className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
                  <p className="font-semibold">Still to do</p>
                  <ul className="mt-1 divide-y divide-warning/20">
                    {missing.map((issue) => (
                      <li key={issue.id}>
                        <button type="button" className="flex w-full items-center justify-between gap-2 py-2 text-left hover:underline" onClick={() => fix(issue)}>
                          <span>{issue.message}</span><ArrowRight className="size-4 shrink-0" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="flex items-center gap-1 text-sm font-medium text-success"><Check className="size-4" /> Ready for review</p>
              )}
            </div>
            {serverError && <p role="alert" className="text-sm text-destructive">{serverError}</p>}
            <Button className="w-full" type="submit" aria-describedby="review-readiness" disabled={pending}>
              {pending && which === "generate" && <Loader2 className="animate-spin" />}
              {pending && which === "generate" ? "Preparing your emails…" : missing.length ? "Go to the next thing to do" : "Prepare emails to review"}
            </Button>
            <Button className="w-full" type="button" variant="outline" disabled={pending} onClick={() => go(false)}>
              {pending && which === "create" && <Loader2 className="animate-spin" />}
              Save draft
            </Button>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground" aria-live="polite">
            {missing.length ? "Save a named draft to finish later. " : !selectedAccounts.length ? "You can choose a sender after review. " : ""}Nothing sends until you approve and start the campaign.
          </p>
          <div className="divide-y text-sm">
            {[
              ["Template", template?.label || "Choose template", 1],
              ["Send from", selectedAccounts.length || "Choose accounts", 2],
              ["Daily limit", formatNumber(v.dailyLimit), 2],
              ["Start", startMode === "delay" ? delay ? "In " + amount + " " + (Number(amount) === 1 ? unit.slice(0, -1) : unit) : "Choose delay" : startMode === "later" ? v.scheduledAt.replace("T", " ") || "Choose date" : "Next available", 2],
              ["Days", v.sendDays.length === 7 ? "Every day" : v.sendDays.join() === "1,2,3,4,5" ? "Weekdays" : v.sendDays.map((d) => WEEKDAY_LABELS[d - 1]).join(", ") || "Choose days", 2],
              ["Hours", v.windowStart + " – " + v.windowEnd, 2],
              ["Time zone", v.timezone, 2],
            ].map(([label, value, index]) => (
              <button key={label} type="button" className="flex w-full justify-between gap-3 py-2.5 text-left hover:text-brand" onClick={() => navigate(Number(index))}>
                <span className="shrink-0 text-muted-foreground">{label}</span>
                <span className="truncate font-medium">{value}</span>
              </button>
            ))}
          </div>
        </aside>
      ) : (
        <div className="mt-6 flex justify-end">
          <Button type="submit" disabled={pending}>
            {pending && <Loader2 className="animate-spin" />}
            Save settings
          </Button>
        </div>
      )}
    </form>
  );
}
