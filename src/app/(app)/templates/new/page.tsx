import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/server/auth/session";
import { knownCustomFields } from "@/server/templates";
import { TemplateEditor } from "../template-editor";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "New template" };

export default async function NewTemplatePage() {
  await requireUser();
  return (
    <>
      <PageHeader back={{ href: "/templates", label: "Templates" }} title="New template" />
      <TemplateEditor template={null} customFields={await knownCustomFields()} />
    </>
  );
}
