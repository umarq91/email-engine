"use client";

import Link from "next/link";
import { useTheme } from "next-themes";
import { ChevronDown, Moon, Plus, Search, Settings, Sun } from "lucide-react";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export function AppTopbar({ user }: { user: { name: string; email: string } }) {
  const { resolvedTheme, setTheme } = useTheme();
  const initials = user.name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <header className="flex items-center gap-3 px-4 pt-4 md:px-6 md:pt-5">
      <SidebarTrigger className="rounded-full" />
      <form action="/leads" method="get" role="search" className="relative w-full max-w-md">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          name="q"
          type="search"
          placeholder="Search leads by name, email or company"
          aria-label="Search leads"
          className="h-11 w-full rounded-full border bg-card pr-4 pl-11 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40"
        />
      </form>
      <div className="ml-auto flex items-center gap-2">
        <Button asChild size="icon" variant="outline" className="hidden size-11 border-0 bg-card sm:inline-flex" title="New email campaign">
          <Link href="/campaigns/new" aria-label="New email campaign">
            <Plus />
          </Link>
        </Button>
        <Button size="icon" variant="outline" className="size-11 border-0 bg-card" aria-label="Switch between light and dark" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
          {resolvedTheme === "dark" ? <Sun /> : <Moon />}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="flex items-center gap-3 rounded-full bg-card py-1 pr-3 pl-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/40">
              <span className="flex size-9 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{initials}</span>
              <span className="hidden text-left leading-tight md:grid">
                <span className="max-w-40 truncate text-sm font-semibold">{user.name}</span>
                <span className="max-w-40 truncate text-xs text-muted-foreground">{user.email}</span>
              </span>
              <ChevronDown className="hidden size-4 text-muted-foreground md:block" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{user.email}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/settings">
                <Settings /> Settings
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
