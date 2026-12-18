import { PageTransition } from "@/components/motion";

/** A template remounts on every navigation, which replays the page's enter animation. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <PageTransition>{children}</PageTransition>;
}
