"use client";

import { useState, useTransition } from "react";
import { BadgeCheck, Lock, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm-button";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatRelative } from "@/lib/format";
import { CookieParseError, parseCookieJson } from "@/lib/linkedin-cookies";
import type { Workspace } from "@/lib/linkedin-types";
import { accessLevelAction, connectSessionAction, disconnectSessionAction } from "./actions";

export function SessionConnect({ session }: { session: Workspace["session"] }) {
  const [json, setJson] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    try {
      parseCookieJson(json); // Fast feedback; the server validates again.
    } catch (e) {
      setError(e instanceof CookieParseError ? e.message : "Couldn't read that.");
      return;
    }
    setError(null);
    start(async () => {
      // Captured automatically from this browser — the one usually logged into LinkedIn on this machine —
      // so every later call looks like it came from the same browser throughout, with nothing to fill in.
      const result = await connectSessionAction(json, navigator.userAgent);
      if (!result.ok) return setError(result.error);
      setJson(""); // Never keep the pasted cookies in the page after submit.
      toast.success(result.message ?? "Connected");
    });
  }

  return (
    <div className="space-y-3 border-t pt-4">
      <h3 className="font-semibold">Connect your LinkedIn login</h3>
      {session && <div className="space-y-3 rounded-xl border p-3 text-sm">
        <div>
          <p className="flex items-center gap-1.5 font-medium">
            {session.verified && <BadgeCheck className="size-4 text-primary" aria-hidden />}
            {session.status === "active" ? (session.verified ? `Connected as ${session.memberName}` : "Connected")
              : session.status === "cooling_down" ? "Pausing briefly"
              : session.status === "expired" ? "Your login expired. Paste a new one below." : "Switched off. Paste a new login below."}
          </p>
          <p className="text-xs text-muted-foreground">
            Saved {formatRelative(session.connectedAt)}
            {session.expiresAt && ` · expires ${new Date(session.expiresAt).toLocaleDateString()}`}
            {session.profileUrl && <> · <a className="underline" href={session.profileUrl} target="_blank" rel="noreferrer">profile</a></>}
          </p>
          {session.status === "cooling_down" && session.coolingDownUntil && (
            <p className="mt-1 text-xs text-muted-foreground">
              LinkedIn is temporarily limiting this session. It resumes on its own around {new Date(session.coolingDownUntil).toLocaleTimeString()} — nothing to do.
            </p>
          )}
          {session.lastError && session.status !== "active" && session.status !== "cooling_down" && <p className="mt-1 text-xs text-destructive">{session.lastError}</p>}
        </div>
        <fieldset className="grid gap-2" disabled={pending || (session.status !== "active" && session.status !== "cooling_down")}>
          <legend className="mb-1 text-xs font-medium text-muted-foreground">What can Email Engine see?</legend>
          <div className={`rounded-lg border p-2.5 ${session.accessLevel === "private" ? "border-primary bg-primary/5" : ""}`}>
            <p className="flex items-center gap-1.5 font-medium"><Lock className="size-3.5" aria-hidden /> Keep it private</p>
            <p className="text-xs text-muted-foreground">Your inbox shows only messages this platform recorded. Nothing is read from LinkedIn.</p>
            {session.accessLevel !== "private" && <Button size="sm" variant="outline" className="mt-2" onClick={() => start(async () => {
              const r = await accessLevelAction("private");
              if (!r.ok) toast.error(r.error); else toast.success(r.message ?? "Updated");
            })}>Switch to private</Button>}
          </div>
          <div className={`rounded-lg border p-2.5 ${session.accessLevel === "full" ? "border-primary bg-primary/5" : ""}`}>
            <p className="font-medium">Full access</p>
            <p className="text-xs text-muted-foreground">Your LinkedIn conversations are copied here, and you can read and reply from the inbox.</p>
            {session.accessLevel === "full"
              ? <Button asChild size="sm" className="mt-2"><Link href="/linkedin/inbox">Open inbox</Link></Button>
              : <Button size="sm" className="mt-2" onClick={() => start(async () => {
                  const r = await accessLevelAction("full");
                  if (!r.ok) toast.error(r.error); else toast.success(r.message ?? "Updated");
                })}>Enable full access</Button>}
          </div>
        </fieldset>
        <ConfirmButton action={disconnectSessionAction} title="Remove your LinkedIn login?"
          description="The stored cookies are deleted. Your campaigns and history stay here. Also log out of LinkedIn to invalidate the session there." confirmLabel="Remove" size="sm">
          Remove login
        </ConfirmButton>
      </div>}
      <form className="space-y-2" onSubmit={submit}>
        <div className="flex gap-2 rounded-lg bg-muted p-3 text-xs leading-relaxed text-muted-foreground">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            Your <code>li_at</code> cookie is a login: anyone holding it can act as you on LinkedIn. It is encrypted at rest, never shown again,
            and used only for your account. Using a session for automated activity can breach LinkedIn’s terms and get the account restricted.
            Log out of LinkedIn to revoke it.
          </p>
        </div>
        <ol className="list-decimal space-y-1 pl-5 text-xs leading-relaxed text-muted-foreground">
          <li>Open linkedin.com in this browser and make sure you’re signed in.</li>
          <li>Use a cookie export browser extension, such as Cookie-Editor, and choose Export as JSON.</li>
          <li>Paste what it copied into the box below.</li>
        </ol>
        <label className="grid gap-1.5 font-medium">
          Your LinkedIn login cookies
          <Textarea value={json} onChange={(e) => setJson(e.target.value)} rows={5} spellCheck={false} autoComplete="off"
            placeholder='Paste the exported text here' className="font-mono text-xs" />
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" size="sm" disabled={pending || !json.trim()}>{pending ? "Verifying with LinkedIn…" : session ? "Replace login" : "Connect"}</Button>
      </form>
    </div>
  );
}
