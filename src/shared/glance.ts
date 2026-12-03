// The menu-bar popover's glance: what a plugin's row says about it right now, read from the
// plugin's quick view tree (docs/plugins.md, "Quick-view navigation"). Plugins declare nothing
// extra: the figures, meters and items they already show there are summarized here.
import type { Dot, Hue, Node, Tone } from "./protocol";

export type GlanceItem = { title: string; dot?: Dot; unread?: boolean; meta?: string; metaAt?: number };
export type Glance = {
	/** The strongest warning anywhere in the quick view: a figure's or meter's tone, an item's dot. */
	attention: "danger" | "warning" | null;
	/** `progress` nodes with a value (a disk's fill). */
	meters: { label?: string; value: number; tone?: Tone }[];
	/** `stats` figures. */
	stats: { label: string; value: string; at?: number; tone?: Tone }[];
	/** A `progress` node without a value: something is running. */
	busy: { label: string; at?: number } | null;
	/** The item that matters most: the first with a danger dot, else the first of the first list. */
	top: GlanceItem | null;
	/** Items in every list, the top one included. */
	count: number;
	/** What the quick view says when it has nothing to list ("Inbox zero"). */
	empty: string | null;
};

const dotColor = (dot: Dot | undefined) => (typeof dot === "string" ? dot : dot?.color);
const rank = { danger: 2, warning: 1 } as const;
const stronger = (a: Glance["attention"], b: unknown): Glance["attention"] =>
	(b === "danger" || b === "warning") && rank[b] > (a ? rank[a] : 0) ? b : a;

/** Summarizes a quick view tree; null without one (not loaded yet, or a plugin without a quick view). */
export function glance(tree: Node | null | undefined): Glance | null {
	if (!tree) return null;
	const g: Glance = { attention: null, meters: [], stats: [], busy: null, top: null, count: 0, empty: null };
	let urgent: GlanceItem | null = null;
	let first: GlanceItem | null = null;
	const visit = (node: Node) => {
		switch (node.type) {
			case "stats":
				for (const s of node.items) {
					g.stats.push({ label: s.label, value: s.value, at: s.at, tone: s.tone });
					g.attention = stronger(g.attention, s.tone);
				}
				return;
			case "progress":
				if (typeof node.value === "number") g.meters.push({ label: node.label, value: Math.max(0, Math.min(1, node.value)), tone: node.tone });
				else g.busy ??= { label: node.label ?? "Working…", at: node.at };
				g.attention = stronger(g.attention, node.tone);
				return;
			case "list":
				for (const it of node.items) {
					if (it.planned) continue;
					const item = { title: it.title, dot: it.dot, unread: it.unread, meta: it.meta, metaAt: it.metaAt };
					g.count++;
					first ??= item;
					if (dotColor(it.dot) === "danger") urgent ??= item;
					g.attention = stronger(g.attention, dotColor(it.dot));
				}
				if (!node.items.length && node.empty) g.empty ??= node.empty.title;
				return;
			case "empty":
				g.empty ??= node.title;
				return;
		}
		const children = (node as { children?: unknown }).children;
		if (Array.isArray(children)) for (const child of children) if (child && typeof child === "object" && "type" in child) visit(child as Node);
	};
	visit(tree);
	g.top = urgent ?? first;
	if (g.top) g.empty = null;
	return g;
}

/**
 * Colors that tell plugins apart in the popover. The warm hues are left out: red, orange, amber
 * and yellow mean something there (danger, warning).
 */
export const IDENTITY_HUES = ["emerald", "sky", "violet", "pink", "teal", "blue", "fuchsia", "green", "indigo", "cyan", "purple", "lime"] as const satisfies readonly Hue[];

// The seed spreads the plugins published so far around the color wheel; any seed is as stable.
const hash = (text: string) => {
	let h = 35;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
	return h >>> 0;
};

/**
 * One hue per plugin, from its id alone where possible: the same plugin keeps its color whatever
 * order the list is in. Two plugins that would share a hue are told apart by giving the later id
 * (alphabetically) the next free one.
 */
export function pluginHues(ids: readonly string[]): Map<string, Hue> {
	const taken = new Set<number>();
	const hues = new Map<string, Hue>();
	for (const id of [...new Set(ids)].sort()) {
		let at = hash(id) % IDENTITY_HUES.length;
		for (let step = 0; step < IDENTITY_HUES.length && taken.has(at); step++) at = (at + 1) % IDENTITY_HUES.length;
		taken.add(at);
		hues.set(id, IDENTITY_HUES[at]);
	}
	return hues;
}
