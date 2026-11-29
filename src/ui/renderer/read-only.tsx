// The renderer's read-only mode (docs/architecture.md, "Transport and rendering"): plugin content
// shown as it was, to look at and not to use, such as an approval's View details. `ReadOnly` is
// what components consult: forms and page controls show their values but take no input, a
// Markdown text stays formatted text, and composers aren't drawn. `withoutActions` takes every
// action out of the content first, so no plugin button, menu, drag handle or entry action is
// drawn. Presentation stays live: collapsing cards, "Show all", scrolling, copying a value.
import { createContext, useContext, type ReactNode } from "react";

export const ReadOnly = createContext(false);

/**
 * Its controls show their values but take no input and no focus in read-only mode: a disabled
 * fieldset, drawn as if it weren't there (`[data-read-only]` in index.css undoes disabled styling).
 */
export function Frozen({ children }: { children: ReactNode }) {
	if (!useContext(ReadOnly)) return children;
	return (
		<fieldset disabled data-read-only className="contents">
			{children}
		</fieldset>
	);
}

/** Keys of each node type that send events, left out in read-only content. */
const ACTING: Partial<Record<string, string[]>> = {
	table: ["reorder", "reorderOnto", "enter", "selectEvents"],
	list: ["open"],
	timeline: ["edit"],
	tags: ["open"],
};

/**
 * A copy of plugin content without anything that acts: `actions`, `bulkActions` and `menu`
 * everywhere (tables, rows, cards, list items, timelines, detail items), a table's drag and ↵
 * action, a list's and a tags field's `open`, a timeline's edit, and composer nodes.
 */
export function withoutActions<T>(value: T): T {
	const walk = (v: unknown): unknown => {
		if (Array.isArray(v)) return v.filter((x) => !(x && typeof x === "object" && (x as { type?: unknown }).type === "composer")).map(walk);
		if (!v || typeof v !== "object") return v;
		const type = (v as { type?: unknown }).type;
		const drop = new Set(["actions", "bulkActions", "menu", ...(typeof type === "string" ? (ACTING[type] ?? []) : [])]);
		return Object.fromEntries(Object.entries(v).filter(([k]) => !drop.has(k)).map(([k, x]) => [k, walk(x)]));
	};
	return walk(value) as T;
}

