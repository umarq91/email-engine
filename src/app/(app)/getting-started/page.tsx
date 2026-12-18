import { PageHeader } from "@/components/page-header";
import { SetupSteps, SetupVerdict } from "@/components/setup-checklist";
import { requireUser } from "@/server/auth/session";
import { getSetupStatus } from "@/server/setup";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Setup guide" };

export default async function GettingStartedPage() {
  await requireUser();
  const status = await getSetupStatus();
  return (
    <>
      <PageHeader title="Setup guide" description="Everything needed to send without interruption. Each step checks your real workspace, so this page always shows what is done and what is left." />
      <div className="space-y-8">
        <SetupVerdict status={status} />
        <SetupSteps status={status} />
      </div>
    </>
  );
}
