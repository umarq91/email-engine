import { notFound } from "next/navigation";
import { z } from "zod";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/server/auth/session";
import { getTemplate, knownCustomFields } from "@/server/templates";
import { TemplateEditor } from "../template-editor";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Edit template" };

export default async function EditTemplatePage({ params }: PageProps<"/templates/[id]">) {
  await requireUser();
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const template = await getTemplate(id);
  if (!template) notFound();
  return (
    <>
      <PageHeader back={{ href: "/templates", label: "Templates" }} title={template.name} />
      <TemplateEditor
        key={template.updatedAt.toISOString()}
        template={{ id: template.id, name: template.name, subject: template.subject, body: template.body }}
        customFields={await knownCustomFields()}
      />
    </>
  );
}
