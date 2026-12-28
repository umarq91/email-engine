import Link from "next/link";
import { AlertTriangle, AtSign, CheckCircle2, Circle, ExternalLink, RefreshCw, Send } from "lucide-react";
import { Stagger, StaggerItem } from "@/components/motion";
import { ConfirmButton } from "@/components/confirm-button";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { AccountStatusBadge, Pill, TestModeBadge } from "@/components/status-badge";
import { TechNote } from "@/components/tech-note";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { accountReadiness } from "@/lib/readiness";
import { formatDuration, formatNumber, formatRelative } from "@/lib/format";
import { listAccounts } from "@/server/accounts";
import { requireUser } from "@/server/auth/session";
import { env, googleConfigured } from "@/server/env";
import { getWorkerStatus } from "@/server/worker-status";
import { disconnectAccount, reactivateAccount, removeAccount, sendTestEmail } from "./actions";
import { ConnectAccountButton, ConnectAppPasswordButton, ConnectSmtpButton, EditAccountButton } from "./account-ui";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Email accounts" };

const ERRORS: Record<string, string> = {
  google_not_configured: "Sign in with Google isn’t set up here. Connect Gmail with an app password instead, or ask your technical person (docs/GMAIL.md).",
  access_denied: "Google access was not granted.",
  invalid_state: "The sign-in link expired or was opened in another browser. Try connecting again.",
  no_refresh_token: "Google didn’t give us lasting access. Remove Email Engine from your Google account’s connected apps, then connect again.",
  exchange_failed: "Google sign-in failed.",
  oauth_error: "Google returned an error.",
};

export default async function AccountsPage({ searchParams }: PageProps<"/accounts">) {
  const user = await requireUser();
  const sp = await searchParams;
  const [accounts, worker] = await Promise.all([listAccounts(), getWorkerStatus()]);
  const gmailReady = googleConfigured();
  const testEnabled = env().ENABLE_TEST_SENDING;
  const error = typeof sp.error === "string" ? sp.error : null;
  const connected = typeof sp.connected === "string" ? sp.connected : null;

  const connectButton = <ConnectAccountButton google={gmailReady} testEnabled={testEnabled} />;

  return (
    <>
      <PageHeader
        title="Email accounts"
        description="The addresses your campaigns are sent from."
        actions={connectButton}
      />

      <div className="space-y-4">
        {connected && (
          <Alert>
            <CheckCircle2 className="text-success" />
            <AlertTitle>Connected {connected}</AlertTitle>
            <AlertDescription>We can only send from this account. We can’t read your emails.</AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>Could not connect</AlertTitle>
            <AlertDescription>
              {ERRORS[error] ?? "Something went wrong."}
              {typeof sp.detail === "string" && <span className="mt-1 block text-xs opacity-80">{sp.detail}</span>}
            </AlertDescription>
          </Alert>
        )}
        {!worker.online && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>Email sending is switched off</AlertTitle>
            <AlertDescription>
              Your approved emails are safe and will go out once it is back on. Ask the person who looks after Email Engine to turn it on.
              <TechNote>Run <code>pnpm worker</code> on the server (see README).</TechNote>
            </AlertDescription>
          </Alert>
        )}
        {accounts.length ? (
          <Stagger className="grid gap-3 md:grid-cols-2">
            {accounts.map((a) => {
              const pct = Math.min(100, Math.round((a.sentLast24h / a.dailyLimit) * 100));
              const readiness =
                a.provider !== "test" && a.status !== "disconnected"
                  ? accountReadiness({ ...a, workerOnline: worker.online }, (d) => formatRelative(d))
                  : null;
              return (
                <StaggerItem key={a.id}>
                <Card className={cn("h-full", a.status === "disconnected" && "opacity-70")}>
                  <CardContent className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-medium">{a.email}</span>
                          {a.provider === "test" ? <TestModeBadge /> : <Pill tone="neutral" dot={false}>{a.provider === "smtp" ? "Company email" : "Gmail"}</Pill>}
                        </div>
                        <p className="text-sm text-muted-foreground">{a.displayName || "No sender name yet"}</p>
                      </div>
                      <AccountStatusBadge status={a.status} />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>Last 24 hours</span>
                        <span className="tabular">
                          {formatNumber(a.sentLast24h)} / {formatNumber(a.dailyLimit)}
                        </span>
                      </div>
                      <Progress value={pct} />
                    </div>

                    <dl className="grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <dt className="text-muted-foreground">Pace</dt>
                        <dd className="mt-0.5">1 every {formatDuration(a.minIntervalSeconds)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Campaigns</dt>
                        <dd className="mt-0.5 tabular">{a.campaignCount}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Last email</dt>
                        <dd className="mt-0.5">{formatRelative(a.lastUsedAt)}</dd>
                      </div>
                    </dl>

                    {readiness && (
                      <div className="space-y-2 rounded-xl border bg-muted/30 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium">Ready to send?</span>
                          {readiness.ready ? <Pill tone="success">Ready to send</Pill> : <Pill tone="warning">Not ready yet</Pill>}
                        </div>
                        <ul className="space-y-1.5 text-xs">
                          {readiness.checks.map((c) => (
                            <li key={c.id} className="flex items-start gap-2">
                              {c.ok ? (
                                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" />
                              ) : c.level === "advice" ? (
                                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                              ) : (
                                <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                              )}
                              <span>
                                <span className="font-medium">{c.label}</span>
                                <span className="text-muted-foreground"> · {c.detail}</span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {a.status === "rate_limited" && a.rateLimitedUntil && (
                      <p className="rounded-xl bg-warning/10 px-3 py-2 text-xs">
                        Your email provider asked for a break. Sending starts again {formatRelative(a.rateLimitedUntil)}. Nothing is lost.
                      </p>
                    )}
                    {a.lastError && a.status !== "active" && (
                      <p className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">{a.lastError}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-1 border-t pt-3">
                      {a.status !== "disconnected" && <EditAccountButton account={a} />}
                      {a.provider === "gmail" && a.authMethod === "app_password" && (a.status === "reauth_required" || a.status === "disconnected") && (
                        <ConnectAppPasswordButton reconnect email={a.email} displayName={a.displayName} />
                      )}
                      {a.provider === "smtp" && (a.status === "reauth_required" || a.status === "disconnected") && (
                        <ConnectSmtpButton reconnect email={a.email} displayName={a.displayName} host={a.smtpHost} port={a.smtpPort} username={a.smtpUsername} />
                      )}
                      {a.provider === "gmail" && a.authMethod === "oauth" && (a.status === "reauth_required" || a.status === "disconnected") && gmailReady && (
                        <Button size="sm" variant="ghost" asChild>
                          <a href={`/api/google/connect?hint=${encodeURIComponent(a.email)}`}>
                            <RefreshCw /> Reconnect
                          </a>
                        </Button>
                      )}
                      {a.provider !== "test" && a.status !== "disconnected" && (
                        <ConfirmButton
                          size="sm"
                          variant={readiness && !readiness.checks.find((c) => c.id === "test")?.ok ? "default" : "ghost"}
                          title="Send a test email?"
                          description={
                            <>
                              One message goes from <strong>{a.email}</strong> to <strong>{user.email}</strong>. None of your
                              leads are contacted. It counts as one email towards today’s limit.
                            </>
                          }
                          confirmLabel="Send test email"
                          action={sendTestEmail.bind(null, a.id)}
                        >
                          <Send /> Send test email
                        </ConfirmButton>
                      )}
                      {(a.status === "rate_limited" || a.status === "error") && (
                        <ConfirmButton
                          size="sm"
                          variant="ghost"
                          title="Resume this account now?"
                          description="Only do this if you know the problem is solved. Sending too soon can get this address blocked by your email provider."
                          confirmLabel="Resume"
                          action={reactivateAccount.bind(null, a.id)}
                        >
                          Resume now
                        </ConfirmButton>
                      )}
                      <div className="ml-auto flex gap-1">
                        {a.provider !== "test" && a.status !== "disconnected" && (
                          <ConfirmButton
                            size="sm"
                            variant="ghost"
                            destructive
                            title={`Disconnect ${a.email}?`}
                            description={
                              a.provider === "smtp"
                                ? "We delete the saved password. Emails waiting to go out stay approved until you choose another account."
                                : a.authMethod === "app_password"
                                ? "We delete the saved app password. Also remove it at myaccount.google.com/apppasswords. Emails waiting to go out stay approved until you choose another account."
                                : "We remove our access to your Google account. Emails waiting to go out stay approved until you choose another account."
                            }
                            confirmLabel="Disconnect"
                            action={disconnectAccount.bind(null, a.id)}
                          >
                            Disconnect
                          </ConfirmButton>
                        )}
                        {(a.provider === "test" || a.status === "disconnected") && (
                          <ConfirmButton
                            size="sm"
                            variant="ghost"
                            destructive
                            title={`Remove ${a.email}?`}
                            description="The account is removed from all campaigns. Sending history is kept."
                            confirmLabel="Remove"
                            action={removeAccount.bind(null, a.id)}
                          >
                            Remove
                          </ConfirmButton>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
                </StaggerItem>
              );
            })}
          </Stagger>
        ) : (
          <EmptyState
            icon={AtSign}
            title="Connect your first email account"
            description="Your campaigns are sent from this address. We only send from it and never read your emails. Just exploring? Add a test account and nothing is really delivered."
            action={connectButton}
          />
        )}

        <Card className="bg-muted/30">
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">How sending limits work</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>Emails go out one at a time with a gap in between, up to a daily limit. This keeps you out of spam.</li>
              <li>A campaign can have its own daily limit too. We always follow the lower one.</li>
              <li>If your email provider asks us to slow down, we pause and carry on later. Nothing is lost.</li>
            </ul>
            <Link href="https://support.google.com/a/answer/166852" target="_blank" className="inline-flex items-center gap-1 text-xs hover:text-foreground">
              Google’s sending limits <ExternalLink className="size-3" />
            </Link>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
