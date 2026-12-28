import { requireUser } from "@/server/auth/session";
import { getWorkspace } from "@/server/linkedin";
import { LinkedInWorkspace } from "./workspace";

export const instant = false;
export const metadata = { title: "LinkedIn outreach" };

export default async function LinkedInPage({
  searchParams,
}: {
  searchParams: Promise<{ campaign?: string | string[]; connection?: string | string[]; newSequence?: string | string[]; view?: string | string[] }>;
}) {
  const [user, params] = await Promise.all([requireUser(), searchParams]);
  const data = await getWorkspace(user.id, typeof params.campaign === "string" ? params.campaign : undefined);
  return (
    <LinkedInWorkspace
      data={data}
      now={data.now}
      initialView={params.view === "steps" ? "steps" : "todo"}
      newSequence={typeof params.newSequence === "string" ? params.newSequence : undefined}
      connectionError={params.connection === "error"}
    />
  );
}
