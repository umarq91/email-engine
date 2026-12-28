import { notFound } from "next/navigation";
import { z } from "zod";
import { FilterTabs } from "@/components/filter-tabs";
import { PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { SearchInput } from "@/components/search-input";
import { CampaignStatusBadge } from "@/components/status-badge";
import { PendingResults } from "@/components/navigation-feedback";
import { ReviewSkeleton } from "@/components/skeletons";
import { requireUser } from "@/server/auth/session";
import { getCampaignDetail, listReviewMessages, REVIEW_FILTERS, type ReviewFilter } from "@/server/campaigns";
import { getSettings, unsubscribeLinks } from "@/server/settings";
import { REVIEWABLE_CAMPAIGN_STATUSES } from "@/server/sending/state";
import { ReviewWorkspace } from "./review-workspace";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Review emails" };

export default async function ReviewPage({ params, searchParams }: PageProps<"/campaigns/[id]/review">) {
  await requireUser();
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const sp = await searchParams;
  const detail = await getCampaignDetail(id);
  if (!detail) notFound();

  const filter: ReviewFilter = typeof sp.filter === "string" && (REVIEW_FILTERS as readonly string[]).includes(sp.filter) ? (sp.filter as ReviewFilter) : "pending";
  const q = typeof sp.q === "string" ? sp.q.slice(0, 200) : undefined;
  const page = Math.max(1, Number(sp.page) || 1);
  const pageSize = 50;
  const [{ rows, total }, settings] = await Promise.all([listReviewMessages(id, filter, q, page, pageSize), getSettings()]);
  const s = detail.stats;
  const from = detail.accounts[0];

  return (
    <>
      <PageHeader
        back={{ href: `/campaigns/${id}`, label: detail.campaign.name }}
        title={
          <span className="flex items-center gap-3">
            Review emails <CampaignStatusBadge status={detail.campaign.status} />
          </span>
        }
        description="Read each email and approve the good ones. Only approved emails are ever sent."
      />
      <div className="space-y-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <FilterTabs
            pathname={`/campaigns/${id}/review`}
            param="filter"
            current={filter}
            baseParams={{ q }}
            items={[
              { value: "pending", label: "To review", count: s.pending },
              { value: "approved", label: "Approved", count: s.approved },
              { value: "rejected", label: "Rejected", count: s.rejected },
              { value: "missing", label: "Missing details", count: s.missingData },
              { value: "queued", label: "Waiting to send", count: s.queued + s.sending },
              { value: "sent", label: "Sent", count: s.sent + s.simulated },
              { value: "failed", label: "Failed", count: s.failed },
              { value: "skipped", label: "Skipped", count: s.skipped },
              { value: "all", label: "All", count: s.total },
            ]}
          />
          <SearchInput placeholder="Search name, subject or company…" />
        </div>
        <PendingResults fallback={<ReviewSkeleton />}>
        <div className="space-y-4">
        <ReviewWorkspace
          key={`${filter}|${q ?? ""}|${page}`}
          campaignId={id}
          canReview={REVIEWABLE_CAMPAIGN_STATUSES.includes(detail.campaign.status) && detail.campaign.status !== "cancelled"}
          filter={filter}
          q={q}
          total={total}
          pendingWithoutIssues={s.pending - s.missingData}
          from={from ? (from.displayName ? `${from.displayName} <${from.email}>` : from.email) : undefined}
          footer={{
            unsubscribeUrl: unsubscribeLinks("00000000-0000-0000-0000-000000000000")?.page ?? null,
            unsubscribeText: settings.unsubscribeText,
            companyName: settings.companyName,
            postalAddress: settings.postalAddress,
          }}
          messages={rows.map(({ message: m, lead }) => ({
            id: m.id,
            toEmail: m.toEmail,
            name: lead.fullName,
            company: lead.company,
            jobTitle: lead.jobTitle,
            subject: m.subject,
            body: m.body,
            status: m.status,
            statusReason: m.statusReason,
            isEdited: m.isEdited,
            isTest: m.isTest,
            missingVariables: m.missingVariables,
            lastError: m.lastError,
            lastErrorCode: m.lastErrorCode,
            sentAt: m.sentAt?.toISOString() ?? null,
          }))}
        />
        <Pager page={page} pageSize={pageSize} total={total} pathname={`/campaigns/${id}/review`} params={{ filter, q }} />
        </div>
        </PendingResults>
      </div>
    </>
  );
}
