"use client";

import { useTheme } from "next-themes";
import { useState, useSyncExternalStore, useTransition } from "react";
import { Loader2, Monitor, Moon, Sun } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/action-result";
import { cn } from "@/lib/utils";
import { addSuppressions, addTeammate, changePassword, saveSettings } from "./actions";

function useSubmit() {
  const [pending, start] = useTransition();
  const submit = (fn: () => Promise<ActionResult>, onOk?: () => void) =>
    start(async () => {
      const res = await fn();
      if (res.ok) {
        toast.success(res.message ?? "Saved");
        onOk?.();
      } else toast.error(res.error);
    });
  return { pending, submit };
}

export function WorkspaceForm({ initial }: { initial: { companyName: string; postalAddress: string; unsubscribeText: string; defaultTimezone: string } }) {
  const { pending, submit } = useSubmit();
  const zones = Intl.supportedValuesOf("timeZone");
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        submit(() => saveSettings(Object.fromEntries(fd)));
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="companyName">Company name</Label>
          <Input id="companyName" name="companyName" defaultValue={initial.companyName} placeholder="Acme Ltd" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="defaultTimezone">Default timezone for new campaigns</Label>
          <Input id="defaultTimezone" name="defaultTimezone" list="tz-list" defaultValue={initial.defaultTimezone} />
          <datalist id="tz-list">
            {zones.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="postalAddress">Postal address</Label>
        <Textarea id="postalAddress" name="postalAddress" defaultValue={initial.postalAddress} rows={2} placeholder="1 Example Street, London EC1A 1AA, United Kingdom" />
        <p className="text-xs text-muted-foreground">Shown in every email footer. Campaigns that send through Gmail can’t start until the company name and postal address are set (CAN-SPAM, PECR and CASL expect sender identification).</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="unsubscribeText">Unsubscribe line</Label>
        <Input id="unsubscribeText" name="unsubscribeText" defaultValue={initial.unsubscribeText} />
        <p className="text-xs text-muted-foreground">Followed by the unsubscribe link. Every email also carries one-click unsubscribe headers.</p>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending && <Loader2 className="animate-spin" />}
          Save
        </Button>
      </div>
    </form>
  );
}

export function SuppressionForm() {
  const { pending, submit } = useSubmit();
  const [value, setValue] = useState("");
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit(() => addSuppressions(value), () => setValue(""));
      }}
    >
      <Label htmlFor="suppress">Add emails or domains</Label>
      <Textarea id="suppress" value={value} onChange={(e) => setValue(e.target.value)} rows={3} placeholder={"jane@example.com\ncompetitor.com"} className="font-mono text-[13px]" />
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">One per line or comma-separated. A domain blocks every address at it and its subdomains.</p>
        <Button type="submit" size="sm" disabled={pending || !value.trim()}>
          {pending && <Loader2 className="animate-spin" />}
          Add to suppression list
        </Button>
      </div>
    </form>
  );
}

export function TeammateForm() {
  const { pending, submit } = useSubmit();
  return (
    <form
      className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        submit(() => addTeammate(Object.fromEntries(new FormData(form))), () => form.reset());
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="tm-name">Name</Label>
        <Input id="tm-name" name="name" required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="tm-email">Email</Label>
        <Input id="tm-email" name="email" type="email" required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="tm-password">Temporary password</Label>
        <Input id="tm-password" name="password" type="password" minLength={12} required autoComplete="new-password" />
      </div>
      <Button type="submit" disabled={pending}>
        {pending && <Loader2 className="animate-spin" />}
        Add
      </Button>
    </form>
  );
}

export function PasswordForm() {
  const { pending, submit } = useSubmit();
  return (
    <form
      className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        submit(() => changePassword({ current: String(fd.get("current")), next: String(fd.get("next")) }), () => form.reset());
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="current">Current password</Label>
        <Input id="current" name="current" type="password" required autoComplete="current-password" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="next">New password</Label>
        <Input id="next" name="next" type="password" minLength={12} required autoComplete="new-password" />
      </div>
      <Button type="submit" variant="outline" disabled={pending}>
        {pending && <Loader2 className="animate-spin" />}
        Change password
      </Button>
    </form>
  );
}

export function ThemeSwitch() {
  const { theme, setTheme } = useTheme();
  // The stored theme is only known in the browser; render the active state after hydration.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const options = [
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
    { value: "system", label: "System", icon: Monitor },
  ];
  return (
    <div className="inline-flex rounded-full border bg-card p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => setTheme(o.value)}
          className={cn("flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm", mounted && theme === o.value ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
        >
          <o.icon className="size-4" /> {o.label}
        </button>
      ))}
    </div>
  );
}
