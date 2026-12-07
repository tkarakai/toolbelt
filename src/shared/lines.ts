// Lines (capability `ui.lines`): how ToolBelt gathers, filters, orders and groups what plugins
// have for the person (docs/architecture.md, "Lines"). Pure, shared by the main process (the
// number on the menu bar icon), the popover and paired devices' "For you".
import { LINE_URGENCIES, type Line, type LineUrgency } from "./protocol";
import { duration } from "./time";

/** How the menu bar popover (and "For you" on a paired device) shows lines; Settings → Popover. */
export type PopoverSettings = {
	/** `urgency`: most pressing first, under a heading each; `tool`: under each plugin; `none`: one list. */
	group: "urgency" | "tool" | "none";
	/** Lines shown per group before "+N more" (1–10). */
	perGroup: number;
	/** `needs`: only waiting and late lines; `soon`: also what's coming up; `all`: also what can wait. */
	show: LineShow;
	/** What each plugin may show, by plugin id; `all` when absent. `none` hides its lines. */
	plugins: Record<string, LineShow | "none">;
	/** The row of tool icons along the bottom. */
	tools: boolean;
	/** Open the first line when the popover opens. */
	openFirst: boolean;
	/** The number beside the menu bar icon: lines waiting on the person, also late ones, or none. */
	count: "waiting" | "needs" | "off";
};
export type LineShow = "needs" | "soon" | "all";

export const POPOVER_DEFAULTS: PopoverSettings = { group: "urgency", perGroup: 3, show: "all", plugins: {}, tools: true, openFirst: true, count: "waiting" };

const SHOWS: readonly string[] = ["needs", "soon", "all"];

/** Saved popover settings, each field checked; anything malformed takes its default. */
export function popoverSettings(saved: unknown, defaults: PopoverSettings = POPOVER_DEFAULTS): PopoverSettings {
	const s = saved && typeof saved === "object" && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {};
	const plugins = s.plugins && typeof s.plugins === "object" && !Array.isArray(s.plugins) ? (s.plugins as Record<string, unknown>) : {};
	return {
		group: s.group === "urgency" || s.group === "tool" || s.group === "none" ? s.group : defaults.group,
		perGroup: Number.isInteger(s.perGroup) && (s.perGroup as number) >= 1 && (s.perGroup as number) <= 10 ? (s.perGroup as number) : defaults.perGroup,
		show: SHOWS.includes(s.show as string) ? (s.show as LineShow) : defaults.show,
		// "all" is the default, so it isn't kept: a plugin that's removed leaves nothing behind.
		plugins: Object.fromEntries(Object.entries(plugins).filter(([id, v]) => id.length <= 128 && (v === "none" || v === "needs" || v === "soon"))) as PopoverSettings["plugins"],
		tools: typeof s.tools === "boolean" ? s.tools : defaults.tools,
		openFirst: typeof s.openFirst === "boolean" ? s.openFirst : defaults.openFirst,
		count: s.count === "waiting" || s.count === "needs" || s.count === "off" ? s.count : defaults.count,
	};
}

/** A line's urgency now: a `soon` line whose time has passed is late. */
export const urgencyNow = (line: Line, now: number): LineUrgency => (line.urgency === "soon" && line.at !== undefined && now >= line.at ? "late" : line.urgency);

/** Whether a line needs the person now: it's waiting on them, or late. */
export const pressing = (urgency: LineUrgency) => urgency === "waiting" || urgency === "late";

const allows = (show: LineShow | "none", urgency: LineUrgency) => show !== "none" && (show === "all" || pressing(urgency) || (show === "soon" && urgency === "soon"));

/** A line with the plugin it came from and its urgency now. */
export type SheetLine = { plugin: string; line: Line; urgency: LineUrgency };

type WithLines = { manifest: { id: string }; lines?: Line[] };

/**
 * Every plugin's lines the settings let through, most pressing first; within an urgency, in the
 * plugins' order and then as each plugin sent them.
 */
export function sheetLines(plugins: WithLines[], settings: Pick<PopoverSettings, "show" | "plugins">, now: number): SheetLine[] {
	const lines = plugins.flatMap((p) => {
		const own = Object.hasOwn(settings.plugins, p.manifest.id) ? settings.plugins[p.manifest.id] : "all";
		return (p.lines ?? []).map((line) => ({ plugin: p.manifest.id, line, urgency: urgencyNow(line, now) })).filter((l) => allows(settings.show, l.urgency) && allows(own, l.urgency));
	});
	// Array.prototype.sort is stable, so the plugins' and each plugin's own order hold within an urgency.
	return lines.sort((a, b) => LINE_URGENCIES.indexOf(a.urgency) - LINE_URGENCIES.indexOf(b.urgency));
}

/** A group's heading by urgency. */
export const URGENCY_TITLES: Record<LineUrgency, string> = { waiting: "Waiting on you", late: "Late or at risk", soon: "Coming up", later: "When you have a minute" };

export type SheetGroup = { key: string; urgency?: LineUrgency; plugin?: string; lines: SheetLine[] };

/** The lines under their headings: by urgency, by plugin (the one with the most pressing line first), or one list without a heading. */
export function groupLines(lines: SheetLine[], group: PopoverSettings["group"]): SheetGroup[] {
	if (group === "none") return lines.length ? [{ key: "all", lines }] : [];
	if (group === "urgency") return LINE_URGENCIES.map((urgency) => ({ key: `u:${urgency}`, urgency, lines: lines.filter((l) => l.urgency === urgency) })).filter((g) => g.lines.length);
	return [...new Set(lines.map((l) => l.plugin))].map((plugin) => ({ key: `p:${plugin}`, plugin, lines: lines.filter((l) => l.plugin === plugin) }));
}

/** The number beside the menu bar icon: 0 shows none. */
export function menuBarCount(plugins: WithLines[], settings: PopoverSettings, now: number): number {
	if (settings.count === "off") return 0;
	return sheetLines(plugins, settings, now).filter((l) => (settings.count === "waiting" ? l.urgency === "waiting" : pressing(l.urgency))).length;
}

/**
 * A line's time beside its reason, relative to now: how long it has been waiting or late ("12m"),
 * how far off a coming one is ("in 56m"), how long ago a passed one was due ("10m ago").
 * Undefined without `at`, or within the same minute.
 */
export function lineTime(line: Line, now: number): string | undefined {
	if (line.at === undefined) return undefined;
	const diff = line.at - now;
	if (Math.abs(diff) < 60_000) return undefined;
	if (diff > 0) return `in ${duration(diff)}`;
	return line.urgency === "soon" ? `${duration(-diff)} ago` : duration(-diff);
}

/** When the sheet next needs redrawing: the next minute, or sooner when a coming line turns late first. */
export function nextLineChange(lines: Line[], now: number): number {
	const due = lines.filter((l) => l.urgency === "soon" && l.at !== undefined && l.at > now).map((l) => l.at! - now);
	return Math.max(1_000, Math.min(60_000 - (now % 60_000), ...due));
}
