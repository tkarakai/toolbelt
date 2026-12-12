// The renderer's read-only mode (docs/architecture.md, "Transport and rendering"): plugin content
// shown as it was, to look at and not to use, such as an approval's View details. `ReadOnly` is
// what components consult: forms and page controls show their values but take no input, a
// Markdown text stays formatted text, and composers aren't drawn. Fields draw only their values:
// no Add, remove, clear or preset buttons, drag grips or dropdown chevrons. `withoutActions` takes every
// action out of the content first, so no plugin button, menu, drag handle or entry action is
// drawn. Presentation stays live: collapsing cards, "Show all", scrolling, copying a value.
// `Marks` are what an approval preview (or ToolBelt, for a form fill) says the change does there:
// components that draw a marked field, details item, list item, timeline entry, row or cell set
// `data-mark` (index.css draws the outline, or the strike-through of a removal) and add a
// `MarkNote` with the values.
import { createContext, useContext, type ReactNode, type SyntheticEvent } from "react";
import { ArrowRight } from "lucide-react";
import type { MarkPlace, PlacedMark } from "../../shared/agents";
import { cn } from "@/lib/utils";
import { pillClass } from "./colors";

export const ReadOnly = createContext(false);

/** The marks of the details shown read only (View details), else null. */
export const Marks = createContext<PlacedMark[] | null>(null);

/** The first mark placed where `test` says, among `marks`. */
export const markAt = (marks: PlacedMark[] | null, test: (at: MarkPlace) => boolean) => marks?.find((m) => test(m.at));
/** The first mark of the details shown read only placed where `test` says. */
export const useMark = (test: (at: MarkPlace) => boolean) => markAt(useContext(Marks), test);

const KIND: Record<PlacedMark["kind"], { label: string; tone: "warning" | "danger" | "success" }> = {
	change: { label: "Changes", tone: "warning" },
	remove: { label: "Removed", tone: "danger" },
	add: { label: "Added", tone: "success" },
};

/** A value in a mark: its text, or "empty". */
const Value = ({ text, className }: { text: string | undefined; className?: string }) =>
	text ? <span className={cn("min-w-0 break-words", className)}>{text}</span> : <span className="text-muted-foreground italic">empty</span>;

/** What a mark says: its kind, `from → to` (a removal's old value struck through, an addition's new one), and its note. */
export function MarkNote({ mark, className, lead }: { mark: Pick<PlacedMark, "kind" | "from" | "to" | "note">; className?: string; /** The note names what changes ("Open errands: 3 → 1"), before the values. */ lead?: boolean }) {
	const kind = KIND[mark.kind];
	return (
		<span data-mark-note className={cn("mt-1 inline-flex w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-5 font-normal text-foreground not-italic no-underline", className)}>
			<span className={cn("shrink-0 rounded-full px-1.5 text-[0.6875rem] leading-4 font-medium", pillClass(kind.tone))}>{kind.label}</span>
			{lead && mark.note && <span className="min-w-0 break-words">{mark.note}:</span>}
			{mark.kind === "change" && (mark.from !== undefined || mark.to !== undefined) && (
				<>
					{mark.from !== undefined && <Value text={mark.from} className="text-muted-foreground" />}
					{mark.from !== undefined && mark.to !== undefined && <ArrowRight aria-label="to" className="size-3 shrink-0 text-muted-foreground" />}
					{mark.to !== undefined && <Value text={mark.to} className="font-medium" />}
				</>
			)}
			{mark.kind === "remove" && mark.from !== undefined && <Value text={mark.from} className="text-muted-foreground line-through decoration-red-500" />}
			{mark.kind === "add" && mark.to !== undefined && <Value text={mark.to} className="font-medium" />}
			{!lead && mark.note && <span className="min-w-0 break-words text-muted-foreground">{mark.note}</span>}
		</span>
	);
}

/** Marks `children` (a form field's control) when a mark is placed on it: the outline and its note under it. */
export function Marked({ mark, children }: { mark: PlacedMark | undefined; children: ReactNode }) {
	if (!mark) return children;
	return (
		<div data-mark={mark.kind} data-mark-frame className="w-full min-w-0">
			{children}
			<MarkNote mark={mark} />
		</div>
	);
}

/**
 * Stops an event aimed at a disabled control before its handlers: a disabled fieldset stops
 * native input, not the handlers of the components inside it (Radix opens a select or a menu
 * on pointerdown, a popover on click), and an engine may still deliver those.
 */
const stopAtDisabled = (e: SyntheticEvent) => {
	if (e.target instanceof Element && e.target.closest(":disabled")) {
		e.preventDefault();
		e.stopPropagation();
	}
};

/**
 * Its controls show their values but take no input and no focus in read-only mode: a disabled
 * fieldset, drawn as if it weren't there (`[data-read-only]` in index.css undoes disabled styling
 * and takes pointer events off its buttons), whose disabled controls hear no presses at all.
 */
export function Frozen({ children }: { children: ReactNode }) {
	if (!useContext(ReadOnly)) return children;
	return (
		<fieldset disabled data-read-only className="contents" onPointerDownCapture={stopAtDisabled} onMouseDownCapture={stopAtDisabled} onClickCapture={stopAtDisabled} onKeyDownCapture={stopAtDisabled}>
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

/** Nodes and fields that only act, with no value to show: composers, and `addOnly` tags fields (an Add button). */
const acting = (x: unknown) => {
	if (!x || typeof x !== "object") return false;
	const n = x as { type?: unknown; addOnly?: unknown };
	return n.type === "composer" || (n.type === "tags" && n.addOnly === true);
};
/** A form whose every field only acted: nothing is left to show. */
const emptied = (x: unknown) => !!x && typeof x === "object" && (x as { type?: unknown }).type === "form" && Array.isArray((x as { fields?: unknown }).fields) && (x as { fields: unknown[] }).fields.length === 0;

/**
 * A copy of plugin content without anything that acts: `actions`, `bulkActions` and `menu`
 * everywhere (tables, rows, cards, list items, timelines, detail items), a table's drag and ↵
 * action, a list's and a tags field's `open`, a timeline's edit, composer nodes, and `addOnly`
 * tags fields (such as OnTrack's Add relationship), with a form they leave empty.
 */
export function withoutActions<T>(value: T): T {
	const walk = (v: unknown): unknown => {
		if (Array.isArray(v)) return v.filter((x) => !acting(x)).map(walk).filter((x) => !emptied(x));
		if (!v || typeof v !== "object") return v;
		const type = (v as { type?: unknown }).type;
		const drop = new Set(["actions", "bulkActions", "menu", ...(typeof type === "string" ? (ACTING[type] ?? []) : [])]);
		return Object.fromEntries(Object.entries(v).filter(([k]) => !drop.has(k)).map(([k, x]) => [k, walk(x)]));
	};
	return walk(value) as T;
}

