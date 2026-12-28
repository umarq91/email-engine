"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { usePendingHref } from "@/components/navigation-feedback";
import { SPRING } from "@/components/motion";
import { Activity, ArrowUpRight, AtSign, FileText, GitBranch, Inbox, LayoutDashboard, MessagesSquare, ListChecks, LogOut, Mail, Send, Settings, Users } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

const HOME = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/getting-started", label: "Setup guide", icon: ListChecks },
  { href: "/leads", label: "Leads", icon: Users },
];
const EMAIL = [
  { href: "/campaigns", label: "Campaigns", icon: Send },
  { href: "/templates", label: "Templates", icon: FileText },
  { href: "/accounts", label: "Email accounts", icon: AtSign },
];
const LINKEDIN = [
  { href: "/linkedin", label: "Outreach", icon: MessagesSquare },
  { href: "/linkedin/inbox", label: "Inbox", icon: Inbox },
  { href: "/linkedin/sequences", label: "Sequences", icon: GitBranch },
];
const GENERAL = [
  { href: "/activity", label: "Activity", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
];

const itemClass =
  "relative isolate h-9 overflow-visible rounded-xl px-3 text-sidebar-foreground transition-colors hover:text-foreground data-active:bg-transparent data-active:font-semibold data-active:text-foreground " +
  "[&_svg]:size-[18px] data-active:[&_svg]:text-primary";

/** The pill and the green edge bar slide between items (shared layout animation). They are drawn before the label so the label stays the last child. */
function ActiveMarks() {
  return (
    <>
      <motion.span layoutId="nav-pill" transition={SPRING} className="absolute inset-0 -z-10 rounded-xl bg-brand-muted/70" />
      <motion.span layoutId="nav-bar" transition={SPRING} className="absolute top-1/2 -left-3 h-7 w-1 -translate-y-1/2 rounded-r-full bg-primary group-data-[collapsible=icon]:hidden" />
    </>
  );
}

export function AppSidebar({ workerOnline, setupRemaining, logout }: { workerOnline: boolean; setupRemaining: number; logout: () => Promise<void> }) {
  const pathname = usePathname();
  // While a navigation is in flight, highlight where the person is going so the click feels answered at once.
  const pending = usePendingHref();
  const current = pending ? pending.split("?")[0] : pathname;
  const matches = (href: string) => (href === "/" ? current === "/" : current === href || current.startsWith(`${href}/`));
  // A parent link (/linkedin) stays inactive on a child page that has its own link (/linkedin/inbox).
  const isActive = (href: string) => matches(href) && ![...HOME, ...EMAIL, ...LINKEDIN, ...GENERAL].some((o) => o.href.length > href.length && matches(o.href));

  const group = (label: string, items: typeof HOME) => (
    <SidebarGroup className="px-3 py-1">
      <SidebarGroupLabel className="h-7 px-3 text-[11px] font-semibold tracking-[0.08em] text-muted-foreground/80 uppercase">{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu className="gap-0.5">
          {items.map((item) => (
            <SidebarMenuItem key={item.href}>
              <SidebarMenuButton asChild isActive={isActive(item.href)} tooltip={item.label} className={itemClass}>
                <Link href={item.href}>
                  {isActive(item.href) && <ActiveMarks />}
                  <item.icon />
                  <span>{item.label}</span>
                </Link>
              </SidebarMenuButton>
              {item.href === "/getting-started" && setupRemaining > 0 && (
                <SidebarMenuBadge className="top-1/2! right-3 h-5 min-w-5 -translate-y-1/2 rounded-full bg-primary px-1.5 text-[11px] text-primary-foreground peer-hover/menu-button:text-primary-foreground peer-data-active/menu-button:text-primary-foreground">
                  {setupRemaining}
                </SidebarMenuBadge>
              )}
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );

  return (
    <Sidebar variant="floating" collapsible="icon">
      <SidebarHeader className="px-5 pt-5 pb-3">
        <Link href="/" className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Mail className="size-[18px]" />
          </span>
          <span className="truncate group-data-[collapsible=icon]:hidden">Email Engine</span>
        </Link>
      </SidebarHeader>
      <SidebarContent>
        {group("Home", HOME)}
        {group("Email", EMAIL)}
        {group("LinkedIn", LINKEDIN)}
        <SidebarGroup className="px-3 py-1">
          <SidebarGroupLabel className="h-7 px-3 text-[11px] font-semibold tracking-[0.08em] text-muted-foreground/80 uppercase">General</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu className="gap-0.5">
              {GENERAL.map((item) => (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton asChild isActive={isActive(item.href)} tooltip={item.label} className={itemClass}>
                    <Link href={item.href}>
                      {isActive(item.href) && <ActiveMarks />}
                      <item.icon />
                      <span>{item.label}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
              <SidebarMenuItem>
                <SidebarMenuButton tooltip="Sign out" className={itemClass} onClick={() => void logout()}>
                  <LogOut />
                  <span>Sign out</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="p-3 group-data-[collapsible=icon]:hidden">
        <Link
          href="/accounts"
          className="card-feature group relative block overflow-hidden rounded-2xl p-4 transition-transform hover:-translate-y-0.5"
          title={workerOnline ? "Email sending is on" : "Email sending is off. Nothing will be sent."}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium opacity-80">Email sending</span>
            <span className="flex size-6 items-center justify-center rounded-full bg-white/15 transition-colors group-hover:bg-white/25">
              <ArrowUpRight className="size-3.5" />
            </span>
          </div>
          <div className="mt-2 flex items-center gap-2 text-lg leading-tight font-semibold">
            <span className={cn("size-2.5 rounded-full", workerOnline ? "bg-brand-soft shadow-[0_0_0_4px_rgb(255_255_255/0.12)]" : "bg-red-400")} />
            {workerOnline ? "On" : "Off"}
          </div>
          <p className="mt-1 text-xs leading-snug opacity-75">
            {workerOnline ? "Approved emails go out on schedule." : "Approved emails are waiting safely."}
          </p>
        </Link>
      </SidebarFooter>
    </Sidebar>
  );
}
