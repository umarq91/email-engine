"use client";

import { createContext, Suspense, useContext, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { usePathname, useSearchParams } from "next/navigation";
import { EASE_OUT } from "@/components/motion";

/**
 * Pages load their data on the server, so a click can take a moment before the new page arrives.
 * This gives the click an immediate answer: the sidebar highlights the destination straight away and a thin
 * progress line runs along the top until the page has changed.
 */
const PendingContext = createContext<string | null>(null);
const BeginContext = createContext<(href: string) => void>(() => {});

/** The destination path of a navigation in progress, or null. */
export function usePendingHref() {
  return useContext(PendingContext);
}

/** Announce a navigation made in code (router.push, router.replace). Links are noticed on their own. */
export function useBeginNavigation() {
  return useContext(BeginContext);
}

/**
 * Results that change with the address of the page they are on (a tab, a filter, a search, the next page). Next.js
 * keeps the old results up while new ones load and does not show loading.tsx again, so this shows the placeholder.
 * The old results stay mounted, so nothing typed or ticked is lost if the navigation is abandoned.
 */
export function PendingResults({ fallback, children }: { fallback: React.ReactNode; children: React.ReactNode }) {
  const pathname = usePathname();
  const busy = usePendingHref()?.split("?")[0] === pathname;
  return (
    <>
      {busy && (
        <div role="status" aria-busy="true" className="animate-in-fade">
          <span className="sr-only">Loading results</span>
          {fallback}
        </div>
      )}
      <div hidden={busy}>{children}</div>
    </>
  );
}

function Tracker({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const here = `${pathname}?${search}`;
  const [pending, setPending] = useState<string | null>(null);
  const [lastHere, setLastHere] = useState(here);

  // The location changed, so the navigation finished.
  if (here !== lastHere) {
    setLastHere(here);
    setPending(null);
  }

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname.startsWith("/api/")) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      setPending(url.pathname + url.search);
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // Never leave the bar running if something goes wrong.
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => setPending(null), 15_000);
    return () => clearTimeout(t);
  }, [pending]);

  return (
    <BeginContext.Provider value={setPending}>
    <PendingContext.Provider value={pending}>
      <AnimatePresence>
        {pending && (
          <motion.div
            key="nav-progress"
            aria-hidden
            className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-[3px] origin-left bg-primary"
            initial={{ scaleX: 0, opacity: 1 }}
            animate={{ scaleX: 0.88, transition: { duration: 9, ease: [0.1, 0.8, 0.2, 1] } }}
            exit={{ scaleX: 1, opacity: 0, transition: { duration: 0.25, ease: EASE_OUT } }}
          />
        )}
      </AnimatePresence>
      {children}
    </PendingContext.Provider>
    </BeginContext.Provider>
  );
}

export function NavigationFeedback({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={children}>
      <Tracker>{children}</Tracker>
    </Suspense>
  );
}
