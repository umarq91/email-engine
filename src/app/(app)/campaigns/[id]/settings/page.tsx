import { notFound } from "next/navigation";
import { z } from "zod";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/server/auth/session";
import { getCampaignDetail } from "@/server/campaigns";
import { campaignFormOptions, campaignToFormValues } from "@/server/campaign-form-data";
import { EDITABLE_CAMPAIGN_STATUSES } from "@/server/sending/state";
import { updateCampaignAction } from "../../actions";
import { CampaignForm } from "../../campaign-form";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Campaign settings" };

export default async function CampaignSettingsPage({ params }: PageProps<"/campaigns/[id]/settings">) {
  await requireUser();
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const detail = await getCampaignDetail(id);
  if (!detail) notFound();
  const options = await campaignFormOptions();
  // Keep accounts already attached even if they are currently disconnected.
  const extra = detail.accounts.filter((a) => !options.accounts.some((o) => o.id === a.id));
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader back={{ href: `/campaigns/${id}`, label: detail.campaign.name }} title="Campaign settings" />
      <CampaignForm
        mode="edit"
        initial={campaignToFormValues(detail.campaign, detail.accounts.map((a) => a.id))}
        templates={options.templates}
        accounts={[...options.accounts, ...extra.map((a) => ({ ...a }))]}
        leadCount={detail.leadCount}
        lockTemplate={!EDITABLE_CAMPAIGN_STATUSES.includes(detail.campaign.status)}
        submit={updateCampaignAction.bind(null, id)}
      />
    </div>
  );
}
