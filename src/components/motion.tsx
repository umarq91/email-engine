"use client";

import { MotionConfig, motion, type HTMLMotionProps, type Variants } from "framer-motion";
import { cn } from "@/lib/utils";

/**
 * One motion language for the whole app (Operate mode: feedback, state and continuity, never decoration).
 *  - Fast: routine transitions are 150-300 ms, arrivals decelerate (EASE_OUT), nothing bounces.
 *  - Transform and opacity only, so it stays on the compositor.
 *  - Content is never fully hidden by default: entrances start partly visible, so a failed script cannot blank the page.
 *  - MotionConfig honours the OS "reduce motion" setting: movement is removed, opacity changes stay.
 */
export const EASE_OUT = [0.16, 1, 0.3, 1] as const;
export const SPRING = { type: "spring", stiffness: 420, damping: 36, mass: 0.7 } as const;

export function MotionProvider({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.22, ease: EASE_OUT }}>
      {children}
    </MotionConfig>
  );
}

/** Route enter animation. Used from a `template.tsx`, which remounts on every navigation. */
export function PageTransition({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <motion.div className={className} initial={{ opacity: 0.4, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.26, ease: EASE_OUT }}>
      {children}
    </motion.div>
  );
}

const container: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.045, delayChildren: 0.02 } },
};
const item: Variants = {
  hidden: { opacity: 0.35, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: 0.32, ease: EASE_OUT } },
};

/** A group that appears as a list: children arrive one after another (short lists only). */
export function Stagger({ className, children, ...rest }: HTMLMotionProps<"div">) {
  return (
    <motion.div className={className} variants={container} initial="hidden" animate="show" {...rest}>
      {children}
    </motion.div>
  );
}
export function StaggerItem({ className, children, ...rest }: HTMLMotionProps<"div">) {
  return (
    <motion.div className={className} variants={item} {...rest}>
      {children}
    </motion.div>
  );
}
export function StaggerList({ className, children, ...rest }: HTMLMotionProps<"ul">) {
  return (
    <motion.ul className={className} variants={container} initial="hidden" animate="show" {...rest}>
      {children}
    </motion.ul>
  );
}
export function StaggerLi({ className, children, ...rest }: HTMLMotionProps<"li">) {
  return (
    <motion.li className={className} variants={item} {...rest}>
      {children}
    </motion.li>
  );
}

/** Swaps content with a quick crossfade when `id` changes (e.g. the open message in the review panel). */
export function Swap({ id, className, children }: { id: string; className?: string; children: React.ReactNode }) {
  return (
    <motion.div key={id} className={className} initial={{ opacity: 0.3, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18, ease: EASE_OUT }}>
      {children}
    </motion.div>
  );
}

/** Card whose content lifts on hover while the card itself stays put (so the pointer target never slides away). */
export function Lift({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <motion.div className={className} whileHover={{ y: -2 }} whileTap={{ scale: 0.985 }} transition={SPRING}>
      {children}
    </motion.div>
  );
}

/** Progress track: fills with a spring when it mounts and whenever the value changes. */
export function ProgressBar({
  value,
  className,
  barClassName,
  label,
}: {
  /** 0 to 100 */
  value: number;
  className?: string;
  barClassName?: string;
  label: string;
}) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={cn("h-2.5 overflow-hidden rounded-full", className)} role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <motion.div className={cn("h-full w-full origin-left rounded-full", barClassName)} initial={{ scaleX: 0 }} animate={{ scaleX: v / 100 }} transition={{ type: "spring", stiffness: 140, damping: 24 }} />
    </div>
  );
}

/** Segmented bar (delivered / in flight / remaining) whose segments resize smoothly. */
export function SegmentBar({ segments, className, label }: { segments: { value: number; className: string }[]; className?: string; label: string }) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const pct = (n: number) => (total ? (n / total) * 100 : 0);
  return (
    <div className={cn("flex h-2.5 w-full overflow-hidden rounded-full bg-muted", className)} role="progressbar" aria-valuenow={Math.round(pct(segments[0]?.value ?? 0))} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      {segments.map((s, i) => (
        <motion.div key={i} className={s.className} initial={{ width: 0 }} animate={{ width: `${pct(s.value)}%` }} transition={{ type: "spring", stiffness: 120, damping: 24 }} />
      ))}
    </div>
  );
}
