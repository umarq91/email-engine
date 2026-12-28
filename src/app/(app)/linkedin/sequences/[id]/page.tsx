import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth/session";
import { getLinkedInSequences } from "@/server/linkedin";
import { SequenceEditor } from "../sequence-editor";

export const instant = false;
export const metadata = { title: "Edit LinkedIn sequence" };

export default async function EditSequencePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ campaign?: string | string[] }>;
}) {
  const [{ id }, query, user] = await Promise.all([params, searchParams, requireUser()]);
  const sequence = (await getLinkedInSequences(user.id)).find((item) => item.id === id);
  if (!sequence) notFound();
  return <SequenceEditor key={sequence.updatedAt} initial={sequence} forCampaign={query.campaign === "1"} />;
}
