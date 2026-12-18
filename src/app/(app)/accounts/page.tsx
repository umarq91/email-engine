import Link from "next/link";
import { AlertTriangle, AtSign, CheckCircle2, ExternalLink, Info, Mail, RefreshCw } from "lucide-react";
import { Stagger, StaggerItem } from "@/components/motion";
import { ConfirmButton } from "@/components/confirm-button";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { AccountStatusBadge, Pill, TestModeBadge } from "@/components/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { formatDuration, formatNumber, formatRelative } from "@/lib/format";
import { listAccounts } from "@/server/accounts";
import { requireUser } from "@/server/auth/session";
import { env, googleConfigured } from "@/server/env";
import { getWorkerStatus } from "@/server/worker-status";
import { disconnectAccount, reactivateAccount, removeAccount } from "./actions";
import { AddTestAccountButton, EditAccountButton } from "./account-ui";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Sending accounts" };

const ERRORS: Record<string, string> = {
  google_not_configured: "Google OAuth is not configured on this server. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (see docs/GMAIL.md).",
  access_denied: "Google access was not granted.",
  invalid_state: "The sign-in link expired or was opened in another browser. Try connecting again.",
  no_refresh_token: "Google did not return offline access. Remove Email Engine from your Google account’s third-party access and connect again.",
  exchange_failed: "Google sign-in failed.",
  oauth_error: "Google returned an error.",
};

export default async function AccountsPage({ searchParams }: PageProps<"/accounts">) {
  await requireUser();
  const sp = await searchParams;
  const [accounts, worker] = await Promise.all([listAccounts(), getWorkerStatus()]);
  const gmailReady = googleConfigured();
  const testEnabled = env().ENABLE_TEST_SENDING;
  const error = typeof sp.error === "string" ? sp.error : null;
  const connected = typeof sp.connected === "string" ? sp.connected : null;

  const connectButton = gmailReady ? (
    <Button asChild>
      <a href="/api/google/connect">
        <Mail /> Connect Gmail
      </a>
    </Button>
  ) : (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0}>
          <Button disabled>
            <Mail /> Connect Gmail
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first — see docs/GMAIL.md</TooltipContent>
    </Tooltip>
  );

  return (
    <>
      <PageHeader
        title="Sending accounts"
        description="Mailboxes that campaigns send from. Each has its own daily cap and pacing."
        actions={
          <>
            {testEnabled && <AddTestAccountButton />}
            {connectButton}
          </>
        }
      />

      <div className="space-y-4">
        {connected && (
          <Alert>
            <CheckCircle2 className="text-success" />
            <AlertTitle>Connected {connected}</AlertTitle>
            <AlertDescription>The refresh token is encrypted at rest. Only the Gmail “send” permission was requested.</AlertDescription>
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
            <AlertTitle>The sending worker is not running</AlertTitle>
            <AlertDescription>
              Nothing will be sent until it is. Start it with <code className="font-mono">pnpm worker</code> (see README).
            </AlertDescription>
          </Alert>
        )}
        {!gmailReady && (
          <Alert>
            <Info />
            <AlertTitle>Gmail is not configured yet</AlertTitle>
            <AlertDescription>
              Create a Google OAuth client and set <code className="font-mono">GOOGLE_CLIENT_ID</code> / <code className="font-mono">GOOGLE_CLIENT_SECRET</code>.
              {testEnabled && " Until then you can try the full workflow with a local test account — nothing is delivered."} Setup guide:{" "}
              <code className="font-mono">docs/GMAIL.md</code>.
            </AlertDescription>
          </Alert>
        )}

        {accounts.length ? (
          <Stagger className="grid gap-3 md:grid-cols-2">
            {accounts.map((a) => {
              const pct = Math.min(100, Math.round((a.sentLast24h / a.dailyLimit) * 100));
              return (
                <StaggerItem key={a.id}>
                <Card className={cn("h-full", a.status === "disconnected" && "opacity-70")}>
                  <CardContent className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-medium">{a.email}</span>
                          {a.provider === "test" ? <TestModeBadge /> : <Pill tone="neutral" dot={false}>Gmail</Pill>}
                        </div>
                        <p className="text-sm text-muted-foreground">{a.displayName || "No display name"}</p>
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
                        <dt className="text-muted-foreground">Pacing</dt>
                        <dd className="mt-0.5">≥ {formatDuration(a.minIntervalSeconds)} apart</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Campaigns</dt>
                        <dd className="mt-0.5 tabular">{a.campaignCount}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Last send</dt>
                        <dd className="mt-0.5">{formatRelative(a.lastUsedAt)}</dd>
                      </div>
                    </dl>

                    {a.status === "rate_limited" && a.rateLimitedUntil && (
                      <p className="rounded-xl bg-warning/10 px-3 py-2 text-xs">
                        Paused by Google’s limits until {formatRelative(a.rateLimitedUntil)}. Queued messages wait and resume automatically.
                      </p>
                    )}
                    {a.lastError && a.status !== "active" && (
                      <p className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">{a.lastError}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-1 border-t pt-3">
                      {a.status !== "disconnected" && <EditAccountButton account={a} />}
                      {a.provider === "gmail" && (a.status === "reauth_required" || a.status === "disconnected") && gmailReady && (
                        <Button size="sm" variant="ghost" asChild>
                          <a href={`/api/google/connect?hint=${encodeURIComponent(a.email)}`}>
                            <RefreshCw /> Reconnect
                          </a>
                        </Button>
                      )}
                      {(a.status === "rate_limited" || a.status === "error") && (
                        <ConfirmButton
                          size="sm"
                          variant="ghost"
                          title="Resume this account now?"
                          description="Only do this if you know the limit has reset. Sending into an exhausted Gmail quota can get the mailbox suspended."
                          confirmLabel="Resume"
                          action={reactivateAccount.bind(null, a.id)}
                        >
                          Resume now
                        </ConfirmButton>
                      )}
                      <div className="ml-auto flex gap-1">
                        {a.provider === "gmail" && a.status !== "disconnected" && (
                          <ConfirmButton
                            size="sm"
                            variant="ghost"
                            destructive
                            title={`Disconnect ${a.email}?`}
                            description="Access is revoked at Google and the stored tokens are deleted. Queued messages return to Approved and wait for another account."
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
            title="No sending accounts"
            description={
              gmailReady
                ? "Connect a Gmail or Google Workspace mailbox. Only permission to send is requested — Email Engine cannot read your mail."
                : "Configure Google OAuth to connect Gmail, or add a local test account to try the workflow without delivering anything."
            }
            action={
              <div className="flex gap-2">
                {testEnabled && <AddTestAccountButton />}
                {connectButton}
              </div>
            }
          />
        )}

        <Card className="bg-muted/30">
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">How sending limits work</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>Each account sends at most one email per pacing interval (with ±15 % jitter), and never more than its 24-hour cap — Gmail counts the same way.</li>
              <li>Campaigns add their own daily cap and sending window on top. The stricter limit always wins.</li>
              <li>If Google throttles an account it pauses automatically and resumes later; nothing is lost or sent twice.</li>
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
