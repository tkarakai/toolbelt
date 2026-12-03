// A screen's tabs as a second sidebar (Settings, and plugins whose manifest says
// `"tabs": "sidebar"`; docs/plugins.md, "Tabs in a sidebar"). On a wide screen the tabs are a
// column beside the content; on a phone they are a list that opens each tab as a page with a back
// button, like iOS Settings (docs/remote-access.md, "Narrow screens").
import { useEffect, useRef, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Icon } from "@/lib/icon";
import { ariaShortcut } from "@/lib/keys";
import { useRovingFocus } from "@/lib/keyboard";
import { useHeldModifiers } from "@/lib/uistate";
import { Kbd } from "@/components/ui/kbd";

export type SidebarTab = { id: string; label: string; /** a lucide icon name */ icon: string; /** "⌘P" */ keys?: string; indicator?: ReactNode };

/**
 * The tabs as a column beside the content. Like the tools in the main sidebar, each tab's
 * shortcut shows only while ⌘ is held.
 */
export function TabSidebar({ label, tabs, value, onChange }: { label: string; tabs: SidebarTab[]; value: string; onChange: (id: string) => void }) {
	const list = useRef<HTMLDivElement>(null);
	const roving = useRovingFocus(list, { items: "[role=tab]", current: "[aria-selected=true]", orientation: "vertical", selectOnFocus: true });
	const hints = useHeldModifiers({ meta: true });
	return (
		<nav aria-label={label} data-focus-region="tabs" className="no-scrollbar w-52 shrink-0 overflow-y-auto border-r p-2">
			<div ref={list} role="tablist" aria-orientation="vertical" aria-label={label} onKeyDown={roving} className="flex flex-col gap-0.5">
				{tabs.map((t) => {
					const active = t.id === value;
					return (
						<button
							key={t.id}
							type="button"
							role="tab"
							aria-selected={active}
							tabIndex={active ? 0 : -1}
							aria-keyshortcuts={t.keys ? ariaShortcut(t.keys) : undefined}
							title={t.keys ? `${t.label}  ${t.keys}` : undefined}
							onClick={() => onChange(t.id)}
							className={cn(
								"flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none transition-colors duration-200 ease-out focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0",
								active ? "bg-selected text-selected-foreground" : "hover:bg-accent hover:text-accent-foreground",
							)}
						>
							<Icon name={t.icon} />
							<span className="min-w-0 flex-1 truncate">{t.label}</span>
							{hints && t.keys ? <Kbd>{t.keys}</Kbd> : t.indicator && <span className="inline-flex shrink-0">{t.indicator}</span>}
						</button>
					);
				})}
			</div>
		</nav>
	);
}

/** On a phone: the tabs as a list of rows; choosing one opens it as a page. */
export function TabList({ label, tabs, onChange }: { label: string; tabs: SidebarTab[]; onChange: (id: string) => void }) {
	const list = useRef<HTMLDivElement>(null);
	const roving = useRovingFocus(list, { items: "button", orientation: "vertical" });
	return (
		<div className="mx-auto max-w-4xl px-4 py-5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-left-4 motion-safe:duration-200">
			<div ref={list} role="list" aria-label={label} onKeyDown={roving} className="overflow-hidden rounded-xl border bg-card">
				{tabs.map((t) => (
					<div role="listitem" key={t.id} className="border-b last:border-b-0">
						<button type="button" onClick={() => onChange(t.id)} className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-[15px] outline-none select-none [-webkit-touch-callout:none] focus-visible:bg-accent active:bg-accent">
							<span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted [&_svg]:size-4"><Icon name={t.icon} /></span>
							<span className="min-w-0 flex-1 truncate">{t.label}</span>
							{t.indicator && <span className="inline-flex shrink-0">{t.indicator}</span>}
							<ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
						</button>
					</div>
				))}
			</div>
		</div>
	);
}

// The left-edge swipe on a phone goes back from a tab's page to its list; from anywhere else it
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
