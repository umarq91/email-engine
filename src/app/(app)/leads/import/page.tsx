import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/server/auth/session";
import { ImportWizard } from "./import-wizard";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Import leads" };

export default async function ImportPage() {
  await requireUser();
  return (
    <>
      <PageHeader
        back={{ href: "/leads", label: "Leads" }}
        title="Import leads"
        description="Upload a spreadsheet, check that the columns look right, then save. Nothing is added until you confirm."
      />
      <ImportWizard />
    </>
  );
}
