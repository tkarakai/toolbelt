// A screen's tabs as a second sidebar (Settings, and plugins whose manifest says
// `"tabs": "sidebar"`; docs/plugins.md, "Tabs in a sidebar"). On a wide screen the tabs are a
// column beside the content; on a phone they are a list that opens each tab as a page with a back
// button, like iOS Settings (docs/remote-access.md, "Narrow screens").
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { Icon } from "@/lib/icon";
import { ariaShortcut } from "@/lib/keys";
import { useRovingFocus } from "@/lib/keyboard";
import { useSlidingThumb } from "@/lib/sliding-thumb";
import { useHeldModifiers, usePersisted } from "@/lib/uistate";
import { Kbd } from "@/components/ui/kbd";
import { Button } from "@/components/ui/button";
import { SidebarSeparator } from "@/components/ui/sidebar";
import { ResizeHandle } from "@/components/resize-handle";
import { ShortcutTooltip } from "@/components/shortcut-tooltip";

export type SidebarTab = {
	id: string;
	label: string;
	/** a lucide icon name */
	icon: string;
	/** drawn instead of `icon` (a plugin's own glyph) */
	glyph?: ReactNode;
	/** "⌘P" */
	keys?: string;
	indicator?: ReactNode;
	/** A heading the tab sits under (Settings' "Plugin settings"); tabs without one come first. */
	group?: string;
};

/** Where a tab starts a new group: its heading goes before it. */
const startsGroup = (tabs: SidebarTab[], i: number) => !!tabs[i].group && tabs[i].group !== tabs[i - 1]?.group;

const TAB_SIDEBAR = { width: 208, min: 168, max: 360, rail: 52, collapseBelow: 120, /** the content keeps at least this much room, or the tabs fold to the rail */ content: 560 };

/**
 * The tabs as a column beside the content. Like the tools in the main sidebar, each tab's
 * shortcut shows only while ⌘ is held. Its right edge drags to resize (shared by every screen
 * with sidebar tabs); dragging it far enough left, double-clicking it, ↵ on it or the button at the
 * bottom collapses it to a rail of icons. When the window is too narrow to fit the column and the
 * content beside it, it folds to the rail by itself; expanding it then lasts until there's room
 * again, and doesn't change the remembered choice.
 */
export function TabSidebar({ label, tabs, value, onChange }: { label: string; tabs: SidebarTab[]; value: string; onChange: (id: string) => void }) {
	const list = useRef<HTMLDivElement>(null);
	const nav = useRef<HTMLElement>(null);
	const roving = useRovingFocus(list, { items: "[role=tab]", current: "[aria-selected=true]", orientation: "vertical", selectOnFocus: true });
	useSlidingThumb(list);
	const hints = useHeldModifiers({ meta: true });
	const [width, setWidth] = usePersisted<number>("toolbelt.tabSidebarWidth", TAB_SIDEBAR.width);
	const [stored, setStored] = usePersisted<boolean>("toolbelt.tabSidebarCollapsed", false);
	const [dragging, setDragging] = useState(false);
	const { min, max, rail } = TAB_SIDEBAR;
	const clamped = Math.max(min, Math.min(max, width));
	// Room for the column and the content beside it (the row's width doesn't depend on the column).
	const [roomy, setRoomy] = useState(true);
	const [peek, setPeek] = useState(false);
	useLayoutEffect(() => {
		const row = nav.current?.parentElement;
		if (!row) return;
		const measure = () => setRoomy(row.clientWidth - clamped >= TAB_SIDEBAR.content);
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
	const resize = (w: number) => {
		if (collapsed) setCollapsed(false);
		setWidth(w);
	};
	const onPointerDown = (e: React.PointerEvent) => {
		if (e.button !== 0) return;
		e.preventDefault();
		const el = e.currentTarget as HTMLElement;
		const left = nav.current?.getBoundingClientRect().left ?? 0;
		el.setPointerCapture(e.pointerId);
		setDragging(true);
		document.body.style.cursor = "col-resize";
		const move = (ev: PointerEvent) => {
			const w = ev.clientX - left;
			const { collapsed: folded, setCollapsed: fold } = latest.current;
			if (w < TAB_SIDEBAR.collapseBelow) {
				if (!folded) fold(true);
			} else {
				if (folded) fold(false);
				setWidth(Math.max(min, Math.min(max, w)));
			}
		};
		const up = () => {
			document.body.style.cursor = "";
			setDragging(false);
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerup", up);
			el.removeEventListener("pointercancel", up);
		};
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerup", up);
		el.addEventListener("pointercancel", up);
	};
	const toggleLabel = collapsed ? "Expand tabs" : "Collapse tabs";
	return (
		<nav
			ref={nav}
			aria-label={label}
			data-focus-region="tabs"
			data-collapsed={collapsed || undefined}
			style={{ width: collapsed ? rail : clamped }}
			className={cn("tab-sidebar relative flex shrink-0 flex-col border-r", !dragging && "transition-[width] duration-200 ease-out motion-reduce:transition-none")}
		>
			<div ref={list} role="tablist" aria-orientation="vertical" aria-label={label} onKeyDown={roving} className="no-scrollbar relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto p-2">
				{/* The selection, sliding to the chosen tab; it spans the column, so resizing never lags it. */}
				<span data-slot="tabs-thumb" data-axis="y" role="presentation" />
				{tabs.map((t, i) => {
					const active = t.id === value;
					const tab = (
						<button
							key={t.id}
							type="button"
							role="tab"
							aria-selected={active}
							aria-label={collapsed ? t.label : undefined}
							tabIndex={active ? 0 : -1}
							aria-keyshortcuts={t.keys ? ariaShortcut(t.keys) : undefined}
							title={!collapsed && t.keys ? `${t.label}  ${t.keys}` : undefined}
							onClick={(e) => {
								// Arrowing along the rail selects each tab with a click; keep its name showing.
								if (collapsed && e.detail === 0) e.preventDefault();
								onChange(t.id);
							}}
							className={cn(
								"relative flex h-9 w-full shrink-0 items-center gap-2 rounded-md px-2 text-left text-sm outline-none transition-colors duration-200 ease-out focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0",
								collapsed && "justify-center px-0",
								active ? "text-selected-foreground" : "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
							)}
						>
							{t.glyph ?? <Icon name={t.icon} />}
							{collapsed ? (
								hints && t.keys ? (
									<Kbd className="absolute -right-0.5 -bottom-0.5 h-4 min-w-4 px-0.5 text-[10px] shadow-sm">{t.keys.replace("⌘", "")}</Kbd>
								) : (
									t.indicator && <span className="absolute top-0.5 right-0.5 inline-flex">{t.indicator}</span>
								)
							) : (
								<>
									<span className="min-w-0 flex-1 truncate">{t.label}</span>
									{hints && t.keys ? <Kbd>{t.keys}</Kbd> : t.indicator && <span className="inline-flex shrink-0">{t.indicator}</span>}
								</>
							)}
						</button>
					);
					// On the rail, the name (and shortcut) shows beside the icon on hover and keyboard focus.
					const item = collapsed ? (
						<ShortcutTooltip key={t.id} label={t.label} keys={t.keys} side="right">
							{tab}
						</ShortcutTooltip>
					) : (
						tab
					);
					// A group's heading under a thin line; on the rail, the line alone. With the list's gap,
					// the spacing is the main sidebar's (`SidebarSectionDivider`).
					return startsGroup(tabs, i) ? (
						<Fragment key={t.id}>
							{i > 0 && <SidebarSeparator className={cn("mb-1.5", collapsed ? "mt-1.5" : "mt-2.5")} />}
							{!collapsed && <div role="presentation" className="flex h-8 shrink-0 items-center px-2 text-xs font-medium text-muted-foreground"><span className="truncate">{t.group}</span></div>}
							{item}
						</Fragment>
					) : (
						item
					);
				})}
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
				onResize={resize}
				onReset={toggle}
				title="Drag to resize · double-click to collapse"
				hint={`← → resize · ⇧ faster · ↵ ${collapsed ? "expand" : "collapse"}`}
				onPointerDown={onPointerDown}
				onDoubleClick={toggle}
				className="absolute inset-y-0 -right-1 z-20 w-2 cursor-col-resize after:absolute after:inset-y-0 after:left-1 after:w-px after:transition-colors after:duration-200 hover:after:bg-ring/60"
			/>
		</nav>
	);
}

/** Tabs in their groups, in order: the ungrouped first. */
function groups(tabs: SidebarTab[]) {
	const out: { group?: string; tabs: SidebarTab[] }[] = [];
	tabs.forEach((t, i) => (i === 0 || startsGroup(tabs, i) ? out.push({ group: t.group, tabs: [t] }) : out[out.length - 1].tabs.push(t)));
	return out;
}

/** On a phone: the tabs as a list of rows, in a card per group; choosing one opens it as a page. */
export function TabList({ label, tabs, onChange }: { label: string; tabs: SidebarTab[]; onChange: (id: string) => void }) {
	const list = useRef<HTMLDivElement>(null);
	const roving = useRovingFocus(list, { items: "button", orientation: "vertical" });
	return (
		<div ref={list} onKeyDown={roving} className="mx-auto max-w-4xl space-y-2 px-4 py-5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-left-4 motion-safe:duration-200">
			{groups(tabs).map(({ group, tabs: rows }) => (
				<Fragment key={group ?? ""}>
					{group && <h2 className="px-4 pt-4 text-[13px] font-medium text-muted-foreground">{group}</h2>}
					<div role="list" aria-label={group ?? label} className="overflow-hidden rounded-xl border bg-card">
						{rows.map((t) => (
							<div role="listitem" key={t.id} className="border-b last:border-b-0">
								<button type="button" onClick={() => onChange(t.id)} className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-[15px] outline-none select-none [-webkit-touch-callout:none] focus-visible:bg-accent active:bg-accent">
									<span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted [&_svg]:size-4">{t.glyph ?? <Icon name={t.icon} />}</span>
									<span className="min-w-0 flex-1 truncate">{t.label}</span>
									{t.indicator && <span className="inline-flex shrink-0">{t.indicator}</span>}
									<ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
								</button>
							</div>
						))}
					</div>
				</Fragment>
			))}
		</div>
	);
}

// The left-edge swipe on a phone goes back from a tab's page, usually to its list; from anywhere else it
// brings in the tools sheet (`MobileGestures` in App.tsx).
let edgeBackHandler: (() => void) | null = null;
/** While `back` is given, a swipe in from the left edge calls it instead of opening the tools sheet. */
export function useEdgeBack(back: (() => void) | null) {
	const latest = useRef(back);
	latest.current = back;
	const on = !!back;
	useEffect(() => {
		if (!on) return;
		const handler = () => latest.current?.();
		edgeBackHandler = handler;
		return () => {
			if (edgeBackHandler === handler) edgeBackHandler = null;
		};
	}, [on]);
}
/** What a left-edge swipe goes back to, if anything. */
export const edgeBack = () => edgeBackHandler;
