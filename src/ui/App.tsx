import { readSharedSelection, SharedSelectionProvider, writeSharedSelection } from "./lib/shared-selection";
import { createPageHistory, type Page } from "./lib/page-history";
import { findSelectionTarget, settingsReturnHash, type NavigationSelection } from "../shared/navigation";
import { SelectionHandoffContext, SelectionRequestContext } from "./lib/selection-handoff";
import { PaneActionsContext } from "./lib/pane-actions";
import { useFocusChrome } from "./renderer/section-focus";
import { PaneAskContext, type PaneAsk } from "./lib/pane-ask";
import { LinesSheet, useSheet } from "@/components/lines-sheet";
import { resetLines } from "@/lib/lines";
import { lineTransport } from "@/lib/line-transport";
import { POPOVER_DEFAULTS } from "../shared/lines";
import { WINDOW_BUTTONS } from "../shared/window-buttons";
import { PopoverSettingsTab } from "./PopoverSettings";
import { LanguageRegionSettings } from "./LanguageRegion";
import { usePluginDrag } from "./lib/use-plugin-drag";
import { PluginManager } from "./PluginManager";
import { DevelopmentSettings } from "./Development";
import { HISTORY_TABS, HistoryScreen, HistorySettings, type HistoryTab } from "./History";
// The main window: the app sidebar (resizable, collapses to an icon rail) and the selected
// plugin's pane with its tabs. Route: #/<plugin>/<screen>, or #/toolbelt for ToolBelt's own page.
//
// Keyboard: ⌘1…9 tools (hold ⌘ to see the numbers) · manifest-declared tab shortcuts · ⌃⇥ / ⌃⇧⇥ next and
// previous tab · F6 / ⇧F6 next and previous region (sidebar, header, content, drawer) · ⌘B sidebar ·
// ⌘W closes the window (app menu). The shared rules live in lib/keyboard.tsx.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { ArrowLeft, Box, ChevronLeft, ChevronRight, ExternalLink, Check, FlaskConical, History as HistoryIcon, ListChecks, Menu, PanelLeft, Puzzle, RotateCw, Settings, X } from "lucide-react";
import { contentScreens, defaultScreen, floatingOnly, inToolsList, PROTOCOL_VERSION, settingsScreens, type Manifest } from "../shared/protocol";
import { parsePluginSettingsSection, pluginSettingsSection, settingsRedirect, withSettings } from "./lib/plugin-settings";
import { FloatingLayer, FloatingProvider, FloatingSidebarItems } from "./Floating";
import { VoiceLink } from "./VoiceLink";
import { CallHere } from "./Call";
import { StandbyDialog, StandbySettings } from "./Standby";
import { StandbyHere } from "./StandbyHere";
import type { PluginInfo } from "../shared/rpc";
import { Icon } from "@/lib/icon";
import { PluginGlyph, PluginTile } from "@/lib/plugin-icon";
import { pillClass } from "@/renderer/colors";
import { cn } from "@/lib/utils";
import { askPanes, committed, reportInView, rpc, sendEvent, useCommand, useDevelopment, useNavigate, usePlugins, usePluginsKnown, useSettings, useStandby, useSurface } from "@/lib/store";
import { THEMES, tokens } from "./themes";
import { QuitDialog } from "./QuitDialog";
import { ShownNotice, ViewApprovalDialog } from "./AgentPrompts";
import { SurfaceContext, isTyping, useHeldModifiers, usePersisted } from "@/lib/uistate";
import { WindowZoom, ZoomKeys } from "@/lib/zoom";
import { FocusHint, FocusRegions, FocusRescue, TabbableControls, focusIsIdle, overlayOpen, ownsKey, useRovingFocus, useWindowKeys } from "@/lib/keyboard";
import { ResizeHandle } from "@/components/resize-handle";
import { UpdateIndicator, UpdatesCard, useAnyUpdateAvailable, usePluginUpdateAvailable, usePluginUpdateCount, useUpdateAvailable, useUpdateState } from "./Updates";
import { EmptyState, Dot } from "@/renderer/Render";
import { SafeRender as Render } from "@/renderer/SafeRender";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { KeyHint } from "@/components/key-hint";
import { ShortcutTooltip } from "@/components/shortcut-tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { HeaderTab } from "./components/header-tab";
import { MobileTabBar, SlideAway } from "./components/mobile-tab-bar";
import { KeyboardShortcuts } from "./KeyboardShortcuts";
import { TabList, TabSidebar, edgeBack, useEdgeBack, type SidebarTab } from "./components/tab-sidebar";
import { useHideOnScroll } from "@/lib/hide-on-scroll";
import { useEdgeSwipe } from "@/lib/touch";
import { useIsMobile } from "@/hooks/use-mobile";
import { RemoteAccessSettings } from "./RemoteAccess";
import { AgentsSettings } from "./Agents";
import { inApp, remoteClient, touchPrimary } from "@/lib/device";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SettingsGroup, SettingsRow } from "./components/settings-layout";
import {
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarSectionDivider,
	SidebarHeader,
	SidebarInset,
	SidebarMenu,
	SidebarMenuBadge,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarProvider,
	useSidebar,
} from "@/components/ui/sidebar";

const TOOLBELT = "toolbelt";
/** The History screen's route (#/_history): not a plugin id, which can't start with `_`. */
const HISTORY = "_history";
/** "For you" on a paired device (#/_foryou): every plugin's lines, as the Mac's popover shows them. */
const FOR_YOU = "_foryou";
/** ToolBelt's own pages: they go back to where you were. */
const HOST_PAGES = [TOOLBELT, HISTORY];
/** Where the traffic lights end, plus breathing room (window x, px): they sit at x 15…69
 *  (`WINDOW_BUTTONS`), centered in the title bar (`WindowButtons`). */
const TRAFFIC_LIGHTS_END = 80;
/** The real window buttons exist only in the app; the preview draws stand-ins on desktop. */
const windowButtons = !remoteClient && !touchPrimary;
/** Where the title bar's controls start (window x), sidebar open or collapsed. In px beside the window
 *  buttons, which don't scale with the app's zoom; without them, centered on the collapsed rail. */
const CONTROLS_START = windowButtons ? `${TRAFFIC_LIGHTS_END}px` : "0.625rem";
/** The active sidebar item uses the selection colors. */
const ACTIVE = "data-[active=true]:bg-selected data-[active=true]:text-selected-foreground data-[active=true]:hover:bg-selected data-[active=true]:hover:text-selected-foreground";

/** Double-clicking empty title-bar space zooms the window, like a native title bar. */
function zoomOnDoubleClick(e: React.MouseEvent) {
	if ((e.target as HTMLElement).closest("button, [role=tab], [role=tablist], input, a")) return;
	rpc.send.zoomWindow({});
}

/** App-menu commands for the sidebar (⌘B is a menu item, so the web view never sees it). */
function SidebarCommands() {
	const { toggleSidebar } = useSidebar();
	useCommand(useCallback((name: string) => name === "toggleSidebar" && toggleSidebar(), [toggleSidebar]));
	return null;
}

/**
 * Goes to a route. On touch screens it replaces the history entry instead of adding one: tabs in
 * phone apps don't stack up Back steps, and with no ToolBelt history to go back to, iOS's back
 * swipe from the left edge (Safari, and home-screen apps) leaves that edge to the tools sheet.
 * ToolBelt's own Back and Forward (lib/page-history.ts) don't depend on the browser's history.
 */
function setHash(hash: string) {
	if (!touchPrimary) return void (location.hash = hash);
	if (location.hash === hash) return;
	history.replaceState(history.state, "", hash);
	window.dispatchEvent(new HashChangeEvent("hashchange"));
}

function parseHash(): { plugin?: string; screen?: string } {
	const [, plugin, screen] = location.hash.replace(/^#/, "").split("/");
	return { plugin: plugin || undefined, screen: screen || undefined };
}

/**
 * Back and Forward through the screens this window showed (lib/page-history.ts): the header's
 * buttons, ⌘[ and ⌘], and the mouse's side buttons. `up` opens the list a phone's page belongs to,
 * in place of that page's step.
 */
type PageNav = { back?: string; forward?: string; go: (by: -1 | 1) => void; up: (hash: string) => void };
const PageNavContext = createContext<PageNav | null>(null);
/** A page with a plugin's selection: not Settings, History or For you. */
const pluginPage = (p: Page) => !HOST_PAGES.includes(p.plugin) && p.plugin !== FOR_YOU;
/** What is selected on a plugin's page as it's left, and whether its details sheet is open. */
function selectionLeft(plugin: string): NavigationSelection | null {
	const was = readSharedSelection(plugin);
	if (!was) return null;
	const { details: _, ...selection } = was;
	return document.querySelector('[data-state="open"] [data-detail-sheet]') ? { ...selection, details: true } : selection;
}

export default function App() {
	const all = usePlugins();
	// The sidebar lists plugins with content screens. Floating plugins without them live in their
	// window and their item at the sidebar's bottom; settings screens live in Settings.
	const plugins = useMemo(() => all.filter((p) => inToolsList(p.manifest)), [all]);
	const latestAll = useRef(all);
	latestAll.current = all;
	const pluginsKnown = usePluginsKnown();
	const [route, setRoute] = useState(parseHash);
	// Each tool's last tab, remembered across window closes and restarts.
	const [lastScreens, setLastScreens] = usePersisted<Record<string, string>>("toolbelt.screens", {});
	const lastScreen = useRef<Record<string, string>>(lastScreens);
	const [lastPlugin, setLastPlugin] = usePersisted<string | null>("toolbelt.plugin", null);
	// Where ToolBelt's own page goes back to (esc, its close button).
	const before = useRef<string>("");
    const [handoff, setHandoff] = useState<{ plugin: string; selection: NavigationSelection; token: number } | null>(null);

	useEffect(() => {
		const on = () => setRoute(parseHash());
		window.addEventListener("hashchange", on);
		return () => window.removeEventListener("hashchange", on);
	}, []);
	const go = useCallback((plugin: string, screen?: string) => {
        setHandoff(null);
		// A settings screen, or a plugin that has only those, opens in Settings.
		const target = HOST_PAGES.includes(plugin) ? undefined : latestAll.current.find((p) => p.manifest.id === plugin);
		const redirect = target && settingsRedirect(target.manifest, screen);
		if (redirect) [plugin, screen] = [TOOLBELT, redirect];
		if (HOST_PAGES.includes(plugin) && !HOST_PAGES.includes(parseHash().plugin ?? "")) before.current = location.hash;
		setHash(`#/${plugin}${screen ? `/${screen}` : ""}`);
	}, []);
	const back = useCallback(() => {
        setHash(settingsReturnHash(before.current, lastPlugin, plugins.map(p => p.manifest.id)));
    }, [plugins, lastPlugin]);
    const navigationToken = useRef(0);
	const pages = useMemo(() => createPageHistory(), []);
	useSyncExternalStore(pages.subscribe, pages.version);
	// The page shown, and what was selected on it before a jump changed that (see `show`).
	const here = useRef<Page | null>(null);
	const leaving = useRef<{ plugin: string; selection: NavigationSelection | null } | null>(null);
    const show = useCallback((plugin: string, screen?: string, selection?: NavigationSelection) => {
        // A floating plugin without screens opens its window instead (Floating.tsx).
        const target = all.find((p) => p.manifest.id === plugin);
        if (target && floatingOnly(target.manifest) && !settingsRedirect(target.manifest, screen)) return;
		// The page being left keeps what was selected there, before the jump selects something else.
		const from = here.current;
		if (from && pluginPage(from)) {
			const was = selectionLeft(from.plugin);
			// A jump to another item on the same screen changes no route: it's a step of its own.
			if (selection && from.plugin === plugin && (!screen || screen === from.screen)) pages.push({ ...from, selection }, was);
			else leaving.current = { plugin: from.plugin, selection: was };
		}
        if (selection) writeSharedSelection(plugin, selection);
        go(plugin, screen);
        if (plugin === TOOLBELT && screen === "updates") requestAnimationFrame(() => document.getElementById("updates")?.scrollIntoView({ block: "start" }));
        setHandoff(selection ? { plugin, selection, token: ++navigationToken.current } : null);
    }, [go, all, pages]);
    useNavigate(show);
	// A link straight to a settings screen (or a plugin with only those) goes to Settings, without a Back step.
	useEffect(() => {
		if (!route.plugin || HOST_PAGES.includes(route.plugin) || route.plugin === FOR_YOU) return;
		const target = all.find((p) => p.manifest.id === route.plugin);
		const redirect = target && settingsRedirect(target.manifest, route.screen);
		if (!redirect) return;
		history.replaceState(history.state, "", `#/${TOOLBELT}/${redirect}`);
		window.dispatchEvent(new HashChangeEvent("hashchange"));
	}, [route, all]);

	// Default route: the remembered plugin, else the first.
	// The sidebar offers it on paired devices only (the Mac has the popover); the route works anywhere.
	const forYou = route.plugin === FOR_YOU;
	const pluginId = route.plugin ?? (plugins.some(p => p.manifest.id === lastPlugin) ? lastPlugin ?? undefined : plugins[0]?.manifest.id);
	useEffect(() => {
		if (pluginId && !HOST_PAGES.includes(pluginId)) setLastPlugin(pluginId);
	}, [pluginId, setLastPlugin]);
	const current = plugins.find((p) => p.manifest.id === pluginId);
	// A screen the plugin doesn't (or no longer) declare as content falls back to its default one.
	const known = (id?: string) => (id && current && contentScreens(current.manifest).some((s) => s.id === id) ? id : undefined);
	const screen = current ? (known(route.screen) ?? known(lastScreen.current[current.manifest.id]) ?? defaultScreen(current.manifest)) : undefined;
	useEffect(() => {
		if (!current || !screen || lastScreen.current[current.manifest.id] === screen) return;
		lastScreen.current = { ...lastScreen.current, [current.manifest.id]: screen };
		setLastScreens(lastScreen.current);
	}, [current, screen, setLastScreens]);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
            if (e.defaultPrevented) return;
			const n = Number(e.key) || Number(e.code.replace("Digit", ""));
			const screens = current ? contentScreens(current.manifest) : [];
            // A text field keeps its editing keys (⌘A, ⌘C, ⌘V, ⌘X, ⌘Z): a tab's ⌘A never takes Select All.
            const tab = e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey && !ownsKey(e) ? screens.find(s => s.shortcut === e.key.toLowerCase()) : undefined;
            if (tab && current) { e.preventDefault(); go(current.manifest.id, tab.id); return; }
			if (e.metaKey && !e.altKey && !e.ctrlKey && n >= 1 && n <= 9) {
				const p = plugins[n - 1];
				if (p) (e.preventDefault(), go(p.manifest.id));
			} else if (e.metaKey && e.altKey && n >= 1 && n <= 9 && current) {
				const s = screens[n - 1];
				if (s) (e.preventDefault(), go(current.manifest.id, s.id));
			} else if (e.ctrlKey && e.key === "Tab" && current && screen && screens.length > 1) {
				e.preventDefault();
				const i = screens.findIndex((s) => s.id === screen);
				go(current.manifest.id, screens[(i + (e.shiftKey ? -1 : 1) + screens.length) % screens.length].id);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [current, screen, plugins, go]);

	// Plugins that declare `in-view` hear which plugin screen this window shows: none on History,
	// and on Settings whatever plugin settings page it shows (ToolbeltPage reports that itself).
	const shownPlugin = route.plugin && HOST_PAGES.includes(route.plugin) ? undefined : current?.manifest.id;
	const onSettings = route.plugin === TOOLBELT;
	useEffect(() => {
		if (pluginsKnown && !onSettings) reportInView(shownPlugin && screen ? { plugin: shownPlugin, screen } : null);
	}, [pluginsKnown, shownPlugin, screen, onSettings]);

	// On a phone, a tool with sidebar tabs shows their list until one is chosen: a page of its own.
	const isMobile = useIsMobile();
	const tabList = isMobile && !!current && current.manifest.tabs === "sidebar" && contentScreens(current.manifest).length > 1 && !known(route.screen);
	// Every page the window arrives at is a step in its history, however it got there.
	const page: Page | null = route.plugin && HOST_PAGES.includes(route.plugin) ? { plugin: route.plugin, ...(route.screen && { screen: route.screen }) } : forYou ? { plugin: FOR_YOU } : current && screen ? { plugin: current.manifest.id, ...(!tabList && { screen }) } : null;
	here.current = page;
	const wasMobile = useRef(isMobile);
	const goingUp = useRef(false);
	const up = useCallback((hash: string) => {
		if (location.hash === hash) return;
		setHandoff(null);
		goingUp.current = true;
		setHash(hash);
	}, []);
	useEffect(() => {
		if (!page) return;
		const left = leaving.current;
		leaving.current = null;
		// Going up to a page's list, or a turned phone showing a list as a tab (or back): the same step.
		const replaces = goingUp.current || (wasMobile.current !== isMobile && pages.current()?.plugin === page.plugin);
		goingUp.current = false;
		wasMobile.current = isMobile;
		if (replaces) return pages.replace(page);
		pages.arrive(page, (from) => (!pluginPage(from) ? undefined : left?.plugin === from.plugin ? left.selection : selectionLeft(from.plugin)));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [page?.plugin, page?.screen, isMobile, pages]);
	// A step whose plugin is gone, or no longer has screens of its own, is skipped.
	const usable = useCallback((p: Page) => !pluginPage(p) || latestAll.current.some((x) => x.manifest.id === p.plugin && inToolsList(x.manifest)), []);
	const move = useCallback((by: -1 | 1) => {
		const from = here.current;
		const to = pages.go(by, from && pluginPage(from) ? selectionLeft(from.plugin) : undefined, usable);
		if (!to) return;
		setHandoff(null);
		if (pluginPage(to) && to.selection !== undefined) {
			writeSharedSelection(to.plugin, to.selection);
			if (to.selection) setHandoff({ plugin: to.plugin, selection: to.selection, token: ++navigationToken.current });
		}
		if (HOST_PAGES.includes(to.plugin) && !HOST_PAGES.includes(parseHash().plugin ?? "")) before.current = location.hash;
		setHash(`#/${to.plugin}${to.screen ? `/${to.screen}` : ""}`);
	}, [pages, usable]);
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || !e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return;
			const by = e.key === "[" || e.code === "BracketLeft" ? -1 : e.key === "]" || e.code === "BracketRight" ? 1 : 0;
			// Text fields and editors keep ⌘[ and ⌘] (indent); a dialog or menu holds the page.
			if (!by || isTyping(e) || overlayOpen()) return;
			e.preventDefault();
			move(by);
		};
		// The mouse's side buttons: 3 is Back, 4 Forward. Taken on press, so a browser doesn't go too.
		const onMouse = (e: MouseEvent) => {
			if (e.button !== 3 && e.button !== 4) return;
			e.preventDefault();
			if (e.type === "mouseup" && !overlayOpen()) move(e.button === 3 ? -1 : 1);
		};
		window.addEventListener("keydown", onKey);
		window.addEventListener("mousedown", onMouse);
		window.addEventListener("mouseup", onMouse);
		return () => {
			window.removeEventListener("keydown", onKey);
			window.removeEventListener("mousedown", onMouse);
			window.removeEventListener("mouseup", onMouse);
		};
	}, [move]);
	const pageName = (p: Page) => {
		if (p.plugin === TOOLBELT) return "Settings";
		if (p.plugin === HISTORY) return "History";
		if (p.plugin === FOR_YOU) return "For you";
		const m = all.find((x) => x.manifest.id === p.plugin)?.manifest;
		if (!m) return p.plugin;
		const s = contentScreens(m).find((x) => x.id === p.screen);
		return s && contentScreens(m).length > 1 ? `${m.name} · ${s.title}` : m.name;
	};
	const backTo = pages.peek(-1, usable);
	const forwardTo = pages.peek(1, usable);
	const nav = useMemo<PageNav>(() => ({ back: backTo && pageName(backTo), forward: forwardTo && pageName(forwardTo), go: move, up }),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[backTo, forwardTo, move, up, all]);

	const [width, setWidth] = usePersisted("toolbelt.sidebarWidth", 240);
	const [open, setOpen] = usePersisted("toolbelt.sidebarOpen", true);

	// A page with a section focus (`ui.section-focus`) puts the sidebar away until the person leaves it.
	const focusChrome = useFocusChrome();
	return (
		<SidebarProvider open={open && !focusChrome} onOpenChange={setOpen} style={{ "--title-controls-start": CONTROLS_START, "--title-controls-size": "5.5rem", /* never narrower than its header's buttons, at any zoom */ "--sidebar-width": `max(${width}px, calc(var(--title-controls-start) + var(--title-controls-size) + 0.25rem))` } as CSSProperties}>
			<FloatingProvider plugins={all}>
			{windowButtons && <WindowButtons />}
			<MobileGestures />
			<FocusRegions />
			<FocusRescue />
			<TabbableControls />
			<FocusHint />
			<QuitDialog />
			<ViewApprovalDialog />
			<ZoomKeys />
			<WindowZoom />
			<PageNavContext.Provider value={nav}>
			<AppSidebar plugins={plugins} current={forYou ? FOR_YOU : route.plugin && HOST_PAGES.includes(route.plugin) ? route.plugin : pluginId} go={go} all={all} width={width} onResize={setWidth} />
			<SidebarInset className="min-w-0" onPointerDownCapture={() => setHandoff(null)} onKeyDownCapture={() => setHandoff(null)}>
				{route.plugin === TOOLBELT ? (
					<ToolbeltPage plugins={plugins} onClose={back} section={route.screen} />
				) : route.plugin === HISTORY ? (
					<HistoryPage onClose={back} section={route.screen} />
				) : forYou ? (
					<ForYouPage plugins={all} show={show} />
				) : current && screen ? (
					<PluginPane key={current.manifest.id} info={current} screen={screen} chosen={!!known(route.screen)} go={go} handoff={handoff?.plugin === current.manifest.id ? handoff : null} onHandoffApplied={() => setHandoff(null)} />
				) : plugins.length || !pluginsKnown ? null : (
					<div className="p-8"><h1 className="text-lg font-medium">Welcome to ToolBelt</h1><p className="my-3 text-muted-foreground">Install a plugin to get started.</p><Button onClick={()=>go(TOOLBELT)}>Manage plugins</Button></div>
				)}
			</SidebarInset>
			</PageNavContext.Provider>
			<FloatingLayer />
			<VoiceLink />
			<CallHere />
			<StandbyDialog />
			{remoteClient && <StandbyHere />}
			</FloatingProvider>
		</SidebarProvider>
	);
}

/** Narrow screens: a swipe in from the left edge brings in the tools sheet. */
function MobileGestures() {
	const { isMobile, openMobile, setOpenMobile } = useSidebar();
	const focusChrome = useFocusChrome();
	// A tab's page goes back first, as its ‹ does (`useEdgeBack`); the next swipe brings the sheet.
	useEdgeSwipe(() => {
		if (overlayOpen()) return;
		const back = edgeBack();
		if (back) back();
		else setOpenMobile(true);
	}, isMobile && !openMobile && !focusChrome);
	return null;
}

/** Keeps the macOS window buttons centered in the title bar, whose height follows the app's zoom
 *  (they don't scale with it): this box is as tall as the bar, and the app hears its height. In the
 *  browser preview it draws stand-ins, to judge the layout around them. */
function WindowButtons() {
	const { isMobile } = useSidebar();
	const bar = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const el = bar.current;
		if (!el || !inApp) return;
		const observer = new ResizeObserver(() => rpc.send.titleBarHeight({ height: el.getBoundingClientRect().height }));
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	return (
		<div ref={bar} aria-hidden className={cn("pointer-events-none fixed top-0 z-50 flex items-center", isMobile ? "h-13" : "h-12")} style={{ left: WINDOW_BUTTONS.left, gap: WINDOW_BUTTONS.gap }}>
			{!inApp && ["#ff5f57", "#febc2e", "#28c840"].map((c) => <span key={c} className="rounded-full" style={{ background: c, width: WINDOW_BUTTONS.size, height: WINDOW_BUTTONS.size }} />)}
		</div>
	);
}

// ── sidebar ──────────────────────────────────────────────────────────────
function AppSidebar({ plugins, all, current, go: navigate, width, onResize }: { plugins: PluginInfo[]; /** with floating plugins: all may have lines */ all: PluginInfo[]; current?: string; go: (p: string, s?: string) => void; width: number; onResize: (w: number) => void }) {
	const { state, setOpen, isMobile, setOpenMobile } = useSidebar();
	const focusChrome = useFocusChrome();
	// In the narrow screen's sheet, rows are finger-sized and Settings has its name.
	const row = isMobile ? "h-11 text-[15px] [&>svg]:size-5" : "h-9";
	// On narrow screens the sidebar is a sheet over the page: choosing closes it.
	const go = (plugin: string, screen?: string) => {
		navigate(plugin, screen);
		if (isMobile) setOpenMobile(false);
	};
	// The tools are one Tab stop: ↑/↓ (Home/End) move between them, ↵ opens one.
	const tools = useRef<HTMLUListElement>(null);
	const roving = useRovingFocus(tools, { items: "[data-sidebar=menu-button]", current: "[data-active=true]" });
	const hints = useHeldModifiers({ meta: true });
	const update = useAnyUpdateAvailable();
	const drag = usePluginDrag(plugins.map(p => p.manifest.id));
	const development = useDevelopment();
	// A plugin that lives only in Settings has no row to show its trouble: the cog shows it.
	const troubled = all.filter((p) => p.state === "crashed" && !inToolsList(p.manifest) && !p.manifest.floating && settingsScreens(p.manifest).length > 0);
	const trouble = troubled.length ? `${troubled.map((p) => p.manifest.name).join(", ")} stopped working` : undefined;
	return (
		<Sidebar collapsible={focusChrome ? "offcanvas" : "icon"} inert={focusChrome || undefined} className="group-data-[side=left]:border-r-0" data-focus-region="sidebar" role="navigation" aria-label="Tools">
			<SidebarCommands />
			{/* Room for the traffic lights; the strip drags the window. Collapsed, it joins the pane
			    header's plate, and its buttons reach over it: they are the same elements open or
			    collapsed, so the sidebar button never moves. */}
			{isMobile ? (
				<SidebarHeader className="h-14 shrink-0 flex-row items-center gap-2.5 border-b px-4 pt-[env(safe-area-inset-top)]">
					<img src="./pwa/icon-180.png" alt="" className="size-7 rounded-[7px]" />
					<span className="text-[15px] font-semibold">ToolBelt</span>
					<ProfileChip className="ml-auto" onClick={() => go(TOOLBELT, "plugin-development")} />
				</SidebarHeader>
			) : (
				<SidebarHeader onDoubleClick={zoomOnDoubleClick} className={cn("electrobun-webkit-app-region-drag relative h-12 shrink-0 p-0", state === "collapsed" && "pane-plate border-r-0!")}>
					<div className="title-controls absolute inset-y-0 flex items-center" data-collapsed={state === "collapsed" || undefined}>
						<CollapseButton />
						<div className="title-app-icon">
							<img src="./pwa/icon-180.png" alt="" draggable={false} className="ml-2 size-5 max-w-none rounded-[5px]" />
						</div>
						<div className="title-app-name" aria-hidden={state === "collapsed" || undefined}>
							<span className="block pl-1.5 text-sm font-semibold whitespace-nowrap">ToolBelt</span>
						</div>
						<PageNavButtons className="ml-auto" />
					</div>
				</SidebarHeader>
			)}
			<SidebarContent>
				{/* A paired device has no popover: its lines are a page of their own, first in the list. */}
				{remoteClient && (
					<SidebarGroup>
						<SidebarGroupContent>
							<SidebarMenu>
								<SidebarMenuItem>
									<SidebarMenuButton isActive={current === FOR_YOU} tooltip="For you" onClick={() => go(FOR_YOU)} className={cn(row, ACTIVE)}>
										<ListChecks />
										<span className="truncate">For you</span>
									</SidebarMenuButton>
									<ForYouCount plugins={all} className={cn("group-has-[[data-active=true]]/menu-item:text-selected-foreground", isMobile && "top-1/2! -translate-y-1/2 text-[13px]")} />
								</SidebarMenuItem>
							</SidebarMenu>
						</SidebarGroupContent>
					</SidebarGroup>
				)}
				<SidebarGroup className={cn(remoteClient && "pt-0")}>
					{remoteClient && <SidebarSectionDivider />}
					<SidebarGroupLabel>Tools</SidebarGroupLabel>
					<SidebarGroupContent>
						<SidebarMenu {...drag} ref={(el) => { tools.current = el; drag.ref(el); }} onKeyDown={roving}>
							{plugins.map((p, i) => (
								<SidebarMenuItem key={p.manifest.id} data-plugin-sort={p.manifest.id}style={{ touchAction: "pan-y", userSelect: "none" }}>
									<SidebarMenuButton isActive={current === p.manifest.id} tooltip={`${p.manifest.name}  ⌘${i + 1}`} onClick={() => go(p.manifest.id)} className={cn(row, ACTIVE)}>
										<PluginGlyph plugin={p.manifest.id} icon={p.manifest.icon} />
										<span className="truncate">{p.manifest.name}</span>
										{p.state !== "running" && <Dot tone={p.state === "crashed" ? "danger" : "warning"} className="ml-auto group-data-[collapsible=icon]:hidden" />}
									</SidebarMenuButton>
									{hints && i < 9 ? (
										<>
											<SidebarMenuBadge className="group-has-[[data-active=true]]/menu-item:text-selected-foreground">
												<Kbd>⌘{i + 1}</Kbd>
											</SidebarMenuBadge>
											<Kbd className="pointer-events-none absolute -top-1 -right-1 hidden h-4 min-w-4 px-1 text-[10px] group-data-[collapsible=icon]:inline-flex">{i + 1}</Kbd>
										</>
									) : (
										p.badge !== null && p.badge !== undefined && <SidebarMenuBadge className={cn("tabular-nums group-has-[[data-active=true]]/menu-item:text-selected-foreground", isMobile && "top-1/2! -translate-y-1/2 text-[13px]")}>{p.badge}</SidebarMenuBadge>
									)}
								</SidebarMenuItem>
							))}
						</SidebarMenu>
					</SidebarGroupContent>
				</SidebarGroup>
				<FloatingSidebarItems row={row} active={isMobile ? "" : "bg-sidebar-accent"} hints={hints} />
			</SidebarContent>
			<SidebarFooter className={cn(isMobile && "pb-[max(env(safe-area-inset-bottom),0.5rem)]")}>
				<SidebarMenu>
					{/* The narrow screen's sheet shows the profile in its header instead. */}
					{isMobile ? null : development?.active ? <SidebarMenuItem>
						<SidebarMenuButton tooltip={`Plugin development: ${development.profile}${development.sandbox ? " (sandbox)" : ""}`} onClick={() => go(TOOLBELT, "plugin-development")} className={cn(row, pillClass("emerald"), "hover:bg-emerald-500/25")}>
							<FlaskConical />
							<span className="truncate">Development · <span className="font-mono">{development.profile}</span>{development.sandbox && " · sandbox"}</span>
						</SidebarMenuButton>
					</SidebarMenuItem> : development?.sandbox && <SidebarMenuItem>
						<SidebarMenuButton tooltip="Sandbox: plugins use fakes, not real software or services" onClick={() => go(TOOLBELT, "plugin-development")} className={cn(row, pillClass("warning"), "hover:bg-amber-500/25")}>
							<Box />
							<span className="truncate">Sandbox</span>
						</SidebarMenuButton>
					</SidebarMenuItem>}
					<SidebarMenuItem>
						<SidebarMenuButton isActive={current === HISTORY} tooltip="History: changes and restoring data" onClick={() => go(HISTORY)} className={cn(row, ACTIVE)}>
							<HistoryIcon />
							<span className="truncate">History</span>
						</SidebarMenuButton>
					</SidebarMenuItem>
					<SidebarMenuItem>
						{/* ToolBelt's settings: the cog, its name and its shortcut. */}
						<ShortcutTooltip label={current === TOOLBELT ? "Settings" : "Open settings"} detail={[trouble, update && "Updates available"].filter(Boolean).join(" · ") || undefined} keys="⌘," side={state === "collapsed" ? "right" : "top"} align={state === "collapsed" ? "center" : "start"}>
							<SidebarMenuButton isActive={current === TOOLBELT} aria-label={["ToolBelt settings", trouble, update && "updates available"].filter(Boolean).join(", ")} aria-keyshortcuts="Meta+,"onClick={() => go(TOOLBELT)} className={cn("relative w-full", row, ACTIVE)}>
								{/* The menu button truncates its last span; keep the badge from being clipped. */}
								<span className={cn("relative inline-flex shrink-0 overflow-visible!", isMobile ? "size-5" : "size-4")}><Settings className={isMobile ? "size-5" : "size-4"}/>{trouble ? <Dot tone="danger" className={cn("absolute -right-1 -top-1", hints && "group-data-[collapsible=icon]:hidden")} /> : update && <UpdateIndicator className={cn("absolute -right-1 -top-1", hints && "group-data-[collapsible=icon]:hidden")} />}</span>
								<span className="truncate">Settings</span>
							</SidebarMenuButton>
						</ShortcutTooltip>
						{hints && <>
							<SidebarMenuBadge className="group-has-[[data-active=true]]/menu-item:text-selected-foreground"><Kbd>⌘,</Kbd></SidebarMenuBadge>
							<Kbd className="pointer-events-none absolute -top-1 -right-1 hidden h-4 min-w-4 px-1 text-[10px] group-data-[collapsible=icon]:inline-flex">,</Kbd>
						</>}
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarFooter>
			<SidebarResize width={width} onResize={onResize} onCollapse={() => setOpen(false)} onExpand={() => setOpen(true)} collapsed={state === "collapsed"} />
		</Sidebar>
	);
}

/** The development profile or sandbox this ToolBelt runs in, as a chip in the header of the narrow
 *  screen's tools sheet (the sidebar has a row for it in its footer): plugins there use fakes or a
 *  profile of their own, so it stays in sight. Opens Plugin development. */
function ProfileChip({ className, onClick }: { className?: string; onClick: () => void }) {
	const development = useDevelopment();
	if (!development?.active && !development?.sandbox) return null;
	const label = development.active
		? `Plugin development: ${development.profile}${development.sandbox ? " (sandbox)" : ""}`
		: "Sandbox: plugins use fakes, not real software or services";
	// No tooltip: the open sheet focuses the chip first, so it would pop up every time.
	return (
			<button
				type="button"
				onClick={onClick}
				aria-label={label}
				className={cn("electrobun-webkit-app-region-no-drag inline-flex min-w-0 items-center gap-1 truncate rounded-full px-2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", development.active ? cn(pillClass("emerald"), "hover:bg-emerald-500/25") : cn(pillClass("warning"), "hover:bg-amber-500/25"), "h-7 text-[13px]", className)}
			>
				{development.active ? <FlaskConical className="size-3 shrink-0" /> : <Box className="size-3 shrink-0" />}
				<span className="truncate">{development.active ? <span className="font-mono">{development.profile}</span> : "Sandbox"}{development.active && development.sandbox && " · sandbox"}</span>
			</button>
	);
}

function CollapseButton() {
	const { toggleSidebar, state, isMobile } = useSidebar();
	const label = isMobile ? "Show tools" : state === "expanded" ? "Collapse sidebar" : "Expand sidebar";
	return (
		<ShortcutTooltip label={label} keys="⌘B" align="start">
			<Button variant="ghost" size={isMobile ? "icon" : "icon-sm"} className="electrobun-webkit-app-region-no-drag text-muted-foreground" onClick={toggleSidebar} aria-label={label} aria-keyshortcuts="Meta+B">
			{isMobile ? <Menu /> : <PanelLeft />}
			</Button>
		</ShortcutTooltip>
	);
}

/** Drag the sidebar's edge to resize it; drag it far enough left and it collapses to icons. With
 *  the keyboard: focus the edge, ←/→ resize, ↵ collapses or expands. */
function SidebarResize({ width, onResize, onCollapse, onExpand, collapsed }: { width: number; onResize: (w: number) => void; onCollapse: () => void; onExpand: () => void; collapsed: boolean }) {
	const onPointerDown = (e: React.PointerEvent) => {
		e.preventDefault();
		const el = e.currentTarget as HTMLElement;
		el.setPointerCapture(e.pointerId);
		document.body.style.cursor = "col-resize";
		const move = (ev: PointerEvent) => {
			const x = ev.clientX;
			if (x < 120) onCollapse();
			else {
				if (collapsed) onExpand();
				onResize(Math.max(200, Math.min(400, x)));
			}
		};
		const up = () => {
			document.body.style.cursor = "";
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerup", up);
		};
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerup", up);
	};
	return (
		<ResizeHandle
			label="Resize sidebar"
			value={collapsed ? 200 : width}
			min={200}
			max={400}
			onResize={(w) => (collapsed && onExpand(), onResize(w))}
			onReset={() => (collapsed ? onExpand() : onCollapse())}
			title="Drag to resize · double-click to collapse"
			hint={`← → resize · ⇧ faster · ↵ ${collapsed ? "expand" : "collapse"}`}
			onPointerDown={onPointerDown}
			onDoubleClick={() => (collapsed ? onExpand() : onCollapse())}
			className={cn("absolute inset-y-0 -right-1 z-20 w-2 cursor-col-resize after:absolute after:inset-y-0 after:left-1 after:w-px after:bg-border after:transition-colors hover:after:bg-ring/60", collapsed && "top-12")}
		/>
	);
}

// ── plugin pane ──────────────────────────────────────────────────────────
/** The bars that slide away on a phone: their combined natural height, also while hidden (a
 *  hidden top bar is clipped from its top, so its row's own scrollHeight reads 0). */
const barsHeight = (root: HTMLElement | null) => [...(root?.querySelectorAll<HTMLElement>("[data-hide-on-scroll] > div > *") ?? [])].reduce((sum, el) => sum + el.offsetHeight, 0);

/** On a phone, the header slides away with scrolling; elsewhere it's just the header. */
function MobileBar({ mobile, edge, hidden, onFocus, children }: { mobile: boolean; edge: "top" | "bottom"; hidden: boolean; onFocus: () => void; children: ReactNode }) {
	return mobile ? <SlideAway edge={edge} hidden={hidden} onFocus={onFocus}>{children}</SlideAway> : <>{children}</>;
}
/** The pane's top bar. The whole bar drags the window, except its controls. */
function PaneHeader({ manifest, plugin, back, children }: { manifest: Pick<Manifest, "name" | "icon">; /** whose screen it is: its tile takes the plugin's color */ plugin?: string; /** a tab's page on a phone: its ‹ (`usePagedBack`) */ back?: PagedBack | null; children?: ReactNode }) {
	const { state, isMobile } = useSidebar();
	// Narrow screens show the sidebar as a sheet, opened from here; without window buttons
	// (remote and touch devices) nothing needs their room.
	// Elsewhere the sidebar's header holds the controls, and reaches over this one when collapsed.
	// A section focus hides the sidebar whole, and the button that would bring it back.
	const focusChrome = useFocusChrome();
	const left = isMobile ? (windowButtons ? TRAFFIC_LIGHTS_END : focusChrome ? 16 : 8) : focusChrome ? (windowButtons ? TRAFFIC_LIGHTS_END : 24) : undefined;
	return (
		<header data-focus-region="header" onDoubleClick={zoomOnDoubleClick} className={cn("electrobun-webkit-app-region-drag flex min-w-0 shrink-0 items-center overflow-hidden", isMobile ? "box-content h-13 gap-2 border-b pt-[env(safe-area-inset-top)] pr-[max(env(safe-area-inset-right),0.5rem)]" : "pane-header h-12 gap-1 pr-6")} style={isMobile ? { paddingLeft: windowButtons ? left : `max(env(safe-area-inset-left), ${left}px)` } : undefined}>
			{/* On the desktop the name sits on its own plate at the header's start, apart from the screen tabs. */}
			<div className={isMobile ? "contents" : cn("pane-plate flex max-w-[45%] min-w-0 shrink-0 items-center gap-3 self-stretch pr-4", left === undefined && (state === "collapsed" ? "pane-plate-beside-controls" : "pl-6"))} style={isMobile || left === undefined ? undefined : { paddingLeft: left }}>
			{isMobile && !back && !focusChrome && <CollapseButton />}
			{isMobile ? <NarrowPageNav back={back} className={back ? "-mr-1" : focusChrome ? undefined : "-ml-2"} /> : focusChrome && <PageNavButtons className="-ml-1" />}
			{/* On a narrow screen the tabs move to the bottom bar: the name may take the room. */}
			<div className={cn("flex min-w-0 items-center gap-2.5", isMobile ? "max-w-[60%] shrink" : "shrink")}>
				<PluginTile plugin={plugin} icon={manifest.icon} plain="border-transparent bg-primary text-primary-foreground" className="size-7 rounded-lg" iconClassName="size-4" />
				<h1 className="truncate text-sm font-semibold">{manifest.name}</h1>
			</div>
			</div>
			{children}
		</header>
	);
}

/** Back and Forward beside the sidebar button: each says where it goes, and is off with nowhere to go. */
function PageNavButtons({ className }: { className?: string }) {
	const nav = useContext(PageNavContext);
	if (!nav) return null;
	const button = (by: -1 | 1, to: string | undefined) => {
		const label = to ? `${by < 0 ? "Back" : "Forward"} to ${to}` : by < 0 ? "Back" : "Forward";
		const keys = by < 0 ? "⌘[" : "⌘]";
		const b = (
			<Button variant="ghost" size="icon-sm" className="text-muted-foreground" disabled={!to} onClick={() => nav.go(by)} aria-label={label} aria-keyshortcuts={by < 0 ? "Meta+[" : "Meta+]"}>
				{by < 0 ? <ChevronLeft /> : <ChevronRight />}
			</Button>
		);
		return to ? <ShortcutTooltip label={label} keys={keys} align="start">{b}</ShortcutTooltip> : b;
	};
	return (
		<div role="group" aria-label="Page history" className={cn("electrobun-webkit-app-region-no-drag flex shrink-0 items-center", className)}>
			{button(-1, nav.back)}
			{button(1, nav.forward)}
		</div>
	);
}

type PagedBack = { label: string; onBack: () => void };
/** Where ‹ (and the edge swipe) goes from a tab's page on a phone: where the person came from,
 *  usually the tab list; the list too when the page is the first one (a notification's link). */
function usePagedBack(paged: boolean, label: string, listHash: string): PagedBack | null {
	const nav = useContext(PageNavContext);
	const back = !paged || !nav ? null : nav.back ? { label: nav.back, onBack: () => nav.go(-1) } : { label, onBack: () => nav.up(listHash) };
	useEdgeBack(back && back.onBack);
	return back;
}

/**
 * Back and Forward in a narrow window's header, which has no room to spare: nothing until there is
 * somewhere to go, and › only after going back. ‹ keeps its place beside ›, off when nothing is
 * earlier, so a second tap on Back never lands on Forward.
 */
function NarrowPageNav({ back, className }: { back?: PagedBack | null; className?: string }) {
	const nav = useContext(PageNavContext);
	if (!nav) return null;
	const button = (dir: "Back" | "Forward", shown: boolean, to: string | undefined, onClick: () => void) => (
		<span inert={!shown} className={cn("flex overflow-hidden transition-[width,opacity] duration-200 ease-out motion-reduce:transition-none", shown ? "w-9" : "w-0 opacity-0")}>
			<Button variant="ghost" size="icon-lg" className="text-muted-foreground" disabled={!to} onClick={onClick} aria-label={to ? `${dir} to ${to}` : dir}>
				{dir === "Back" ? <ChevronLeft /> : <ChevronRight />}
			</Button>
		</span>
	);
	return (
		<div role="group" aria-label="Page history" className={cn("electrobun-webkit-app-region-no-drag flex shrink-0 items-center", className)}>
			{button("Back", !!(back || nav.back || nav.forward), back?.label ?? nav.back, back?.onBack ?? (() => nav.go(-1)))}
			{button("Forward", !!nav.forward, nav.forward, () => nav.go(1))}
		</div>
	);
}

/** A screen's ⌘ shortcut: its own letter, else ⌥⌘ and its place. */
const screenKeys = (s: Manifest["screens"][number], i: number) => (s.shortcut ? `⌘${s.shortcut.toUpperCase()}` : `⌥⌘${i + 1}`);

function PluginPane({ info, screen, chosen, go, handoff, onHandoffApplied }: { info: PluginInfo; screen: string; /** the route names the screen (else a phone shows the tab list) */ chosen: boolean; go: (p: string, s?: string) => void; handoff: { selection: NavigationSelection; token: number } | null; onHandoffApplied: () => void }) {
	const m = info.manifest;
	const { isMobile } = useSidebar();
	// A focused screen (section focus) shows no tabs; ⌘ shortcuts still switch screens.
	const focusChrome = useFocusChrome();
	// `"tabs": "sidebar"`: a column of tabs beside the content; on a phone, a list of them that
	// opens each as a page (components/tab-sidebar.tsx).
	// Only content screens are tabs; one alone shows no tabs. Settings screens open in Settings (the cog).
	const screens = contentScreens(m);
	const hasSettings = settingsScreens(m).length > 0;
	const sidebarTabs = m.tabs === "sidebar" && screens.length > 1;
	const listing = isMobile && sidebarTabs && !chosen;
	const paged = isMobile && sidebarTabs && chosen;
	const tabs: SidebarTab[] = screens.map((s, i) => ({ id: s.id, label: s.title, icon: s.icon ?? "circle", keys: screenKeys(s, i) }));
	const page = screens.find((s) => s.id === screen);
	const pagedBack = usePagedBack(!!paged, m.name, `#/${m.id}`);
	// On a phone, the header and tab bar slide away while the content scrolls down.
	const root = useRef<HTMLDivElement>(null);
	const { hidden: barsHidden, show: showBars } = useHideOnScroll(root, isMobile, `${m.id}/${listing ? "" : screen}`, () => barsHeight(root.current));
    const development = useUpdateState()?.channel === "dev";
    const [actions, setActions] = useState<HTMLElement | null>(null);
	// A new screen takes the keyboard when nothing else has it, so arrows scroll it at once (its
	// table, if any, takes it from there).
	const pane = useRef<HTMLDivElement>(null);
	useEffect(() => { if (focusIsIdle(pane.current)) pane.current?.focus({ preventScroll: true }); }, [m.id, screen]);
	return (
		<div ref={root} className={cn("flex h-dvh min-h-0 flex-col animate-in fade-in-0 duration-200", isMobile && "overflow-hidden")}>
			<MobileBar edge="top" mobile={isMobile} hidden={barsHidden} onFocus={showBars}>
			<PaneHeader manifest={paged && page ? { name: page.title, icon: page.icon ?? m.icon } : m} plugin={m.id} back={pagedBack}>
                {development && <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300">DEV</Badge>}
				{screens.length > 1 && !isMobile && !sidebarTabs && !focusChrome && (
					<Tabs value={screen} onValueChange={(s) => go(m.id, s)} className="electrobun-webkit-app-region-no-drag min-w-0 shrink self-stretch overflow-hidden">
						<TabsList variant="folder">
							{screens.map((s, i) => (
								<HeaderTab key={s.id} value={s.id} label={s.title} icon={s.icon && <Icon name={s.icon}/>} shortcut={screenKeys(s, i)} title={`${s.title}  ${screenKeys(s, i)}`}/>
							))}
						</TabsList>
					</Tabs>
				)}
                <div data-window-drag-handle aria-hidden="true" className="electrobun-webkit-app-region-drag min-w-8 flex-1 self-stretch" />
				{info.state !== "running" && (
					<Badge variant={info.state === "crashed" ? "destructive" : "secondary"} className="electrobun-webkit-app-region-no-drag ml-auto">
						{info.state}
					</Badge>
				)}
				<div ref={setActions} className={cn("electrobun-webkit-app-region-no-drag flex shrink-0 items-center gap-1 empty:hidden", !(hasSettings && !focusChrome) && "-mr-2")} />
				{hasSettings && !focusChrome && (
					<ShortcutTooltip label={`${m.name} settings`} align="end">
						<Button variant="ghost" size={isMobile ? "icon" : "icon-sm"} className={cn("electrobun-webkit-app-region-no-drag shrink-0 text-muted-foreground", !isMobile && "-mr-2")} onClick={() => go(TOOLBELT, pluginSettingsSection(m.id))} aria-label={`${m.name} settings`}>
							<Settings />
						</Button>
					</ShortcutTooltip>
				)}
			</PaneHeader>
			</MobileBar>
			<div className="flex min-h-0 flex-1">
			{sidebarTabs && !isMobile && !focusChrome && <TabSidebar label={`${m.name} tabs`} tabs={tabs} value={screen} onChange={(s) => go(m.id, s)} />}
			<div ref={pane} data-plugin-pane data-focus-region="content" tabIndex={0} role="region" aria-label={`${m.name} content`} className={cn("min-h-0 min-w-0 flex-1 focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-ring", listing && "settings-scroll", paged && "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-4 motion-safe:duration-200")}>{listing ? <TabList label={`${m.name} tabs`} tabs={tabs} onChange={(s) => go(m.id, s)} /> : info.state === "crashed" ? <Crashed info={info} go={go} /> : <PaneActionsContext.Provider value={actions}><Screen key={screen} plugin={m.id} surface={`screen:${screen}`} handoff={handoff} onHandoffApplied={onHandoffApplied} /></PaneActionsContext.Provider>}</div>
			</div>
			{isMobile && screens.length > 1 && !sidebarTabs && !focusChrome && <SlideAway edge="bottom" hidden={barsHidden} onFocus={showBars}><MobileTabBar hidden={barsHidden} label={`${m.name} tabs`} value={screen} onChange={(s) => go(m.id, s)} tabs={screens.map((s) => ({ id: s.id, label: s.title, icon: <Icon name={s.icon ?? "circle"} /> }))} /></SlideAway>}
		</div>
	);
}

function Screen({ plugin, surface, handoff, onHandoffApplied }: { plugin: string; surface: string; handoff: { selection: NavigationSelection; token: number } | null; onHandoffApplied: () => void }) {
	const tree = useSurface(plugin, surface);
	const emit = useCallback((name: string, payload?: unknown) => sendEvent(plugin, surface, name, payload), [plugin, surface]);
	const askPane = useCallback<PaneAsk>((asker, rows) => askPanes(plugin, surface, asker, rows), [plugin, surface]);
	useLayoutEffect(() => committed(plugin, surface), [tree, plugin, surface]);
    const target = tree && handoff ? findSelectionTarget(tree, handoff.selection) : null;
	if (!tree) return <Loading />;
	return (
		<SurfaceContext.Provider value={`${plugin}/${surface}`}>
            <SelectionRequestContext.Provider value={handoff}>
            <SelectionHandoffContext.Provider value={target && handoff ? { ...target, token: handoff.token, onApplied: onHandoffApplied } : null}>
			<div className="flex h-full min-h-0 flex-col animate-in fade-in-0 slide-in-from-bottom-1 duration-200">
				<ShownNotice plugin={plugin} surface={surface} />
				<div className="min-h-0 flex-1">
					<PaneAskContext.Provider value={askPane}><SharedSelectionProvider plugin={plugin} tree={tree} seedLegacy><Render node={tree} emit={emit} /></SharedSelectionProvider></PaneAskContext.Provider>
				</div>
			</div>
            </SelectionHandoffContext.Provider>
            </SelectionRequestContext.Provider>
		</SurfaceContext.Provider>
	);
}

function Crashed({ info, go }: { info: PluginInfo; go: (plugin: string, screen?: string) => void }) {
	// Built for another plugin protocol: ToolBelt never started it; updating it is the fix.
	if (info.manifest.protocol !== PROTOCOL_VERSION)
		return (
			<div className="mx-auto max-w-xl px-6 py-12">
				<EmptyState icon="download" title={`${info.manifest.name} needs an update`} description={`This version was made for an earlier ToolBelt, so ToolBelt doesn't start it. Update it in Settings → Plugins; its data is kept.`} />
				<div className="mt-4 flex justify-center">
					<Button onClick={() => go(TOOLBELT, `installed-plugins:${info.manifest.id}`)}>
						<Settings />
						Open Settings → Plugins
					</Button>
				</div>
			</div>
		);
	return (
		<div className="mx-auto max-w-xl px-6 py-12">
			<EmptyState icon="bug" title={`${info.manifest.name} stopped working`} description="It crashed a few times in a row, so ToolBelt stopped restarting it." />
			{info.error && <pre className="mt-2 max-h-60 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">{info.error}</pre>}
			<div className="mt-4 flex justify-center">
				<Button onClick={() => void rpc.request.restartPlugin({ plugin: info.manifest.id })}>
					<RotateCw />
					Restart
				</Button>
			</div>
		</div>
	);
}

function Loading() {
	return (
		<div className="space-y-3 p-6">
			<Skeleton className="h-8 w-72" />
			{Array.from({ length: 6 }, (_, i) => (
				<Skeleton key={i} className="h-11 w-full" />
			))}
		</div>
	);
}

// ── History ───────────────────────────────────────────────────────────────
/**
 * The History screen (src/ui/History.tsx) as a page of the window, like Settings: its tabs are a
 * second sidebar (on a phone-width window, a list at #/_history that opens each tab as a page),
 * ⌃⇥ / ⌥⌘1… switch tabs, and esc closes it.
 */
function HistoryPage({ onClose, section }: { onClose: () => void; section?: string }) {
	const { isMobile } = useSidebar();
	const page = useRef<HTMLDivElement>(null);
	const [remembered, remember] = usePersisted<string>("toolbelt.history-tab", "changes");
	const known = (id?: string) => HISTORY_TABS.find((t) => t.id === id)?.id;
	const [tab, setTab] = useState<HistoryTab>(known(section) ?? known(remembered) ?? "changes");
	useEffect(() => { const next = known(section); if (next) setTab(next); }, [section]);
	useEffect(() => { remember(tab); }, [tab]);
	const choose = (next: string) => { const t = known(next); if (!t) return; setTab(t); setHash(`#/${HISTORY}/${t}`); };
	const listing = isMobile && !section;
	const paged = isMobile && !!section;
	const tabs: SidebarTab[] = HISTORY_TABS.map((t, i) => ({ id: t.id, label: t.label, icon: t.icon, keys: `⌥⌘${i + 1}` }));
	const current = HISTORY_TABS.find((t) => t.id === tab)!;
	const pagedBack = usePagedBack(paged, "History", `#/${HISTORY}`);
	const { hidden: barsHidden, show: showBars } = useHideOnScroll(page, isMobile, listing ? "" : `history-${tab}`, () => barsHeight(page.current));
	const content = useRef<HTMLDivElement>(null);
	useEffect(() => { if (focusIsIdle(content.current)) content.current?.focus({ preventScroll: true }); }, [tab]);
	useEffect(() => {
		const ids = HISTORY_TABS.map((t) => t.id);
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || document.querySelector('[role="dialog"]')) return;
			const n = Number(e.code.replace("Digit", ""));
			let next: string | undefined;
			if (e.metaKey && e.altKey && n >= 1 && n <= ids.length) next = ids[n - 1];
			else if (e.ctrlKey && e.key === "Tab") next = ids[(ids.indexOf(tab) + (e.shiftKey ? -1 : 1) + ids.length) % ids.length];
			if (next) { e.preventDefault(); choose(next); }
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [tab]);
	useWindowKeys((e) => {
		if (e.key !== "Escape" || e.defaultPrevented || isTyping(e) || overlayOpen()) return;
		e.preventDefault();
		onClose();
	});
	return (
		<div ref={page} className={cn("flex h-dvh min-h-0 flex-col animate-in fade-in-0 slide-in-from-bottom-1 duration-200", isMobile && "overflow-hidden")}>
			<MobileBar edge="top" mobile={isMobile} hidden={barsHidden} onFocus={showBars}>
				<PaneHeader manifest={paged ? { name: current.label, icon: current.icon } : { name: "History", icon: "history" }} back={pagedBack}>
					<div data-window-drag-handle aria-hidden="true" className="electrobun-webkit-app-region-drag min-w-8 flex-1 self-stretch" />
					<Button variant="ghost" size={isMobile ? "icon" : "icon-sm"} className={cn("electrobun-webkit-app-region-no-drag ml-auto text-muted-foreground", !isMobile && "-mr-2")} onClick={onClose} aria-label="Close history" aria-keyshortcuts="Escape" title="Close  esc">
						<X />
					</Button>
				</PaneHeader>
			</MobileBar>
			<div className="flex min-h-0 flex-1">
				{!isMobile && <TabSidebar label="History tabs" tabs={tabs} value={tab} onChange={choose} />}
				<div key={listing ? "" : tab} ref={content} data-focus-region="content" className={cn("settings-scroll min-h-0 min-w-0 flex-1 focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-ring", paged && "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-4 motion-safe:duration-200")} tabIndex={0} role="region" aria-label="History content">
					{listing ? (
						<TabList label="History tabs" tabs={tabs} onChange={choose} />
					) : (
						<div className="mx-auto max-w-4xl px-4 py-5 md:px-6 md:py-8">
							<HistoryScreen tab={tab} />
						</div>
					)}
				</div>
			</div>
		</div>
	);
}

// ── For you (paired devices) ──────────────────────────────────────────────
/** How many lines wait under "For you", beside its sidebar item. */
function ForYouCount({ plugins, className }: { plugins: PluginInfo[]; className?: string }) {
	const [settings] = useSettings();
	const popover = settings?.popover ?? POPOVER_DEFAULTS;
	const { live } = useSheet(plugins, popover, popover.group);
	return live.length ? <SidebarMenuBadge className={cn("tabular-nums", className)}>{live.length}</SidebarMenuBadge> : null;
}

/**
 * Every plugin's lines on a paired device, as the Mac's menu bar popover shows them (Settings →
 * For You). A button that leaves the line opens the plugin's screen here, on this device.
 */
function ForYouPage({ plugins, show }: { plugins: PluginInfo[]; show: (plugin: string, screen?: string, selection?: NavigationSelection) => void }) {
	const [settings] = useSettings();
	const popover = settings?.popover ?? POPOVER_DEFAULTS;
	const sheet = useSheet(plugins, popover, popover.group);
	// Handled lines stay until the page is opened again.
	useEffect(() => {
		resetLines();
		return resetLines;
	}, []);
	return (
		<div className="flex h-dvh min-h-0 flex-col animate-in fade-in-0 duration-200">
			<PaneHeader manifest={{ name: "For you", icon: "list-checks" }} />
			<div data-focus-region="content" tabIndex={-1} className="settings-scroll min-h-0 flex-1 overflow-y-auto outline-none">
				<div className="mx-auto max-w-2xl px-2 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] md:px-4 md:py-6">
					<LinesSheet plugins={plugins} sheet={sheet} group={popover.group} perGroup={popover.perGroup} transport={lineTransport} openFirst={false} epoch={0} roomy
						onOpen={(plugin, line) => show(plugin.manifest.id, line?.line.screen ?? defaultScreen(plugin.manifest), line ? { item: line.line.id } : undefined)} />
				</div>
			</div>
		</div>
	);
}

// ── ToolBelt's own page ──────────────────────────────────────────────────
const SETTINGS_TABS: { id: string; label: string; shortcut: string; icon: string }[] = [
    {id: "appearance", label: "Appearance", shortcut: "a", icon: "palette"},
    {id: "language", label: "Language & Region", shortcut: "e", icon: "globe"},
    {id: "popover", label: "For You", shortcut: "l", icon: "list-checks"},
    {id: "keyboard", label: "Keyboard", shortcut: "k", icon: "keyboard"},
    {id: "plugins", label: "Plugins", shortcut: "p", icon: "puzzle"},
    {id: "listening", label: "Listening", shortcut: "s", icon: "ear"},
    {id: "remote", label: "Remote Control", shortcut: "r", icon: "smartphone"},
    {id: "agents", label: "Agent Access", shortcut: "g", icon: "bot"},
    {id: "about", label: "About", shortcut: "i", icon: "info"},
];
/**
 * A plugin's settings screens in Settings, under Plugin settings: tabs when there are several, a
 * way to the plugin when it has a place in the sidebar, and its crash when it stopped working.
 */
function PluginSettings({ info, screen, onScreen }: { info: PluginInfo; screen: string; onScreen: (screen: string) => void }) {
    const m = info.manifest;
    const pages = settingsScreens(m);
    const [actions, setActions] = useState<HTMLElement | null>(null);
    const go = (plugin: string, screen?: string) => setHash(`#/${plugin}${screen ? `/${screen}` : ""}`);
    return (
        <div className="flex h-full min-h-0 flex-col">
            <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-4 empty:hidden md:px-6">
                {pages.length > 1 && (
                    <Tabs value={screen} onValueChange={onScreen} className="min-w-0">
                        <TabsList aria-label={`${m.name} settings`}>
                            {pages.map(s => (
                                <TabsTrigger key={s.id} value={s.id} className="flex-none gap-1.5 px-3 data-[state=active]:text-selected-foreground! data-[state=active]:hover:text-selected-foreground!">
                                    {s.icon && <Icon name={s.icon} />}
                                    {s.title}
                                </TabsTrigger>
                            ))}
                        </TabsList>
                    </Tabs>
                )}
                <div ref={setActions} className="ml-auto flex shrink-0 items-center gap-1 empty:hidden" />
                {inToolsList(m) && (
                    <Button variant="ghost" size="sm" className={cn("text-muted-foreground", pages.length < 2 && "ml-auto")} onClick={() => go(m.id)}>
                        <PluginGlyph plugin={m.id} icon={m.icon} />
                        Open {m.name}
                    </Button>
                )}
            </div>
            <div className="min-h-0 flex-1">
                {info.state === "crashed" ? <Crashed info={info} go={go} /> : <PaneActionsContext.Provider value={actions}><Screen key={screen} plugin={m.id} surface={`screen:${screen}`} handoff={null} onHandoffApplied={() => {}} /></PaneActionsContext.Provider>}
            </div>
        </div>
    );
}

/** The Settings tab a section opens (`#/toolbelt/<section>`); `plugin:<id>[:<screen>]` is that plugin's settings. */
function settingsTabOf(section: string | undefined, fallback: string): string {
    const plugin = parsePluginSettingsSection(section);
    if (plugin) return pluginSettingsSection(plugin.plugin);
    return section === "updates" ? "about" : section === "tools" || section === "plugin-development" || section?.startsWith("installed-plugins") ? "plugins" : section === "keyboard-shortcut" ? "keyboard" : section || fallback;
}
const PLUGIN_SETTINGS = "Plugin settings";
function ToolbeltPage({ onClose, section }: { plugins: PluginInfo[]; onClose: () => void; section?: string }) {
    const { isMobile } = useSidebar();
    const page = useRef<HTMLDivElement>(null);
    const pluginUpdates = usePluginUpdateAvailable();
    const appUpdate = useUpdateAvailable();
    // Plugins with settings screens: a tab each, under Plugin settings.
    const all = usePlugins();
    const pluginsKnown = usePluginsKnown();
    const configurable = useMemo(() => withSettings(all), [all]);
    const [remembered, remember] = usePersisted<string>("toolbelt.settings-tab", "appearance");
    const [tab, setTab] = useState(() => settingsTabOf(section, remembered));
    useEffect(() => { if (section) setTab(settingsTabOf(section, remembered)); }, [section]);
    const openPlugin = configurable.find(p => pluginSettingsSection(p.manifest.id) === tab);
    // A tab that isn't (or is no longer) there shows Appearance; a plugin's may just not have loaded yet.
    // Listening is there on the Mac once a plugin asks to stand by for a call word.
    const standby = useStandby();
    const own = SETTINGS_TABS.filter(t => t.id !== "listening" || (!remoteClient && !!standby?.plugins.length));
    const shown = openPlugin || own.some(t => t.id === tab) ? tab : "appearance";
    useEffect(() => { if (shown === tab) remember(tab); }, [tab, shown]);
    // Each plugin's settings page last shown, when it has several.
    const [pluginPages, setPluginPages] = usePersisted<Record<string, string>>("toolbelt.plugin-settings-pages", {});
    const linkedPage = parsePluginSettingsSection(section);
    useEffect(() => { if (linkedPage?.screen) setPluginPages({ ...pluginPages, [linkedPage.plugin]: linkedPage.screen }); }, [section]);
    const pages = openPlugin ? settingsScreens(openPlugin.manifest) : [];
    const pluginPage = openPlugin ? (pages.find(s => s.id === (linkedPage?.plugin === openPlugin.manifest.id ? linkedPage.screen : undefined)) ?? pages.find(s => s.id === pluginPages[openPlugin.manifest.id]) ?? pages[0])?.id : undefined;
    const choose = (next: string) => { setTab(next); setHash(`#/toolbelt/${next}`); };
    const choosePage = (plugin: string, screen: string) => { setPluginPages({ ...pluginPages, [plugin]: screen }); setHash(`#/toolbelt/${pluginSettingsSection(plugin, screen)}`); };
    // The tabs are a second sidebar; on a phone, a list (#/toolbelt) that opens each tab as a page.
    const listing = isMobile && !section;
    const paged = isMobile && !!section;
    const tabs: SidebarTab[] = [
        ...own.map(t => ({ id: t.id, label: t.label, icon: t.icon, keys: `⌘${t.shortcut.toUpperCase()}`, indicator: ((t.id === "plugins" && pluginUpdates) || (t.id === "about" && appUpdate)) ? <UpdateIndicator className="ring-0"/> : undefined })),
        ...configurable.map((p): SidebarTab => ({
            id: pluginSettingsSection(p.manifest.id),
            label: p.manifest.name,
            icon: p.manifest.icon,
            glyph: <PluginGlyph plugin={p.manifest.id} icon={p.manifest.icon} />,
            group: PLUGIN_SETTINGS,
            // Its state, as the sidebar shows it; a plugin without a sidebar row shows its badge here.
            indicator: p.state !== "running" ? <Dot tone={p.state === "crashed" ? "danger" : "warning"} /> : !inToolsList(p.manifest) && p.badge !== null && p.badge !== undefined ? <span className="text-xs text-muted-foreground tabular-nums">{p.badge}</span> : undefined,
        })),
    ];
    const current = tabs.find(t => t.id === shown);
    const pagedBack = usePagedBack(paged, "Settings", `#/${TOOLBELT}`);
    const { hidden: barsHidden, show: showBars } = useHideOnScroll(page, isMobile, listing ? "" : shown, () => barsHeight(page.current));
    const content = useRef<HTMLDivElement>(null);
    useEffect(() => { if (focusIsIdle(content.current)) content.current?.focus({ preventScroll: true }); }, [shown]);
    // Plugins that declare `in-view` hear when their settings page is shown here.
    const inView = !listing && openPlugin && pluginPage ? { plugin: openPlugin.manifest.id, screen: pluginPage } : null;
    useEffect(() => { if (pluginsKnown) reportInView(inView); }, [pluginsKnown, inView?.plugin, inView?.screen]);
    useEffect(() => {
        const ids = tabs.map(t => t.id);
        const onKey = (e: KeyboardEvent) => {
            if (e.defaultPrevented || document.querySelector('[role="dialog"]')) return;
            const n = Number(e.code.replace("Digit", ""));
            let next: string | undefined;
            if (e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey && !isTyping(e)) next = own.find(t => t.shortcut === e.key.toLowerCase())?.id;
            if (e.metaKey && e.altKey && n >= 1 && n <= Math.min(9, ids.length)) next = ids[n - 1];
            else if (e.ctrlKey && e.key === "Tab") next = ids[(ids.indexOf(shown) + (e.shiftKey ? -1 : 1) + ids.length) % ids.length];
            if (next) { e.preventDefault(); choose(next); }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [shown, tabs.map(t => t.id).join(" ")]);
	// Esc goes back to where you were — unless something on the page wants it (a dialog, a field).
	useWindowKeys((e) => {
		if (e.key !== "Escape" || e.defaultPrevented || isTyping(e) || overlayOpen()) return;
		e.preventDefault();
		onClose();
	});
	return (
		<div ref={page} className={cn("flex h-dvh min-h-0 flex-col animate-in fade-in-0 slide-in-from-bottom-1 duration-200", isMobile && "overflow-hidden")}>
			<MobileBar edge="top" mobile={isMobile} hidden={barsHidden} onFocus={showBars}>
			<PaneHeader manifest={paged && current ? { name: current.label, icon: current.icon } : { name: "Settings", icon: "settings" }} plugin={paged ? openPlugin?.manifest.id : undefined} back={pagedBack}>
                <div data-window-drag-handle aria-hidden="true" className="electrobun-webkit-app-region-drag min-w-8 flex-1 self-stretch" />
				<Button variant="ghost" size={isMobile ? "icon" : "icon-sm"} className={cn("electrobun-webkit-app-region-no-drag ml-auto text-muted-foreground", !isMobile && "-mr-2")} onClick={onClose} aria-label="Close settings" aria-keyshortcuts="Escape" title="Close  esc">
					<X />
				</Button>
			</PaneHeader>
			</MobileBar>
			<div className="flex min-h-0 flex-1">
			{!isMobile && <TabSidebar label="Settings tabs" tabs={tabs} value={shown} onChange={choose} />}
			<div key={listing ? "" : shown} ref={content} data-focus-region="content" className={cn("settings-scroll min-h-0 min-w-0 flex-1 focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-ring", paged && "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-4 motion-safe:duration-200")} tabIndex={0} role="region" aria-label="Settings content">
				{listing ? <TabList label="Settings tabs" tabs={tabs} onChange={choose} /> :
				openPlugin && pluginPage ? <PluginSettings info={openPlugin} screen={pluginPage} onScreen={(s) => choosePage(openPlugin.manifest.id, s)} /> :
				<div className="mx-auto max-w-4xl space-y-8 px-4 py-5 md:px-6 md:py-8">
                    {shown === "plugins" && <PluginsTab section={section} />}

                    {shown === "appearance" && <AppearanceSetting />}
                    {shown === "language" && <LanguageRegionSettings />}
                    {shown === "popover" && <PopoverSettingsTab />}
                    {shown === "about" && <AboutSettings />}
                    {shown === "listening" && <StandbySettings />}
                    {shown === "remote" && <RemoteAccessSettings />}
                    {shown === "agents" && <AgentsSettings />}
                    {shown === "keyboard" && <>
                    {/* The global shortcut is the Mac's: remote devices can't change it. */}
                    {touchPrimary && <TouchGestures />}
                    {!remoteClient && <SettingsGroup title="Menu bar"><div className={cn("p-5", section === "keyboard-shortcut" && "shortcut-attention")}><ShortcutSetting /></div></SettingsGroup>}
                    <KeyboardShortcuts description={touchPrimary ? "With a keyboard connected to this device." : undefined} /></>}
				</div>}
			</div>
			</div>
		</div>
	);
}

/** On a touch screen, the Keyboard tab starts with what fingers do (docs/remote-access.md, "Touch"). */
function TouchGestures() {
    const gestures: [string, string, string][] = [
        ["Swipe in from the left edge", "Show your tools, or go back from a page that has ‹ in place of ☰", "panel-left-open"],
        ["Swipe a sheet down, or the tools back left", "Close it, or make a full-height sheet smaller. Scrolled content scrolls back to its top first", "move-down"],
        ["Drag a floating tool's sheet up by its handle", "Make it full height", "move-up"],
        ["Swipe a notification left or right", "Dismiss it, or tap its X", "move-horizontal"],
        ["Tap a row", "See its details, or open its group", "hand"],
        ["Touch and hold a row", "Its actions; rows that can move lift, then drag them", "hand-grab"],
        ["Swipe a row left or right", "Its quick actions, where the tool has some. Swipe all the way to run the first", "arrow-left-right"],
        ["Touch and hold a tool or a filter", "Lift it, then drag it to a new place", "grip-vertical"],
        ["Tap a group heading", "Collapse or expand the group", "chevrons-down-up"],
    ];
    return <SettingsGroup title="Touch gestures">
        <ul className="divide-y">{gestures.map(([gesture, effect, icon]) => <li key={gesture} className="flex items-center gap-3 px-4 py-3 sm:px-5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted/40 text-muted-foreground"><Icon name={icon} className="size-4"/></span>
            <span className="min-w-0"><span className="block text-sm font-medium">{gesture}</span><span className="block text-sm text-muted-foreground">{effect}</span></span>
        </li>)}</ul>
    </SettingsGroup>;
}

// e.code → the key part of an accelerator.
const CODE_KEYS: Record<string, string> = { Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Backquote: "`", Space: "Space" };
function acceleratorOf(e: KeyboardEvent): string | null {
	const key = e.code.startsWith("Key") ? e.code.slice(3) : e.code.startsWith("Digit") ? e.code.slice(5) : CODE_KEYS[e.code];
	if (!key || !(e.metaKey || e.ctrlKey || e.altKey)) return null;
	return [e.metaKey && "Command", e.ctrlKey && "Control", e.altKey && "Option", e.shiftKey && "Shift", key].filter(Boolean).join("+");
}

/** Shows the popover shortcut; "Change" records a new one from the next key combination. */
function ShortcutSetting() {
	const [settings, reload] = useSettings();
	const [recording, setRecording] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!recording) return;
		void rpc.request.pauseShortcut({ paused: true });
		const onKey = async (e: KeyboardEvent) => {
			e.preventDefault();
			e.stopPropagation();
			if (e.key === "Escape") return setRecording(false);
			const accel = acceleratorOf(e);
			if (!accel) return; // still holding modifiers, or a plain key
			const res = await rpc.request.setShortcut({ accelerator: accel });
			setError(res.ok ? null : (res.error ?? "couldn't set it"));
			setRecording(false);
			reload();
		};
		window.addEventListener("keydown", onKey, true);
		return () => {
			window.removeEventListener("keydown", onKey, true);
			void rpc.request.pauseShortcut({ paused: false });
		};
	}, [recording, reload]);

	return (
		<div className="flex items-center justify-between gap-6">
			<div className="space-y-1">
				<div className="text-sm font-medium">Popover shortcut</div>
				<p className={cn("text-sm", error || settings?.shortcutError ? "text-destructive" : "text-muted-foreground")}>
					{recording ? "Press the new shortcut — it needs ⌘, ⌃ or ⌥. Esc cancels." : (error ?? settings?.shortcutError ?? "Choose the keyboard shortcut for the popover.")}
				</p>
			</div>
			<div className="flex items-center gap-2">
				<Kbd className={cn("h-7 px-2 text-sm", recording && "animate-pulse")}>{recording ? "…" : (settings?.shortcutLabel ?? "")}</Kbd>
				<Button variant="outline" size="sm" aria-keyshortcuts={recording ? "Escape" : undefined} onClick={() => (setError(null), setRecording((r) => !r))}>
					{recording ? (
						<>
							Cancel
							<KeyHint keys="esc" />
						</>
					) : (
						"Change"
					)}
				</Button>
			</div>
		</div>
	);
}

/** Whether ToolBelt is showing its dark colors now (System follows the Mac), from `lib/theme.ts`'s class. */
function useShowingDark() {
    const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
    useEffect(() => {
        const root = document.documentElement;
        const observer = new MutationObserver(() => setDark(root.classList.contains("dark")));
        observer.observe(root, { attributes: true, attributeFilter: ["class"] });
        return () => observer.disconnect();
    }, []);
    return dark;
}
/** A small window in a palette: sidebar with the selected item, a heading, a selected row, buttons. */
function AppearancePreview({palette}: {palette: typeof THEMES[number]["light"]}) {
    const p = tokens(palette);
    return <div className="flex aspect-[16/10] overflow-hidden rounded-lg ring-1 ring-foreground/10 transition-colors duration-200 ease-out" style={{background:p.background}} aria-hidden="true">
        <div className="flex w-1/4 flex-col gap-1.5 px-1.5 py-2.5" style={{background:p.sidebar, borderRight:`1px solid ${p.border}`}}>
            <div className="h-2 rounded-sm" style={{background:p.selected}}/>
            <div className="h-1.5 w-4/5 rounded-full opacity-55" style={{background:p["muted-foreground"]}}/>
            <div className="h-1.5 w-2/3 rounded-full opacity-55" style={{background:p["muted-foreground"]}}/>
        </div>
        <div className="flex flex-1 flex-col gap-1.5 p-2.5">
            <div className="h-1.5 w-1/2 rounded-full" style={{background:p.foreground}}/>
            <div className="h-1 w-4/5 rounded-full" style={{background:p["muted-foreground"]}}/>
            <div className="h-2.5 rounded-sm" style={{background:p.selected}}/>
            <div className="h-1 w-2/3 rounded-full" style={{background:p["muted-foreground"]}}/>
            <div className="mt-auto flex justify-end gap-1"><div className="h-2.5 w-1/5 rounded" style={{background:p.border}}/><div className="h-2.5 w-1/5 rounded" style={{background:p.primary}}/></div>
        </div>
    </div>;
}
/**
 * One gallery of themes, previewed in the colors ToolBelt shows now; the scheme switch sits beside its title.
 * Columns follow the pane, not the window (beside both sidebars a wide window still has a narrow pane),
 * at most four, so the seven themes never leave a lone card in a wide row.
 */
function AppearanceSetting() {
    const [settings, reload] = useSettings();
    const set = async (value: {theme?: string; mode?: string}) => { await rpc.request.setAppearance(value); reload(); };
    const dark = useShowingDark();
    // Two radio groups: one Tab stop each, arrows move (and choose); neither wraps at its ends.
    const schemes = useRef<HTMLDivElement>(null), palettes = useRef<HTMLDivElement>(null);
    const schemeKeys = useRovingFocus(schemes, { items: "[role=radio]", orientation: "horizontal", selectOnFocus: true });
    const paletteKeys = useRovingFocus(palettes, { items: "[role=radio]", orientation: "grid", selectOnFocus: true });
    // Looks like a segmented control, but a scheme is a choice, not a set of tabs with panels.
    const scheme = <div ref={schemes} role="radiogroup" aria-label="Color scheme" onKeyDown={schemeKeys} className="inline-flex h-8 items-center gap-0.5 rounded-lg bg-muted p-[3px]">
        {([['light', 'Light', 'sun'], ['dark', 'Dark', 'moon'], ['system', 'System', 'monitor']] as const).map(([mode, label, icon]) => {
            const active = (settings?.mode ?? "system") === mode;
            return <button key={mode} role="radio" aria-checked={active} onClick={() => void set({mode})} className={cn("inline-flex h-full items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap outline-none transition-colors duration-200 ease-out focus-visible:ring-[3px] focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0", active ? "bg-selected text-selected-foreground shadow-sm" : "text-foreground/60 hover:bg-accent hover:text-foreground dark:text-muted-foreground dark:hover:text-foreground")}><Icon name={icon}/>{label}</button>;
        })}
    </div>;
    return <SettingsGroup title="Theme" actions={scheme} description={`Use light or dark colors, or follow your system setting.${(settings?.mode ?? "system") === "system" ? ` This device is in ${dark ? "dark" : "light"} mode now.` : ""}`} separated>
        <div ref={palettes} role="radiogroup" aria-label="Theme" onKeyDown={paletteKeys} className="grid grid-cols-[repeat(auto-fill,minmax(max(8rem,calc((100%_-_2.25rem)/4)),1fr))] gap-3 pt-1">
            {THEMES.map(t => {
                const active = (settings?.theme ?? "graphite") === t.id;
                return <button key={t.id} role="radio" aria-checked={active} onClick={() => void set({theme:t.id})} className={cn("min-w-0 rounded-xl p-1.5 text-left outline-none transition-colors duration-200 ease-out focus-visible:ring-2 focus-visible:ring-ring", active ? "bg-selected text-selected-foreground" : "hover:bg-accent")}>
                    <AppearancePreview palette={t[dark ? "dark" : "light"]}/>
                    <div className="flex items-center justify-between gap-2 px-1 pb-0.5 pt-2 text-sm"><span className={cn("min-w-0 truncate", active ? "font-semibold" : "font-medium")}>{t.name}</span>{active && <Check className="size-4 shrink-0"/>}</div>
                </button>;
            })}
        </div>
    </SettingsGroup>;
}

function AboutSettings() {
 const [legal, setLegal] = useState(false);
 const [acknowledgments, setAcknowledgments] = useState<{name: string; version: string; license: string; text: string; url?: string; licenseUrl?: string}[]>([]);
 useEffect(() => { if (legal) void import("./acknowledgments").then(module => setAcknowledgments(module.acknowledgments)); }, [legal]);
 const [query, setQuery] = useState("");
 const opener = useRef<HTMLButtonElement>(null);
 const back = () => { setLegal(false); requestAnimationFrame(() => opener.current?.focus()); };
 useEffect(() => {
   if (!legal) return;
   const key = (e: KeyboardEvent) => { if (e.key === "Escape" || (e.altKey && e.key === "ArrowLeft")) { e.preventDefault(); e.stopImmediatePropagation(); back(); } };
   window.addEventListener("keydown", key, true);
   return () => window.removeEventListener("keydown", key, true);
 }, [legal]);
 const notices = acknowledgments.filter(d => `${d.name} ${d.version} ${d.license} ${d.text}`.toLowerCase().includes(query.toLowerCase()));
 if (legal) return <section className="space-y-4 animate-in fade-in-0 duration-200 motion-reduce:animate-none">
   <Button variant="ghost" size="sm" onClick={back}><ArrowLeft />About</Button>
   <div className="flex flex-wrap items-center gap-3"><h2 className="mr-auto text-base font-semibold">Third-party notices</h2><span className="text-sm text-muted-foreground">{notices.length} notices</span><input autoFocus aria-label="Search licenses" placeholder="Search licenses" value={query} onChange={e => setQuery(e.target.value)} className="min-w-0 rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" /></div>
   <div className="overflow-hidden rounded-xl border bg-card py-1">{notices.map(d => <details key={`${d.name}@${d.version}`} className="group"><summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 px-5 py-2 text-sm hover:bg-accent focus-visible:outline-ring"><ChevronRight className="size-4 shrink-0 transition-transform duration-200 group-open:rotate-90 motion-reduce:transition-none"/><span className="min-w-0 break-words font-medium"><LicenseHit text={d.name} query={query}/></span><span className="font-mono text-muted-foreground">{d.version}</span><span className="ml-auto text-xs text-muted-foreground"><LicenseHit text={d.license} query={query}/></span>{d.licenseUrl && <button type="button" aria-label={`Open license for ${d.name}`} title="Open license in browser" className="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-ring" onClick={e => { e.preventDefault(); e.stopPropagation(); void rpc.request.openUrl({url:d.licenseUrl!}); }}><ExternalLink className="size-3.5"/></button>}</summary><div className="px-5 pb-5 sm:pl-12"><pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-muted-foreground"><LicenseHit text={d.text} query={query}/></pre>{d.licenseUrl && <button className="mt-3 inline-flex items-center gap-1 text-sm hover:underline" onClick={() => rpc.request.openUrl({url:d.licenseUrl!})}>View license<ExternalLink className="size-3"/></button>}{d.url && <button className="ml-4 mt-3 inline-flex items-center gap-1 text-sm hover:underline" onClick={() => rpc.request.openUrl({url:d.url!})}>Project repository<ExternalLink className="size-3"/></button>}</div></details>)}{!notices.length && <p className="p-5 text-sm text-muted-foreground">No matching notices.</p>}</div>
 </section>;
 return <div className="space-y-8"><UpdatesCard /><SettingsGroup title="Legal"><SettingsRow title="Privacy Policy" description="ToolBelt is an installed app and collects no information."/><SettingsRow title="Open source licenses" description="Notices and license terms for dependencies used by ToolBelt."><Button ref={opener} variant="outline" onClick={() => setLegal(true)}>View licenses<ChevronRight /></Button></SettingsRow></SettingsGroup></div>;
}

function LicenseHit({text, query}: {text: string; query: string}) {
    if (!query) return <>{text}</>;
    const lower = text.toLowerCase(), term = query.toLowerCase();
    const parts: ReactNode[] = [];
    let start = 0, at = lower.indexOf(term);
    while (at !== -1) {
        parts.push(text.slice(start, at), <mark className="hit" key={at}>{text.slice(at, at + query.length)}</mark>);
        start = at + query.length;
        at = lower.indexOf(term, start);
    }
    parts.push(text.slice(start));
    return <>{parts}</>;
}

/** Settings → Plugins: Installed, History and Development tabs, styled like Agent Access's.
 *  `section` "plugin-development" or "installed-plugins[:<plugin id>]" opens that tab; otherwise the last one. */
function PluginsTab({ section }: { section?: string }) {
    const development = useDevelopment();
    const updates = usePluginUpdateCount();
    const [remembered, remember] = usePersisted<string>("toolbelt.plugins-tab", "installed");
    const tabs = [
        { id: "installed", label: "Installed", icon: Puzzle },
        { id: "history", label: "History", icon: HistoryIcon },
        ...(development?.available ? [{ id: "development", label: "Development", icon: FlaskConical }] : []),
    ];
    const linked = section === "plugin-development" ? "development" : section?.startsWith("installed-plugins") ? "installed" : undefined;
    // "installed-plugins:<id>" also opens that plugin's details.
    const focus = section?.startsWith("installed-plugins:") ? section.slice("installed-plugins:".length) : undefined;
    const [chosen, setChosen] = useState(linked ?? remembered);
    useEffect(() => { if (linked) setChosen(linked); }, [section]);
    const tab = tabs.some(t => t.id === chosen) ? chosen : "installed";
    const choose = (next: string) => { setChosen(next); remember(next); };
    return (
        <Tabs value={tab} onValueChange={choose} className="gap-6">
            {/* Sized to its tabs, scrolling sideways when the window is narrower. */}
            <div className="flex min-w-0">
                <TabsList aria-label="Plugin settings">
                    {tabs.map(t => (
                        <TabsTrigger key={t.id} value={t.id} className="flex-none gap-1.5 px-3 data-[state=active]:text-selected-foreground! data-[state=active]:hover:text-selected-foreground!">
                            <t.icon />
                            {t.label}
                            {t.id === "installed" && updates > 0 && (
                                <span className="ml-0.5 rounded-full bg-sky-500/15 px-1.5 text-[11px] leading-4 text-sky-800 tabular-nums dark:text-sky-300" aria-label={`${updates} ${updates === 1 ? "update" : "updates"} available`}>
                                    {updates}
                                </span>
                            )}
                        </TabsTrigger>
                    ))}
                </TabsList>
            </div>
            <TabsContent value="installed" className="space-y-8"><PluginManager focus={focus} /></TabsContent>
            <TabsContent value="history" className="space-y-8"><HistorySettings onOpen={() => setHash(`#/${HISTORY}`)} /></TabsContent>
            {development?.available && <TabsContent value="development" className="space-y-8"><DevelopmentSettings /></TabsContent>}
        </Tabs>
    );
}
