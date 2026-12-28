import { requireUser } from "@/server/auth/session";
import { getLinkedInSequences } from "@/server/linkedin";
import { SequenceList } from "./sequence-list";

export const instant = false;
export const metadata = { title: "LinkedIn sequences" };

export default async function SequencesPage() {
  const user = await requireUser();
  return <SequenceList sequences={await getLinkedInSequences(user.id)} />;
}
