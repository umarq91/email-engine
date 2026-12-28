"use client";

import { useState, useTransition } from "react";
import { AtSign, ExternalLink, FlaskConical, KeyRound, Loader2, Mail, Pencil, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { connectGmailWithAppPassword, connectSmtpAccount, createTestAccount, updateAccount } from "./actions";

function AddTestAccountButton({ onConnected }: { onConnected?: () => void }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          Add
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            start(async () => {
              const res = await createTestAccount({ email: String(fd.get("email")), displayName: String(fd.get("displayName")) });
              if (res.ok) {
                toast.success(res.message ?? "Added");
                setOpen(false);
                onConnected?.();
              } else toast.error(res.error);
            });
          }}
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>Add a test account</DialogTitle>
            <DialogDescription>
              Practise the whole process without emailing anyone. Nothing is delivered, and every email is marked <strong>Simulated</strong>.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="displayName">Sender name</Label>
            <Input id="displayName" name="displayName" placeholder="Jamie from Acme" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="email">Email address</Label>
            <Input id="email" name="email" type="email" required placeholder="jamie@acme.test" />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : <Plus />}
              Add test account
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function EditAccountButton({
  account,
}: {
  account: { id: string; email: string; displayName: string; dailyLimit: number; minIntervalSeconds: number; provider: string };
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          <Pencil /> Name and limits
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            start(async () => {
              const { minutes, ...rest } = Object.fromEntries(fd);
              const res = await updateAccount(account.id, { ...rest, minIntervalSeconds: String(Math.round(Number(minutes) * 60)) });
              if (res.ok) {
                toast.success(res.message ?? "Saved");
                setOpen(false);
              } else toast.error(res.error);
            });
          }}
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>{account.email}</DialogTitle>
            <DialogDescription>
              These apply to every campaign that sends from this address.
              {account.provider === "gmail" && " Google allows about 500 a day on free Gmail and 2,000 on Workspace. Stay well below that with a new address."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="displayName">Sender name</Label>
            <Input id="displayName" name="displayName" defaultValue={account.displayName} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="dailyLimit">Most emails per day</Label>
              <Input id="dailyLimit" name="dailyLimit" type="number" min={1} max={2000} defaultValue={account.dailyLimit} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="minutes">Minutes between emails</Label>
              <Input id="minutes" name="minutes" type="number" min={0.16} max={1440} step="any" required defaultValue={+(account.minIntervalSeconds / 60).toFixed(2)} />
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Connect a Gmail or Google Workspace mailbox with just its address and an app password. */
export function ConnectAppPasswordButton({
  email,
  displayName,
  reconnect = false,
  variant,
  onConnected,
}: {
  onConnected?: () => void;
  email?: string;
  displayName?: string;
  reconnect?: boolean;
  variant?: "default" | "outline" | "ghost";
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
    >
      <DialogTrigger asChild>
        {reconnect ? (
          <Button size="sm" variant="ghost">
            <RefreshCw /> Reconnect
          </Button>
        ) : (
          <Button variant={variant}>
            Connect
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const fd = new FormData(form);
            setError(null);
            start(async () => {
              const res = await connectGmailWithAppPassword({
                email: String(fd.get("email") ?? ""),
                appPassword: String(fd.get("appPassword") ?? ""),
                displayName: String(fd.get("displayName") ?? ""),
              });
              if (res.ok) {
                form.reset();
                toast.success(res.message ?? "Connected");
                setOpen(false);
                onConnected?.();
              } else setError(res.error);
            });
          }}
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>{reconnect ? `Reconnect ${email}` : "Connect Gmail"}</DialogTitle>
            <DialogDescription>
              Google gives you a special 16-letter password just for Email Engine, so you never share your real one. It takes about two minutes.
            </DialogDescription>
          </DialogHeader>

          <ol className="list-decimal space-y-1 rounded-xl bg-muted/50 px-8 py-3 text-xs text-muted-foreground">
            <li>
              Turn on 2-Step Verification for the account{" "}
              <a className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground" href="https://myaccount.google.com/security" target="_blank" rel="noreferrer">
                (Google security <ExternalLink className="size-3" />)
              </a>
              .
            </li>
            <li>
              Create an app password named “Email Engine”{" "}
              <a className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">
                (App passwords <ExternalLink className="size-3" />)
              </a>
              .
            </li>
            <li>Paste the 16 letters below. Spaces are fine.</li>
          </ol>

          <div className="space-y-1.5">
            <Label htmlFor="ap-email">Gmail address</Label>
            <Input id="ap-email" name="email" type="email" required defaultValue={email} readOnly={reconnect} placeholder="you@gmail.com" autoComplete="off" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-name">Sender name</Label>
            <Input id="ap-name" name="displayName" defaultValue={displayName} placeholder="Jamie from Acme" autoComplete="off" />
            <p className="text-xs text-muted-foreground">Recommended. People see this name in their inbox. Emails without one land in spam more often.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-password">App password</Label>
            <Input
              id="ap-password"
              name="appPassword"
              type="password"
              required
              placeholder="abcd efgh ijkl mnop"
              autoComplete="new-password"
              spellCheck={false}
              className="font-mono"
            />
          </div>
          {error && (
            <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : <KeyRound />}
              {pending ? "Checking with Gmail…" : reconnect ? "Reconnect" : "Connect"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Servers for common mail hosts. Only a starting point: the fields stay editable. */
const SMTP_PRESETS = [
  { label: "Google / Gmail", host: "smtp.gmail.com", port: "465" },
  { label: "Zoho Mail", host: "smtp.zoho.com", port: "465" },
  { label: "Namecheap", host: "mail.privateemail.com", port: "465" },
  { label: "Hostinger", host: "smtp.hostinger.com", port: "465" },
  { label: "GoDaddy", host: "smtpout.secureserver.net", port: "465" },
  { label: "Microsoft 365", host: "smtp.office365.com", port: "587" },
] as const;

/** Connect an address on your own domain (or any mailbox with SMTP) with its server, port and login. */
export function ConnectSmtpButton({
  email,
  displayName,
  host: initialHost,
  port: initialPort,
  username: initialUsername,
  reconnect = false,
  variant,
  onConnected,
}: {
  onConnected?: () => void;
  email?: string;
  displayName?: string;
  host?: string | null;
  port?: number | null;
  username?: string | null;
  reconnect?: boolean;
  variant?: "default" | "outline" | "ghost";
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [host, setHost] = useState(initialHost ?? "");
  const [port, setPort] = useState(String(initialPort ?? 465));
  const [pending, start] = useTransition();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
    >
      <DialogTrigger asChild>
        {reconnect ? (
          <Button size="sm" variant="ghost">
            <RefreshCw /> Reconnect
          </Button>
        ) : (
          <Button variant={variant}>
            Connect
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto">
        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const fd = new FormData(form);
            setError(null);
            start(async () => {
              const res = await connectSmtpAccount({
                email: String(fd.get("email") ?? ""),
                displayName: String(fd.get("displayName") ?? ""),
                host,
                port,
                username: String(fd.get("username") ?? ""),
                password: String(fd.get("password") ?? ""),
              });
              if (res.ok) {
                form.reset();
                toast.success(res.message ?? "Connected");
                setOpen(false);
                onConnected?.();
              } else setError(res.error);
            });
          }}
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>{reconnect ? `Reconnect ${email}` : "Connect your company email"}</DialogTitle>
            <DialogDescription>
              For an address like info@yourcompany.com. Choose who provides your email, then enter the password. We check it works before saving, and store it encrypted.
            </DialogDescription>
          </DialogHeader>

          <details className="rounded-xl bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            <summary className="cursor-pointer font-medium">Is your company email run by Google, or is it an alias?</summary>
            <p className="mt-2">Mailbox hosted by Google under its own address? Close this and choose <strong>Gmail</strong> instead. Sending from an <strong>alias</strong> of another
            mailbox (for example info@ pointing at someone@otherdomain)? Use this form: pick <strong>Google / Gmail</strong>, put the real mailbox in <strong>Username</strong>,
            and its app password below. People still see the address at the top.</p>
          </details>

          <div className="space-y-1.5">
            <Label htmlFor="sm-email">Email address</Label>
            <Input id="sm-email" name="email" type="email" required defaultValue={email} readOnly={reconnect} placeholder="info@yourcompany.com" autoComplete="off" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sm-name">Sender name</Label>
            <Input id="sm-name" name="displayName" defaultValue={displayName} placeholder="Jamie from Acme" autoComplete="off" />
            <p className="text-xs text-muted-foreground">Recommended. People see this name in their inbox. Emails without one land in spam more often.</p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sm-host">Who provides your email?</Label>
            <div className="flex flex-wrap gap-1.5">
              {SMTP_PRESETS.map((p) => (
                <Button
                  key={p.label}
                  type="button"
                  size="sm"
                  variant={host === p.host ? "default" : "outline"}
                  onClick={() => {
                    setHost(p.host);
                    setPort(p.port);
                  }}
                >
                  {p.label}
                </Button>
              ))}
            </div>
            <div className="flex gap-2">
              <Input id="sm-host" value={host} onChange={(e) => setHost(e.target.value)} required placeholder="mail.yourcompany.com" autoComplete="off" spellCheck={false} className="font-mono" />
              <Input
                aria-label="Port"
                value={port}
                onChange={(e) => setPort(e.target.value.replace(/\D/g, "").slice(0, 5))}
                required
                inputMode="numeric"
                className="w-24 font-mono"
                autoComplete="off"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Pick a provider and we fill this in. Not listed? Search your provider’s help pages for “SMTP settings” and copy the server name and port (465 or 587).
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="sm-user">Username</Label>
              <Input id="sm-user" name="username" defaultValue={initialUsername ?? ""} placeholder="Same as the address" autoComplete="off" spellCheck={false} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sm-pass">Password</Label>
              <Input id="sm-pass" name="password" type="password" required autoComplete="new-password" spellCheck={false} />
            </div>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">
            Leave the username blank unless your host says otherwise, or you are sending from an alias (then it is the real mailbox’s address). Some hosts require an app-specific or SMTP password rather than the one you use to read mail.
          </p>

          {error && (
            <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : <AtSign />}
              {pending ? "Checking with the mail server…" : reconnect ? "Reconnect" : "Connect"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The single way in: says what each kind of account is for, so nobody has to know what SMTP or an app password is first. */
export function ConnectAccountButton({ google, testEnabled }: { google: boolean; testEnabled: boolean }) {
  const [open, setOpen] = useState(false);
  const done = () => setOpen(false);
  const options = [
    { icon: Mail, title: "Gmail", text: "Any Gmail or Google Workspace address.", action: <ConnectAppPasswordButton onConnected={done} /> },
    ...(google ? [{ icon: Mail, title: "Sign in with Google", text: "Connect Gmail through Google’s sign-in page.", action: <Button variant="outline" asChild><a href="/api/google/connect">Sign in</a></Button> }] : []),
    { icon: AtSign, title: "Company email", text: "Such as you@yourcompany.com with Zoho, Microsoft 365, GoDaddy and others.", action: <ConnectSmtpButton variant="outline" onConnected={done} /> },
    ...(testEnabled ? [{ icon: FlaskConical, title: "Test account", text: "Practise first. Nothing is really delivered.", action: <AddTestAccountButton onConnected={done} /> }] : []),
  ];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button><Plus /> Connect an email account</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Which email do you want to send from?</DialogTitle>
          <DialogDescription>We only send from your account. We never read your emails.</DialogDescription>
        </DialogHeader>
        <ul className="divide-y rounded-2xl border">
          {options.map((o) => (
            <li key={o.title} className="flex items-center gap-3 p-4">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-muted text-primary dark:text-brand"><o.icon className="size-5" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{o.title}</span>
                <span className="block text-xs text-muted-foreground">{o.text}</span>
              </span>
              {o.action}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
