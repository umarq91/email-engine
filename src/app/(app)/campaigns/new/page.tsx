import { z } from "zod";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/server/auth/session";
import { campaignFormOptions, defaultCampaignValues } from "@/server/campaign-form-data";
import { chipsForIds, previewSource } from "@/server/campaign-leads";
import { createCampaignAction } from "../actions";
import { CampaignForm } from "../campaign-form";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "New campaign" };

export default async function NewCampaignPage({ searchParams }: PageProps<"/campaigns/new">) {
  await requireUser();
  const sp = await searchParams;
  const ids = typeof sp.ids === "string"
    ? z.array(z.string().uuid()).max(1000).safeParse(sp.ids.split(","))
    : null;
  const importId = z.string().uuid().safeParse(sp.import);
  const [options, initial, preview] = await Promise.all([
    campaignFormOptions(),
    defaultCampaignValues(),
    ids ? chipsForIds(ids.success ? ids.data : []).then((chips) => ({ chips, total: chips.length, truncated: false }))
      : sp.audience === "matching" ? previewSource({ kind: "matching", params: sp })
      : importId.success ? previewSource({ kind: "import", importId: importId.data })
      : null,
  ]);
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader back={{ href: "/campaigns", label: "Campaigns" }} title="New campaign" description="Three steps: who to email, what to say, and when to send. Nothing goes out until you approve it." />
      {preview?.truncated && (
        <p role="alert" className="mb-4 rounded-xl border p-3 text-sm">
          Only the first {preview.chips.length.toLocaleString()} of {preview.total.toLocaleString()} matching leads are included.
          Add the rest from Leads after saving the draft. Duplicates will be skipped.
        </p>
      )}
      {preview?.total === 0 && <p role="alert">No matching leads found. Choose leads below.</p>}
      <CampaignForm
        mode="create"
        initial={initial}
        {...options}
        initialLeads={preview?.chips ?? []}
        submit={createCampaignAction}
      />
    </div>
  );
}
