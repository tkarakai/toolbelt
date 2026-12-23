// A page's own sidebar (`page.sidebar`, capability `ui.page-sidebar`; docs/plugins.md, "A page
// sidebar"): the plugin's items in a column at the page's left, the page's other children beside
// it showing the selected one. It is drawn with the tab sidebar's parts (components/tab-sidebar.tsx:
// `.tab-sidebar`, the sliding `tabs-thumb`, the resize edge and the rail) and sorts its rows with
// the tools sidebar's drag (lib/use-plugin-drag.ts). On a phone it is a list that opens the
// selected item as a page with a back button, like `TabList`.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";
import type { Action } from "../../shared/protocol";
import type { PageSidebar as Sidebar } from "../../shared/formatted";
import { payloadFor } from "../../shared/actions";
import { cn } from "@/lib/utils";
import { Icon } from "@/lib/icon";
import { useRovingFocus } from "@/lib/keyboard";
import { useSlidingThumb } from "@/lib/sliding-thumb";
import { useUIState } from "@/lib/uistate";
import { usePluginDrag } from "@/lib/use-plugin-drag";
import { watchHold } from "@/lib/touch";
import { Button } from "@/components/ui/button";
import { ResizeHandle } from "@/components/resize-handle";
import { ShortcutTooltip } from "@/components/shortcut-tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { dotClass as dotClassOf, pillClass } from "./colors";

type Item = Sidebar["items"][number];
type Emit = (name: string, payload?: unknown) => void;
/** Runs an item's action or the add action (`useConfirm`'s `run`: asks first when it confirms). */
type Run = (a: Action, at?: { sidebar: string; item?: string }) => void;
type Menu = { item: string; x: number; y: number } | null;

export const PAGE_SIDEBAR = { width: 224, min: 168, max: 360, rail: 52, collapseBelow: 120, /** the content keeps at least this much room, or it folds to the rail */ content: 520 };

/** An item's rail tile: the first letters of its first two words, or its first two letters. */
export const initials = (title: string) => {
	const words = title.trim().split(/\s+/).filter(Boolean);
	const letters = words.length > 1 ? `${[...words[0]][0]}${[...words[1]][0]}` : [...(words[0] ?? "")].slice(0, 2).join("");
	return letters.toLocaleUpperCase();
};

/** The item the page shows: the chosen one while the plugin catches up, else the tree's (the first when unset or gone). */
function useSelection(sb: Sidebar, emit: Emit) {
	const [pending, setPending] = useState<string | null>(null);
	useEffect(() => setPending(null), [sb.selected]);
	const ids = sb.items.map((it) => it.id);
	const shown = pending !== null && ids.includes(pending) ? pending : ids.includes(sb.selected ?? "") ? sb.selected! : (ids[0] ?? null);
	const select = (item: string) => {
		setPending(item);
		if (item !== sb.selected) emit("sidebar-select", payloadFor({ kind: "sidebar-select", sidebar: sb.id, item }));
	};
	return [shown, select] as const;
}

/** The items in the order the person just dragged them to, until the plugin's next tree. */
function useOrder(sb: Sidebar, emit: Emit) {
	const key = sb.items.map((it) => it.id).join("\n");
	const [order, setOrder] = useState<string[] | null>(null);
	useEffect(() => setOrder(null), [key]);
	const items = order ? order.map((id) => sb.items.find((it) => it.id === id)!).filter(Boolean) : sb.items;
	const move = (item: string, before: string | null) => {
		const next = items.map((it) => it.id).filter((id) => id !== item);
		next.splice(before === null ? next.length : next.indexOf(before), 0, item);
		setOrder(next);
		emit("sidebar-reorder", payloadFor({ kind: "sidebar-reorder", sidebar: sb.id, item, before }));
	};
	return [items, move] as const;
}

/** The actions an item's menu offers (`SidebarItem.actions`: a subset, else all of them). */
const actionsOf = (sb: Sidebar, item: Item | undefined) => (item ? (sb.actions ?? []).filter((a) => !item.actions || item.actions.includes(a.id)) : []);

/** An item's menu, opened at the pointer (right click, a long press) or at the item (⇧F10, the menu key). */
function ItemMenu({ sb, menu, onClose, run }: { sb: Sidebar; menu: Menu; onClose: () => void; run: Run }) {
	const item = menu ? sb.items.find((it) => it.id === menu.item) : undefined;
	const actions = actionsOf(sb, item);
	// Destructive actions come last, after a rule, as in a table row's menu.
	const plain = actions.filter((a) => a.tone !== "destructive");
	const destructive = actions.filter((a) => a.tone === "destructive");
	return (
		<DropdownMenu open={!!item && actions.length > 0} onOpenChange={(o) => !o && onClose()}>
			<DropdownMenuTrigger asChild>
				<span aria-hidden className="pointer-events-none fixed size-0" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="w-56" aria-label={item ? `${item.title} actions` : undefined}>
				{[plain, destructive].filter((g) => g.length).map((group, gi) => (
					<div key={gi} className="contents">
						{gi > 0 && <DropdownMenuSeparator />}
						{group.map((a) => (
							<DropdownMenuItem key={a.id} disabled={a.disabled} variant={a.tone === "destructive" ? "destructive" : "default"} onSelect={() => item && run(a, { sidebar: sb.id, item: item.id })}>
								{a.icon && <Icon name={a.icon} />}
								{a.label}
							</DropdownMenuItem>
						))}
					</div>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** An item's count, at the row's right. */
const countText = (count: Item["count"]) => (count === undefined ? null : typeof count === "number" ? count.toLocaleString() : String(count));

/** The two-letter tile an item shows on the rail, tinted by its hue. */
function Tile({ item }: { item: Item }) {
	return (
		<span aria-hidden className={cn("flex h-[22px] w-[26px] shrink-0 items-center justify-center rounded-[6px] font-mono text-[10px] font-semibold tracking-tight", pillClass(item.hue ?? "default"))}>
			{initials(item.title)}
		</span>
	);
}

/**
 * The sidebar as a column at the page's left. Its right edge drags to resize; dragging it far
 * enough left, double-clicking it, ↵ on it or the button at the bottom collapses it to a rail of
 * tiles. Its width and whether it's collapsed are kept for the plugin's screen. When the page is
 * too narrow for the column and the content beside it, it folds to the rail by itself.
 */
export function PageSidebarColumn({ sidebar: sb, emit, run }: { sidebar: Sidebar; emit: Emit; run: Run }) {
	const list = useRef<HTMLDivElement>(null);
	const nav = useRef<HTMLElement>(null);
	const roving = useRovingFocus(list, { items: "[role=tab]", current: "[aria-selected=true]", orientation: "vertical", selectOnFocus: true });
	useSlidingThumb(list);
	const [shown, select] = useSelection(sb, emit);
	const [items, move] = useOrder(sb, emit);
	const ids = items.map((it) => it.id);
	const [menu, setMenu] = useState<Menu>(null);
	const held = useRef(false);
	const drag = usePluginDrag(ids, {
		attr: "sidebar-sort",
		onReorder: (next, { id, to }) => move(id, next[to + 1] ?? null),
		onStill: (i, at) => ((held.current = true), setMenu({ item: ids[i]!, ...at })),
	});
	const [width, setWidth] = useUIState<number>(`sidebar:${sb.id}:width`, PAGE_SIDEBAR.width);
	const [stored, setStored] = useUIState<boolean>(`sidebar:${sb.id}:collapsed`, false);
	const [resizing, setResizing] = useState(false);
	const { min, max, rail } = PAGE_SIDEBAR;
	const clamped = Math.max(min, Math.min(max, width));
	const [roomy, setRoomy] = useState(true);
	const [peek, setPeek] = useState(false);
	useLayoutEffect(() => {
		const row = nav.current?.parentElement;
		if (!row) return;
		const measure = () => setRoomy(row.clientWidth - clamped >= PAGE_SIDEBAR.content);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(row);
		return () => observer.disconnect();
	}, [clamped]);
	useEffect(() => { if (roomy) setPeek(false); }, [roomy]);
	const collapsed = stored || (!roomy && !peek);
	const setCollapsed = (fold: boolean) => {
		if (roomy) return setStored(fold);
		setPeek(!fold);
		if (!fold && stored) setStored(false);
	};
	const latest = useRef({ collapsed, setCollapsed });
	latest.current = { collapsed, setCollapsed };
	const toggle = () => setCollapsed(!collapsed);
	const onResizeDown = (e: React.PointerEvent) => {
		if (e.button !== 0) return;
		e.preventDefault();
		const el = e.currentTarget as HTMLElement;
		const left = nav.current?.getBoundingClientRect().left ?? 0;
		el.setPointerCapture(e.pointerId);
		setResizing(true);
		document.body.style.cursor = "col-resize";
		const moveEdge = (ev: PointerEvent) => {
			const w = ev.clientX - left;
			const { collapsed: folded, setCollapsed: fold } = latest.current;
			if (w < PAGE_SIDEBAR.collapseBelow) {
				if (!folded) fold(true);
			} else {
				if (folded) fold(false);
				setWidth(Math.max(min, Math.min(max, w)));
			}
		};
		const up = () => {
			document.body.style.cursor = "";
			setResizing(false);
			el.removeEventListener("pointermove", moveEdge);
			el.removeEventListener("pointerup", up);
			el.removeEventListener("pointercancel", up);
		};
		el.addEventListener("pointermove", moveEdge);
		el.addEventListener("pointerup", up);
		el.addEventListener("pointercancel", up);
	};
	const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
		const tab = (e.target as HTMLElement).closest<HTMLElement>("[role=tab]");
		const id = tab?.dataset.item;
		if (id !== undefined && sb.reorder && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
			// ⌘↑ / ⌘↓ move the focused item; the focus stays on it.
			e.preventDefault();
			e.stopPropagation();
			const i = ids.indexOf(id);
			const before = e.key === "ArrowUp" ? (i > 0 ? ids[i - 1]! : undefined) : i < ids.length - 1 ? (ids[i + 2] ?? null) : undefined;
			if (before !== undefined) {
				move(id, before);
				requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[role=tab][data-item="${CSS.escape(id)}"]`)?.focus());
			}
			return;
		}
		if (id !== undefined && tab && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) {
			e.preventDefault();
			const r = tab.getBoundingClientRect();
			setMenu({ item: id, x: r.left + 12, y: r.bottom });
			return;
		}
		roving(e);
	};
	const title = sb.title ? String(sb.title) : "";
	const label = title || "Sidebar";
	const toggleLabel = collapsed ? `Expand ${title || "sidebar"}` : `Collapse ${title || "sidebar"}`;
	const menuable = (sb.actions?.length ?? 0) > 0;
	return (
		<nav
			ref={nav}
			aria-label={label}
			data-focus-region="sidebar"
			data-page-sidebar={sb.id}
			data-collapsed={collapsed || undefined}
			style={{ width: collapsed ? rail : clamped }}
			className={cn("tab-sidebar relative flex shrink-0 flex-col border-r", !resizing && "transition-[width] duration-200 ease-out motion-reduce:transition-none")}
		>
			{collapsed ? (
				<div role="presentation" className="mx-3 mt-3 mb-1 shrink-0 border-t" />
			) : (
				<div className="flex shrink-0 items-center gap-2 px-4 pt-4 pb-1 text-xs font-medium text-muted-foreground">
					<span className="min-w-0 flex-1 truncate">{title}</span>
					<span className="shrink-0 tabular-nums">{items.length}</span>
				</div>
			)}
			<div className="no-scrollbar flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto p-2">
				<div
					ref={(el) => {
						list.current = el;
						drag.ref(el);
					}}
					role="tablist"
					aria-orientation="vertical"
					aria-label={label}
					onKeyDown={onKeyDown}
					onClickCapture={drag.onClickCapture}
					className="relative flex flex-col gap-0.5"
				>
					<span data-slot="tabs-thumb" data-axis="y" role="presentation" style={{ left: 0, right: 0 }} />
					{items.map((it) => {
						const active = it.id === shown;
						const count = countText(it.count);
						const offers = menuable && actionsOf(sb, it).length > 0;
						const tab = (
							<button
								type="button"
								role="tab"
								data-item={it.id}
								aria-selected={active}
								aria-label={collapsed ? it.title : undefined}
								aria-haspopup={offers ? "menu" : undefined}
								aria-keyshortcuts={sb.reorder ? "Meta+ArrowUp Meta+ArrowDown" : undefined}
								tabIndex={active ? 0 : -1}
								onClick={(e) => {
									// A long press already opened the menu: not also a tap.
									if (held.current) return void (held.current = false);
									if (collapsed && e.detail === 0) e.preventDefault();
									select(it.id);
								}}
								onContextMenu={(e) => {
									e.preventDefault();
									if (offers && (e.nativeEvent as PointerEvent).pointerType !== "touch") setMenu({ item: it.id, x: e.clientX, y: e.clientY });
								}}
								className={cn(
									"relative flex h-9 w-full shrink-0 items-center gap-2 rounded-md px-2 text-left text-sm outline-none select-none [-webkit-touch-callout:none] transition-colors duration-200 ease-out focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0",
									collapsed && "justify-center px-0",
									active ? "text-selected-foreground" : "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
								)}
							>
								{collapsed ? (
									<Tile item={it} />
								) : (
									<>
										{it.icon && <Icon name={it.icon} className={cn(!active && "text-muted-foreground")} />}
										<span className="min-w-0 flex-1 truncate">{it.title}</span>
										{it.dot && <DotMark dot={it.dot} />}
										{count !== null && <span className={cn("shrink-0 text-xs tabular-nums", active ? "text-selected-foreground/75" : "text-muted-foreground")}>{count}</span>}
									</>
								)}
							</button>
						);
						return (
							<div
								key={it.id}
								role="presentation"
								data-sidebar-sort={sb.reorder ? "" : undefined}
								className="relative rounded-md"
								onPointerDown={(e) => {
									held.current = false;
									if (sb.reorder) return drag.onPointerDown(e);
									if (!offers || e.pointerType !== "touch") return;
									const at = { x: e.clientX, y: e.clientY };
									watchHold(e, { onHold: () => ((held.current = true), setMenu({ item: it.id, ...at })) });
								}}
							>
								{collapsed ? (
									<ShortcutTooltip label={it.title} detail={count ?? undefined} side="right">
										{tab}
									</ShortcutTooltip>
								) : (
									tab
								)}
							</div>
						);
					})}
				</div>
				{sb.add && (
					<div className={cn("mt-0.5 flex shrink-0", collapsed ? "justify-center" : "")}>
						<ShortcutTooltip label={sb.add.label} side={collapsed ? "right" : "bottom"}>
							<button
								type="button"
								aria-label={sb.add.label}
								disabled={sb.add.disabled}
								onClick={() => run(sb.add!, { sidebar: sb.id })}
								className="flex size-9 shrink-0 items-center justify-center rounded-md text-primary outline-none transition-colors duration-200 ease-out hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 [&_svg]:size-4"
							>
								<Plus />
							</button>
						</ShortcutTooltip>
					</div>
				)}
			</div>
			<div className={cn("flex shrink-0 p-2 pt-1", collapsed ? "justify-center" : "justify-end")}>
				<ShortcutTooltip label={toggleLabel} side={collapsed ? "right" : "top"}>
					<Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:bg-sidebar-accent" onClick={toggle} aria-label={toggleLabel} aria-expanded={!collapsed}>
						{collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
					</Button>
				</ShortcutTooltip>
			</div>
			<ResizeHandle
				label={`Resize ${label}`}
				value={collapsed ? min : clamped}
				min={min}
				max={max}
				onResize={(w) => {
					if (collapsed) setCollapsed(false);
					setWidth(w);
				}}
				onReset={toggle}
				title="Drag to resize · double-click to collapse"
				hint={`← → resize · ⇧ faster · ↵ ${collapsed ? "expand" : "collapse"}`}
				onPointerDown={onResizeDown}
				onDoubleClick={toggle}
				className="absolute inset-y-0 -right-1 z-20 w-2 cursor-col-resize after:absolute after:inset-y-0 after:left-1 after:w-px after:transition-colors after:duration-200 hover:after:bg-ring/60"
			/>
			<ItemMenu sb={sb} menu={menu} onClose={() => setMenu(null)} run={run} />
		</nav>
	);
}

/** On a phone: the items as a list of rows in a card; choosing one opens it as a page (`onOpen`). */
export function PageSidebarList({ sidebar: sb, emit, run, onOpen }: { sidebar: Sidebar; emit: Emit; run: Run; onOpen: () => void }) {
	const list = useRef<HTMLDivElement>(null);
	const roving = useRovingFocus(list, { items: "button", orientation: "vertical" });
	const [, select] = useSelection(sb, emit);
	const [menu, setMenu] = useState<Menu>(null);
	const held = useRef(false);
	const title = sb.title ? String(sb.title) : "";
	return (
		<div ref={list} onKeyDown={roving} className="mx-auto w-full max-w-4xl space-y-2 px-4 py-5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-left-4 motion-safe:duration-200">
			{title && <h2 className="px-4 text-[13px] font-medium text-muted-foreground">{title}</h2>}
			<div role="list" aria-label={title || "Sidebar"} className="overflow-hidden rounded-xl border bg-card">
				{sb.items.map((it) => {
					const count = countText(it.count);
					const offers = actionsOf(sb, it).length > 0;
					return (
						<div role="listitem" key={it.id} className="border-b last:border-b-0">
							<button
								type="button"
								onPointerDown={(e) => {
									held.current = false;
									if (!offers) return;
									const at = { x: e.clientX, y: e.clientY };
									watchHold(e, { onHold: () => ((held.current = true), setMenu({ item: it.id, ...at })) });
								}}
								onContextMenu={(e) => {
									e.preventDefault();
									if (offers && (e.nativeEvent as PointerEvent).pointerType !== "touch") setMenu({ item: it.id, x: e.clientX, y: e.clientY });
								}}
								onClick={() => {
									if (held.current) return void (held.current = false);
									select(it.id);
									onOpen();
								}}
								className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-[15px] outline-none select-none [-webkit-touch-callout:none] focus-visible:bg-accent active:bg-accent"
							>
								{it.icon ? <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted [&_svg]:size-4"><Icon name={it.icon} /></span> : <Tile item={it} />}
								<span className="min-w-0 flex-1 truncate">{it.title}</span>
								{it.dot && <DotMark dot={it.dot} />}
								{count !== null && <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{count}</span>}
								<ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
							</button>
						</div>
					);
				})}
				{sb.add && (
					<div role="listitem">
						<button type="button" disabled={sb.add.disabled} onClick={() => run(sb.add!, { sidebar: sb.id })} className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-[15px] text-primary outline-none focus-visible:bg-accent active:bg-accent disabled:opacity-50">
							<span className="flex size-7 shrink-0 items-center justify-center [&_svg]:size-4"><Plus /></span>
							<span className="min-w-0 flex-1 truncate">{sb.add.label}</span>
						</button>
					</div>
				)}
			</div>
			<ItemMenu sb={sb} menu={menu} onClose={() => setMenu(null)} run={run} />
		</div>
	);
}

/** On a phone, over the selected item's page: back to the list. */
export function PageSidebarBack({ sidebar: sb, onBack }: { sidebar: Sidebar; onBack: () => void }) {
	const item = useMemo(() => sb.items.find((it) => it.id === sb.selected) ?? sb.items[0], [sb]);
	const title = sb.title ? String(sb.title) : "Back";
	return (
		<div className="flex min-w-0 shrink-0 items-center gap-1 px-2 pt-2 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200">
			<Button variant="ghost" size="sm" className="shrink-0 gap-0.5 px-1.5 text-primary" onClick={onBack} aria-label={`Back to ${title}`}>
				<ChevronLeft className="size-5" />
				<span className="max-w-[40vw] truncate">{title}</span>
			</Button>
			{item && <span className="min-w-0 flex-1 truncate text-center text-[15px] font-semibold">{item.title}</span>}
			<span className="w-16 shrink-0" aria-hidden />
		</div>
	);
}

/** An item's status dot. */
function DotMark({ dot }: { dot: NonNullable<Item["dot"]> }) {
	const d = typeof dot === "string" ? { color: dot } : dot;
	return <span aria-label={d.label} className={cn("inline-block size-2 shrink-0 rounded-full", dotClassOf(d.color, d.dim), d.pulse && "tb-pulse")} />;
}
