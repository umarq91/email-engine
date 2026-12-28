"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, ArrowUpRight, ChevronDown, FlaskConical, Plus, Send } from "lucide-react";
import { DeliveryGauge } from "@/components/delivery-gauge";
import { Stagger, StaggerItem } from "@/components/motion";
import { SendsChart } from "@/components/sends-chart";
import { SendProgress, Stat } from "@/components/stat";
import { CampaignStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { formatNumber, formatPercent } from "@/lib/format";
import type { OverviewData } from "@/lib/overview-data";
import { cn } from "@/lib/utils";

/**
 * The dashboard body. It renders either the workspace's real figures or a clearly labelled sample set,
 * through the same markup, so the sample view is a faithful preview. Switching never touches the database.
 */
export function OverviewBoard({ real, sample, workerOnline, setup }: { real: OverviewData; sample: OverviewData; workerOnline: boolean; setup: React.ReactNode }) {
  const [useSample, setUseSample] = useState(false);
  const [open, setOpen] = useState(false);
  const d = useSample ? sample : real;
  const m = d.messages;
  const gauge = { delivered: m.sent + m.simulated, queued: m.approved, review: m.pending, failed: m.failed };

  return (
    <div className="space-y-5">
      {useSample && (
        <div role="status" className="flex flex-col gap-2 rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <span>
            <span className="font-semibold">Sample data.</span> Every number, campaign and activity line below is made up. None of it is in your workspace.
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => setUseSample(false)}>
            Show my real data
          </Button>
        </div>
      )}

      <div key={useSample ? "sample" : "real"} className="space-y-5">
        <Stagger className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StaggerItem><Stat feature href="/leads" label="Total leads" value={d.leads.total} hint={`${formatNumber(d.leads.ready)} ready to contact`} /></StaggerItem>
          <StaggerItem><Stat href="/campaigns" label="Emails to review" value={m.pending} hint={m.pending ? "Sent only if you approve" : "All caught up"} /></StaggerItem>
          <StaggerItem><Stat href="/campaigns" label="Waiting to send" value={m.approved} hint="You’ve approved these" /></StaggerItem>
          <StaggerItem>
            <Stat href="/activity" label="Emails sent" value={m.sent} hint={`${formatNumber(m.sentToday)} in last 24 h${m.simulated ? ` · +${formatNumber(m.simulated)} simulated` : ""}`} />
          </StaggerItem>
        </Stagger>

        {!useSample && setup}

        <Stagger className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <StaggerItem className="lg:col-span-5">
            <Card className="h-full">
              <CardHeader>
                <CardTitle>Sending activity</CardTitle>
                <p className="text-xs text-muted-foreground">Emails sent per day, last 14 days</p>
              </CardHeader>
              <CardContent>
                <SendsChart data={d.chart} height={220} />
              </CardContent>
            </Card>
          </StaggerItem>

          <StaggerItem className="card-dark relative flex flex-col justify-between overflow-hidden rounded-2xl p-5 lg:col-span-3">
            <div>
              <div className="text-sm font-medium opacity-80">Last 24 hours</div>
              <div className="mt-3 text-5xl leading-none font-semibold tracking-tight tabular">{formatNumber(m.sentToday)}</div>
              <div className="mt-2 text-sm opacity-75">emails sent</div>
            </div>
            <div className="mt-6 space-y-3">
              <div className="flex items-center gap-2 text-xs opacity-85">
                {useSample ? (
                  "Sample preview"
                ) : (
                  <>
                    <span className={cn("size-2 rounded-full", workerOnline ? "bg-brand-soft" : "bg-red-400")} />
                    {workerOnline ? "Email sending is on" : "Email sending is off"}
                  </>
                )}
              </div>
              <Button asChild size="lg" className="w-full bg-white/95 text-[oklch(0.25_0.05_158)] hover:bg-white">
                <Link href="/activity">
                  See every email <ArrowUpRight />
                </Link>
              </Button>
            </div>
          </StaggerItem>

          <StaggerItem className="lg:col-span-4">
            <Card className="h-full">
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Campaigns</CardTitle>
                <Button variant="outline" size="sm" asChild>
                  <Link href="/campaigns/new">
                    <Plus /> New
                  </Link>
                </Button>
              </CardHeader>
              <CardContent>
                {d.campaigns.length ? (
                  <ul className="space-y-1">
                    {d.campaigns.slice(0, 5).map((c) => {
                      const toSend = c.delivered + c.inFlight + c.approved;
                      const row = (
                        <>
                          <div className="flex items-center gap-2">
                            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-muted text-primary">
                              <Send className="size-4" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-semibold">{c.name}</div>
                              <div className="text-xs text-muted-foreground tabular">
                                {toSend ? `${formatNumber(c.delivered)} / ${formatNumber(toSend)} · ${formatPercent(c.delivered, toSend)}` : `${formatNumber(c.pending)} to review`}
                              </div>
                            </div>
                            <CampaignStatusBadge status={c.status} />
                          </div>
                          {toSend > 0 && <SendProgress sent={c.delivered} inFlight={c.inFlight} remaining={c.approved} />}
                        </>
                      );
                      return (
                        <li key={c.id}>
                          {useSample ? (
                            <div className="-mx-2 flex flex-col gap-2 px-2 py-2.5">{row}</div>
                          ) : (
                            <Link href={`/campaigns/${c.id}`} className="-mx-2 flex flex-col gap-2 rounded-xl px-2 py-2.5 hover:bg-muted/60">
                              {row}
                            </Link>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="py-10 text-center text-sm text-muted-foreground">
                    No campaigns in progress.{" "}
                    <Link href="/campaigns/new" className="font-medium text-primary hover:underline">
                      Create one
                    </Link>
                  </div>
                )}
                {d.campaigns.length > 0 && !useSample && (
                  <Button variant="ghost" size="sm" className="mt-2 -ml-2" asChild>
                    <Link href="/campaigns">
                      All campaigns <ArrowRight />
                    </Link>
                  </Button>
                )}
              </CardContent>
            </Card>
          </StaggerItem>
        </Stagger>

        <Stagger className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <StaggerItem className="lg:col-span-5">
            <Card className="h-full">
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Recent activity</CardTitle>
                <Button variant="outline" size="sm" asChild>
                  <Link href="/activity">View all</Link>
                </Button>
              </CardHeader>
              <CardContent>
                {d.activity.length ? (
                  <ul className="space-y-3.5">
                    {d.activity.slice(0, 6).map((a) => (
                      <li key={a.id} className="flex items-center gap-3 text-sm">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground uppercase">
                          {(a.who ?? "·").slice(0, 2)}
                        </span>
                        <span className="min-w-0 flex-1 leading-snug">
                          {a.who && <span className="font-semibold">{a.who} </span>}
                          <span className="text-muted-foreground">{a.what}</span>
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">{a.ago}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">Nothing yet.</p>
                )}
              </CardContent>
            </Card>
          </StaggerItem>

          <StaggerItem className="lg:col-span-4">
            <Card className="h-full">
              <CardHeader>
                <CardTitle>Where your emails are</CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                <DeliveryGauge data={gauge} />
                <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                  <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-chart-1" />Sent</li>
                  <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-chart-2" />Waiting to send</li>
                  <li className="flex items-center gap-1.5"><span className="hatch size-2.5 rounded-full ring-1 ring-border" />To review</li>
                  {m.failed > 0 && <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-chart-4" />Failed</li>}
                </ul>
              </CardContent>
            </Card>
          </StaggerItem>

          <StaggerItem className="card-dark relative flex flex-col justify-between overflow-hidden rounded-2xl p-5 lg:col-span-3">
            <div className="text-sm font-medium opacity-80">Needs a look</div>
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex items-baseline justify-between">
                <dt className="opacity-80">Failed</dt>
                <dd className={cn("text-2xl font-semibold tabular", m.failed > 0 && "text-red-300")}>{formatNumber(m.failed)}</dd>
              </div>
              <div className="flex items-baseline justify-between">
                <dt className="opacity-80">Skipped</dt>
                <dd className="text-2xl font-semibold tabular">{formatNumber(m.skipped)}</dd>
              </div>
              <div className="flex items-baseline justify-between">
                <dt className="opacity-80">Accounts resting</dt>
                <dd className="text-2xl font-semibold tabular">{formatNumber(d.accountsLimited)}</dd>
              </div>
            </dl>
            <Button asChild size="lg" variant="outline" className="mt-5 w-full border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white">
              <Link href="/activity?outcome=failed">See failed emails</Link>
            </Button>
          </StaggerItem>
        </Stagger>
      </div>

      <section className="rounded-2xl border bg-card" aria-label="Sample data preview">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="sample-data-panel"
          className="flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-muted text-primary">
            <FlaskConical className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">See an example</span>
            <span className="block text-xs text-muted-foreground">{useSample ? "On: you are looking at made-up numbers" : "Preview what this page looks like with campaigns running"}</span>
          </span>
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} />
        </button>
        <div id="sample-data-panel" className={cn("grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
          <div className="overflow-hidden" inert={!open}>
            <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="max-w-xl text-sm text-muted-foreground">
                See what a busy dashboard looks like with made-up leads, campaigns and activity. It is only a preview: nothing is saved, sent or counted, and switching it off brings your real figures straight back.
              </p>
              <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm font-medium">
                <Switch checked={useSample} onCheckedChange={setUseSample} aria-label="Show sample data" />
                Show sample data
              </label>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
