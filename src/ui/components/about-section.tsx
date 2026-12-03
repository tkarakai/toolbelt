// The pieces the About page's App card and each plugin in Settings → Plugins share: labelled
// sections ("Installed", "Updates") and a timestamp with its age.
import type { ReactNode } from "react";
import { elapsedTime } from "../lib/time";
import { cn } from "../lib/utils";

export function AboutSection({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return <section aria-label={title} className={cn("min-w-0 space-y-3 px-4 py-4 sm:px-5", className)}>
    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>
    {children}
  </section>;
}

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

/** "Dec 2, 2026, 9:14 AM · 3 hours ago", or "Dec 2, 2026 · 3 hours ago" with `dateOnly`. */
export function When({ at, now, dateOnly }: { at: number; now: number; dateOnly?: boolean }) {
  const d = new Date(at);
  return <time dateTime={d.toISOString()}>{dateOnly ? day(at) : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}<span className="whitespace-nowrap text-muted-foreground"> · {elapsedTime(Math.max(0, now - at))}</span></time>;
}
