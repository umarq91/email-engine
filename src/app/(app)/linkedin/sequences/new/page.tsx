import { PageHeader } from "@/components/page-header";
import { sequenceTemplates } from "@/lib/linkedin-templates";
import { requireUser } from "@/server/auth/session";
import { SequenceEditor } from "../sequence-editor";
import { StartChoice } from "../start-choice";
import { TemplateGallery } from "../template-gallery";

export const instant = false;
export const metadata = { title: "Create LinkedIn sequence" };

export default async function NewSequencePage({ searchParams }: {
  searchParams: Promise<{ template?: string | string[]; campaign?: string | string[]; from?: string | string[] }>;
}) {
  const [params] = await Promise.all([searchParams, requireUser()]);
  const forCampaign = params.campaign === "1";
  const template = sequenceTemplates.find((t) => t.id === params.template);
  if (template) return <SequenceEditor key={template.id} templateId={template.id} forCampaign={forCampaign} />;
  if (params.from === "templates") return <>
    <PageHeader title="Choose a template" description="Pick the situation closest to yours. You can change every step and message."
      back={{ href: "/linkedin/sequences/new" + (forCampaign ? "?campaign=1" : ""), label: "New sequence" }} />
    <TemplateGallery forCampaign={forCampaign} />
  </>;
  return <>
    <PageHeader title="New sequence" description="How would you like to start?"
      back={forCampaign ? { href: "/linkedin?newSequence=back", label: "Campaign setup" } : { href: "/linkedin/sequences", label: "Sequences" }} />
    <StartChoice forCampaign={forCampaign} />
  </>;
}
