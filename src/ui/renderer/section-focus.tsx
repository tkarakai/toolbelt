// Section focus (capability `ui.section-focus`, docs/plugins.md): the person works in a few of a
// table's sections and nothing else. The focus is part of the person's view (`Table.focus`, filled
// by the SDK), so every screen of theirs shows it. The page draws the bar, the picker and the
// tray; the table draws the reduced sections; the app hides its own chrome while a page says so.
import { createContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { CircleDot, Plus, X } from "lucide-react";
import type { Section } from "../../shared/protocol";
import type { Node, Row } from "../../shared/formatted";
import { flatSections, groupKey, sectionAncestors, sectionDepth, sectionGroup } from "../../shared/sections";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { KeyHint } from "@/components/key-hint";
import { ScrollStrip } from "./ScrollStrip";

type Table = Extract<Node, { type: "table" }>;

/** How long the second Escape has to arrive to leave a focus. */
export const LEAVE_WINDOW_MS = 1500;

/** What a page offers the table whose sections can be focused on. */
export type FocusUI = {
	/** The table's id. */
	table: string;
	/** The focus, as the view has it. */
	focus: string[];
	/** A section shown beside the focus while a row of it is selected (a jump from outside). */
	guest: string | null;
	/** Sections being gathered to focus on together. */
	tray: string[];
	enter: (ids: string[]) => void;
	leave: () => void;
	/** Adds a section to the tray, or takes it out. */
	gather: (id: string) => void;
	/** Opens the picker. */
	pick: () => void;
	/** The sections that left the focus a moment ago: their headers flash once. */
	left: string[];
};
export const SectionFocus = createContext<FocusUI | null>(null);

/** The page's table whose sections can be focused on: the first that carries `focus`. */
export function focusTable(nodes: Node[]): Table | null {
	for (const n of nodes) {
		if (n.type === "table" && n.focus !== undefined && n.sections?.length) return n;
		const inner = n.type === "stack" || n.type === "card" ? focusTable(n.children) : null;
		if (inner) return inner;
	}
	return null;
}

/** The declared sections a row is in, outermost first (its children are in theirs). */
export function sectionsOfRow(table: Table, rowId: string): string[] | null {
	const parents = sectionAncestors(table.sections);
	const holds = (r: Row): boolean => r.id === rowId || !!r.children?.some(holds);
	const top = table.rows.find(holds);
	if (!top) return null;
	const path = sectionGroup(top.group, parents);
	return path.slice(0, sectionDepth(path, parents)).map(groupKey);
}

/** How many top-level rows each declared section holds, with everything nested in it. */
export function sectionCounts(table: Table): Map<string, number> {
	const parents = sectionAncestors(table.sections);
	const out = new Map<string, number>();
	for (const row of table.rows) {
		const path = sectionGroup(row.group, parents);
		for (const level of path.slice(0, sectionDepth(path, parents))) out.set(groupKey(level), (out.get(groupKey(level)) ?? 0) + 1);
	}
	return out;
}

/** Ids in the table's declared order, without ones it doesn't declare or that sit in another of them. */
export function orderFocus(sections: Section[] | undefined, ids: string[]): string[] {
	const wanted = new Set(ids);
	const parents = sectionAncestors(sections);
	return flatSections(sections).filter((s) => wanted.has(s.id) && !parents.get(s.id)!.some((a) => wanted.has(a.id))).map((s) => s.id);
}

export const sentence = (labels: string[]) => (labels.length <= 2 ? labels.join(" and ") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`);

// ── the app's chrome ──
// A focused page asks the app to put away its sidebar and tabs while it shows.
let holders = 0;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
/** Whether a focused page is showing: the app hides its sidebar and screen tabs. */
export const useFocusChrome = () => useSyncExternalStore(subscribe, () => holders > 0);
/** Holds the app's chrome hidden while `on`. */
export function useHideChrome(on: boolean) {
	useEffect(() => {
		if (!on) return;
		holders++;
		listeners.forEach((fn) => fn());
		return () => {
			holders--;
			listeners.forEach((fn) => fn());
		};
	}, [on]);
}

/** The button that enters a focus: on a section's header, and in the pane's header. */
export function FocusMark({ className }: { className?: string }) {
	return <CircleDot aria-hidden className={className} />;
}

/**
 * The bar a focused page shows in place of its toolbar: the focused sections as chips, what else
 * still narrows the rows, the page's search and actions, and the way out.
 */
export function FocusBar({ chips, guest, note, armed, touch, compact, onRemove, onAdd, onLeave, children }: {
	chips: { id: string; label: string }[];
	guest?: { id: string; label: string } | null;
	/** Filters and search that still apply ("Label is Work"). */
	note?: string;
	/** The first Escape was pressed: the bar says what the second does. */
	armed: boolean;
	touch: boolean;
	compact: boolean;
	onRemove: (id: string) => void;
	onAdd: () => void;
	onLeave: () => void;
	/** The page's search box and actions. */
	children?: ReactNode;
}) {
	return (
		<div role="toolbar" aria-label="Focus" data-section-focus-bar className={cn("flex w-full min-w-0 shrink-0 items-center border-b bg-group/5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1 motion-safe:duration-200", compact ? "gap-2 px-3 py-2" : "gap-3 px-6 py-2.5")}>
			<FocusMark className="size-4 shrink-0 text-group" />
			<ScrollStrip className="flex-1">
				{chips.map((c) => (
					<span key={c.id} className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-group/30 bg-group/10 py-0.5 pr-0.5 pl-2 text-sm font-medium whitespace-nowrap text-group">
						{c.label}
						<button type="button" aria-label={`Remove ${c.label} from focus`} onClick={() => onRemove(c.id)} className="flex size-5 items-center justify-center rounded text-group/70 hover:bg-group/15 hover:text-group focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
							<X className="size-3" />
						</button>
					</span>
				))}
				{guest && (
					<span title="Shown while its row is selected" className="inline-flex shrink-0 items-center rounded-md border border-dashed border-muted-foreground/50 px-2 py-0.5 text-sm whitespace-nowrap text-muted-foreground motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200">
						{guest.label}
					</span>
				)}
				{/* Drawn as an empty chip, so it reads as "another section" beside the page's own + buttons. */}
				<button type="button" aria-label="Change the focus" aria-keyshortcuts="F" title={touch ? undefined : "Change the focus  F"} onClick={onAdd} className="flex h-[26px] w-7 shrink-0 items-center justify-center rounded-md border border-dashed border-group/40 text-group/80 transition-colors duration-200 hover:bg-group/10 hover:text-group focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
					<Plus className="size-3.5" />
				</button>
				{note && !armed && <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground">{note}</span>}
			</ScrollStrip>
			<span role="status" aria-live="polite" className={cn("shrink-0 text-xs whitespace-nowrap text-muted-foreground", !armed && "sr-only")}>
				{armed ? "Esc again to leave focus" : ""}
			</span>
			{children}
			<Button variant="outline" size={compact ? "default" : "sm"} className="shrink-0" aria-keyshortcuts="Escape" onClick={onLeave}>
				Leave
				{!touch && <KeyHint keys="esc esc" />}
			</Button>
		</div>
	);
}

/** The sections gathered so far (⌘-click or ⇧F on headers), waiting for ↵. */
export function FocusTray({ labels, onEnter, onDrop }: { labels: string[]; onEnter: () => void; onDrop: () => void }) {
	return (
		<div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4">
			<div role="status" className="pointer-events-auto flex max-w-full items-center gap-3 rounded-xl border bg-popover py-1.5 pr-1.5 pl-3 text-sm text-popover-foreground shadow-lg motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-200">
				<FocusMark className="size-4 shrink-0 text-group" />
				<span className="min-w-0 truncate font-medium">{labels.join(" + ")}</span>
				<Button variant="ghost" size="sm" aria-keyshortcuts="Escape" onClick={onDrop}>
					Cancel
					<KeyHint keys="esc" />
				</Button>
				<Button size="sm" aria-keyshortcuts="Enter" onClick={onEnter}>
					Focus
					<KeyHint keys="↵" />
				</Button>
			</div>
		</div>
	);
}

/**
 * Chooses the sections to focus on: every declared section with a checkbox, starting from the
 * current focus, else the last one. A dialog, or a sheet from the bottom on a phone.
 */
export function FocusPicker({ open, sections, counts, start, focused, sheet, onClose, onEnter, onLeave }: {
	open: boolean;
	sections: Section[];
	counts: Map<string, number>;
	/** The ids checked when it opens. */
	start: string[];
	/** A focus is on: the picker changes it, and can end it. */
	focused: boolean;
	sheet: boolean;
	onClose: () => void;
	onEnter: (ids: string[]) => void;
	onLeave: () => void;
}) {
	const [checked, setChecked] = useState<Set<string>>(new Set());
	const wasOpen = useRef(false);
	if (open !== wasOpen.current) {
		wasOpen.current = open;
		if (open) setChecked(new Set(start));
	}
	const parents = useMemo(() => sectionAncestors(sections), [sections]);
	const list = useRef<HTMLDivElement>(null);
	const rows = flatSections(sections);
	const covered = (id: string) => parents.get(id)!.some((a) => checked.has(a.id));
	const chosen = orderFocus(sections, [...checked]);
	const toggle = (id: string) =>
		setChecked((c) => {
			const next = new Set(c);
			if (next.has(id)) next.delete(id);
			else {
				next.add(id);
				// A section brings everything nested in it: those aren't chosen separately.
				for (const s of rows) if (parents.get(s.id)!.some((a) => a.id === id)) next.delete(s.id);
			}
			return next;
		});
	const enter = () => (chosen.length ? onEnter(chosen) : focused ? onLeave() : undefined);
	const step = (dir: 1 | -1) => {
		const boxes = [...(list.current?.querySelectorAll<HTMLElement>("[role=checkbox]:not(:disabled)") ?? [])];
		const i = boxes.indexOf(document.activeElement as HTMLElement);
		boxes[Math.max(0, Math.min(boxes.length - 1, i + dir))]?.focus();
	};
	const onKeyDown = (e: React.KeyboardEvent) => {
		if (e.metaKey || e.ctrlKey || e.altKey) return;
		if (e.key === "ArrowDown" || e.key === "ArrowUp") (e.preventDefault(), step(e.key === "ArrowDown" ? 1 : -1));
		else if (e.key === "Enter" || e.key === "f" || e.key === "F") (e.preventDefault(), enter());
	};
	const title = focused ? "Change the focus" : "Focus on";
	const description = "Only the sections you choose stay on the screen.";
	const body = (
		<div ref={list} role="group" aria-label="Sections" onKeyDown={onKeyDown} className={cn("flex flex-col overflow-y-auto", sheet ? "max-h-[55dvh] px-2 pb-2" : "-mx-2 max-h-[50dvh]")}>
			{rows.map((s) => {
				const depth = parents.get(s.id)!.length;
				const within = covered(s.id);
				return (
					<label key={s.id} className={cn("flex cursor-default items-center gap-3 rounded-md px-2 hover:bg-accent has-focus-visible:bg-accent", sheet ? "min-h-11 text-[15px]" : "min-h-8 text-sm", within && "text-muted-foreground")} style={{ paddingLeft: 8 + depth * 20 }}>
						<Checkbox checked={within || checked.has(s.id)} disabled={within} onCheckedChange={() => toggle(s.id)} />
						<span className="min-w-0 flex-1 truncate">{s.label}</span>
						<span className="shrink-0 text-xs text-muted-foreground tabular-nums">{counts.get(s.id) ?? 0}</span>
					</label>
				);
			})}
		</div>
	);
	const buttons = (
		<>
			{focused && (
				<Button variant="ghost" className="mr-auto" onClick={onLeave}>
					Leave focus
				</Button>
			)}
			<Button variant="outline" aria-keyshortcuts="Escape" onClick={onClose}>
				Cancel
				{!sheet && <KeyHint keys="esc" />}
			</Button>
			<Button disabled={!chosen.length && !focused} aria-keyshortcuts="Enter" onClick={enter}>
				{focused ? "Apply" : "Focus"}
				{!sheet && <KeyHint keys="↵" />}
			</Button>
		</>
	);
	// The first checked box takes the keyboard, so arrows, Space and ↵ work at once.
	const onOpenAutoFocus = (e: Event) => {
		const boxes = [...(list.current?.querySelectorAll<HTMLElement>("[role=checkbox]:not(:disabled)") ?? [])];
		const first = boxes.find((b) => b.getAttribute("aria-checked") === "true") ?? boxes[0];
		if (first) (e.preventDefault(), first.focus());
	};
	if (sheet)
		return (
			<Sheet open={open} onOpenChange={(o) => !o && onClose()}>
				<SheetContent side="bottom" showCloseButton={false} onOpenAutoFocus={(e) => e.preventDefault()} className="gap-0 rounded-t-2xl pb-[env(safe-area-inset-bottom)]">
					<div className="px-4 pt-4 pb-2">
						<SheetTitle>{title}</SheetTitle>
						<SheetDescription>{description}</SheetDescription>
					</div>
					{body}
					<div className="flex items-center gap-2 border-t px-4 py-3 [&>button]:h-11 [&>button:not(.mr-auto)]:flex-1">{buttons}</div>
				</SheetContent>
			</Sheet>
		);
	return (
		<Dialog open={open} onOpenChange={(o) => !o && onClose()}>
			<DialogContent showCloseButton={false} onOpenAutoFocus={onOpenAutoFocus} className="sm:max-w-sm">
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>{description}</DialogDescription>
				</DialogHeader>
				{body}
				<DialogFooter>{buttons}</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
