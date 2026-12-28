import { asc, count, desc, ilike, sql } from "drizzle-orm";
import { ConfirmButton } from "@/components/confirm-button";
import { PageHeader } from "@/components/page-header";
import { SearchInput } from "@/components/search-input";
import { Pill } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatNumber, formatRelative } from "@/lib/format";
import { requireUser } from "@/server/auth/session";
import { db } from "@/server/db";
import { suppressions, users } from "@/server/db/schema";
import { getSettings } from "@/server/settings";
import { removeSuppression, setUserDisabled } from "./actions";
import { PasswordForm, SuppressionForm, TeammateForm, ThemeSwitch, WorkspaceForm } from "./settings-forms";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Settings" };

const REASON_LABEL = { unsubscribed: "Unsubscribed", manual: "Added by your team", bounced: "Address didn’t work", complaint: "Marked as spam" } as const;
const REASON_TONE = { unsubscribed: "info", manual: "neutral", bounced: "warning", complaint: "danger" } as const;

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const me = await requireUser();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().toLowerCase().slice(0, 200) : "";
  const where = q ? ilike(suppressions.value, `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`) : undefined;
  const [settings, team, supp, [{ total }]] = await Promise.all([
    getSettings(),
    db.select().from(users).orderBy(asc(users.createdAt)),
    db.select().from(suppressions).where(where).orderBy(desc(suppressions.createdAt)).limit(100),
    db.select({ total: count() }).from(suppressions).where(where ?? sql`true`),
  ]);

  return (
    <>
      <PageHeader title="Settings" />
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Your company details</CardTitle>
            <CardDescription>Shown at the bottom of every email you send.</CardDescription>
          </CardHeader>
          <CardContent>
            <WorkspaceForm initial={settings} />
          </CardContent>
        </Card>

        <Card id="suppression">
          <CardHeader>
            <CardTitle className="text-sm">Do-not-email list</CardTitle>
            <CardDescription>
              People and companies we will never email. Anyone who unsubscribes is added for you, and we check this list right before every email.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <SuppressionForm />
            <div className="flex items-center justify-between gap-3 border-t pt-4">
              <span className="text-sm text-muted-foreground tabular">{formatNumber(total)} entries</span>
              <SearchInput placeholder="Search this list…" />
            </div>
            {supp.length ? (
              <div className="overflow-x-auto rounded-2xl border bg-card">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Email or domain</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead>Added</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {supp.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="font-medium">
                          {s.kind === "domain" ? <span className="text-muted-foreground">*@</span> : null}
                          {s.value}
                        </TableCell>
                        <TableCell>
                          <Pill tone={REASON_TONE[s.reason]}>{REASON_LABEL[s.reason]}</Pill>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{formatDate(s.createdAt)}</TableCell>
                        <TableCell className="text-right">
                          <ConfirmButton
                            size="sm"
                            variant="ghost"
                            title={`Remove ${s.value} from the do-not-email list?`}
                            description={
                              s.reason === "unsubscribed"
                                ? "This person unsubscribed. Emailing them again may break anti-spam law. Only remove this if they have explicitly asked to hear from you again."
                                : "Future campaigns will be able to email this address again. Emails already skipped stay skipped."
                            }
                            confirmLabel="Remove"
                            destructive={s.reason === "unsubscribed"}
                            action={removeSuppression.bind(null, s.id)}
                          >
                            Remove
                          </ConfirmButton>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{q ? "No matches." : "Nobody is on this list yet."}</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Team</CardTitle>
            <CardDescription>Everyone here can use every part of the workspace. {me.role === "owner" ? "Only you, the owner, can add or disable people." : ""}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="overflow-x-auto rounded-2xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Last sign-in</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {team.map((u) => (
                    <TableRow key={u.id} className={u.disabledAt ? "text-muted-foreground" : undefined}>
                      <TableCell className="font-medium">{u.name}</TableCell>
                      <TableCell>{u.email}</TableCell>
                      <TableCell>{u.disabledAt ? <Pill tone="neutral">Disabled</Pill> : <Pill tone={u.role === "owner" ? "brand" : "neutral"}>{u.role === "owner" ? "Owner" : "Member"}</Pill>}</TableCell>
                      <TableCell className="text-muted-foreground">{formatRelative(u.lastLoginAt)}</TableCell>
                      <TableCell className="text-right">
                        {me.role === "owner" && u.role !== "owner" && (
                          <ConfirmButton
                            size="sm"
                            variant="ghost"
                            title={u.disabledAt ? `Re-enable ${u.name}?` : `Disable ${u.name}?`}
                            description={u.disabledAt ? "They will be able to sign in again." : "They are signed out immediately and can no longer sign in. Their history is kept."}
                            confirmLabel={u.disabledAt ? "Re-enable" : "Disable"}
                            destructive={!u.disabledAt}
                            action={setUserDisabled.bind(null, u.id, !u.disabledAt)}
                          >
                            {u.disabledAt ? "Re-enable" : "Disable"}
                          </ConfirmButton>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {me.role === "owner" && <TeammateForm />}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Your account</CardTitle>
            <CardDescription>
              {me.name} · {me.email}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <PasswordForm />
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <div>
                <p className="text-sm font-medium">Appearance</p>
                <p className="text-xs text-muted-foreground">Light is the default.</p>
              </div>
              <ThemeSwitch />
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
