import { requireUser } from "@/server/auth/session";
import { getInbox } from "@/server/linkedin-inbox";
import { InboxView } from "./inbox-view";

export const instant = false;
export const metadata = { title: "LinkedIn inbox" };

export default async function InboxPage() {
  const user = await requireUser();
  return <InboxView inbox={await getInbox(user.id)} />;
}
