import { connection } from "next/server";
import { AppSidebar } from "@/components/app-sidebar";
import { AppTopbar } from "@/components/app-topbar";
import { NavigationFeedback } from "@/components/navigation-feedback";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { requireUser } from "@/server/auth/session";
import { getShellStatus } from "@/server/shell";
import { logoutAction } from "../(auth)/actions";

/** Every page is behind the session check, so there is no static shell to show before it. */
export const instant = false;

export default async function AppLayout({ children }: LayoutProps<"/">) {
  // Everything here is per request. Declaring that first keeps the cached status out of any prerender.
  await connection();
  // Independent, so they run together: the session lookup and the (briefly cached) sidebar status.
  const [user, shell] = await Promise.all([requireUser(), getShellStatus()]);
  return (
    <NavigationFeedback>
      <SidebarProvider>
        <AppSidebar workerOnline={shell.workerOnline} setupRemaining={shell.setupRemaining} logout={logoutAction} />
        <SidebarInset className="min-w-0 bg-background md:m-2 md:ml-0 md:overflow-hidden md:rounded-[28px] md:peer-data-[state=collapsed]:ml-0">
          <AppTopbar user={{ name: user.name, email: user.email }} />
          <div className="w-full px-4 pt-6 pb-10 md:px-8">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </NavigationFeedback>
  );
}
