// The menu bar popover: one sheet of the lines plugins have for the person (`ui.lines`,
// components/lines-sheet.tsx), most pressing first, over a row of tool icons that open each tool
// in the window.
//
// Keyboard: Tab and ⇧Tab go round the header's controls, the list (one stop), an open line's
// buttons and the tool row (one stop), wrapping at either end. Focus always shows in one place:
// a control's ring, or the selected line, which is highlighted only while the list has focus.
// In the list ↑/↓ (Home/End) move, → or Space opens a line, ← closes it, ↵ opens it and then
// presses its main button, ⌘↵ shows it in its tool. ↑/↓ from any other control come back to the
// list. In the tool row ←/→ move; a tool's letter (or 1–9) goes to that tool. ⌘G regroups, ⌘O opens
// the window, ⌘Z undoes the last line handled, Escape closes an open line, then the popover.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Box, Coffee, FlaskConical, Keyboard, ListTree, Power, Settings, SlidersHorizontal } from "lucide-react";
import { pillClass } from "@/renderer/colors";
import { defaultScreen, inToolsList } from "../shared/protocol";
import { POPOVER_DEFAULTS, pressing, type PopoverSettings, type SheetLine } from "../shared/lines";
import { POPOVER_MAX_HEIGHT, POPOVER_WIDTH } from "../shared/popover";
import { assignLetters } from "../shared/letters";
import type { PluginInfo } from "../shared/rpc";
import { Icon } from "@/lib/icon";
import { tileStyle } from "@/lib/plugin-icon";
import { resetInputModality } from "@/lib/input-modality";
import { FOCUSABLE, FocusRescue, TabbableControls, isShown, overlayOpen, useRovingFocus } from "./lib/keyboard";
import { resetLines } from "@/lib/lines";
import { lineTransport } from "@/lib/line-transport";
import { rpc, useDevelopment, usePlugins, usePopoverHiding, usePopoverShown, useSettings } from "@/lib/store";
import { isTyping } from "@/lib/uistate";
import { Dot } from "@/renderer/Render";
import { Count, LinesSheet, useSheet, type LinesSheetHandle } from "@/components/lines-sheet";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Switch } from "@/components/ui/switch";
import { KeyHint } from "@/components/key-hint";
import { ShortcutTooltip } from "@/components/shortcut-tooltip";
import { cn } from "@/lib/utils";
import { QuitDialog, askQuit } from "./QuitDialog";
import { PopoverUpdateRow, UpdateIndicator, useAnyUpdateAvailable, useUpdateState } from "./Updates";

const native = (window as { __electrobunWebviewId?: number }).__electrobunWebviewId !== undefined && location.hash === "#popover";
const panelStyle = "flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden rounded-xl border bg-popover/95 text-popover-foreground shadow-xl backdrop-blur-xl";
const GROUPS: { id: PopoverSettings["group"]; label: string }[] = [{ id: "urgency", label: "By urgency" }, { id: "tool", label: "By tool" }, { id: "none", label: "One list" }];
/** The ring every control in the popover shows under keyboard focus: the same as its buttons'. */
const FOCUS_RING = "outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring";
/** Tool icons the row holds before the rest fold into "+N". */
const DOCK_MAX = 10;

export default function Popover() {
	const all = usePlugins();
	// The row holds the window's tools: plugins with content screens.
	const tools = useMemo(() => all.filter((p) => inToolsList(p.manifest)), [all]);
	const development = useUpdateState()?.channel === "dev";
	const pluginDevelopment = useDevelopment();
	const [settings] = useSettings();
	const popover = settings?.popover ?? POPOVER_DEFAULTS;
	const updatesAvailable = useAnyUpdateAvailable();
	// ⌘G regroups for now; the popover opens grouped as Settings says.
	const [regrouped, setRegrouped] = useState<PopoverSettings["group"] | null>(null);
	const group = regrouped ?? popover.group;
	const sheet = useSheet(all, popover, group);
	const [shown, setShown] = useState({ n: 0, closing: false });
	const [overlay, setOverlay] = useState(false);
	const [quitRequested, setQuitRequested] = useState(false);
	// The confirmation opens once the window has room for it.
	const [quitRoom, setQuitRoom] = useState(false);
	const prepareQuit = useCallback((open: boolean) => { setQuitRequested(open); setQuitRoom(false); }, []);
	const [enterHint, setEnterHint] = useState<string | null>(null);
	const [height, setHeight] = useState(520);
	const box = useRef<HTMLDivElement>(null);
	const panel = useRef<HTMLElement>(null);
	const lines = useRef<LinesSheetHandle>(null);
	const toolbar = useRef<HTMLDivElement>(null);
	const onToolbarKey = useRovingFocus(toolbar, { items: "[data-tool]", orientation: "horizontal", loop: true });
	/** The keyboard's home: the list of lines, or the panel itself while there are none. */
	const focusList = useCallback(() => {
		const list = panel.current?.querySelector<HTMLElement>("[data-lines-list]");
		(list ?? panel.current)?.focus({ preventScroll: true });
	}, []);

	usePopoverShown(useCallback(() => {
		// Opened by the shortcut or a click elsewhere: no focus ring until a key is pressed here.
		resetInputModality();
		resetLines();
		setRegrouped(null);
		setShown((s) => ({ n: s.n + 1, closing: false }));
		window.focus();
		focusList();
	}, [focusList]));
	usePopoverHiding(useCallback(() => setShown((s) => ({ ...s, closing: true })), []));
	// Hidden WKWebViews can advance animation clocks before the compositor presents
	// their first frame. Hold the initial pose until two visible animation frames.
	useLayoutEffect(() => {
		const element = box.current;
		if (!element || shown.closing) return;
		const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
		const animation = element.animate([
			{ opacity: 0, transform: "scale(.95)" },
			{ opacity: 1, transform: "scale(1)" },
		], { duration: reduced ? 1 : 200, easing: "cubic-bezier(.16,1,.3,1)", fill: "both" });
		animation.pause();
		let second = 0;
		const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => animation.play()); });
		return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); animation.cancel(); };
	}, [shown.n, shown.closing]);
	useLayoutEffect(() => { focusList(); }, [shown.n, focusList]);
	// Lines that arrive after the popover opened take the keyboard from the bare panel.
	const hasLines = sheet.groups.length > 0;
	useEffect(() => { if (hasLines && document.activeElement === panel.current) focusList(); }, [hasLines, focusList]);

	// The native window is as tall as the panel's content (the sheet scrolls past the limit).
	useLayoutEffect(() => {
		const el = panel.current;
		if (!el) return;
		let live = true;
		let last = -1;
		const report = () => {
			const scroll = el.querySelector<HTMLElement>("[data-lines-scroll]");
			const wanted = Math.ceil(el.offsetHeight + (scroll ? scroll.scrollHeight - scroll.clientHeight : 0)) + 2;
			// A menu or the quit confirmation needs room over a short sheet.
			const next = Math.min(POPOVER_MAX_HEIGHT, Math.max(wanted, overlay || quitRequested ? 300 : 0));
			if (next === last) return;
			last = next;
			if (native) void rpc.request.popoverLayout({ height: next }).then((layout) => { if (live) { setHeight(layout.height); if (quitRequested) setQuitRoom(true); } });
			else { setHeight(Math.min(next, window.innerHeight)); if (quitRequested) setQuitRoom(true); }
		};
		report();
		const observer = new ResizeObserver(report);
		observer.observe(el);
		const scroll = el.querySelector<HTMLElement>("[data-lines-scroll]");
		if (scroll?.firstElementChild) observer.observe(scroll.firstElementChild);
		window.addEventListener("resize", report);
		return () => { live = false; observer.disconnect(); window.removeEventListener("resize", report); };
	}, [shown.n, overlay, quitRequested, sheet.groups.length === 0]);

	// The window can be taller than the panel (while it catches up): a click beside it closes the popover.
	useEffect(() => {
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target;
			if (target === box.current || target === document.documentElement || target === document.body || target === document.getElementById("root")) rpc.send.hidePopover({});
		};
		document.addEventListener("pointerdown", onPointerDown, true);
		return () => document.removeEventListener("pointerdown", onPointerDown, true);
	}, []);

	const openTool = useCallback((plugin: PluginInfo, line?: SheetLine) => rpc.send.showWindow({
		plugin: plugin.manifest.id,
		screen: line?.line.screen ?? defaultScreen(plugin.manifest),
		...(line ? { selection: { item: line.line.id } } : {}),
	}), []);
	const openApp = useCallback(() => rpc.send.showWindow({}), []);
	const regroup = useCallback(() => setRegrouped(GROUPS[(GROUPS.findIndex((g) => g.id === group) + 1) % GROUPS.length].id), [group]);
	const letters = useMemo(() => assignLetters(tools.map((p) => ({ id: p.manifest.id, name: p.manifest.name }))), [tools]);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (overlayOpen() || quitRequested) return;
			const consume = () => { event.preventDefault(); event.stopImmediatePropagation(); };
			const target = event.target as HTMLElement;
			const command = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
			if (command && event.key.toLowerCase() === "g") { consume(); regroup(); return; }
			if (command && event.key.toLowerCase() === "o") { consume(); openApp(); return; }
			if (isTyping(event)) return;
			const root = panel.current;
			// The list (or the bare panel) has the keyboard, or a control does.
			const inList = target === root || target === document.body || !!target.closest("[data-lines-list]") && !target.closest("button, a, [role=menuitem]");
			// Tab goes round the panel's controls, wrapping at either end instead of leaving the popover.
			if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey && root) {
				const stops = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => isShown(el) && el.tabIndex >= 0);
				if (!stops.length) return;
				const at = stops.indexOf(target);
				const next = at < 0 ? (event.shiftKey ? stops[stops.length - 1] : stops[0]) : event.shiftKey && at === 0 ? stops[stops.length - 1] : !event.shiftKey && at === stops.length - 1 ? stops[0] : undefined;
				if (next) { consume(); next.focus(); }
				return;
			}
			if (command && event.key.toLowerCase() === "z") { if (lines.current?.key(event)) consume(); return; }
			if (inList) {
				if (lines.current?.key(event)) { consume(); return; }
			} else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !event.metaKey && !event.ctrlKey && !event.altKey) {
				// From any other control, ↑/↓ bring the keyboard back to the list, where it was.
				consume();
				focusList();
				return;
			} else if (event.key === " " || event.key === "Enter" || event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") {
				// A control keeps its own keys: ↵ and Space press it, the tool row's ←/→ move along it.
				return;
			}
			if (event.key === "Escape") {
				consume();
				// An open line closes first, wherever focus is, and the list has the keyboard again.
				if (!inList && lines.current?.key(event)) { focusList(); return; }
				rpc.send.hidePopover({});
				return;
			}
			if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key.length === 1) {
				const byLetter = tools.find((p) => letters.get(p.manifest.id) === event.key.toLowerCase());
				const n = Number(event.key);
				const tool = byLetter ?? (n >= 1 && n <= 9 ? tools[n - 1] : undefined);
				const button = tool && root?.querySelector<HTMLElement>(`[data-tool="${CSS.escape(tool.manifest.id)}"]`);
				if (button) { consume(); button.focus(); }
				else if (tool) { consume(); openApp(); }
			}
		};
		// Capture, so the sheet owns its keys before any control inside it.
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [quitRequested, regroup, openApp, tools, letters, focusList]);

	const pips = useMemo(() => {
		const counts = new Map<string, { n: number; hot: boolean }>();
		for (const l of sheet.live) {
			const c = counts.get(l.plugin) ?? { n: 0, hot: false };
			counts.set(l.plugin, { n: c.n + 1, hot: c.hot || pressing(l.urgency) });
		}
		return counts;
	}, [sheet.live]);
	const docked = tools.length > DOCK_MAX ? tools.slice(0, DOCK_MAX - 1) : tools;
	const folded = tools.slice(docked.length);
	const foldedLines = folded.reduce((n, p) => n + (pips.get(p.manifest.id)?.n ?? 0), 0);
	const total = sheet.live.length;

	return (
		<div key={shown.n} ref={box} style={{ width: POPOVER_WIDTH, height, maxWidth: "100%" }}
			className={cn("relative", shown.closing ? "animate-out fade-out-0 zoom-out-95 fill-mode-forwards duration-150" : "")}>
			<section ref={panel} tabIndex={-1} aria-label="For you" data-keyboard-pane="menu" inert={quitRequested}
				style={{ maxHeight: height }}
				className={cn(panelStyle, "absolute inset-x-0 top-0 z-10 outline-none transition-opacity ease-out motion-reduce:transition-none", quitRequested ? "opacity-0 duration-150" : "duration-200")}>
				<div className="relative flex shrink-0 items-center gap-1.5 px-3 pt-2.5 pb-1.5">
					<span className="shrink-0 pl-1 text-sm font-semibold whitespace-nowrap">For you</span>
					{total > 0 && <Count n={total} hot={sheet.live.some((l) => pressing(l.urgency))} />}
					{development && <span className="rounded-full bg-muted px-1.5 py-px text-[11px] font-medium text-muted-foreground">Dev</span>}
					{pluginDevelopment?.active ? <span title={`Plugin development profile ${pluginDevelopment.profile}${pluginDevelopment.sandbox ? " (sandbox)" : ""}`} className={cn("inline-flex min-w-0 max-w-20 items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium", pillClass("emerald"))}><FlaskConical className="size-3 shrink-0" /><span className="truncate font-mono">{pluginDevelopment.profile}</span></span>
						: pluginDevelopment?.sandbox && <span title="Sandbox: plugins use fakes, not real software or services" aria-label="Sandbox" className={cn("inline-flex shrink-0 items-center rounded-full p-1", pillClass("warning"))}><Box className="size-3" /></span>}
					<span className="flex-1" />
					<PopoverUpdateRow onPanelChange={setOverlay} compact />
					<ShortcutTooltip label={GROUPS.find((g) => g.id === group)?.label ?? "Group"} detail="Group another way" keys="⌘G">
						<Button variant="ghost" size="icon-sm" className="shrink-0 text-muted-foreground" aria-label={`${GROUPS.find((g) => g.id === group)?.label}: group the lines another way`} aria-keyshortcuts="Meta+G" onClick={regroup}>
							<ListTree />
						</Button>
					</ShortcutTooltip>
					<ShortcutTooltip label="Open the ToolBelt window" keys="⌘O">
						<Button variant="secondary" size="sm" className="shrink-0 gap-1 px-2 text-xs" aria-keyshortcuts="Meta+O" onClick={openApp}>
							Open App
							<ArrowUpRight className="size-3" />
						</Button>
					</ShortcutTooltip>
					<DropdownMenu onOpenChange={setOverlay}>
						<DropdownMenuTrigger asChild>
							<Button variant="ghost" size="icon-sm" className="relative shrink-0 text-muted-foreground" aria-label={updatesAvailable ? "Settings and quit, updates available" : "Settings and quit"} title="Settings and quit">
								<SlidersHorizontal />
								{updatesAvailable && <UpdateIndicator className="absolute right-0.5 top-0.5" />}
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" className="min-w-52">
							<DropdownMenuItem onSelect={() => rpc.send.showWindow({ plugin: "toolbelt" })}>
								<Settings />
								Settings
								{updatesAvailable && <UpdateIndicator />}
								<DropdownMenuShortcut>⌘,</DropdownMenuShortcut>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => rpc.send.showWindow({ plugin: "toolbelt", screen: "popover" })}>
								<SlidersHorizontal />
								Popover settings
							</DropdownMenuItem>
							{settings && (
								<DropdownMenuItem onSelect={() => rpc.send.showWindow({ plugin: "toolbelt", screen: "keyboard-shortcut" })}>
									<Keyboard />
									Popover shortcut
									<DropdownMenuShortcut>{settings.shortcutLabel}</DropdownMenuShortcut>
								</DropdownMenuItem>
							)}
							<DropdownMenuSeparator />
							<DropdownMenuItem onSelect={() => askQuit()}>
								<Power />
								Quit ToolBelt
								<DropdownMenuShortcut>⌘Q</DropdownMenuShortcut>
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				</div>
				<div data-lines-scroll className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
					<LinesSheet plugins={all} sheet={sheet} group={group} perGroup={popover.perGroup} transport={lineTransport} onOpen={openTool}
						openFirst={popover.openFirst} epoch={shown.n} handle={lines} onEnterHint={setEnterHint} keyboard />
				</div>
				{popover.tools && tools.length > 0 && (
					// One Tab stop: ←/→ (Home/End) move along it, and it comes back to the tool last focused.
					<div ref={toolbar} role="toolbar" aria-label="Tools" aria-orientation="horizontal" onKeyDown={onToolbarKey} className="flex shrink-0 items-center gap-1.5 border-t px-3 py-1.5">
						{docked.map((p) => {
							const pip = pips.get(p.manifest.id);
							const color = settings?.pluginColors?.[p.manifest.id];
							const letter = letters.get(p.manifest.id);
							return (
								<ShortcutTooltip key={p.manifest.id} label={p.manifest.name} detail={p.state === "crashed" ? "Stopped working" : p.state === "stopped" ? "Stopped" : pip ? `${pip.n} for you` : undefined} keys={letter ? `${letter.toUpperCase()} ↵` : undefined} side="top">
									<button type="button" data-tool={p.manifest.id} aria-label={`Open ${p.manifest.name}`} onClick={() => openTool(p)} style={color ? tileStyle(color) : undefined}
										className={cn("relative flex size-7 shrink-0 items-center justify-center rounded-lg border transition-[color,background-color,filter] duration-200", color ? "hover:brightness-95 dark:hover:brightness-110" : "bg-background text-foreground hover:bg-accent", FOCUS_RING)}>
										<Icon name={p.manifest.icon} className="size-3.5" />
										{pip && <Count n={pip.n} hot={pip.hot} className="absolute -right-1.5 -top-1.5 h-3.5 min-w-3.5 px-0.5 text-[9px] ring-2 ring-popover" />}
										{p.state !== "running" && <Dot tone={p.state === "crashed" ? "danger" : "warning"} className="absolute -bottom-0.5 -right-0.5 ring-2 ring-popover" />}
									</button>
								</ShortcutTooltip>
							);
						})}
						{folded.length > 0 && (
							<ShortcutTooltip label={`${folded.length} more tools`} detail={foldedLines ? `${foldedLines} for you` : undefined} side="top">
								<button type="button" data-tool="" aria-label={`${folded.length} more tools: open the ToolBelt window`} onClick={openApp}
									className={cn("relative flex h-7 min-w-7 shrink-0 items-center justify-center rounded-lg border border-transparent bg-muted px-1.5 text-[11px] font-semibold tabular-nums text-muted-foreground hover:bg-accent", FOCUS_RING)}>
									+{folded.length}
									{foldedLines > 0 && <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-amber-500 ring-2 ring-popover" />}
								</button>
							</ShortcutTooltip>
						)}
					</div>
				)}
				<div className="flex min-h-8 shrink-0 items-center gap-3 border-t whitespace-nowrap px-3 py-1 text-[11px] text-muted-foreground">
					{enterHint !== null && <>
						<span className="inline-flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> Move</span>
						<span className="inline-flex min-w-0 items-center gap-1"><Kbd>↵</Kbd> <span className="truncate">{enterHint}</span></span>
					</>}
					{settings && (
						<label title="Keep this Mac from going to sleep while ToolBelt runs. The display can still turn off." className="ml-auto inline-flex shrink-0 items-center gap-1.5">
							<Coffee aria-hidden="true" className={cn("size-3 transition-colors duration-200", settings.keepAwake && "text-foreground")} />
							Keep awake
							<Switch size="sm" checked={settings.keepAwake} onCheckedChange={(on) => void rpc.request.setKeepAwake({ on })} aria-label="Keep this Mac awake" />
						</label>
					)}
					<button type="button" onClick={() => askQuit()} aria-label="Quit ToolBelt" aria-keyshortcuts="Meta+Q"
						className={cn("-mr-1.5 inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-transparent px-1.5 transition-colors duration-200 hover:bg-accent hover:text-accent-foreground", FOCUS_RING)}>
						Quit <KeyHint keys="⌘Q" />
					</button>
				</div>
			</section>
			{/* A control that goes away under the keyboard gives it back to the sheet. */}
			<FocusRescue fallback="[data-keyboard-pane=menu]" />
			<TabbableControls />
			{/* Quitting hides the sheet; the confirmation takes its place. */}
			<QuitDialog onRequestChange={prepareQuit} ready={quitRequested && quitRoom} inPlace={{
				container: box.current, style: { top: 0, left: 0, width: POPOVER_WIDTH },
				onOutside: () => rpc.send.hidePopover({}),
			}} />
		</div>
	);
}
