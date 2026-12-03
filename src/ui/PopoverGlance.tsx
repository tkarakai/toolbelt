// A plugin row's second line in the menu-bar popover: what its quick view says right now
// (shared/glance.ts), in place of the plugin's description. One line, most telling part first.
import { Fragment, useMemo } from "react";
import { glance, IDENTITY_HUES, type Glance } from "../shared/glance";
import type { Hue, Tone } from "../shared/protocol";
import { useSurface } from "@/lib/store";
import { dotClass, textClass } from "@/renderer/colors";
import { Dot, When } from "@/renderer/Render";
import { cn } from "@/lib/utils";

/** The plugin's glance: `watch` keeps its quick view open; without it, the last one seen. */
export function usePluginGlance(plugin: string, quickView: boolean, watch: boolean): Glance | null {
    const tree = useSurface(plugin, "quick", quickView && watch);
    return useMemo(() => (quickView ? glance(tree) : null), [quickView, tree]);
}

// Written out in full so Tailwind sees every class. A white icon reads on each of these (3:1 or better).
const TILE: Record<(typeof IDENTITY_HUES)[number], string> = {
    sky: "bg-sky-600", violet: "bg-violet-600", emerald: "bg-emerald-600", pink: "bg-pink-600", teal: "bg-teal-600", indigo: "bg-indigo-600",
    lime: "bg-lime-600", fuchsia: "bg-fuchsia-600", cyan: "bg-cyan-600", blue: "bg-blue-600", green: "bg-green-600", purple: "bg-purple-600",
};
/** A plugin's icon on its own color (`pluginHues`), the same in every theme and on a selected row. */
export const tileClass = (hue: Hue | undefined) => cn("text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.22)]", TILE[hue as keyof typeof TILE] ?? "bg-slate-600");

const numeric = (value: string) => /^[\d.,]+\s*%?$/.test(value.trim());

function Meter({ label, value, tone }: { label?: string; value: number; tone?: Tone }) {
    const percent = Math.round(value * 100);
    return (
        <span className="inline-flex shrink-0 items-center gap-1.5" title={label}>
            <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
                className="h-1.5 w-8 overflow-hidden rounded-full bg-current/20">
                <span className={cn("block h-full rounded-full", dotClass(tone && tone !== "default" && tone !== "muted" ? tone : "info"))} style={{ width: `${Math.max(6, percent)}%` }} />
            </span>
            <span className={cn("tabular-nums", tone === "danger" || tone === "warning" ? textClass(tone) : "")}>{percent}%</span>
        </span>
    );
}

function Figure({ label, value, at, tone }: { label: string; value: string; at?: number; tone?: Tone }) {
    const colored = tone && tone !== "default" && tone !== "muted";
    const number = <span className={cn("font-medium tabular-nums", colored ? textClass(tone) : "text-foreground/85 tb-tone-default")}>{at !== undefined ? <When at={at} /> : value}</span>;
    const name = label.toLowerCase();
    // "3 updates", but "next check in 2h".
    return <span className="inline-flex shrink-0 items-baseline gap-1">{at === undefined && numeric(value) ? <>{number}{name}</> : <>{name}{number}</>}</span>;
}

/** The glance on one line. `fallback` (the plugin's description) shows until there is one. */
export function GlanceLine({ glance: g, fallback }: { glance: Glance | null; fallback: string }) {
    const parts: React.ReactNode[] = [];
    if (g) {
        // Two meters and, beside an item, two figures: the item's title needs the rest.
        g.meters.slice(0, 2).forEach((m, i) => parts.push(<Meter key={`m${i}`} {...m} />));
        const figures = g.meters.length ? 0 : g.top || g.busy ? 2 : 3;
        g.stats.slice(0, figures).forEach(s => parts.push(<Figure key={`s${s.label}`} {...s} />));
        if (g.busy) parts.push(
            <span key="busy" className="inline-flex min-w-0 items-center gap-1.5">
                <Dot dot={{ color: "info", pulse: true }} />
                <span className="truncate">{g.busy.label}</span>
            </span>);
        else if (g.top) parts.push(
            <span key="top" className="inline-flex min-w-0 flex-1 items-center gap-1.5">
                {g.top.dot && <Dot dot={typeof g.top.dot === "string" ? g.top.dot : { ...g.top.dot, label: undefined }} />}
                <span className={cn("truncate", g.top.unread && "font-medium text-foreground/85 tb-tone-default")}>{g.top.title}</span>
                {/* The item's own figure (a size, a time), else how many more wait behind it. */}
                {g.top.metaAt !== undefined || g.top.meta
                    ? <span className="ml-auto shrink-0 pl-1 tabular-nums opacity-80">{g.top.metaAt !== undefined ? <When at={g.top.metaAt} /> : g.top.meta}</span>
                    : g.count > 1 && <span className="ml-auto shrink-0 pl-1 tabular-nums opacity-80" title={`${g.count} items`}>+{g.count - 1}</span>}
            </span>);
        else if (g.empty && !parts.length) parts.push(<span key="empty" className="truncate">{g.empty}</span>);
    }
    return (
        <div data-plugin-glance={parts.length ? "live" : "description"} className="flex h-4 min-w-0 items-center gap-2 overflow-hidden text-xs text-muted-foreground">
            {parts.length ? parts.map((part, i) => <Fragment key={i}>{part}</Fragment>) : <span className="truncate">{fallback}</span>}
        </div>
    );
}
