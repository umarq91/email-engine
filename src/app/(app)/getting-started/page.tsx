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
      <PageHeader title="Setup guide" description="Follow these steps from top to bottom. They tick themselves off as you go." />
      <div className="space-y-8">
        <SetupVerdict status={status} />
        <SetupSteps status={status} />
      </div>
    </>
  );
}
