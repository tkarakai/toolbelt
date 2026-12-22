// An editable list of choices (`options` field, capability `ui.options-field`): rename in place,
// add from the last row (one item per line when pasting), remove, move by dragging the grip or
// with ⌥↑ ⌥↓, and, with `colors`, give each item a color from a swatch popover. New items get a
// color the list uses least. Rows keep their identity across renders (by key, or by text until
// the plugin gives them a key), so focus stays put and moves animate. Read-only, it's the items
// alone: no grips, remove buttons, Add row or swatch popovers.
//
// With `columns` (capability `ui.options-columns`) the list is a grid: a head row, and in each
// item's row a cell per column holding another field of the same form (`FormCells` draws it), or
// a dash that says why not. One DOM for both layouts: where the field is at least 42 rem wide the
// rows share the grid's tracks (subgrid); narrower, each item is its row with its cells under it,
// one per line beside its column's label.
import { useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { GripVertical, Plus, X } from "lucide-react";
import type { Field, Hue, OptionColumn, OptionHead, OptionItem } from "../../shared/protocol";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ColorField } from "./fields";
import { dotClass } from "./colors";
import { leastUsedHue, moveItem, newOptionTexts } from "./pure";
import { ReadOnly } from "./read-only";
import { FormCells, Hint } from "./cells";

type Of = Extract<Field, { type: "options" }>;
type Item = OptionItem & { id: string };

let next = 0;
const freshId = () => `o${++next}`;

/** The plugin's items, keeping the ids of rows already shown: same key, or same text while unkeyed. */
function sync(incoming: OptionItem[], current: Item[]): Item[] {
	const taken = new Set<string>();
	return incoming.map((o) => {
		const free = (c: Item) => !taken.has(c.id);
		const match = (o.key !== undefined && current.find((c) => free(c) && c.key === o.key)) || current.find((c) => free(c) && (c.key === undefined || o.key === undefined) && c.text === o.text);
		const id = match ? match.id : freshId();
		taken.add(id);
		return { ...o, id };
	});
}

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function OptionsField({ id, field, onChange }: { id: string; field: Of; onChange: (v: OptionItem[]) => void }) {
	const readOnly = useContext(ReadOnly);
	const [items, setItems] = useState<Item[]>(() => sync(field.value, []));
	const latest = useRef(items);
	latest.current = items;
	useEffect(() => setItems((cur) => sync(field.value, cur)), [JSON.stringify(field.value)]);

	const list = useRef<HTMLUListElement>(null);
	const adder = useRef<HTMLInputElement>(null);
	const [draft, setDraft] = useState("");
	const [dragging, setDragging] = useState<string | null>(null);
	const drag = useRef<{ id: string; start: string } | null>(null);

	// Edits read `latest`, not this render's `items`: a blur can follow ↵ before React re-renders.
	const commit = (nextItems: Item[]) => {
		latest.current = nextItems;
		setItems(nextItems);
		onChange(nextItems.map(({ id: _id, count: _count, cells: _cells, blank: _blank, ...o }) => o));
	};

	/** Focus row `i`'s text (caret at the end), or the add row past the last. */
	const focusRow = (i: number) =>
		requestAnimationFrame(() => {
			const el = list.current?.querySelectorAll<HTMLInputElement>("input[data-option-text]")[i];
			const target = el ?? adder.current;
			target?.focus();
			target?.setSelectionRange(target.value.length, target.value.length);
		});

	const rename = (rowId: string, text: string) => {
		const cur = latest.current;
		const t = text.trim();
		const it = cur.find((x) => x.id === rowId);
		if (!it || !t || t === it.text) return false;
		commit(cur.map((x) => (x.id === rowId ? { ...x, text: t } : x)));
		return true;
	};
	const remove = (rowId: string, focus?: number) => {
		commit(latest.current.filter((x) => x.id !== rowId));
		if (focus !== undefined) focusRow(focus);
	};
	const move = (rowId: string, by: number) => {
		const cur = latest.current;
		const from = cur.findIndex((x) => x.id === rowId);
		const to = from + by;
		if (from < 0 || to < 0 || to >= cur.length) return;
		commit(moveItem(cur, from, to));
		focusRow(to);
	};
	const recolor = (rowId: string, color: Hue) => {
		const cur = latest.current;
		if (cur.find((x) => x.id === rowId)?.color !== color) commit(cur.map((x) => (x.id === rowId ? { ...x, color } : x)));
	};

	// An existing item typed again is pointed at instead of added twice.
	const [nudged, setNudged] = useState<string | null>(null);
	const add = (input: string) => {
		const items = latest.current;
		const texts = newOptionTexts(input, items.map((it) => it.text));
		if (!texts.length) {
			const dup = items.find((it) => it.text.toLowerCase() === input.trim().toLowerCase());
			if (dup) {
				setNudged(dup.id);
				list.current?.querySelector(`[data-option-row="${dup.id}"]`)?.scrollIntoView({ block: "nearest" });
				setTimeout(() => setNudged((n) => (n === dup.id ? null : n)), 900);
			}
			return;
		}
		const used = items.map((it) => it.color);
		const added = texts.map((text): Item => {
			const color = field.colors ? leastUsedHue(used) : undefined;
			used.push(color);
			return { id: freshId(), text, ...(color && { color }) };
		});
		commit([...items, ...added]);
		setDraft("");
		requestAnimationFrame(() => list.current?.scrollTo({ top: list.current.scrollHeight, behavior: reduced() ? "auto" : "smooth" }));
	};

	// Rows slide to their new places (FLIP) and new ones fade in; not on first paint.
	const tops = useRef(new Map<string, number>());
	const painted = useRef(false);
	useLayoutEffect(() => {
		const rows = list.current?.querySelectorAll<HTMLElement>("[data-option-row]") ?? [];
		const animate = painted.current && !reduced();
		const seen = new Map<string, number>();
		rows.forEach((el) => {
			const rowId = el.dataset.optionRow!;
			const top = el.offsetTop;
			const before = tops.current.get(rowId);
			seen.set(rowId, top);
			if (!animate || rowId === dragging) return;
			if (before === undefined) el.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
			else if (before !== top) el.animate([{ transform: `translateY(${before - top}px)` }, { transform: "none" }], { duration: 200, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
		});
		tops.current = seen;
		painted.current = true;
	});

	// Dragging the grip moves the row live; letting go sends the new order once.
	const order = (xs: Item[]) => xs.map((x) => x.id).join("\u0000");
	const gripDown = (e: ReactPointerEvent<HTMLElement>, rowId: string) => {
		if (e.button !== 0) return;
		e.preventDefault();
		try {
			e.currentTarget.setPointerCapture(e.pointerId);
		} catch {
			// A pointer that's already gone; the drag still follows moves over the grip.
		}
		drag.current = { id: rowId, start: order(latest.current) };
		setDragging(rowId);
	};
	const gripMove = (e: ReactPointerEvent<HTMLElement>) => {
		const d = drag.current;
		if (!d || !list.current) return;
		const rows = [...list.current.querySelectorAll<HTMLElement>("[data-option-row]")];
		// The first row whose middle is below the pointer is where the dragged one goes.
		const slot = rows.findIndex((r) => {
			const b = r.getBoundingClientRect();
			return e.clientY < b.top + b.height / 2;
		});
		setItems((cur) => {
			const from = cur.findIndex((x) => x.id === d.id);
			const to = slot < 0 ? cur.length - 1 : slot > from ? slot - 1 : slot;
			return from < 0 || to === from ? cur : moveItem(cur, from, to);
		});
	};
	const gripUp = () => {
		const d = drag.current;
		drag.current = null;
		setDragging(null);
		if (d && order(latest.current) !== d.start) commit(latest.current);
	};

	const cellOf = useContext(FormCells);
	const columns = field.columns?.length ? field.columns : null;
	const grips = !!field.reorder && !readOnly;
	// The count's track is there when anything is counted, or the plugin heads it.
	const counted = !!columns && (!!field.countColumn || items.some((it) => it.count !== undefined));
	// The tracks every row shares where the grid fits: grip, dot, text, the columns, count, remove.
	const tracks = columns && [grips && "1.25rem", field.colors && "1.5rem", "minmax(6rem,1fr)", ...columns.map(() => "auto"), counted && "auto", !readOnly && "1.5rem"].filter(Boolean).join(" ");
	// Stacked, the cells start under the item's text: past the grip and the dot.
	const inset = `${0.25 + (grips ? 1.625 : 0) + (field.colors ? 1.875 : 0)}rem`;
	const rows = items.map((item, i) => (
		<OptionRow
			key={item.id}
			item={item}
			index={i}
			colors={!!field.colors}
			reorder={grips}
			readOnly={readOnly}
			dragging={dragging === item.id}
			nudged={nudged === item.id}
			grid={columns ? { columns, counted, countHead: field.countColumn, cell: (fieldId) => cellOf?.(fieldId) ?? null } : undefined}
			onRename={(t) => rename(item.id, t)}
			onRemove={(focus) => remove(item.id, focus ? Math.min(i, items.length - 2) : undefined)}
			onRecolor={(c) => recolor(item.id, c)}
			onKey={(e, text) => {
				if (e.nativeEvent.isComposing) return;
				if (e.key === "Enter" && !e.metaKey) (e.preventDefault(), rename(item.id, text), focusRow(i + 1));
				else if (e.key === "ArrowUp" && e.altKey && field.reorder) (e.preventDefault(), rename(item.id, text), move(item.id, -1));
				else if (e.key === "ArrowDown" && e.altKey && field.reorder) (e.preventDefault(), rename(item.id, text), move(item.id, 1));
				else if (e.key === "ArrowUp" && !e.altKey && i > 0) (e.preventDefault(), focusRow(i - 1));
				else if (e.key === "ArrowDown" && !e.altKey) (e.preventDefault(), focusRow(i + 1));
				else if (e.key === "Backspace" && text === "") (e.preventDefault(), remove(item.id, Math.max(0, i - 1)));
			}}
			gripHandlers={{ onPointerDown: (e) => gripDown(e, item.id), onPointerMove: gripMove, onPointerUp: gripUp, onPointerCancel: gripUp }}
		/>
	));
	const addRow = !readOnly && (
		<div className={cn("flex h-9 items-center gap-1.5 px-2", items.length > 0 && "border-t border-border/60")}>
			{field.reorder && <span aria-hidden className={cn("shrink-0", columns ? "w-5" : "w-3.5")} />}
			<Plus aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", field.colors && "mx-[0.3125rem]")} />
			<input
				ref={adder}
				value={draft}
				aria-label={field.placeholder ?? `Add to ${field.label}`}
				placeholder={field.placeholder ?? "Add…"}
				onChange={(e) => setDraft(e.target.value)}
				onBlur={() => draft.trim() && add(draft)}
				onPaste={(e) => {
					const pasted = e.clipboardData.getData("text");
					if (!/[\r\n\t]/.test(pasted)) return;
					e.preventDefault();
					add(draft + pasted);
				}}
				onKeyDown={(e) => {
					if (e.nativeEvent.isComposing) return;
					if (e.key === "Enter" && !e.metaKey && draft.trim()) (e.preventDefault(), add(draft));
					else if (e.key === "ArrowUp" && items.length) (e.preventDefault(), focusRow(items.length - 1));
				}}
				className="h-7 min-w-0 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
			/>
			<kbd aria-hidden className={cn("pointer-events-none shrink-0 rounded border px-1 font-sans text-[0.6875rem] text-muted-foreground transition-opacity duration-150", draft.trim() ? "opacity-100" : "opacity-0")}>↵</kbd>
		</div>
	);
	const none = readOnly && !items.length && <p className="px-3 py-2 text-sm text-muted-foreground">None</p>;
	if (columns)
		return (
			<div id={id} role="group" aria-label={field.label} data-option-grid className="@container w-full overflow-hidden rounded-lg border border-input bg-transparent shadow-xs dark:bg-input/30">
				<div className="@2xl:grid @2xl:grid-cols-(--tb-cols) @2xl:gap-x-3" style={{ "--tb-cols": tracks, "--tb-inset": inset } as CSSProperties}>
					{items.length > 0 && (
						<div data-option-head className="hidden h-8 items-center border-b border-border/60 bg-muted/40 px-2 text-xs font-medium text-muted-foreground @2xl:col-span-full @2xl:grid @2xl:grid-cols-subgrid">
							{grips && <span />}
							{field.colors && <span />}
							<HeadCell head={field.textColumn ?? { label: field.label }} className="pl-1" />
							{columns.map((c) => (
								<HeadCell key={c.id} head={c} center={c.align === "center"} />
							))}
							{counted && <HeadCell head={field.countColumn ?? { label: "Used" }} center />}
							{!readOnly && <span />}
						</div>
					)}
					<ul ref={list} className="relative empty:hidden @2xl:col-span-full @2xl:grid @2xl:grid-cols-subgrid">
						{rows}
					</ul>
				</div>
				{addRow}
				{none}
			</div>
		);
	return (
		<div id={id} role="group" aria-label={field.label} className="w-full max-w-md overflow-hidden rounded-lg border border-input bg-transparent shadow-xs dark:bg-input/30">
			<ul ref={list} className="relative max-h-72 overflow-y-auto overscroll-contain p-1 empty:hidden">
				{rows}
			</ul>
			{addRow}
			{none}
		</div>
	);
}

/** What a column means, on its label: dotted under, explained on hover, focus or a tap. */
const HELP = "cursor-help rounded-sm py-1 underline decoration-muted-foreground/70 decoration-dotted decoration-1 underline-offset-4 outline-none transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

/** A column's label: a button that explains the column when it has a `tooltip`. */
function HeadLabel({ head, className }: { head: OptionHead; className?: string }) {
	if (!head.tooltip) return <span className={className}>{head.label}</span>;
	return (
		<Hint text={head.tooltip}>
			<button type="button" data-option-help className={cn(HELP, className)}>
				{head.label}
			</button>
		</Hint>
	);
}

function HeadCell({ head, center, className }: { head: OptionHead; center?: boolean; className?: string }) {
	return (
		<span className={cn("flex min-w-0", center && "justify-center", className)}>
			<HeadLabel head={head} className="truncate" />
		</span>
	);
}

/** A color's dot. With `onPick` it's a button that opens the swatches; without, it only shows the color. */
export function ColorDot({ id, label, color, onPick, dot = "size-3", className }: { id: string; label: string; color?: Hue; onPick?: (c: Hue) => void; dot?: string; className?: string }) {
	const [picking, setPicking] = useState(false);
	const mark = <span className={cn("rounded-full", dot, color ? dotClass(color) : "border border-dashed border-muted-foreground/60")} />;
	if (!onPick)
		return (
			<span {...(color ? { role: "img", "aria-label": `${label}: ${color}` } : { "aria-hidden": true })} className={cn("flex size-6 shrink-0 items-center justify-center", className)}>
				{mark}
			</span>
		);
	return (
		<Popover open={picking} onOpenChange={setPicking}>
			<PopoverTrigger asChild>
				<button
					type="button"
					data-color-dot
					aria-label={`${label}${color ? `: ${color}` : ""}`}
					className={cn("flex size-6 shrink-0 items-center justify-center rounded-full outline-none transition-transform duration-150 hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none", className)}
				>
					{mark}
				</button>
			</PopoverTrigger>
			<PopoverContent align="start" className="w-auto p-2.5" onClick={(e) => (e.target as HTMLElement).closest("[data-hue]") && setPicking(false)}>
				<div className="w-[13.75rem]">
					<ColorField id={id} field={{ type: "color", id: "color", label, value: color ?? "blue" }} onChange={onPick} />
				</div>
			</PopoverContent>
		</Popover>
	);
}

type GripHandlers = Pick<React.HTMLAttributes<HTMLElement>, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel">;

/** A grid's row: its columns, whether the count has a track, and what draws a cell's field. */
type Grid = { columns: OptionColumn[]; counted: boolean; countHead?: OptionHead; cell: (fieldId: string) => ReactNode };

/**
 * A cell: in the grid, in its column's track; stacked, a line under the item's text, the column's
 * label at its left. `empty` cells (nothing to show) keep their track and take no line.
 */
const CELL = "order-2 flex min-h-8 min-w-0 basis-full items-center justify-between gap-3 py-0.5 pr-1 pl-(--tb-inset) @2xl:order-none @2xl:min-h-0 @2xl:basis-auto @2xl:justify-start @2xl:p-0";

function OptionRow({
	item,
	index,
	grid,
	colors,
	reorder,
	readOnly,
	dragging,
	nudged,
	onRename,
	onRemove,
	onRecolor,
	onKey,
	gripHandlers,
}: {
	item: Item;
	index: number;
	grid?: Grid;
	colors: boolean;
	reorder: boolean;
	readOnly: boolean;
	dragging: boolean;
	nudged: boolean;
	onRename: (text: string) => boolean;
	onRemove: (focusNeighbour: boolean) => void;
	onRecolor: (c: Hue) => void;
	onKey: (e: React.KeyboardEvent<HTMLInputElement>, text: string) => void;
	gripHandlers: GripHandlers;
}) {
	const [text, setText] = useState(item.text);
	useEffect(() => setText(item.text), [item.text]);
	const used = item.count !== undefined;
	return (
		<li
			data-option-row={item.id}
			className={cn(
				"group/row relative transition-colors duration-150",
				grid
					? "flex flex-wrap items-center gap-x-1.5 border-t border-border/50 px-2 py-1 first:border-t-0 @2xl:col-span-full @2xl:grid @2xl:min-h-10 @2xl:grid-cols-subgrid @2xl:gap-x-[normal] @2xl:py-1.5"
					: "flex h-8 items-center gap-1.5 rounded-md px-1",
				!readOnly && (grid ? "focus-within:bg-accent/40 hover:bg-accent/30" : "focus-within:bg-accent/60 hover:bg-accent/50"),
				dragging && "z-10 bg-accent shadow-sm",
				nudged && "bg-accent ring-1 ring-ring/60",
			)}
		>
			{reorder && grid && (
				// Its place in the order, where the grip shows on hover and focus.
				<span {...gripHandlers} aria-hidden title="Drag to move (⌥↑ ⌥↓)" className={cn("relative flex h-6 w-5 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground", dragging && "cursor-grabbing")}>
					<span className={cn("text-xs tabular-nums transition-opacity duration-150 group-focus-within/row:opacity-0 group-hover/row:opacity-0", dragging && "opacity-0")}>{index + 1}</span>
					<GripVertical className={cn("absolute size-3.5 opacity-0 transition-opacity duration-150 group-focus-within/row:opacity-70 group-hover/row:opacity-70", dragging && "opacity-100")} />
				</span>
			)}
			{reorder && !grid && (
				<span
					{...gripHandlers}
					aria-hidden
					title="Drag to move (⌥↑ ⌥↓)"
					className={cn("flex h-6 w-3.5 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground opacity-0 transition-opacity duration-150 group-focus-within/row:opacity-60 group-hover/row:opacity-60 hover:!opacity-100", dragging && "cursor-grabbing opacity-100")}
				>
					<GripVertical className="size-3.5" />
				</span>
			)}
			{colors && <ColorDot id={`${item.id}-color`} label={`Color of ${item.text}`} color={item.color} onPick={readOnly ? undefined : onRecolor} />}
			<input
				data-option-text
				value={text}
				aria-label={item.text}
				onChange={(e) => setText(e.target.value)}
				onBlur={() => onRename(text) || setText(item.text)}
				onKeyDown={(e) => onKey(e, text)}
				className={cn("h-7 min-w-0 flex-1 truncate rounded-sm bg-transparent px-1 text-sm outline-none", grid && "font-medium @2xl:w-full")}
			/>
			{grid?.columns.map((c) => {
				const fieldId = item.cells?.[c.id];
				const control = fieldId ? grid.cell(fieldId) : null;
				const reason = item.blank?.[c.id];
				const center = c.align === "center" && "@2xl:justify-center";
				if (control)
					return (
						<div key={c.id} data-option-cell={c.id} className={cn(CELL, center)}>
							<HeadLabel head={c} className="shrink-0 text-xs text-muted-foreground @2xl:hidden" />
							<div className="flex min-w-0 justify-end @2xl:justify-start">{control}</div>
						</div>
					);
				if (reason)
					// Nothing here, and why: the dash's tooltip in the grid, words where the cells are stacked.
					return (
						<div key={c.id} data-option-cell={c.id} className={cn(CELL, center)}>
							<HeadLabel head={c} className="shrink-0 text-xs text-muted-foreground @2xl:hidden" />
							<span className="min-w-0 text-right text-xs text-pretty text-muted-foreground @2xl:hidden">{reason}</span>
							<Hint text={reason}>
								<button type="button" aria-label={`${c.label}: ${reason}`} className="hidden h-6 w-8 cursor-help items-center justify-center rounded-sm text-muted-foreground/70 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring @2xl:flex">
									–
								</button>
							</Hint>
						</div>
					);
				return <span key={c.id} data-option-cell={c.id} aria-hidden className="hidden @2xl:block" />;
			})}
			{grid?.counted &&
				(used ? (
					<div className={cn(CELL, "@2xl:justify-center")}>
						<HeadLabel head={grid.countHead ?? { label: "Used" }} className="shrink-0 text-xs text-muted-foreground @2xl:hidden" />
						<span className={cn("px-1 text-xs tabular-nums text-muted-foreground", item.count === 0 && "opacity-50")}>{item.count}</span>
					</div>
				) : (
					<span aria-hidden className="hidden @2xl:block" />
				))}
			{used && !grid && (
				<span title={`Used ${item.count} ${item.count === 1 ? "time" : "times"}`} className={cn("shrink-0 px-1 text-xs tabular-nums text-muted-foreground", item.count === 0 && "opacity-50")}>
					{item.count}
				</span>
			)}
			{!readOnly && <button
				type="button"
				aria-label={`Remove ${item.text}`}
				onClick={(e) => onRemove(e.detail === 0)}
				className={cn(
					"flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-opacity duration-150 group-focus-within/row:opacity-100 group-hover/row:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring",
					// Stacked (a phone, where nothing hovers) it stays in sight, at the end of the item's own line.
					grid ? "order-1 opacity-60 @2xl:order-none @2xl:opacity-0" : "opacity-0",
				)}
			>
				<X className="size-3.5" />
			</button>}
		</li>
	);
}
