import { FloatingSurface } from "./floating-context";
import { useCollectionSelection, LocalSelectionProvider, PaneSelectionProvider } from "@/lib/shared-selection";
import { SelectionHandoffContext, SelectionRequestContext } from "@/lib/selection-handoff";
import { PaneActionsContext } from "@/lib/pane-actions";
import { PaneAskContext } from "@/lib/pane-ask";
import { ownsCollectionKeyboard, focusPopoverCollection, canHoverNavigate, pointerTracker } from "@/lib/pane-navigation";
import { EnterSubmit, firstFocusable, focusIsIdle, focusRegion, itemDomId, overlayOpen, ownsKey, useDefaultAction, useWindowKeys } from "@/lib/keyboard";
import { EnvironmentEditor } from "./EnvironmentEditor";
import { SecretField } from "./SecretField";
import { ColorField, ComboboxField, isWide, TagCatalogs, TagsField, TextAreaField, useCommit } from "./fields";
import { ChoiceCards, SegmentedField } from "./ChoiceCards";
import { ColorDot, OptionsField } from "./OptionsField";
import { DateTimeField } from "./DateTimeField";
import { DurationField } from "./DurationField";
import { MoneyField, NumberField } from "./NumberFields";
import { RecurrenceField } from "./RecurrenceField";
import type { Recurrence } from "../../shared/recurrence";
import { Timeline } from "./Timeline";
import { HistoryTimeline } from "./HistoryTimeline";
import { Composer, InlineMarkdown, MarkdownBox, PaneRow, leaveToCollection } from "./compose";
import { Frozen, MarkNote, Marked, Marks, ReadOnly, markAt, useMark, withoutActions } from "./read-only";
import type { ApprovalDetails } from "../../shared/agents";
// Turns a plugin's UI tree into shadcn/ui components. Every node type in shared/protocol.ts
// has one renderer here; plugins never ship their own components.
//
// Keyboard (tables): ↑/↓ move · →/← expand/collapse (← again: to the parent) · ↵ first action
// · an action's own key (`Action.key`: J, P…) · . row menu · esc clear. The table is the
// keyboard's home: menus hand focus back to it when they close. Pages: ⌘F or / to filter, esc
// back to the list, toolbar actions' own keys. Dialogs: the first field has focus; ↵ / ⌘↵ save.
import { createContext, Fragment, lazy, memo, Suspense, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, Copy, Maximize2, Minimize2, MoreHorizontal, PanelRight, PanelRightClose, PanelRightOpen, RotateCcw, Search, X } from "lucide-react";
import type { EnvironmentEntry, Action, Column, Dot as DotNode, Field, Filter, Mark, Section, Segment, Tag, TagValue, OptionItem, Target, Tone } from "../../shared/protocol";
import type { FilledHistory, Cell, DetailItem, Dialog as DialogNode, GroupLabel, Node, Row } from "../../shared/formatted";
import { dotClass, dotSpec, pillClass, segmentClass, shadeStyle, styleClass, textClass } from "./colors";
import { duration, refreshEvery, relative } from "../../shared/time";
import { formatTree, type Money } from "../../shared/formats";
import { usePreferences } from "@/lib/preferences";
import { selectionKey } from "../../shared/navigation";
import { flatSections, sectionAncestors, sectionGroup } from "../../shared/sections";
import { inPane, payloadFor, type ActionAddress } from "../../shared/actions";
import { changesView, ENTER_MS, ENTERING, enterStyle, LEAVING, leavingProps, useRowMotion } from "./row-motion";
import { useRowSwipe } from "./row-swipe";
import { cn } from "@/lib/utils";
import { Icon, isFileIcon } from "@/lib/icon";
import { moveOnListeners, openUrl, useCommand } from "@/lib/store";
import { SurfaceContext, uiState, usePersisted, useUIState } from "@/lib/uistate";
import { ariaShortcut, stepIndex } from "@/lib/keys";
import { cardOpen, type CardOpen, leadsSection, segmentRuns, SEGMENTS_EACH, TAG_ADD_EVENT, allowsSequence, arrangesFilters, atFilterDefault, COMPACT_TOOLBAR, STACK_TOOLBAR, edgeScrollSpeed, FILTER_DIVIDER, filterOptionGroups, filterSequence, keyboardMove, placeFilter, sequenceArrangement, stepFilter, toggleFilterGroup } from "./pure";
import { followingRow, fitDock, type DockLayout, type DockPiece, type DockWidths, contextRows, hiddenCount, movedOutOfSight, pruneChecked, reorderPayload, actionForEvent, CHECK_WIDTH, INDENT, NARROW_INDENT, usesRowSlot, rowOffset, ROW_SLOT, ROW_STEP, menuActionForEvent, applyMove, formatKey, isNoopMove, resolveDrop, rowSection, type DropSlot, type RowMove, detailSections, dragBoundary, groupActions, withAlternatives, fillingColumns, groupSummaryLayout, growOf, hasBoundary, isReorderable, layoutColumns, moveColumn, orderColumns, readSavedLayout, type SavedLayout } from "./pure";
import { createPortal } from "react-dom";
import { ConversationView } from "./Conversation";
import { ScrollStrip, SCROLL_STRIP } from "./ScrollStrip";
import { lightMarkdown, parseMarkdown, safeHref, type Block, type Inline } from "./markdown";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useSheetDrag, watchHold } from "@/lib/touch";
import { usePhone } from "@/hooks/use-mobile";
import { cardColorField, cellFields, Compact, drawsTitleDot, FormCells, hostedIn, hostedKey, HostedColors } from "./cells";
import { touchPrimary } from "@/lib/device";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { KeyHint } from "@/components/key-hint";
import { ResizeHandle } from "@/components/resize-handle";
import { ShortcutTooltip } from "@/components/shortcut-tooltip";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { RAIL_IN_SECTION, RAIL_PAD, RailContext, RailMarks, subFieldPlaces, type RailPlace } from "./Rail";
import { PageSidebarBack, PageSidebarColumn, PageSidebarList } from "./page-sidebar";
import { useEdgeBack } from "@/components/tab-sidebar";
import { moment, relative as historyRelative, timeOfDay, useNow } from "@/lib/time";
import { toast } from "sonner";
import { focusSections } from "../../shared/sections";
import { FocusBar, FocusMark, FocusPicker, FocusTray, focusTable, LEAVE_WINDOW_MS, orderFocus, SectionFocus, sectionCounts, sectionsOfRow, sentence, useHideChrome, type FocusUI } from "./section-focus";

// xterm.js is large and few surfaces show a terminal: Terminal.tsx is its own chunk, loaded on first use.
const TerminalView = lazy(() => import("./Terminal").then((m) => ({ default: m.TerminalView })));

/** How a search box or filter that is narrowing the view looks. */
/**
 * A control that narrows what's shown (a search term, a filter's choice): a solid outline and a
 * tint in the theme's accent (`group`), which stands out even where `primary` is near-black.
 */
export const ACTIVE_QUERY = "border-group! bg-group/15! hover:bg-group/20! ring-1 ring-group";

export type Emit = (name: string, payload?: unknown) => void;


// ── search hits ──────────────────────────────────────────────────────────
const HighlightContext = createContext<RegExp | null>(null);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Text with the page's highlight words marked. */
export function Hl({ text }: { text: string }) {
	const re = useContext(HighlightContext);
	if (!re || !text) return <>{text}</>;
	const parts = text.split(re);
	if (parts.length === 1) return <>{text}</>;
	return <>{parts.map((p, i) => (i % 2 ? <mark key={i} className="hit">{p}</mark> : p))}</>;
}

/** A status dot. With a label, hovering it says what it means (instantly). `pulse` breathes
 *  slowly (an opacity animation, so it costs next to nothing). */
export function Dot({ tone, dot, className }: { tone?: Tone; dot?: DotNode; className?: string }) {
	const d = dotSpec(dot ?? tone ?? "default");
	const el = <span aria-label={d.label} className={cn("inline-block size-2 shrink-0 rounded-full", dotClass(d.color, d.dim), d.pulse && "tb-pulse", className)} />;
	if (!d.label) return el;
	return (
		<Tooltip delayDuration={0}>
			<TooltipTrigger asChild>
				{/* A larger hover target than the dot itself. */}
				<span className={cn("-m-1 inline-flex shrink-0 p-1", className)}>{el}</span>
			</TooltipTrigger>
			<TooltipContent>{d.label}</TooltipContent>
		</Tooltip>
	);
}

/** `text` with its `strong` part drawn stronger (and search hits marked). */
/** Something new on this row or item since the person last looked. */
function UnreadDot({ className }: { className?: string }) {
	return <span role="img" aria-label="Unread" className={cn("size-2 shrink-0 rounded-full bg-sky-500 group-data-[selected=true]/row:bg-selected-foreground group-data-[active=true]/row:bg-selected-foreground", className)} />;
}

function Strong({ text, strong }: { text: string; strong?: string }) {
	const at = strong ? text.lastIndexOf(strong) : -1;
	if (!strong || at < 0) return <Hl text={text} />;
	return (
		<>
			<span data-path-context className="opacity-70">
				<Hl text={text.slice(0, at)} />
			</span>
			<span className="font-semibold">
				<Hl text={strong} />
			</span>
			<span data-path-context className="opacity-70">
				<Hl text={text.slice(at + strong.length)} />
			</span>
		</>
	);
}

/**
 * A small colored pill; its tooltip shows instantly. `plain`: a `suffix` after a title, an outline
 * on whatever is behind it (a hairline border, no fill) unless it has a color.
 */
export function TagPill({ tag, plain, className, onOpen }: { tag: Tag; plain?: boolean; className?: string; /** It's a link (`Table.tagOpen`): what pressing it does, or `"drawn"` to look like one. */ onOpen?: (() => void) | "drawn" }) {
	const shaded = shadeStyle(tag.color, tag.shade);
	const Box = typeof onOpen === "function" ? "button" : "span";
	const pill = (
		<Box
			{...(typeof onOpen === "function" && {
				type: "button" as const,
				tabIndex: -1,
				"data-touch-target": "",
				// The press is the pill's: it doesn't drag or swipe the row, nor open its details.
				onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
				onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
				onClick: (e: React.MouseEvent) => (e.stopPropagation(), onOpen()),
			})}
			style={shaded}
			className={cn(
				onOpen && "cursor-pointer transition-[filter,box-shadow] duration-200 hover:ring-1 hover:ring-current/40 active:brightness-95",
				"inline-flex h-4 shrink-0 items-center gap-1 rounded px-1.5 text-[10.5px] leading-none font-medium whitespace-nowrap",
				!shaded && (plain && !tag.color ? "border border-border bg-transparent text-muted-foreground" : pillClass(tag.color)),
				className,
			)}>
			{tag.icon && <Icon name={tag.icon} className="size-2.5" />}
			<Hl text={tag.text} />
			{onOpen && <ChevronRight aria-hidden className="-mr-0.5 size-2.5 opacity-60" />}
		</Box>
	);
	const shown = tag.tooltip ? (
		<Tooltip delayDuration={0}>
			<TooltipTrigger asChild>{pill}</TooltipTrigger>
			<TooltipContent>{tag.tooltip}</TooltipContent>
		</Tooltip>
	) : (
		pill
	);
	if (!tag.lead) return shown;
	return (
		<>
			<span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground">{tag.lead}</span>
			{shown}
		</>
	);
}

/** An icon after a cell's text, explained by an instant tooltip. */
function MarkIcon({ mark }: { mark: Mark }) {
	return (
		<Tooltip delayDuration={0}>
			<TooltipTrigger asChild>
				<span className={cn("inline-flex shrink-0 p-0.5", mark.color ? textClass(mark.color) : "text-muted-foreground", "")} aria-label={mark.tooltip}>
					<Icon name={mark.icon} className="size-3.5" />
				</span>
			</TooltipTrigger>
			<TooltipContent>{mark.tooltip}</TooltipContent>
		</Tooltip>
	);
}

/** A moment shown relative to now ("in 2h 14m"), redrawn as often as its wording changes. */
export function When({ at, className }: { at: number; className?: string }) {
	const prefs = usePreferences();
	const [, tick] = useState(0);
	useEffect(() => {
		const t = setTimeout(() => tick((n) => n + 1), refreshEvery(at));
		return () => clearTimeout(t);
	});
	return (
		<time dateTime={new Date(at).toISOString()} title={moment(at, prefs)} className={className}>
			{relative(at, Date.now(), prefs)}
		</time>
	);
}

/** Time since `at`, counting up. */
function Elapsed({ at }: { at: number }) {
	const [, tick] = useState(0);
	useEffect(() => {
		const t = setTimeout(() => tick((n) => n + 1), 1000);
		return () => clearTimeout(t);
	});
	return <span className="tabular-nums">{duration(Date.now() - at)}</span>;
}

/** Buttons for toolbar, card and dialog actions; `checked` actions are switches, actions with a
 *  `menu` are split buttons. */
/** `compact` draws actions that have an icon as icon buttons, their label (and key) in a tooltip. */
function ActionButtons({ actions, onRun, size = "sm", enter, enterKeys = { hint: "↵", ariaKeys: "Enter" }, keys, compact }: { actions: Action[]; onRun: (a: Action) => void; size?: "sm" | "default"; enter?: Action; enterKeys?: { hint: string; ariaKeys: string }; keys?: boolean; compact?: boolean }) {
	return (
		<>
			{actions.map((a) =>
				a.checked !== undefined ? (
					<label key={a.id} className={cn("flex cursor-default items-center gap-2 rounded-md px-1.5 text-sm whitespace-nowrap", a.disabled && "opacity-50")}>
						<Switch checked={a.checked} disabled={a.disabled} onCheckedChange={() => onRun(a)} aria-label={a.label} />
						{a.label}
					</label>
				) : (
					<SplitButton key={a.id} a={a} size={size} variant={a.tone === "destructive" ? "destructive" : a.primary ? "default" : "outline"} onRun={onRun} hints={a === enter ? <KeyHint keys={enterKeys.hint} /> : keys && a.key && <KeyHint keys={formatKey(a.key)} />} ariaKeys={a === enter ? enterKeys.ariaKeys : keys && a.key ? ariaShortcut(a.key) : undefined} iconOnly={compact && !!a.icon} />
				),
			)}
		</>
	);
}

type ButtonVariant = "default" | "outline" | "ghost" | "destructive";

/** An alternative in a split button's menu (or the row menu): its icon, label and key. */
function AlternativeItem({ a, onRun, inset }: { a: Action; onRun: (a: Action) => void; inset?: boolean }) {
	return (
		<DropdownMenuItem disabled={a.disabled} variant={a.tone === "destructive" ? "destructive" : "default"} onSelect={() => onRun(a)} className={cn(inset && "pl-7 text-muted-foreground focus:text-accent-foreground")}>
			{a.icon && <Icon name={a.icon} />}
			{a.label}
			{a.key && <DropdownMenuShortcut>{formatKey(a.key)}</DropdownMenuShortcut>}
		</DropdownMenuItem>
	);
}

/**
 * A button; with `menu`, a split button: the main part runs the action, the joined chevron opens
 * its alternatives. Both halves share the variant and a 1 px divider separates them.
 */
function SplitButton({ a, size, variant, onRun, hints, ariaKeys, className, iconOnly }: { a: Action; size: "sm" | "default"; variant: ButtonVariant; onRun: (a: Action) => void; hints?: ReactNode; ariaKeys?: string; className?: string; iconOnly?: boolean }) {
	const [open, setOpen] = useState(false);
	const main = iconOnly ? (
		// Its label and key move to a tooltip.
		<ShortcutTooltip label={a.label} keys={a.key ? formatKey(a.key) : undefined}>
			<Button size={size === "sm" ? "icon-sm" : "icon"} disabled={a.disabled} variant={variant} aria-label={a.label} aria-keyshortcuts={ariaKeys} onClick={() => onRun(a)} className={cn(a.menu?.length && "rounded-r-none", className)}>
				<Icon name={a.icon!} />
			</Button>
		</ShortcutTooltip>
	) : (
		<Button size={size} disabled={a.disabled} variant={variant} aria-keyshortcuts={ariaKeys} onClick={() => onRun(a)} className={cn(a.menu?.length && "rounded-r-none", className)}>
			{a.icon && <Icon name={a.icon} />}
			{a.label}
			{hints}
		</Button>
	);
	if (!a.menu?.length) return main;
	return (
		<div role="group" aria-label={a.label} data-slot="split-button" className="inline-flex shrink-0 items-stretch">
			{main}
			<DropdownMenu open={open} onOpenChange={setOpen}>
				<DropdownMenuTrigger asChild>
					<Button
						size={size === "sm" ? "icon-sm" : "icon"}
						variant={variant}
						disabled={a.menu.every((m) => m.disabled)}
						aria-label={`Other ways: ${a.label}`}
						className={cn(
							"w-6 rounded-l-none",
							variant === "outline" && "-ml-px",
							variant === "default" && "border-l-primary-foreground/25",
							variant === "destructive" && "border-l-destructive/25",
						)}
					>
						<ChevronDown className="size-3.5" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="min-w-48" onCloseAutoFocus={toTable} onKeyDown={runByKey(a.menu, (m) => (setOpen(false), onRun(m)))}>
					{a.menu.map((m) => (
						<AlternativeItem key={m.id} a={m} onRun={onRun} />
					))}
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}

/** A segmented control (one of a few); its changes arrive as `field` events. */
function Segmented({ node, emit }: { node: Extract<Node, { type: "segmented" }>; emit: Emit }) {
	const [value, setValue] = useState(node.value);
	useEffect(() => setValue(node.value), [node]); // every new tree, so a refused change shows the value the plugin kept
	return (
		<Tabs value={value} onValueChange={(v) => { setValue(v); emit("field", payloadFor({ kind: "field", form: node.id, field: node.id, value: v })); }}>
			<TabsList data-view-control aria-label={node.label ?? node.id}>
				{node.options.map((o) => {
					const trigger = <TabsTrigger value={o.value} className="gap-1.5 px-3 aria-selected:text-selected-foreground dark:aria-selected:text-selected-foreground">
						{o.icon && <Icon name={o.icon} />}{o.label}
					</TabsTrigger>;
					return o.tooltip ? <Tooltip key={o.value} delayDuration={200}>
						<TooltipTrigger asChild><span className="inline-flex">{trigger}</span></TooltipTrigger>
						<TooltipContent className="max-w-xs">{o.tooltip}</TooltipContent>
					</Tooltip> : <span key={o.value} className="contents">{trigger}</span>;
				})}
			</TabsList>
		</Tabs>
	);
}

/**
 * A choice from a menu (`ui.choice-control`): a toolbar button showing "Label · chosen", and a
 * menu of radio items, grouped under their `section` headings, each with an optional quieter
 * description. Changes arrive as `field` events, like a segmented control.
 */
function Choice({ node, emit }: { node: Extract<Node, { type: "choice" }>; emit: Emit }) {
	const readOnly = useContext(ReadOnly);
	const [value, setValue] = useState(node.value);
	useEffect(() => setValue(node.value), [node]); // every new tree, so a refused change shows the value the plugin kept
	const chosen = node.options.find((o) => o.value === value);
	// Options in order, a heading before the first of each section.
	const groups: { section?: string; options: typeof node.options }[] = [];
	for (const o of node.options) {
		const last = groups.at(-1);
		if (last && last.section === o.section) last.options.push(o);
		else groups.push({ section: o.section, options: [o] });
	}
	return (
		<DropdownMenu>
			{/* Read-only, Radix's own `disabled` too: it opens on pointerdown, which a disabled fieldset doesn't stop. */}
			<DropdownMenuTrigger asChild disabled={readOnly}>
				<Button variant="outline" size="sm" data-view-control className="h-8 shrink-0 gap-1.5">
					{node.icon && <Icon name={node.icon} />}
					{node.label}
					{chosen && <span className="max-w-48 truncate font-normal text-muted-foreground">· {chosen.label}</span>}
					{!readOnly && <ChevronDown className="size-3.5 opacity-60" />}
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent data-view-control align="start" className="w-72" onCloseAutoFocus={toTable}>
				<DropdownMenuRadioGroup value={value} onValueChange={(v) => { setValue(v); emit("field", payloadFor({ kind: "field", form: node.id, field: node.id, value: v })); }}>
					{groups.map((g, i) => (
						<Fragment key={i}>
							{i > 0 && <DropdownMenuSeparator />}
							{g.section && <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{g.section}</DropdownMenuLabel>}
							{g.options.map((o) => (
								<DropdownMenuRadioItem key={o.value} value={o.value} className="items-start py-1.5">
									<span className="flex min-w-0 flex-col">
										<span className="truncate">{o.label}</span>
										{o.description && <span className="text-xs text-muted-foreground">{o.description}</span>}
									</span>
								</DropdownMenuRadioItem>
							))}
						</Fragment>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** A page toolbar control: segmented, or a choice from a menu. */
const Control = ({ node, emit }: { node: Extract<Node, { type: "segmented" | "choice" }>; emit: Emit }) => (node.type === "choice" ? <Choice node={node} emit={emit} /> : <Segmented node={node} emit={emit} />);

export function Render({ node, emit }: { node: Node; emit: Emit }): ReactNode {
	const readOnly = useContext(ReadOnly);
	switch (node.type) {
		case "page":
			return <Page node={node} emit={emit} />;
		// A floating plugin's root, shown elsewhere (Floating.tsx draws the window around it).
		case "floating":
			return (
				<div className="flex min-h-0 flex-1 flex-col gap-2">
					{node.children.map((c, i) => (
						<Render key={i} node={c} emit={emit} />
					))}
				</div>
			);
		case "stack":
			return (
				<div className={cn("flex", node.direction === "row" ? "flex-row" : "flex-col")} style={{ gap: `${(node.gap ?? 4) * 0.25}rem` }}>
					{node.children.map((c, i) => (
						<Render key={i} node={c} emit={emit} />
					))}
				</div>
			);
		case "table":
			return <DataTable node={node} emit={emit} />;
		case "list":
			return <List node={node} emit={emit} />;
		case "stats":
			return <Stats node={node} />;
		case "form":
			return <Form node={node} emit={emit} />;
		case "empty":
			return <EmptyState title={node.title} description={node.description} icon={node.icon} />;
		case "text":
			return <p className={cn("text-sm leading-relaxed whitespace-pre-line", textClass(node.tone ?? "default"), node.mono && "font-mono")}>{node.text}</p>;
		case "card":
			return <CardNode node={node} emit={emit} />;
		case "details":
			return <Details items={node.items} />;
		case "log":
			return <Log node={node} />;
		case "progress":
			return <ProgressNode node={node} />;
		case "markdown":
			return <Markdown text={node.text} />;
		case "terminal":
			return (
				<Suspense fallback={<div className="min-h-0 flex-1 rounded-md border bg-muted" />}>
					<TerminalView node={node} />
				</Suspense>
			);
		case "conversation":
			return <ConversationView node={node} emit={emit} />;
		case "timeline":
			return <Timeline node={node} emit={emit} />;
		case "history":
			return <HistoryTimeline node={node as FilledHistory} />;
		case "composer":
			return readOnly ? null : <Composer node={node} emit={emit} />;
		case "segmented":
			return <Frozen><Segmented node={node} emit={emit} /></Frozen>;
		case "choice":
			return <Frozen><Choice node={node} emit={emit} /></Frozen>;
		default:
			return <EmptyState title="Unknown component" description={`This ToolBelt can't draw “${(node as { type: string }).type}” yet.`} icon="puzzle" />;
	}
}

export function EmptyState({ title, description, icon }: { title: string; description?: string; icon?: string }) {
	return (
		<Empty className="py-16">
			<EmptyHeader>
				<EmptyMedia variant="icon">
					<Icon name={icon ?? "inbox"} />
				</EmptyMedia>
				<EmptyTitle>{title}</EmptyTitle>
				{description && <EmptyDescription>{description}</EmptyDescription>}
			</EmptyHeader>
		</Empty>
	);
}

// ── page: toolbar + content ──────────────────────────────────────────────
function Page({ node, emit }: { node: Extract<Node, { type: "page" }>; emit: Emit }) {
	// The search text is the person's view, shared by every person's screen (the SDK fills
	// `search.query`): the box follows it when another screen or an agent changes it, and keeps
	// what is being typed here until the plugin has it.
	const shared = node.search?.query ?? "";
	const [query, setQuery] = useState(shared);
	const sent = useRef(shared);
	useEffect(() => {
		if (shared === sent.current) return; // our own text coming back
		sent.current = shared;
		clearTimeout(timer.current);
		setQuery(shared);
	}, [shared]);
    const selectionRequest = useContext(SelectionRequestContext);
    const lastRequest = useRef<number | null>(null);
    useEffect(() => {
        if (!selectionRequest || lastRequest.current === selectionRequest.token) return;
        lastRequest.current = selectionRequest.token;
        if (node.search && query) { setQuery(""); sent.current = ""; emit("search", { query: "" }); }
    }, [selectionRequest, node.search, query, emit]);
	const input = useRef<HTMLInputElement>(null);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const onQuery = (q: string) => {
		setQuery(q);
		clearTimeout(timer.current);
		timer.current = setTimeout(() => {
			sent.current = q;
			emit("search", { query: q });
		}, 120);
	};
	// A focused page (section focus) keeps its search box away until it's asked for.
	const [searching, setSearching] = useState(false);
	useWindowKeys((e) => {
		const pane = root.current?.closest<HTMLElement>("[data-keyboard-pane]");
		if (e.defaultPrevented || (pane && pane.dataset.keyboardActive !== "true")) return;
		if ((e.metaKey && e.key === "f") || (e.key === "/" && !ownsKey(e) && !overlayOpen())) {
			e.preventDefault();
			setSearching(true);
			requestAnimationFrame(() => (input.current?.focus(), input.current?.select()));
		}
	}, { enabled: !!node.search });

	// Toolbar actions' own keys ("n": New task). A selected row's action with the same key
	// wins: the table sees the key first and claims it, so the page waits until it has.
	const root = useRef<HTMLDivElement>(null);
	const keyed = useMemo(() => (node.actions ?? []).filter((a) => a.key && a.checked === undefined), [JSON.stringify(node.actions ?? [])]);
	const runRef = useRef<(a: Action) => void>(() => {});
	useWindowKeys((e) => {
		if (e.metaKey || e.ctrlKey || e.repeat || ownsKey(e) || overlayOpen()) return;
		if (!root.current?.getClientRects().length) return;
		const pane = root.current.closest<HTMLElement>("[data-keyboard-pane]");
		if (pane && pane.dataset.keyboardActive !== "true") return;
		const a = actionForEvent(keyed, e);
		if (a) setTimeout(() => !e.defaultPrevented && runRef.current(a));
	}, { enabled: keyed.length > 0 });

	// ── section focus (`ui.section-focus`, section-focus.tsx) ──
	const phone = usePhone();
	const paneActions = useContext(PaneActionsContext);
	const popover = document.documentElement.dataset.surface === "popover";
	const focusable = useMemo(() => focusTable(node.children), [node.children]);
	const focusKey = (focusable?.focus ?? []).join("\n");
	const focus = useMemo(() => focusable?.focus ?? [], [focusKey]);
	const focused = focus.length > 0;
	const declared = useMemo(() => flatSections(focusable?.sections), [focusable?.sections]);
	const labelOf = (id: string) => declared.find((sec) => sec.id === id)?.label ?? id;
	const [focusSelected, setFocusSelected] = useCollectionSelection(`${focusable?.id ?? ""}:selected`, `table:${focusable?.id ?? ""}`);
	// A row selected from outside the focus (a link, an agent showing it) brings its section
	// along while it stays selected. A selection made before the focus doesn't count.
	const before = useRef({ key: focusKey, selected: focusSelected });
	if (before.current.key !== focusKey) before.current = { key: focusKey, selected: focusSelected };
	else if (before.current.selected !== focusSelected) before.current.selected = null;
	const outside = (item: string | null) => {
		if (!focusable || !item) return null;
		// A row, or the header of the section it brought along.
		const parents = sectionAncestors(focusable.sections);
		const header = item.startsWith(HEADER) ? declared.find((sec) => headerId(sectionKey(sec.id, parents.get(sec.id))) === item) : undefined;
		const chain = header ? [...parents.get(header.id)!.map((a) => a.id), header.id] : sectionsOfRow(focusable, item);
		return chain?.length && !chain.some((id) => focus.includes(id)) ? chain.at(-1)! : null;
	};
	const stale = focused ? outside(before.current.selected) : null;
	const guest = focused && !stale ? outside(focusSelected) : null;
	useEffect(() => {
		if (stale) setFocusSelected(null);
	}, [stale, setFocusSelected]);
	const [tray, setTray] = useState<string[]>([]);
	const [picking, setPicking] = useState(false);
	const [armed, setArmed] = useState(false);
	const [left, setLeft] = useState<string[]>([]);
	const armTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const leftTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	// Whether this screen sent the latest change of focus: another screen's arrives with a toast.
	const mine = useRef(false);
	const disarm = () => (clearTimeout(armTimer.current), setArmed(false));
	const live = useRef({ focus, focusable });
	live.current = { focus, focusable };
	const enterFocus = useCallback((ids: string[]) => {
		const { focusable } = live.current;
		if (!focusable) return;
		const sections = orderFocus(focusable.sections, ids);
		mine.current = true;
		setTray([]);
		setPicking(false);
		emit("section-focus", { table: focusable.id, sections });
	}, [emit]);
	const leaveFocus = useCallback(() => {
		const { focus, focusable } = live.current;
		if (!focusable || !focus.length) return;
		mine.current = true;
		setPicking(false);
		setLeft(focus);
		clearTimeout(leftTimer.current);
		leftTimer.current = setTimeout(() => setLeft([]), 1200);
		emit("section-focus", { table: focusable.id, sections: [] });
		// Touch has no way back as quick as F ↵: offer one.
		if (touchPrimary) toast("Left focus", { duration: 5000, action: { label: "Return", onClick: () => enterFocus(focus) } });
	}, [emit, enterFocus]);
	const gather = useCallback((id: string) => setTray((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id])), []);
	const pick = useCallback(() => setPicking(true), []);
	// Said to screen readers when a focus starts or ends (the region is always there).
	const [announced, setAnnounced] = useState("");
	const wasFocused = useRef(focused);
	useEffect(() => {
		disarm();
		if (focused) setAnnounced(`Focused on ${sentence(focus.map(labelOf))}. ${touchPrimary ? "Leave ends it." : "Escape twice to leave."}`);
		else if (wasFocused.current) setAnnounced("Left focus");
		wasFocused.current = focused;
		if (focused && !mine.current) toast(`Focus on ${sentence(focus.map(labelOf))}`, { duration: 5000, action: { label: "Leave", onClick: () => leaveFocus() } });
		mine.current = false;
	}, [focusKey]);
	// A focus that arrived with the screen (a restart, coming back to it) needs no announcement.
	const mounted = useRef(false);
	useLayoutEffect(() => {
		if (!mounted.current) mine.current = true;
		mounted.current = true;
	}, []);
	useEffect(() => () => (clearTimeout(armTimer.current), clearTimeout(leftTimer.current)), []);
	useHideChrome(focused && !popover);
	const focusUI = useMemo<FocusUI | null>(
		() => (focusable ? { table: focusable.id, focus, guest, tray, enter: enterFocus, leave: leaveFocus, gather, pick, left } : null),
		[focusable?.id, focus, guest, tray, enterFocus, leaveFocus, gather, pick, left],
	);
	const onThisPage = () => {
		if (!root.current?.getClientRects().length) return false;
		const pane = root.current.closest<HTMLElement>("[data-keyboard-pane]");
		return !pane || pane.dataset.keyboardActive === "true";
	};
	// The tray's keys come before the table's (↵ would fold the selected header).
	useWindowKeys((e) => {
		if (e.metaKey || e.ctrlKey || e.altKey || ownsKey(e) || overlayOpen() || !onThisPage()) return;
		if (e.key === "Enter") (e.preventDefault(), enterFocus(tray));
		else if (e.key === "Escape") (e.preventDefault(), setTray([]));
	}, { capture: true, enabled: tray.length > 0 });
	// F opens the picker (a selected header's F, a row's or a toolbar action's own F come first);
	// Escape leaves a focus on its second press, after everything else it closes or clears.
	useWindowKeys((e) => {
		if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || ownsKey(e) || overlayOpen() || !onThisPage()) return;
		if (e.key.toLowerCase() === "f" && !actionForEvent(keyed, e)) setTimeout(() => !e.defaultPrevented && setPicking(true));
		if (e.key === "Escape" && focused && !(e.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable=true]"))
			setTimeout(() => {
				if (e.defaultPrevented) return;
				if (armed) return leaveFocus();
				setArmed(true);
				clearTimeout(armTimer.current);
				armTimer.current = setTimeout(() => setArmed(false), LEAVE_WINDOW_MS);
			});
	}, { enabled: !!focusable });
	const filterNote = useMemo(() => {
		const parts = (node.filters ?? []).filter((f) => f.selected.length && !atFilterDefault(f, f.selected)).map((f) => {
			const names = f.selected.map((v) => f.options.find((o) => o.value === v)?.label ?? v);
			return `${f.label} is ${names.length > 2 ? `${names.length} values` : names.join(" or ")}`;
		});
		return parts.join(" · ");
	}, [node.filters]);

	const words = (node.highlight ?? []).filter((w) => w.trim().length > 0);
	const highlight = useMemo(() => (words.length ? new RegExp(`(${words.map(escape).sort((a, b) => b.length - a.length).join("|")})`, "ig") : null), [words.join("\n")]);
	const { run, dialog: confirm } = useConfirm(emit);
	runRef.current = (a) => run(a);
	// A page sidebar (`ui.page-sidebar`, page-sidebar.tsx): on a phone, its list until an item is opened.
	const sidebar = node.sidebar && node.sidebar.items.length + (node.sidebar.add ? 1 : 0) > 0 ? node.sidebar : undefined;
	const [sidebarOpened, setSidebarOpened] = useState(false);
	const sidebarList = !!sidebar && phone && !sidebarOpened;
	useEdgeBack(sidebar && phone && sidebarOpened ? () => setSidebarOpened(false) : null);
	const hasToolbar = !sidebarList && !!(node.search || node.controls?.length || node.actions?.length || node.summary);
	// A narrow toolbar shows its actions as icon buttons.
	const toolbar = useRef<HTMLDivElement>(null);
	const [compact, setCompact] = useState(false);
	const [toolbarWidth, setToolbarWidth] = useState(Infinity);
	useLayoutEffect(() => {
		const el = toolbar.current;
		if (!el) return;
		const measure = () => (setCompact(el.clientWidth < COMPACT_TOOLBAR), setToolbarWidth(el.clientWidth));
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, [!!hasToolbar]);
	// Pages without a table read better as a centered column.
	const narrow = !node.children.some((c) => c.type === "table");
	// A table among other content, or several tables: other content keeps its height and the page
	// scrolls when it all doesn't fit (a phone), each table filling its share of what's left but
	// never squeezed below a usable height, scrolling its rows itself.
	const tablesOnly = !narrow && node.children.every((c) => c.type === "table") && node.children.length > 1;
	const mixed = !narrow && (tablesOnly || node.children.some((c) => c.type !== "table"));
	// A phone-width toolbar stacks: the filter box and the actions on one row, the view controls
	// (filters, segmented controls, summary) scrolling sideways on a row of their own.
const stacked = compact && toolbarWidth < STACK_TOOLBAR && document.documentElement.dataset.surface !== "popover";
	const views = !!(node.filters?.length || node.controls?.length || node.summary);
	const searchBox = node.search ? (
		<InputGroup data-view-control data-filtering={!!query} className={cn("shrink-0 transition-colors duration-200", stacked ? "min-w-0 flex-1" : "w-64", !!query && ACTIVE_QUERY)}>
							<InputGroupAddon>
								<Search />
							</InputGroupAddon>
							<InputGroupInput
								ref={input}
								placeholder={node.search.placeholder}
								value={query}
								onChange={(e) => onQuery(e.target.value)}
								onBlur={() => setSearching(false)}
								onKeyDown={(e) => {
									// Esc clears, then leaves; ↓ and ↵ go on to the results. Leaving goes to
									// the screen's table, else its content, never nowhere.
									const leave = () => {
										const region = input.current?.closest<HTMLElement>("[data-focus-region], [data-keyboard-pane]");
										if (region) focusRegion(region);
										else input.current?.blur();
									};
									if (e.key === "Escape") {
										if (query) onQuery("");
										else leave();
									}
									if (e.key === "ArrowDown" || e.key === "Enter") leave();
								}}
							/>
							<InputGroupAddon align="inline-end">
								{query ? (
									<InputGroupButton size="icon-xs" onClick={() => onQuery("")} aria-label="Clear">
										<X />
									</InputGroupButton>
								) : (
									<Kbd>/</Kbd>
								)}
							</InputGroupAddon>
						</InputGroup>
	) : null;
	return (
		<HighlightContext.Provider value={highlight}>
		<TagCatalogs.Provider value={node.tagCatalogs}>
<SectionFocus.Provider value={focusUI}>
<div ref={root} className="@container/page relative flex h-full min-h-0 min-w-0 flex-col">
			{sidebar && phone && sidebarOpened && <PageSidebarBack sidebar={sidebar} onBack={() => setSidebarOpened(false)} />}
			{focused && focusable && (
				<FocusBar
					chips={orderFocus(focusable.sections, focus).map((id) => ({ id, label: labelOf(id) }))}
					guest={guest ? { id: guest, label: labelOf(guest) } : null}
					note={filterNote}
					armed={armed}
					touch={touchPrimary}
					compact={phone}
					onRemove={(id) => (focus.length > 1 ? enterFocus(focus.filter((x) => x !== id)) : leaveFocus())}
					onAdd={pick}
					onLeave={leaveFocus}
				>
					{(searching || !!query) && searchBox}
					{!!node.actions?.length && <ActionButtons actions={node.actions} onRun={(a) => run(a)} keys compact={phone} size={phone ? "default" : "sm"} />}
				</FocusBar>
			)}
			{hasToolbar && !focused && (
<div ref={toolbar} className={cn("flex w-full min-w-0 shrink-0 items-center", stacked ? "flex-wrap gap-x-2 gap-y-2 px-3 pt-3 pb-2" : "gap-3 px-6 pt-4 pb-3", narrow && "mx-auto max-w-4xl")}>
						{stacked && searchBox}
						{/* One row at any width: what doesn't fit scrolls sideways; the actions stay put. */}
						{(!stacked || views) && <ScrollStrip className={cn("flex-1", stacked && searchBox && "order-last basis-full")}>
					{!stacked && searchBox}
					{arrangesFilters(node.filters) ? (
						<>
							{/* Arranged filters come first; controls follow after a divider. */}
							<FilterRow filters={node.filters!} emit={emit} leading={stacked} />
							{!!node.controls?.length && <span aria-hidden className="h-5 w-px shrink-0 bg-border" />}
							{node.controls?.map((control) => <Control key={control.id} node={control} emit={emit} />)}
						</>
					) : (
						<>
							{node.controls?.map((control) => <Control key={control.id} node={control} emit={emit} />)}
							{node.filters?.map((f) => (
								<FilterMenu key={f.id} filter={f} emit={emit} />
							))}
						</>
					)}
					{node.summary && <span className="shrink-0 text-sm whitespace-nowrap text-muted-foreground tabular-nums">{node.summary}</span>}
						</ScrollStrip>}
					{!!node.actions?.length && (
						<div className={cn("ml-auto flex shrink-0 items-center", stacked ? "gap-1.5" : "gap-2")}>
								<ActionButtons actions={node.actions} onRun={(a) => run(a)} keys compact={compact} size={stacked ? "default" : "sm"} />
						</div>
					)}
				</div>
			)}
			{sidebarList ? (
				<div data-page-scroll className="min-h-0 flex-1 overflow-auto">
					<PageSidebarList sidebar={sidebar!} emit={emit} run={run} onOpen={() => setSidebarOpened(true)} />
				</div>
			) : (
			<div className={cn("flex min-h-0 min-w-0 flex-1", !sidebar && "contents")}>
			{sidebar && !phone && <PageSidebarColumn sidebar={sidebar} emit={emit} run={run} />}
			{/* `data-page-scroll`, a `data-mixed` column or a page's last table: end with room for a phone's floating button (index.css). */}
			<div data-page-scroll={narrow || undefined} className={cn("min-h-0 min-w-0 flex-1", narrow ? "overflow-auto" : mixed ? "flex overflow-y-auto overscroll-contain" : "flex")}>
				<div
					data-page-column
					data-mixed={mixed || undefined}
					className={cn(
						"flex min-h-0 min-w-0 flex-1 flex-col gap-6",
						narrow && "mx-auto w-full max-w-4xl px-3 py-3 @min-[40rem]/page:px-6 @min-[40rem]/page:py-4",
						// The table starts from a fixed height (not its rows') and grows into what's left.
						mixed && "h-max min-h-full [&>*:not([data-table])]:shrink-0 [&>[data-table]]:min-h-48 [&>[data-table]]:basis-48",
						// On a phone, a table among other content starts at 60% of the screen; a page of tables
						// alone gives each its rows' height, one after another.
						mixed && (tablesOnly ? "phone:[&>[data-table]]:min-h-0 phone:[&>[data-table]]:flex-none" : "phone:[&>[data-table]]:min-h-[60svh] phone:[&>[data-table]]:basis-[60svh]"),
					)}
				>
					{node.children.map((c, i) => (
						<Render key={i} node={c} emit={emit} />
					))}
				</div>
			</div>
			</div>
			)}
			{confirm}
			<PageDialog dialog={node.dialog} emit={emit} />
			{focusable && <span role="status" aria-live="polite" className="sr-only">{announced}</span>}
			{focusable && tray.length > 0 && <FocusTray labels={orderFocus(focusable.sections, tray).map(labelOf)} onEnter={() => enterFocus(tray)} onDrop={() => setTray([])} />}
			{focusable && (
				<FocusPicker
					open={picking}
					sections={focusable.sections ?? []}
					counts={sectionCounts(focusable)}
					start={orderFocus(focusable.sections, focused ? focus : tray.length ? tray : (focusable.lastFocus ?? []))}
					focused={focused}
					sheet={phone}
					onClose={() => setPicking(false)}
					onEnter={enterFocus}
					onLeave={leaveFocus}
				/>
			)}
			{focusable && !focused && !popover && paneActions && createPortal(
				<ShortcutTooltip label="Focus on sections" keys="F">
					<Button variant="ghost" size={phone ? "icon" : "icon-sm"} className="text-muted-foreground" aria-label="Focus on sections" aria-keyshortcuts="F" onClick={pick}>
						<FocusMark />
					</Button>
				</ShortcutTooltip>,
				paneActions,
			)}
		</div>
		</SectionFocus.Provider>
		</TagCatalogs.Provider>
		</HighlightContext.Provider>
	);
}

/** What an arranged filter (`Filter.group`) gets from its row: its level, grouping and moving. */
type Arranged = {
	/** Its grouping level (1, 2, …) while it groups. */
	tier?: number;
	toggleGroup: () => void;
	step: (dir: -1 | 1) => void;
	/** A press that may become a drag; returns whether it did (then it isn't a click). */
	press: (e: React.PointerEvent<HTMLElement>) => void;
	dragging: boolean;
	/** The button, for the row's animation. */
	ref: (el: HTMLElement | null) => void;
	/** The press turned into a drag: the click that follows doesn't open the menu. */
	dragged: () => boolean;
};

/**
 * A multi-select filter: a toolbar button ("Agent", or "Agent · Claude Code" / "Agent · 2") and
 * a menu of checkboxes that stays open while you tick. The choice shows at once; the plugin
 * hears it as a `filter` event and filters. Arranged (`arranged`), it also shows its grouping
 * level and opens with a Group by switch, and the row moves it.
 */
export function FilterMenu({ filter, emit, arranged }: { filter: Filter; emit: Emit; arranged?: Arranged }) {
	// Ticks show immediately; the plugin's next render confirms them.
	const [picked, setPicked] = useState(filter.selected);
	const searchInput = useRef<HTMLInputElement>(null);
	const [query, setQuery] = useState("");
	const [open, setOpen] = useState(false);
	const openAtPress = useRef(false);
	const matches = filter.options.filter((o) => o.label.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
	// The plugin's sections (`ui.filter-sections`), or options with tasks before those without.
	const groups = filterOptionGroups(matches);
	const sectioned = matches.some((o) => o.section !== undefined);
	const sent = JSON.stringify(filter.selected);
	useEffect(() => setPicked(filter.selected), [sent]);
	const set = (values: string[]) => {
		setPicked(values);
		emit("filter", { filter: filter.id, values });
	};
	const on = new Set(picked);
	const names = filter.options.filter((o) => on.has(o.value)).map((o) => o.label);
	const atDefault = atFilterDefault(filter, picked);
	const filtering = picked.length > 0 && !atDefault;
	const grouping = !!filter.group;
	const blocked = !grouping && !!filter.groupDisabled;
	return (
		<DropdownMenu open={open} onOpenChange={setOpen}>
			<DropdownMenuTrigger asChild>
				<Button
					ref={arranged?.ref}
					variant="outline"
					size="sm"
					data-view-control
					data-filter-id={filter.id}
					data-filtering={filtering}
					data-grouping={grouping || undefined}
					aria-keyshortcuts={arranged ? "Alt+ArrowLeft Alt+ArrowRight" : undefined}
					className={cn(
						"h-8 shrink-0 gap-1.5 transition-colors duration-200",
						grouping && "border-primary/40 bg-primary/5",
						filtering && ACTIVE_QUERY,
						// Touch: a swipe scrolls the toolbar; a long press lifts the filter to move it.
							arranged && "touch-pan-x select-none",
						arranged?.dragging && "z-10 cursor-grabbing shadow-md ring-2 ring-ring",
					)}
						onPointerDown={arranged ? (e) => {
							// The row decides between a click and a drag; the menu opens on the click.
							if (e.button !== 0 || e.ctrlKey) return;
							openAtPress.current = open;
							if (e.pointerType === "touch") {
								const press = { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId, currentTarget: e.currentTarget, target: e.target } as unknown as React.PointerEvent<HTMLElement>;
								watchHold(e, { onHold: () => arranged.press(press) });
								return;
							}
							e.preventDefault();
							arranged.press(e);
						} : undefined}
					onClick={arranged ? (e) => {
						// This handler owns opening; the trigger's tap-to-open stands aside.
						e.preventDefault();
						if (arranged.dragged() || openAtPress.current) return;
						setOpen(true);
					} : undefined}
					onKeyDown={arranged ? (e) => {
						if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
						e.preventDefault();
						e.stopPropagation();
						arranged.step(e.key === "ArrowLeft" ? -1 : 1);
					} : undefined}
				>
					{arranged?.tier !== undefined && (
						<span aria-label={`Grouping level ${arranged.tier}`} className="-ml-1 grid size-4 place-items-center rounded-[4px] bg-primary font-mono text-[10px] font-semibold leading-none text-primary-foreground tabular-nums">
							{arranged.tier}
						</span>
					)}
					{filter.icon && <Icon name={filter.icon} />}
					{filter.label}
					{atDefault && filter.default ? (
						<span className="max-w-36 truncate font-normal text-muted-foreground">· {filter.default.label}</span>
					) : names.length > 0 && <span className="max-w-36 truncate font-normal text-muted-foreground">· {names.length === 1 ? names[0] : names.length}</span>}
					<ChevronDown className="size-3.5 opacity-60" />
				</Button>
			</DropdownMenuTrigger>
			{/* Arranged, the menu follows its button while the row slides it to a new place. */}
			<DropdownMenuContent data-view-control align="start" className="w-64 overflow-x-hidden" onCloseAutoFocus={toTable} updatePositionStrategy={arranged ? "always" : undefined}>
				{arranged && (
					<>
						<DropdownMenuItem
							role="menuitemcheckbox"
							aria-checked={grouping}
							data-group-switch
							disabled={blocked}
							className={cn("gap-3 py-2 transition-colors duration-200", grouping && "bg-primary/10 focus:bg-primary/15")}
							onSelect={(e) => {
								e.preventDefault();
								arranged.toggleGroup();
							}}
						>
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="truncate font-medium">Group by {filter.label}</span>
								<span className={cn("truncate text-xs text-muted-foreground", grouping && "text-primary")}>
									{grouping && arranged.tier !== undefined ? `Level ${arranged.tier}` : blocked ? filter.groupDisabled : "Off"}
								</span>
							</span>
							<Switch checked={grouping} disabled={blocked} tabIndex={-1} aria-hidden className="pointer-events-none" />
						</DropdownMenuItem>
						<DropdownMenuSeparator />
					</>
				)}
				<div className="px-2 pt-2 pb-1">
					<Input ref={searchInput} className={cn("min-w-0 transition-colors duration-200", !!query && ACTIVE_QUERY)} autoFocus aria-label={`Search ${filter.label} options`} placeholder="Search options…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
						if (e.key === "Escape") return;
						// Stop at the input: stopping on Content is too late to prevent Radix's
						// typeahead handler on that same element from moving focus to an item.
						e.stopPropagation();
						if (e.key === "ArrowDown") {
							e.preventDefault();
							(e.currentTarget.closest("[role=menu]")?.querySelector("[role=menuitemcheckbox]:not([data-group-switch])") as HTMLElement)?.focus();
						}
						if (e.key === "ArrowUp" && arranged) {
							e.preventDefault();
							(e.currentTarget.closest("[role=menu]")?.querySelector("[data-group-switch]") as HTMLElement)?.focus();
						}
					}} />
				</div>
				<DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{filter.label}: show only…</DropdownMenuLabel>
				<div className="max-h-72 min-w-0 overflow-x-hidden overflow-y-auto">
					{groups.map((group, i) => <div key={i}>
						{i > 0 && <DropdownMenuSeparator />}
						{group.section && <DropdownMenuLabel className="pt-1 text-xs font-normal text-muted-foreground">{group.section}</DropdownMenuLabel>}
						{group.options.map((o) => <DropdownMenuCheckboxItem key={o.value} checked={on.has(o.value)} onSelect={(e) => e.preventDefault()} onCheckedChange={(c) => set(c ? [...picked, o.value] : picked.filter((v) => v !== o.value))}>
							{o.dot && <Dot dot={typeof o.dot === "string" ? o.dot : { ...o.dot, label: undefined }} />}
							{/* In the plugin's sections an option counted 0 keeps its place, quieter. */}
							<span className={cn("min-w-0 flex-1 truncate", sectioned && o.count === 0 && "text-muted-foreground")}>{o.label}</span>
							<span className="text-xs text-muted-foreground tabular-nums">{o.count}</span>
						</DropdownMenuCheckboxItem>)}
					</div>)}
					{!matches.length && <p className="px-2 py-4 text-sm text-muted-foreground">No matching options.</p>}
				</div>
				{(picked.length > 0 || (filter.default && !atDefault)) && <DropdownMenuSeparator />}
				{filter.default && !atDefault && (
					<DropdownMenuItem onSelect={(e) => { e.preventDefault(); set([...filter.default!.values]); searchInput.current?.focus(); }}>
						<RotateCcw />
						Reset to {filter.default.label}
					</DropdownMenuItem>
				)}
				{picked.length > 0 && (
					<DropdownMenuItem onSelect={(e) => { e.preventDefault(); set([]); searchInput.current?.focus(); }}>
						<X />
						Show all
					</DropdownMenuItem>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** How far a press moves before it's a drag rather than a click (px). */
const FILTER_DRAG_SLOP = 4;
/** Arranged filters slide to their new places this fast (the 200 ms house easing). */
const FILTER_MOVE_MS = 200;

/**
 * Arranged filters (capability `ui.filter-group`): the grouping filters first, numbered by level
 * with › between them, a divider, then the rest. A filter moves by its Group by switch (on: the
 * last level; off: first of the rest), by dragging (across the divider groups or stops
 * grouping), or by ⌥← / ⌥→. Each move shows at once, slides into place with focus and any open
 * menu staying with it, and is sent as one `filter-arrange` event.
 */
/** `leading`: the row starts its strip (a stacked toolbar), so a divider before every filter is dropped. */
function FilterRow({ filters, emit, leading }: { filters: Filter[]; emit: Emit; leading?: boolean }) {
	const sentSeq = useMemo(() => filterSequence(filters), [filters]);
	const sentKey = sentSeq.join("\n");
	const [seq, setSeq] = useState(sentSeq);
	useEffect(() => setSeq(sentSeq), [sentKey]);
	const byId = useMemo(() => new Map(filters.map((f) => [f.id, f])), [filters]);
	// Every element that slides: the filters and the divider.
	const els = useRef(new Map<string, HTMLElement>());
	const refFor = useCallback((id: string) => (el: HTMLElement | null) => {
		if (el) els.current.set(id, el);
		else els.current.delete(id);
	}, []);
	const first = useRef<{ rects: Map<string, DOMRect>; focus: string | null } | null>(null);
	const [dragging, setDragging] = useState<string | null>(null);
	const draggedAt = useRef(0);
	const live = useRef({ seq, filters });
	live.current = { seq, filters };

	/** Shows `next` at once, sliding everything from where it was. */
	const show = useCallback((next: string[]) => {
		if (next.join("\n") === live.current.seq.join("\n") || !allowsSequence(live.current.filters, next)) return false;
		const focused = (document.activeElement as HTMLElement | null)?.closest?.<HTMLElement>("[data-filter-id]")?.dataset.filterId ?? null;
		first.current = { rects: new Map([...els.current].map(([id, el]) => [id, el.getBoundingClientRect()])), focus: focused };
		setSeq(next);
		return true;
	}, []);
	const send = useCallback((next: string[]) => emit("filter-arrange", sequenceArrangement(next)), [emit]);
	const move = useCallback((next: string[]) => show(next) && send(next), [show, send]);

	useLayoutEffect(() => {
		const f = first.current;
		if (!f) return;
		first.current = null;
		// Reordering can drop focus from the moved filter; it keeps it, and stays in view.
		if (f.focus) {
			const el = els.current.get(f.focus);
			if (el && document.activeElement !== el && !document.activeElement?.closest("[role=menu]")) el.focus({ preventScroll: true });
			el?.scrollIntoView({ block: "nearest", inline: "nearest" });
		}
		if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		for (const [id, el] of els.current) {
			const was = f.rects.get(id);
			if (!was) continue;
			const now = el.getBoundingClientRect();
			const dx = was.left - now.left, dy = was.top - now.top;
			if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: FILTER_MOVE_MS, easing: "ease-out" });
		}
	}, [seq]);

	const press = (id: string) => (e: React.PointerEvent<HTMLElement>) => {
		const x0 = e.clientX, y0 = e.clientY;
		const before = live.current.seq;
		let active = false;
		const over = (x: number, y: number) => {
			for (const [other, el] of els.current) {
				if (other === id) continue;
				const r = el.getBoundingClientRect();
				// The divider is thin: it takes the gap around it too.
				const pad = other === FILTER_DIVIDER ? 8 : 0;
				if (y >= r.top - 4 && y <= r.bottom + 4 && x >= r.left - pad && x <= r.right + pad) return { other, after: x > r.left + r.width / 2 };
			}
			return null;
		};
		const hover = (x: number, y: number) => {
			const hit = over(x, y);
			if (!hit) return;
			const cur = live.current.seq;
			show(placeFilter(cur, id, cur.indexOf(hit.other) + (hit.after ? 1 : 0)));
		};
		// Held near an edge of the toolbar's scroll strip, a drag scrolls it to reach what's hidden.
		const strip = e.currentTarget.closest<HTMLElement>(`[${SCROLL_STRIP}]`);
		let at = { x: x0, y: y0 };
		let frame = 0;
		const edgeScroll = () => {
			if (strip) {
				const r = strip.getBoundingClientRect();
				const was = strip.scrollLeft;
				strip.scrollLeft += edgeScrollSpeed(at.x, r.left, r.right);
				if (strip.scrollLeft !== was) hover(at.x, at.y);
			}
			frame = requestAnimationFrame(edgeScroll);
		};
		const pointermove = (ev: PointerEvent) => {
			if (!active && Math.hypot(ev.clientX - x0, ev.clientY - y0) < FILTER_DRAG_SLOP) return;
			at = { x: ev.clientX, y: ev.clientY };
			if (!active) {
				active = true;
				setDragging(id);
				frame = requestAnimationFrame(edgeScroll);
			}
			hover(ev.clientX, ev.clientY);
		};
		const end = (commit: boolean) => {
			cancelAnimationFrame(frame);
			window.removeEventListener("pointermove", pointermove);
			window.removeEventListener("pointerup", up);
			window.removeEventListener("pointercancel", cancel);
			window.removeEventListener("keydown", key, true);
			if (!active) return;
			draggedAt.current = performance.now();
			setDragging(null);
			const now = live.current.seq;
			if (!commit) show(before);
			else if (now.join("\n") !== before.join("\n")) send(now);
		};
		const up = () => end(true);
		const cancel = () => end(false);
		const key = (ev: KeyboardEvent) => {
			if (ev.key !== "Escape" || !active) return;
			ev.preventDefault();
			ev.stopPropagation();
			end(false);
		};
		window.addEventListener("pointermove", pointermove);
		window.addEventListener("pointerup", up);
		window.addEventListener("pointercancel", cancel);
		window.addEventListener("keydown", key, true);
	};

	const divider = seq.indexOf(FILTER_DIVIDER);
	return (
		<div className="contents" role="toolbar" aria-label="Filters and grouping">
			{seq.map((id, i) => {
				if (id === FILTER_DIVIDER) return leading && i === 0 ? null : <span key={id} ref={refFor(id)} aria-hidden className="h-5 w-px shrink-0 bg-border" />;
				const filter = byId.get(id);
				if (!filter) return null;
				const grouped = i < divider;
				// The row draws grouping from where the filter is now, not the plugin's last tree.
				const shown = grouped === !!filter.group ? filter : { ...filter, group: grouped };
				return (
					<Fragment key={id}>
						{grouped && i > 0 && <ChevronRight aria-hidden className="-mx-2 size-3.5 shrink-0 text-muted-foreground" />}
						<FilterMenu
							filter={shown}
							emit={emit}
							arranged={{
								tier: grouped ? i + 1 : undefined,
								toggleGroup: () => move(toggleFilterGroup(live.current.seq, id)),
								step: (dir) => move(stepFilter(live.current.seq, id, dir)),
								press: press(id),
								dragging: dragging === id,
								ref: refFor(id),
								dragged: () => performance.now() - draggedAt.current < 300,
							}}
						/>
					</Fragment>
				);
			})}
		</div>
	);
}

/** The plugin's modal: open while the page has one. */
function PageDialog({ dialog, emit }: { dialog?: DialogNode; emit: Emit }) {
	// Keep the last dialog while the close animation plays.
	const last = useRef(dialog);
	if (dialog) last.current = dialog;
	const d = dialog ?? last.current;
	if (!d) return null;
	const close = () => emit("dialog-close", payloadFor({ kind: "dialog-close", dialog: d.id }));
	return (
		<Dialog open={!!dialog} onOpenChange={(o) => !o && dialog && close()}>
			{d.resizable ? <ResizableDialog key={d.id} d={d} emit={emit} close={close} /> : <DialogBody d={d} emit={emit} close={close} />}
		</Dialog>
	);
}

/** What a dialog focuses when it opens: the first of these in a form. */
/** What can take the keyboard in a drawer pane. */
const PANE_FOCUS = "input:not([type=hidden]):not(:disabled), textarea:not(:disabled), [contenteditable=true], button:not(:disabled), [tabindex='0']";
const FIRST_FIELD = "input:not([type=hidden]):not(:disabled), textarea:not(:disabled), [contenteditable=true], button[role=combobox]:not(:disabled), [role=radio][tabindex='0'], [role=switch]:not(:disabled), button[data-tag-add]:not(:disabled)";

/**
 * Where the keyboard goes when a plugin points at a pane element or field (`Action.focus`): its
 * first control, except that a `tags` field (a chip picker) takes it on its Add button rather
 * than on its first chip.
 */
function focusTarget(box: HTMLElement): HTMLElement | null {
	const el = box.matches(PANE_FOCUS) ? box : box.querySelector<HTMLElement>(PANE_FOCUS);
	return el?.closest<HTMLElement>("[data-tags-field]")?.querySelector<HTMLElement>("[data-tag-add]:not(:disabled)") ?? el;
}

/**
 * A dialog's footer on a phone: buttons at thumb height (46 px), as an approval sheet's, without
 * key hints (there's no keyboard).
 */
const PHONE_FOOTER = "phone:px-4 phone:pt-3 phone:[&_[data-slot=button]]:h-[46px] phone:[&_[data-slot=button]]:rounded-xl phone:[&_[data-slot=button]]:text-[0.9375rem] phone:[&_[data-slot=kbd]]:hidden";

/**
 * Animates an element's height when what it shows changes (`deps`): a dialog growing or
 * shrinking as a plugin adds or leaves out a section. The new height is measured after React
 * commits, before paint; the old one is pinned, then eased to the new one at 200 ms. Not for
 * window resizes (continuous), the first paint, or with reduced motion, nor while the element has
 * a height of its own (`fixed`: a dialog the person sized). Takes the element itself rather than
 * a ref: a dialog's content mounts in a portal, after its component's first effects.
 */
function useHeightTransition(el: HTMLElement | null, deps: unknown, fixed: boolean) {
	// The last natural height; while a transition runs, its end listener and fallback timer.
	const last = useRef<number | null>(null);
	const onEnd = useRef<((e: TransitionEvent) => void) | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	// The laid-out height: unlike its rectangle, not scaled by the opening zoom.
	const heightOf = (el: HTMLElement) => parseFloat(getComputedStyle(el).height);
	const detach = (el: HTMLElement) => {
		clearTimeout(timer.current);
		if (onEnd.current) el.removeEventListener("transitionend", onEnd.current);
		onEnd.current = null;
	};
	const settle = (el: HTMLElement) => {
		detach(el);
		el.style.height = el.style.transition = "";
		delete el.dataset.heightAnimating;
	};
	useLayoutEffect(() => {
		if (!el) {
			// Closed: the next one to open starts from its own height.
			last.current = null;
			return;
		}
		if (fixed) {
			// Its height is React's to set: leave it, and start afresh once it follows its content again.
			detach(el);
			el.style.transition = "";
			delete el.dataset.heightAnimating;
			last.current = null;
			return;
		}
		// Mid-transition (a plugin's updates come in bursts), carry on from where the height is now.
		const from = onEnd.current ? heightOf(el) : last.current;
		detach(el);
		el.style.transition = "none";
		el.style.height = "";
		const now = heightOf(el);
		last.current = now;
		if (from === null || Math.abs(now - from) < 1 || matchMedia("(prefers-reduced-motion: reduce)").matches) return settle(el);
		el.dataset.heightAnimating = "";
		el.style.height = `${from}px`;
		void el.offsetHeight;
		el.style.transition = "height 200ms cubic-bezier(0.2, 0, 0, 1)";
		el.style.height = `${now}px`;
		onEnd.current = (e) => e.target === el && e.propertyName === "height" && settle(el);
		el.addEventListener("transitionend", onEnd.current);
		timer.current = setTimeout(() => settle(el), 260);
	}, [el, deps, fixed]);
	// What changes the height without a change in `deps` (a note growing as it's typed, the window)
	// is where the next transition starts from.
	useEffect(() => {
		if (!el || fixed) return;
		const watch = new ResizeObserver(() => {
			if (!onEnd.current) last.current = heightOf(el);
		});
		watch.observe(el);
		return () => watch.disconnect();
	}, [el, fixed]);
	useEffect(() => () => void (el && detach(el)), [el]);
}

/** Nodes that fill the space they get (and scroll themselves). */
const FILLS = new Set(["terminal", "conversation"]);

/**
 * A dialog's title on one line, ending in … when it doesn't fit (a phone, a long name). Cut off,
 * it shows whole in a tooltip on hover, and a tap or click lets it wrap onto more lines (and back).
 */
function TruncatedTitle({ text }: { text: string }) {
	const ref = useRef<HTMLSpanElement>(null);
	const [cut, setCut] = useState(false);
	const [open, setOpen] = useState(false);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		const measure = () => setCut(el.scrollWidth > el.clientWidth + 1);
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		measure();
		return () => ro.disconnect();
		// `cut` too: the span is a new element once it moves into (or out of) the tooltip.
	}, [text, open, cut]);
	const title = (
		<span ref={ref} data-cut={cut || undefined} onClick={() => (cut || open) && setOpen(!open)} className={cn("block", open ? "break-words whitespace-normal" : "truncate", (cut || open) && "cursor-pointer")}>
			{text}
		</span>
	);
	if (!cut || open) return title;
	return (
		<Tooltip delayDuration={300}>
			<TooltipTrigger asChild>{title}</TooltipTrigger>
			<TooltipContent className="max-w-sm">{text}</TooltipContent>
		</Tooltip>
	);
}

function DialogBody({ d, emit, close, className, style, header, children }: { d: DialogNode; emit: Emit; close: () => void; className?: string; style?: React.CSSProperties; header?: ReactNode; children?: ReactNode }) {
	// A plugin's floating window shows no "esc" hints.
	const floating = useContext(FloatingSurface);
	const fills = d.children.some((c) => FILLS.has(c.type));
	// The main action runs on ⌘↵ from anywhere, and on ↵ from a one-line field (`EnterSubmit`);
	// elsewhere ↵ gets into the focused control (opens a picker, flips a toggle, presses a button).
	// See `useDefaultAction`. Esc is Cancel / Close.
	const main = d.actions?.find((a) => a.primary && !a.disabled && a.checked === undefined);
	const defaultAction = useDefaultAction(main && (() => emit(main.id, payloadFor({ kind: "action", action: main.id, dialog: d.id }))));
	const [content, setContent] = useState<HTMLDivElement | null>(null);
	useHeightTransition(content, d.children, style?.height !== undefined);
	// The `color` fields its cards' title dots are (`ui.card-color`).
	const hosted = useMemo(() => hostedIn(d.children), [d.children]);
	// On a phone, Cancel and a single action sit side by side at thumb height, as an approval's do.
	const single = (d.actions ?? []).filter((a) => a.checked === undefined).length === 1;
	return (
		<DialogContent
			ref={setContent}
			{...defaultAction.handlers}
			className={cn("flex max-h-[85vh] flex-col gap-0 p-0 duration-200", d.wide ? "sm:max-w-3xl" : "sm:max-w-lg", className)}
			style={style}
			// Focus the first form field, so typing can start at once; with none, the dialog itself
			// (not its first button: a ring on "Maximize" reads as a state).
			onOpenAutoFocus={(e) => {
				e.preventDefault();
				const content = e.currentTarget as HTMLElement | null;
				const field = content?.querySelector<HTMLElement>(`[data-autofocus] :is(${FIRST_FIELD})`) ?? content?.querySelector<HTMLElement>(`[data-form-fields] :is(${FIRST_FIELD})`);
				// preventScroll: on iOS, focusing something still sliding in scrolls to it and back (a bounce).
				(field ?? content)?.focus({ preventScroll: true });
			}}
		>
			<DialogHeader className="border-b px-6 pt-6 pb-4 pr-20">
				{header}
				<DialogTitle><TruncatedTitle text={d.title} /></DialogTitle>
				{d.description && <DialogDescription>{d.description}</DialogDescription>}
			</DialogHeader>
			<div data-dialog-body className={cn("flex min-h-0 flex-1 flex-col gap-4 px-6 py-4", fills ? "[&>*:not(.flex-1)]:shrink-0" : "overflow-auto [&>*]:shrink-0")}>
                <LocalSelectionProvider>
                    <SelectionHandoffContext.Provider value={null}>
                        <SelectionRequestContext.Provider value={null}>
                            <InDialog.Provider value={true}>
                                <HostedColors.Provider value={hosted}>
                                    <EnterSubmit.Provider value={defaultAction.submit}>{d.children.map((c, i) => <Render key={i} node={c} emit={emit} />)}</EnterSubmit.Provider>
                                </HostedColors.Provider>
                            </InDialog.Provider>
                        </SelectionRequestContext.Provider>
                    </SelectionHandoffContext.Provider>
                </LocalSelectionProvider>
			</div>
			<DialogFooter className={cn("mx-0 mb-0 flex-wrap gap-y-2 px-6 py-4", PHONE_FOOTER, single && "phone:grid phone:grid-cols-[104px_minmax(0,1fr)] phone:gap-2.5")}>
				<Button variant="outline" aria-keyshortcuts="Escape" onClick={close}>
					{d.actions?.some((a) => a.primary) ? "Cancel" : "Close"}
					{!floating && <KeyHint keys="esc" />}
				</Button>
				<ActionButtons size="default" actions={d.actions ?? []} enter={main} enterKeys={defaultAction} onRun={(a) => emit(a.id, payloadFor({ kind: "action", action: a.id, dialog: d.id }))} />
			</DialogFooter>
			{children}
		</DialogContent>
	);
}

/**
 * A dialog the person can resize (drag any edge or corner) and maximize to the window (the
 * button, or double-click the title). Size and maximized state are remembered per dialog id.
 */
function ResizableDialog({ d, emit, close }: { d: DialogNode; emit: Emit; close: () => void }) {
	const phone = usePhone();
	const [size, setSize] = usePersisted<{ w: number; h: number } | null>(`toolbelt.dialog.${d.id}`, null);
	const [max, setMax] = usePersisted(`toolbelt.dialog.${d.id}.max`, false);
	const [dragging, setDragging] = useState(false);
	const box = useRef<HTMLDivElement>(null);
	// Until the person resizes it: a comfortable reading width, and as tall as its content.
	const w = size?.w ?? Math.min(720, window.innerWidth - 64);
	const h = size?.h;

	// The dialog is centered, so an edge moves half as far as its size changes: grow by 2×.
	const startResize = (dx: -1 | 0 | 1, dy: -1 | 0 | 1) => (e: React.PointerEvent) => {
		e.preventDefault();
		e.stopPropagation();
		const el = e.currentTarget as HTMLElement;
		el.setPointerCapture(e.pointerId);
		const rect = box.current!.getBoundingClientRect();
		const start = { x: e.clientX, y: e.clientY, w: rect.width, h: rect.height };
		if (max) setMax(false);
		setDragging(true);
		const move = (ev: PointerEvent) => {
			const nw = dx ? start.w + 2 * dx * (ev.clientX - start.x) : start.w;
			const nh = dy ? start.h + 2 * dy * (ev.clientY - start.y) : start.h;
			setSize({ w: Math.round(Math.max(420, Math.min(window.innerWidth - 32, nw))), h: Math.round(Math.max(280, Math.min(window.innerHeight - 32, nh))) });
		};
		const up = () => {
			setDragging(false);
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerup", up);
		};
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerup", up);
	};
	const edge = "absolute z-20";
	// On a phone it's a bottom sheet like every dialog, as tall as the screen allows.
	if (phone) return <DialogBody d={d} emit={emit} close={close} className="phone:h-[88svh]" />;
	return (
		<DialogBody
			d={d}
			emit={emit}
			close={close}
			className={cn("max-h-none sm:max-w-none", !dragging && "transition-[width,height] duration-200 ease-out")}
			style={max ? { width: "calc(100vw - 2rem)", height: "calc(100vh - 2rem)" } : { width: w, height: h, maxWidth: "calc(100vw - 2rem)", maxHeight: h === undefined ? "85vh" : "calc(100vh - 2rem)" }}
			header={
				<>
					<div ref={box} className="pointer-events-none absolute inset-0" />
					<div className="absolute inset-x-0 top-0 h-14" onDoubleClick={() => setMax(!max)} />
					<Button variant="ghost" size="icon-sm" className="absolute top-2 right-10 z-10" onClick={() => setMax(!max)} aria-label={max ? "Restore size" : "Maximize"} title={max ? "Restore size" : "Maximize"}>
						{max ? <Minimize2 /> : <Maximize2 />}
					</Button>
				</>
			}
		>
			<div onPointerDown={startResize(1, 0)} className={cn(edge, "inset-y-3 -right-1 w-2 cursor-ew-resize")} />
			<div onPointerDown={startResize(-1, 0)} className={cn(edge, "inset-y-3 -left-1 w-2 cursor-ew-resize")} />
			<div onPointerDown={startResize(0, 1)} className={cn(edge, "inset-x-3 -bottom-1 h-2 cursor-ns-resize")} />
			<div onPointerDown={startResize(0, -1)} className={cn(edge, "inset-x-3 -top-1 h-2 cursor-ns-resize")} />
			<div onPointerDown={startResize(1, 1)} className={cn(edge, "-right-1 -bottom-1 size-4 cursor-nwse-resize")} />
			<div onPointerDown={startResize(-1, 1)} className={cn(edge, "-bottom-1 -left-1 size-4 cursor-nesw-resize")} />
			<div onPointerDown={startResize(1, -1)} className={cn(edge, "-top-1 -right-1 size-4 cursor-nesw-resize")} />
			<div onPointerDown={startResize(-1, -1)} className={cn(edge, "-top-1 -left-1 size-4 cursor-nwse-resize")} />
		</DialogBody>
	);
}

// ── table: groups, nested rows, actions, inspector ───────────────────────
/** Below this width (px) a table is phone-width: group summaries move onto the header's own line. */
const NARROW_TABLE = 480;

/** A cell's text alone, for a line that gathers several cells (`FoldedLine`). */
function CellText({ cell }: { cell: Cell | undefined }) {
	if (cell === undefined || cell === null) return null;
	if (typeof cell !== "object") return <Hl text={String(cell)} />;
	if (cell.at !== undefined) return <When at={cell.at} />;
	return cell.text ? <Hl text={cell.text} /> : null;
}

/**
 * The values of columns the table hides for width that ask to stay (`Column.fold`), each after
 * its column's title ("Due Jan 5 · Status Pending"), for the first column's second line: after
 * its own `sub` and tags, or on a line of their own. Null when none of them has a value.
 */
export function foldedParts(row: Row, columns: Column[]): ReactNode {
	const shown = columns.filter((c) => {
		const cell = owned(row.cells, c.key);
		return cell !== undefined && cell !== null && (typeof cell !== "object" || cell.at !== undefined || !!cell.text);
	});
	if (!shown.length) return null;
	// One group that keeps its width while the cell's own `sub` gives way beside it, and only past
	// the whole line cuts its values, each with ….
	return (
		<span key="folded" className="flex max-w-full min-w-0 shrink-0 items-center gap-1.5">
			{dotted(
				shown.map((c) => {
					const cell = owned(row.cells, c.key);
					// The value keeps its cell's look: an overdue date stays red on the second line.
					const look = cell && typeof cell === "object" && (cell.tone || cell.style) ? styleClass(cell.style, cell.tone) : "text-foreground/80";
					return (
						<span key={c.key} data-folded={c.key} className="min-w-0 truncate">
							{c.title} <span className={cn("tabular-nums", look)}><CellText cell={cell} /></span>
						</span>
					);
				}),
			)}
		</span>
	);
}

/** Parts on a second line, a dot between each (the cell's `sub`, folded columns). */
const dotted = (parts: ReactNode[]) => (parts.flat(1) as ReactNode[]).filter(Boolean).flatMap((p, i) => (i ? [<span key={`dot${i}`} aria-hidden className="shrink-0">·</span>, p] : [p]));

const owned=<T,>(record:Record<string,T>|undefined,key:string):T|undefined=>record&&Object.hasOwn(record,key)?record[key]:undefined;
/**
 * A cell's contents. Sparklines and chips need room: they show once the cell is wide enough
 * (`.tb-cell-extra`, a container query on the cell). `measure` draws the cell at its natural
 * width, everything shown, for sizing `width: "content"` columns.
 */
export function CellView({ cell, col, measure, folded, row, open, after }: { /** Right after the text and its suffix: the dots of a row without a slot for them. */ after?: ReactNode; /** The rows under its row show: pills that say what's there (`Tag.whenClosed`) go. */ open?: boolean; cell: Cell | undefined; col: Column; /** The row it's in, whose pills may be links (`Table.tagOpen`). */ row?: string; measure?: boolean; /** Hidden columns' values for the second line (`Column.fold`). */ folded?: ReactNode }) {
	const openTag = useContext(TagOpen);
	const foldLine = folded ? <div className="flex min-w-0 items-center gap-1.5 overflow-hidden text-xs text-muted-foreground">{dotted([folded])}</div> : null;
	if (cell === undefined || cell === null)
		return foldLine ? <div className="min-w-0"><span className="text-muted-foreground/50 tb-tone-muted">—</span>{foldLine}</div> : <span className="text-muted-foreground/50 tb-tone-muted">—</span>;
	if (typeof cell !== "object") {
		const text = <span className={cn(col.mono && "font-mono text-[0.8rem] tabular-nums")}><Hl text={String(cell)} /></span>;
		// A column that doesn't wrap cuts a long value with …, the whole of it on hover.
		return foldLine ? <div className="min-w-0"><div className="truncate">{text}</div>{foldLine}</div> : growOf(col) ? text : <div className="truncate" title={String(cell)}>{text}</div>;
	}
	const tags = open ? cell.tags?.filter((t) => !t.whenClosed) : cell.tags;
	const mono = cell.mono ?? col.mono;
	const spark = cell.spark && cell.spark.length > 1 && <span className={cn("shrink-0", measure ? "inline-flex" : "tb-cell-extra")}><Spark values={cell.spark} tone={cell.tone} /></span>;
	return (
		<div className={cn("flex items-center gap-2.5", measure ? "w-max" : "@container/cell w-full min-w-0", spark && col.align === "right" && "justify-end")}>
			{cell.dot && <Dot dot={cell.dot} />}
			{cell.icon && <Icon name={cell.icon} className={cn("shrink-0", isFileIcon(cell.icon) ? "size-6" : "size-4 text-muted-foreground")} />}
			{/* The trend ends where it meets its value: newest sample on the right, beside the number. */}
			{spark}
			<div className={measure ? "shrink-0" : spark ? "min-w-0" : "min-w-0 flex-1"} title={[cell.text, cell.sub].filter(Boolean).join("\n")}>
				{cell.at !== undefined ? (
					<When at={cell.at} className={cn("block truncate", mono && "font-mono text-[0.8rem] tabular-nums", styleClass(cell.style, cell.tone ?? "default"))} />
				) : cell.text && (cell.prefix || cell.suffix || after) && !cell.badge ? (
					// `prefix`: a pill before the text (a task's id); `suffix`: one right after it. Both
					// on its line, and both stay whole while the text truncates.
					<div className="flex min-w-0 items-center gap-1.5">
						{cell.prefix && <TagPill tag={cell.prefix} />}
						<div className={cn("min-w-0 truncate", mono && "font-mono text-[0.8rem] tabular-nums", styleClass(cell.style, cell.tone ?? "default"))}><Strong text={cell.text} strong={cell.strong} /></div>
						{cell.suffix && <TagPill tag={cell.suffix} plain />}
						{after}
						{cell.marks?.map((m) => <MarkIcon key={m.icon + m.tooltip} mark={m} />)}
					</div>
				) : cell.text &&
					(cell.badge ? (
						<Badge variant="secondary" className="max-w-full shrink"><span className="truncate"><Hl text={cell.text} /></span></Badge>
					) : cell.marks?.length ? (
						<div className="flex min-w-0 items-center gap-1">
							<div className={cn("truncate", mono && "font-mono text-[0.8rem] tabular-nums", styleClass(cell.style, cell.tone ?? "default"))}><Strong text={cell.text} strong={cell.strong} /></div>
							{cell.marks.map((m) => <MarkIcon key={m.icon + m.tooltip} mark={m} />)}
						</div>
					) : (
						<div className={cn("truncate", mono && "font-mono text-[0.8rem] tabular-nums", styleClass(cell.style, cell.tone ?? "default"))}><Strong text={cell.text} strong={cell.strong} /></div>
					))}
				{(!!cell.sub || !!tags?.length || !!folded) && (
					<div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
						{tags?.map((t) => <TagPill key={t.text} tag={t} onOpen={openTag && t.value !== undefined ? (row === undefined ? "drawn" : () => openTag(row, t.value!)) : undefined} />)}
						{dotted([cell.sub && <span key="sub" className="min-w-0 truncate"><Hl text={cell.sub} /></span>, folded])}
					</div>
				)}
			</div>
			{cell.chips && cell.chips.length > 0 && (
				<div className={cn("shrink-0 flex-nowrap gap-1", measure ? "inline-flex" : "tb-cell-extra")}>
					{cell.chips.slice(0, 1).map((c) => (
						<Badge key={c} variant="outline" className="font-mono text-[0.7rem] font-normal">
							<Hl text={c} />
						</Badge>
					))}
					{cell.chips.length > 1 && (
						<Tooltip>
							<TooltipTrigger asChild>
								<Badge variant="secondary" className="font-mono text-[0.7rem] font-normal">
									+{cell.chips.length - 1}
								</Badge>
							</TooltipTrigger>
							<TooltipContent className="max-w-xs font-mono">{cell.chips.slice(1).join("  ")}</TooltipContent>
						</Tooltip>
					)}
				</div>
			)}
		</div>
	);
}

/** A tiny trend line (recent values, oldest first), scaled to its own range. */
function Spark({ values, tone, fill }: { values: number[]; tone?: Tone; fill?: boolean }) {
	const w = 44, h = 14;
	const max = Math.max(...values), min = Math.min(...values, 0);
	const span = max - min || 1;
	const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 1 - ((v - min) / span) * (h - 2)).toFixed(1)}`).join(" ");
	return (
		<svg width={fill ? "100%" : w} height={fill ? 16 : h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio={fill ? "none" : undefined} className={cn("shrink-0 opacity-70", fill && "mt-1 block", textClass(tone ?? "default"))} aria-hidden>
			<polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
		</svg>
	);
}

/** Where an action runs (its row, rows, target, timeline entry…): the payload comes from `payloadFor`. */
export type ActionAt = Omit<ActionAddress, "kind" | "action">;
type Confirm = { action: Action; at: ActionAt } | null;
const actionPayload = (action: Action, at: ActionAt) => payloadFor({ kind: "action", action: action.id, ...at });

export function useConfirm(emit: Emit) {
	const floating = useContext(FloatingSurface);
	const [pending, setPending] = useState<Confirm>(null);
	const run = useCallback(
		(action: Action, at: ActionAt = {}) => {
			if (action.input && typeof at.text !== "string") setAsking({ action, at });
			else if (action.confirm) setPending({ action, at });
			else emit(action.id, actionPayload(action, at));
		},
		[emit],
	);
	const confirmButton = useRef<HTMLButtonElement>(null);
	// An action with `input`: what to send, asked in a small editor first.
	const [asking, setAsking] = useState<Confirm>(null);
	const [text, setText] = useState("");
	const sendAsked = (t: string) => {
		if (!asking || !t.trim()) return;
		const next = { ...asking.at, text: t.trim() };
		setAsking(null);
		setText("");
		if (asking.action.confirm) setPending({ action: asking.action, at: next });
		else emit(asking.action.id, actionPayload(asking.action, next));
	};
	const prompt = (
		<Dialog open={!!asking} onOpenChange={(o) => !o && (setAsking(null), setText(""))}>
			<DialogContent className="sm:max-w-md" onOpenAutoFocus={(e) => e.preventDefault()}>
				<DialogHeader>
					<DialogTitle>{asking?.action.label}</DialogTitle>
				</DialogHeader>
				{asking && <MarkdownBox value="" label={asking.action.label} placeholder={asking.action.input?.placeholder} rows={4} autoFocus onChange={setText} onSubmit={sendAsked} />}
				<DialogFooter>
					<Button variant="outline" aria-keyshortcuts="Escape" onClick={() => (setAsking(null), setText(""))}>
						Cancel
						{!floating && <KeyHint keys="esc" />}
					</Button>
					<Button disabled={!text.trim()} aria-keyshortcuts="Meta+Enter" onClick={() => sendAsked(text)}>
						{asking?.action.label}
						<KeyHint keys="⌘↵" />
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
	const dialog = (
		<>
		{prompt}
		<Dialog open={!!pending} onOpenChange={(o) => !o && setPending(null)}>
			<DialogContent
				className="sm:max-w-sm"
				// ↵ confirms, as its hint says: focus the confirming button, not the first one.
				onOpenAutoFocus={(e) => {
					e.preventDefault();
					confirmButton.current?.focus();
				}}
			>
				<DialogHeader>
					<DialogTitle>{pending?.action.label}</DialogTitle>
					<DialogDescription>{pending?.action.confirm}</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button variant="outline" aria-keyshortcuts="Escape" onClick={() => setPending(null)}>
						Cancel
						{!floating && <KeyHint keys="esc" />}
					</Button>
					<Button
						ref={confirmButton}
						aria-keyshortcuts="Enter"
						variant={pending?.action.tone === "destructive" ? "destructive" : "default"}
						onClick={() => {
							if (pending) emit(pending.action.id, actionPayload(pending.action, pending.at));
							setPending(null);
						}}
					>
						{pending?.action.label}
						<KeyHint keys="↵" />
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
		</>
	);
	return { run, dialog };
}

type Run = (a: Action, at?: ActionAt) => void;

/** Put text on the clipboard from the web view. */
export async function copyText(text: string) {
	try {
		await navigator.clipboard.writeText(text);
		return;
	} catch {}
	const ta = document.createElement("textarea");
	ta.value = text;
	ta.style.position = "fixed";
	ta.style.opacity = "0";
	document.body.appendChild(ta);
	ta.select();
	document.execCommand("copy");
	ta.remove();
}

/** Ghost icon buttons inside rows: muted, and legible on the selection color too. */
const ROW_BUTTON =
	"text-muted-foreground hover:text-foreground group-data-[selected=true]/row:hover:bg-selected-foreground/15 group-data-[selected=true]/row:hover:text-selected-foreground";

/** A row's (or group header's) element. Not by selector: header ids hold U+0000, which
 *  CSS.escape turns into U+FFFD, so the selector would never match (and nothing scrolled). */
const rowElement = (wrap: HTMLElement | null, id: string) => [...(wrap?.querySelectorAll<HTMLElement>("[data-row-id]") ?? [])].find((el) => el.dataset.rowId === id);

/** The table a menu belonged to gets the keyboard back when the menu closes (↑/↓ keep working). */
const TABLE = "[data-table-focus]";
const refocusTable = (from: Element | null | undefined) => (from?.closest(TABLE) as HTMLElement | null)?.focus({ preventScroll: true });
/** For menus outside the table (filters, the drawer's buttons): back to the page's table, so
 *  ↑/↓ carry on there. A page without one leaves focus to the menu, which returns it to its
 *  button. */
const toTable = (e: Event) => {
	const table = [...document.querySelectorAll<HTMLElement>(TABLE)].find((el) => el.getClientRects().length);
	if (!table) return;
	e.preventDefault();
	table.focus({ preventScroll: true });
};

/** The targets an action can apply to on this row, when there's a choice. */
const choicesFor = (row: Row, a: Action): Target[] | undefined => {
	const t = owned(row.targets,a.id);
	return t?.length ? t : undefined;
};

/** "Which one?" — an action's targets; 1…9 pick one. */
function TargetItems({ a, targets, onPick }: { a: Action; targets: Target[]; onPick: (t: Target) => void }) {
	return (
		<>
			<DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{a.label} — which one?</DropdownMenuLabel>
			{targets.map((t, i) => (
				<DropdownMenuItem key={t.id} onSelect={() => onPick(t)}>
					{t.icon && <Icon name={t.icon} />}
					<div className="min-w-0 flex-1">
						<div className="truncate font-mono text-[0.8rem]">{t.label}</div>
						{t.sub && <div className="truncate text-xs text-muted-foreground">{t.sub}</div>}
					</div>
					{i < 9 && <DropdownMenuShortcut>{i + 1}</DropdownMenuShortcut>}
				</DropdownMenuItem>
			))}
		</>
	);
}
const pickByDigit = (targets: Target[], onPick: (t: Target) => void) => (e: React.KeyboardEvent) => {
	const n = Number(e.key);
	if (n >= 1 && n <= 9 && targets[n - 1]) (e.preventDefault(), onPick(targets[n - 1]));
};
/** In an open action menu an action's key runs it, as clicking its item would, instead of
 *  Radix's typeahead (which skips prevented events). Keys from portalled submenus stay theirs. */
const runByKey = (actions: Action[], onRun: (a: Action) => void) => (e: React.KeyboardEvent) => {
	if (e.defaultPrevented || !e.currentTarget.contains(e.target as globalThis.Node)) return;
	const a = menuActionForEvent(actions, e.nativeEvent);
	if (a) (e.preventDefault(), onRun(a));
};
/** After a key swaps a menu to "which one?", the keyboard goes to its first choice (the item
 *  that had focus is gone), so ↑/↓ and 1…9 keep working. */
const focusFirstItem = (content: HTMLElement | null) =>
	requestAnimationFrame(() => (content?.querySelector<HTMLElement>("[role=menuitem]") ?? content)?.focus({ preventScroll: true }));

function RowActions({ actions, row, run, menuOpen, setMenuOpen, choosing, setChoosing }: { actions: Action[]; row: Row; run: Run; menuOpen: boolean; setMenuOpen: (open: boolean) => void; choosing: string | null; setChoosing: (action: string | null) => void }) {
	const self = useRef<HTMLDivElement>(null);
	const content = useRef<HTMLDivElement>(null);
	if (!actions.length) return null;
	const pending = actions.find(a => a.id === choosing);
	const targets = pending && choicesFor(row, pending);
	const close = () => { setMenuOpen(false); setChoosing(null); };
	const pick = (a: Action, target?: string) => { close(); run(a, { row: row.id, ...(target ? { target } : {}) }); };
	// A key does what clicking does: actions with several targets ask which one.
	const byKey = (a: Action) => (actions.includes(a) && choicesFor(row, a) ? (setChoosing(a.id), focusFirstItem(content.current)) : pick(a));
	return (
		<div ref={self} onClick={e => e.stopPropagation()}>
			<DropdownMenu open={menuOpen || !!targets} onOpenChange={open => { setMenuOpen(open); if (!open) setChoosing(null); }}>
				<Tooltip>
					<TooltipTrigger asChild>
						<DropdownMenuTrigger asChild>
							<Button variant="ghost" size="icon-sm" tabIndex={-1} aria-keyshortcuts="." data-touch-target className={cn(ROW_BUTTON, "data-[state=open]:bg-muted data-[state=open]:text-foreground")} aria-label="Row actions">
								<MoreHorizontal />
							</Button>
						</DropdownMenuTrigger>
					</TooltipTrigger>
					<TooltipContent><span className="flex items-center gap-2">All actions <Kbd>.</Kbd></span></TooltipContent>
				</Tooltip>
				<DropdownMenuContent ref={content} align="end" className={targets ? "w-72" : "w-60"} onCloseAutoFocus={e => { e.preventDefault(); refocusTable(self.current); }} onKeyDown={targets && pending ? pickByDigit(targets, t => pick(pending, t.id)) : runByKey(actions, byKey)}>
					{pending && targets ? <TargetItems a={pending} targets={targets} onPick={t => pick(pending, t.id)} /> : groupActions(actions).map((group, gi) => (
						<DropdownMenuGroup key={gi}>
							{gi > 0 && <DropdownMenuSeparator />}
							{group.map(a => {
								const choices = choicesFor(row, a);
								if (choices) return (
									<DropdownMenuSub key={a.id}>
										<DropdownMenuSubTrigger disabled={a.disabled}>
											{a.icon && <Icon name={a.icon} />}{a.label}
											{a.key && <DropdownMenuShortcut className="mr-1">{formatKey(a.key)}</DropdownMenuShortcut>}
										</DropdownMenuSubTrigger>
										<DropdownMenuSubContent className="w-72"><TargetItems a={a} targets={choices} onPick={t => pick(a, t.id)} /></DropdownMenuSubContent>
									</DropdownMenuSub>
								);
								return (
									<div key={a.id} className="contents">
										<DropdownMenuItem disabled={a.disabled} variant={a.tone === "destructive" ? "destructive" : "default"} onSelect={() => pick(a)}>
											{a.icon && <Icon name={a.icon} />}{a.label}
											{a.key && <DropdownMenuShortcut>{formatKey(a.key)}</DropdownMenuShortcut>}
										</DropdownMenuItem>
										{/* Split-button alternatives read as variants of the action above. */}
										{a.menu?.map((m) => <AlternativeItem key={m.id} a={m} onRun={pick} inset />)}
									</div>
								);
							})}
						</DropdownMenuGroup>
					))}
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}

/** A row as displayed: flattened from the tree, with its depth, parent, and how many group
 *  headers it sits under (for indentation). */
type Visible = { row: Row; depth: number; parent?: string; /** where its chevron/unread slot starts (`rowOffset`) */ offset: number; group?: string; tray?: TrayPlace };
/** Where a row stands in a tray (`Row.tray`): `level` 0 is the heading, `last` closes the box. */
type TrayPlace = { level: number; last: boolean };
/** How far a tray's box reaches into a cell before its text, and the gap it leaves above and below. */
const TRAY_PAD = 10;
const TRAY_GAP = 4;
/** How much further in a row nested inside a tray starts than the row it's under. */
const TRAY_STEP = 20;

type GroupLevel = { summary?: { label: string; value: string; description?: string; column?: string }; key: string; label: string; strong?: string; sub?: string; tag?: string; muted?: boolean; icon?: string; pill?: Section["pill"]; add?: false };
const groupPath = (g: Row["group"]): GroupLevel[] =>
	g === undefined ? [] : (typeof g === "string" ? [g] : g).map((l: GroupLabel) => (typeof l === "string" ? { key: l, label: l } : { key: l.id ?? l.label, label: l.label, strong: l.strong, sub: l.sub, tag: l.tag, muted: l.muted, icon: l.icon, summary: l.summary, add: l.add }));

/** The row-actions column (the ⋯ button), and the checkbox column of tables with bulk actions. */
const ACTIONS_WIDTH = 40;

/** Rows to measure for content-sized columns: those on screen, enough to be representative. */
const MEASURE_ROWS = 200;
const measureRows = (items: Item[]): Visible[] => {
	const out: Visible[] = [];
	for (const it of items) if (it.kind === "row" && out.push(it.v) >= MEASURE_ROWS) break;
	return out;
};

/** `appearance: "document"`: rows round at their ends, inset this far (px) from the table's sides. */
const DOC_INSET = 8;
const DOC_ROW = "*:first:rounded-l-md *:last:rounded-r-md";


/** A declared section's group key (top-level groups are keyed under the root's empty key; a
 *  nested section under its ancestors'). */
const sectionKey = (id: string, ancestors: Section[] = []) => `${ancestors.map((a) => `\u0000${a.id}`).join("")}\u0000${id}`;
/** How long a collapsed group's header flashes when a row moves into it. */
const RECEIVE_MS = 900;
/** Refreshes this soon after using a view control (filters, search) belong to that change of view. */
const VIEW_QUIET_MS = 1_500;
/** How soon after an action its refresh counts as the action's result (see `lastAction`). */
const ACTION_REFRESH_MS = 3_000;
/** How long the selection rests on a row before a `select` event (arrowing past doesn't count). */
const SELECT_SETTLE_MS = 400;

/** Group headers are selectable too; their ids can't clash with row ids. */
const HEADER = "\u0001group:";
const headerId = (key: string) => HEADER + key;

/** What a table body shows, in order: group headers and rows. */
type Item =
	| { kind: "header"; id: string; level: number; group: GroupLevel; count: number; key: string; muted: boolean; parent?: string; collapsed: boolean; firstChild?: string; section?: Section; /** where its chevron starts: one `INDENT` in from its parent header's */ offset: number; /** it takes the table's `groupAdd` (`ui.group-add`) */ add: boolean }
	| { kind: "row"; id: string; v: Visible; muted: boolean };

const NO_ACTIONS: Action[] = [];
/** A tray's heading (`Row.tray`): its name, what it holds while it's closed, and its chevron. */
function TrayHeading({ cell, open }: { cell: Cell | undefined; open: boolean }) {
	const c = cell && typeof cell === "object" ? cell : { text: cell === undefined || cell === null ? "" : String(cell) };
	return (
		<div className="flex min-w-0 items-center gap-1.5 text-xs">
			<span className={cn("shrink-0 font-semibold", !("tone" in c && c.tone) && "text-foreground group-data-[selected=true]/row:text-selected-foreground")}><Hl text={c.text} /></span>
			{!open && "sub" in c && c.sub && <span className="min-w-0 truncate"><Hl text={c.sub} /></span>}
			{!open && "suffix" in c && c.suffix && <TagPill tag={c.suffix} plain />}
			<ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[selected=true]/row:text-current", open && "rotate-90")} />
		</div>
	);
}

const TableRow = memo(
	function TableRow({ domPrefix, v, muted, leaving, doc, slotless, columns, folded, roomy, actions, selected, echo, expanded, menuOpen, choosing, checked, onSelect, onActivate, onToggle, onMenu, onChoose, onCheck, onDragStart, dragDeep, dragging, onSwipe, run, ready }: { domPrefix: string; v: Visible; muted?: boolean; leaving?: boolean; doc?: boolean; /** A phone-width table none of whose rows needs the leading slot: it's left out. */ slotless?: boolean; sig: string; columns: Column[]; /** Hidden columns shown on the second line (`Column.fold`). */ folded: Column[]; roomy: string; actions: Action[]; selected: boolean; echo?: boolean; expanded: boolean; menuOpen: boolean; choosing: string | null; checked?: boolean; onSelect: (id: string) => void; /** A tap or double click on a narrow table: returns whether it was handled (stable). */ onActivate: (id: string, kind: "tap" | "double") => boolean; onToggle: (id: string) => void; onMenu: (id: string | null) => void; onChoose: (c: { row: string; action: string } | null) => void; onCheck?: (id: string) => void;onDragStart?: (e: React.PointerEvent, row: Row, onStill?: () => void) => void; dragDeep?: boolean; dragging?: boolean; /** Swipe actions (`ui.row-swipe`): from a press, while the table can take swipes. */ onSwipe?: (e: React.PointerEvent<HTMLTableRowElement>, row: string, actions: Action[]) => void; run: Run; ready: { current: boolean } }) {
		const { row, depth } = v;
		const tray = v.tray;
		const heading = tray?.level === 0;
		// In a tray, only the heading opens and closes (its chevron follows its text).
		const hasChildren = !!row.children?.length && !tray?.level;
		const held = useRef(false);
		// A row with swipe actions leaves sideways moves to them; vertical ones still scroll.
		const swipes = !!onSwipe && actions.some((a) => a.swipe);
		// View details: a mark on the row, or on one of its cells.
		const marks = useContext(Marks);
		const rowMark = markAt(marks, (at) => "row" in at && at.row === row.id && at.column === undefined);
		const cellMark = (key: string) => markAt(marks, (at) => "row" in at && at.row === row.id && at.column === key);
		// Rows that appear after the table is up (expanded, new processes) fade in. The class goes
		// once they have: a row moved in the DOM would replay it over its slide.
		const [fresh, setFresh] = useState(() => ready.current);
		useEffect(() => {
			if (!fresh) return;
			const timer = setTimeout(() => setFresh(false), ENTER_MS);
			return () => clearTimeout(timer);
		}, []);
		// A tray's box: drawn by its rows' cells, each its own part, from its siblings' text to the row's end.
		const trayStart = tray ? 12 + v.offset + (slotless ? 0 : ROW_SLOT) : 0;
		const trayPadding = tray ? { paddingTop: heading ? TRAY_GAP : 0, paddingBottom: !tray.last ? 0 : heading ? TRAY_GAP : 2 * TRAY_GAP } : undefined;
		const trayFill = (first: boolean, end: boolean) => (
			<span
				aria-hidden
				className={cn("absolute -z-10 transition-colors duration-200", /* the heading is part of its box, not another copy of the row */ selected ? "bg-selected" : echo && !heading ? "bg-selected/40 group-hover/row:bg-selected/60" : "bg-foreground/[0.06] group-hover/row:bg-accent", first && heading && "rounded-tl-lg", first && tray!.last && "rounded-bl-lg", end && heading && "rounded-tr-lg", end && tray!.last && "rounded-br-lg")}
				style={{ top: heading ? TRAY_GAP : 0, bottom: tray!.last ? TRAY_GAP : 0, left: first ? trayStart - (tray!.level > 1 ? (tray!.level - 1) * TRAY_STEP : 0) : 0, right: end ? 4 : 0 }}
			/>
		);
		return (
			<tr
				id={itemDomId(domPrefix, row.id)}
				role="row"
				aria-selected={selected}
				aria-level={depth + 1}
				aria-expanded={hasChildren ? expanded : undefined}
				data-tray={heading ? "heading" : tray ? "row" : undefined}
				data-row-id={row.id}
				data-selected={selected}
				data-mark={rowMark?.kind}
				{...(leaving ? leavingProps : {})}
				style={leaving ? leavingProps.style : fresh ? enterStyle : undefined}
				onClick={(e) => {
					// A long press already opened the menu or lifted the row: not also a tap.
					if (held.current) return void (held.current = false);
					onSelect(row.id);
					onActivate(row.id, "tap");
					refocusTable(e.currentTarget);
				}}
				onDoubleClick={() => !onActivate(row.id, "double") && hasChildren && onToggle(row.id)}
				onPointerDown={(e) => {
					onSwipe?.(e, row.id, actions);
					const draggable = onDragStart && !row.context && (depth === 0 || dragDeep);
					// Touch: a long press lifts a row that can move (released in place, its menu opens),
					// else opens its actions menu. A press that moves first is a scroll.
					if (e.pointerType === "touch" && !heading && (draggable || actions.length)) {
						held.current = false;
						const press = { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId, button: 0, target: e.target, currentTarget: e.currentTarget, preventDefault: () => {} };
						watchHold(e, {
							onHold: () => {
								held.current = true;
								onSelect(row.id);
								if (draggable) onDragStart!(press as unknown as React.PointerEvent, row, () => actions.length && onMenu(row.id));
								else onMenu(row.id);
							},
						});
						return;
					}
					if (draggable) onDragStart!(e, row);
				}}
				// Android also answers a long press with a context menu: the row's own menu opens instead.
				onContextMenu={(e) => (e.nativeEvent as PointerEvent).pointerType === "touch" && e.preventDefault()}
				data-context={row.context ? "" : undefined}
				data-echo={echo || undefined}
				data-unread={row.unread || undefined}
				className={cn(
					"group/row cursor-default transition-[background-color,opacity] duration-200",
					dragging && "opacity-40",
					// A document: no lines, and the cells carry the fill so the row's ends can round.
					tray
						? cn(selected && "text-selected-foreground", !doc && tray.last && "[&>td]:border-b [&>td]:border-border/50")
						: doc
						? cn(DOC_ROW, selected ? "text-selected-foreground *:bg-selected" : echo ? "*:bg-selected/15 hover:*:bg-selected/25" : "hover:*:bg-accent")
						: cn("[&>td]:border-b [&>td]:border-border/50", selected ? "bg-selected text-selected-foreground" : echo ? "bg-selected/15 hover:bg-selected/25" : "hover:bg-accent", depth > 0 && !selected && !echo && "bg-muted/20"),
					muted && !selected && "text-muted-foreground",
					// A context row only stands in for another row: quieter still.
					row.context && !selected && (tray ? "text-muted-foreground" : "italic text-muted-foreground/80"),
					fresh && !leaving && ENTERING,
					leaving && LEAVING,
					swipes && "[&>td]:touch-pan-y",
				)}
			>
				{onCheck && (
					<td role="gridcell" className="pl-4" onClick={(e) => !tray && e.stopPropagation()}>
						{depth === 0 && <Checkbox tabIndex={-1} checked={!!checked} onCheckedChange={() => onCheck(row.id)} aria-label="Select row" />}
					</td>
				)}
				{heading ? (
					<td role="gridcell" colSpan={columns.length} className="relative isolate h-9 overflow-hidden px-3 align-middle" style={{ paddingLeft: trayStart + TRAY_PAD, ...trayPadding }}>
						{trayFill(true, false)}
						<TrayHeading cell={owned(row.cells, columns[0]?.key ?? "")} open={expanded} />
					</td>
				) : columns.map((c, i) => (
					<td key={c.key} role="gridcell" data-mark={cellMark(c.key)?.kind} className={cn("h-12 overflow-hidden px-3 align-middle text-sm", tray && "relative isolate h-10", c.align === "right" && "text-right", !growOf(c) && "whitespace-nowrap", roomy.split(",").includes(c.key) && "tb-cell-roomy")} style={{ ...(i === 0 && { paddingLeft: tray ? trayStart + TRAY_PAD : 12 + v.offset }), ...trayPadding }}>
						{tray && trayFill(i === 0, false)}
						{i === 0 ? (
							<div className="relative flex min-w-0 items-center">
								{/* Dots that don't fit the slot (`Row.dot` beside the unread dot, or any dot on a
								    row whose slot holds its chevron) sit to its left, in the indent, so text lines up. */}
								{(() => {
									const dots = [row.dot && <Dot key="dot" dot={row.dot} />, row.unread && <UnreadDot key="unread" />].filter(Boolean);
									// A tray's rows have no slot: theirs follow the text (`after`).
									const outside = tray ? [] : hasChildren ? dots : dots.slice(0, -1);
									return outside.length > 0 && <span className="absolute top-1/2 right-full flex -translate-y-1/2 items-center gap-1 pr-[3px]" style={{ marginRight: hasChildren ? 0 : -6 }}>{outside}</span>;
								})()}
								{hasChildren ? (
									<button
										tabIndex={-1}
										data-touch-target
										aria-label={expanded ? "Collapse" : "Expand"}
										onClick={(e) => (e.stopPropagation(), onToggle(row.id))}
										className="mr-1 flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
									>
										<ChevronRight className={cn("size-3.5 transition-transform duration-200", expanded && "rotate-90")} />
									</button>
								) : slotless || tray ? null : (
									// No children: the chevron's slot holds the rightmost dot (unread, else `Row.dot`).
									<span className="mr-1 flex size-5 shrink-0 items-center justify-center">{row.unread ? <UnreadDot /> : row.dot && <Dot dot={row.dot} />}</span>
								)}
								<div className={cn("min-w-0 flex-1", row.unread && "font-semibold")}>
									<CellView cell={owned(row.cells,c.key)} col={c} row={row.id} open={expanded} after={tray && (row.dot || row.unread) ? <>{row.dot && <Dot dot={row.dot} />}{row.unread && <UnreadDot />}</> : undefined} folded={folded.length > 0 ? foldedParts(row, folded) : undefined} />
									{rowMark && <MarkNote mark={rowMark} />}
									{cellMark(c.key) && <MarkNote mark={cellMark(c.key)!} />}
								</div>
							</div>
						) : (
							<>
								<CellView cell={owned(row.cells,c.key)} col={c} row={row.id} />
								{cellMark(c.key) && <MarkNote mark={cellMark(c.key)!} />}
							</>
						)}
					</td>
				))}
				<td role="gridcell" className={cn("px-1 whitespace-nowrap", tray && "relative isolate")} style={trayPadding}>
					{tray && trayFill(false, true)}
					{/* The heading is a label: its ⋯ would be the row's it's under. */}
					<RowActions actions={heading ? NO_ACTIONS : actions} row={row} run={run} menuOpen={menuOpen} setMenuOpen={(o) => onMenu(o ? row.id : null)} choosing={choosing} setChoosing={(a) => onChoose(a ? { row: row.id, action: a } : null)} />
				</td>
			</tr>
		);
	},
	(a, b) => a.sig === b.sig && a.doc === b.doc && a.dragging === b.dragging && a.onDragStart === b.onDragStart && a.leaving === b.leaving && a.muted === b.muted && a.selected === b.selected && a.echo === b.echo && a.expanded === b.expanded && a.menuOpen === b.menuOpen && a.choosing === b.choosing && a.checked === b.checked && a.onCheck === b.onCheck && a.columns === b.columns && a.folded === b.folded && a.roomy === b.roomy && a.actions === b.actions && a.onSwipe === b.onSwipe && a.run === b.run,
);

/**
 * A table, reduced to the sections the person focuses on while they do (`ui.section-focus`).
 * The plugin keeps sending every section, so leaving shows the rest at once; the focused table
 * keeps its own scroll position and folded groups, and gives the other one's back on leaving.
 */
function DataTable({ node, emit }: { node: Extract<Node, { type: "table" }>; emit: Emit }) {
	const fx = useContext(SectionFocus);
	const focus = fx?.table === node.id ? fx.focus : null;
	const guest = focus?.length ? fx!.guest : null;
	const reduced = useMemo(() => (focus?.length ? focusSections(node.sections, node.rows, guest ? [...focus, guest] : focus) : null), [node.sections, node.rows, focus, guest]);
	if (!reduced) return <TableView key="all" node={node} emit={emit} />;
	if (!reduced.rows.length) {
		const labels = reduced.shown.map((sec) => sec.label);
		const only = reduced.shown.length === 1 ? reduced.shown[0]!.empty : undefined;
		return (
			<div className="flex flex-1 flex-col items-center justify-center motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200">
				<EmptyState icon="circle-dot" title={labels.length ? `Nothing in ${sentence(labels)}` : "These groups aren't in this view"} description={labels.length ? (only ?? "Rows show here as they arrive.") : "The sections you focused on are gone, or the grouping changed."} />
				<Button variant="outline" size="sm" className="-mt-10" onClick={fx!.leave}>
					Leave focus
				</Button>
			</div>
		);
	}
	return <TableView key="focus" node={{ ...node, sections: reduced.sections, rows: reduced.rows }} emit={emit} stateKey=":focus" bare={reduced.bare} />;
}

const NO_SECTIONS: string[] = [];

function TableView({ node, emit, stateKey = "", bare = NO_SECTIONS }: { node: Extract<Node, { type: "table" }>; emit: Emit; /** keeps a focused table's scroll and folded groups apart */ stateKey?: string; /** sections whose headers aren't drawn (around a section focus) */ bare?: string[] }) {
	const surface = useContext(SurfaceContext);
	const fx = useContext(SectionFocus);
	const focusing = fx?.table === node.id ? fx : null;
	const doc = node.appearance === "document";
	const [selected, setSelected, sharedTarget] = useCollectionSelection(`${node.id}:selected`, `table:${node.id}`);
	// Expanded rows: the person's choices, on top of what the plugin opens (`row.open`).
	const [overrides, setOverrides] = useUIState<Record<string, boolean>>(`${node.id}:expanded`, {});
	// Collapsed group headers (by group key path).
	const [collapsedGroups, setCollapsedGroups] = useUIState<Record<string, boolean>>(`${node.id}${stateKey}:collapsed`, {});
	const openIds = useMemo(() => {
		const out = new Set<string>();
		// Inside a tray only its heading opens and closes: what's deeper always shows.
		const walk = (rows: Row[], inTray = false) => {
			for (const r of rows) {
				if (r.children?.length && (inTray || (owned(overrides,r.id) ?? r.open ?? false))) out.add(r.id);
				if (r.children) walk(r.children, inTray || !!r.tray);
			}
		};
		walk(node.rows);
		return out;
	}, [node.rows, overrides]);
	const expanded = openIds;
	const [menuFor, setMenuFor] = useState<string | null>(null);
	// An action's "which one?" menu, open on a row.
	const [choosing, setChoosing] = useState<{ row: string; action: string } | null>(null);
	// When the person last ran an action here: if its refresh takes the selected row away
	// (settled into a collapsed section, deleted), the selection moves to its neighbor.
	const lastAction = useRef(0);
	// `contextSelect`: a context row acts as the row it stands for, so its events name that row.
	const contextOf = useMemo(() => contextRows(node.rows, node.contextSelect), [node.rows, node.contextSelect]);
	const standFor = useCallback((id: string) => contextOf.get(id) ?? id, [contextOf]);
	const emitAction = useCallback<Emit>(
		(name, payload) => {
			lastAction.current = Date.now();
			const p = payload as { rowId?: unknown } | undefined;
			emit(name, typeof p?.rowId === "string" && contextOf.has(p.rowId) ? { ...p, rowId: standFor(p.rowId) } : payload);
		},
		[emit, contextOf, standFor],
	);
	const { run, dialog } = useConfirm(emitAction);
	// An action with `focus` goes into the drawer instead, when the drawer can show (set below).
	const focusInPane = useRef<(a: Action, rowId: string) => boolean>(() => false);
	const runRow = useCallback<Run>((a, at) => {
		if (a.focus && at?.row !== undefined && focusInPane.current(a, at.row)) return;
		run(a, at);
	}, [run]);
	// In a card, a table with no growing column fills the card with its wordiest one.
	const inCard = useContext(InCard);
	const filling = useMemo(() => (inCard ? fillingColumns(node.columns, node.rows) : node.columns), [inCard, node.columns, node.rows]);
	const fillKey = filling === node.columns ? "" : (filling.find((c, i) => c !== node.columns[i])?.key ?? "");
	const allColumns = useMemo(() => filling, [JSON.stringify(node.columns), fillKey]);
	const allActions = useMemo(() => node.actions ?? [], [JSON.stringify(node.actions ?? [])]);
	const actionsFor = useMemo(() => {
		const cache = new Map<string, Action[]>();
		return (row: Row) => {
			if (!row.actions) return allActions;
			const k = row.actions.join(",");
			if (!cache.has(k)) cache.set(k, allActions.filter((a) => row.actions!.includes(a.id)));
			return cache.get(k)!;
		};
	}, [allActions]);
	/** Run a row action — or, when it could apply to several processes, ask which one. Actions
	 *  only in the row menu open that menu instead (their choice is a submenu there). */
	const trigger = useCallback(
		(a: Action, row: Row) => {
			if (!choicesFor(row, a)) return runRow(a, { row: row.id });
			if (a.inline) setChoosing({ row: row.id, action: a.id });
			else setMenuFor(row.id);
		},
		[runRow],
	);
	const toggle = useCallback((id: string) => setOverrides((o) => ({ ...o, [id]: !openIds.has(id) })), [setOverrides, openIds]);
	const sections = useMemo(() => node.sections ?? [], [JSON.stringify(node.sections ?? [])]);
	// Nested sections (`Section.sections`): each one's ancestors, and every declared section's
	// group key.
	const parents = useMemo(() => sectionAncestors(sections), [sections]);
	const declaredKeys = useMemo(() => new Map(flatSections(sections).map((sec) => [sec.id, sectionKey(sec.id, parents.get(sec.id))])), [sections, parents]);
	const startsCollapsed = useMemo(() => new Set(flatSections(sections).filter((sec) => sec.collapsed).map((sec) => declaredKeys.get(sec.id)!)), [sections, declaredKeys]);
	// A section can start collapsed; the person's choice wins once they make one.
	// A section without a header (`bare`) can't be folded: what it holds always shows.
	const bareKeys = useMemo(() => new Set(bare.map((id) => declaredKeys.get(id)!)), [bare.join("\n"), declaredKeys]);
	const isCollapsed = useCallback((key: string) => !bareKeys.has(key) && (owned(collapsedGroups, key) ?? startsCollapsed.has(key)), [collapsedGroups, startsCollapsed, bareKeys]);
	const toggleGroup = useCallback((key: string) => setCollapsedGroups((c) => ({ ...c, [key]: !(owned(c, key) ?? startsCollapsed.has(key)) })), [setCollapsedGroups, startsCollapsed]);
	/** The group keys of a section and every section around it: all must be open to see it. */
	const openingKeys = useCallback((id: string) => {
		const above = parents.get(id) ?? [];
		return [declaredKeys.get(id) ?? sectionKey(id), ...above.map((a, i) => sectionKey(a.id, above.slice(0, i)))];
	}, [parents, declaredKeys]);
	/** A drop into this section (at any depth) leaves the row out of sight. */
	const hidesDrops = useCallback((id: string) => openingKeys(id).some(isCollapsed), [openingKeys, isCollapsed]);

	// Checked rows (tables with bulk actions): only top-level rows that still exist count.
	const bulk = useMemo(() => node.bulkActions ?? [], [JSON.stringify(node.bulkActions ?? [])]);
	const hasBulk = bulk.length > 0;
	const [checkedList, setChecked] = useUIState<string[]>(`${node.id}:checked`, []);
	const rowIds = useMemo(() => new Set(node.rows.map((r) => r.id)), [node.rows]);
	const checked = useMemo(() => new Set(checkedList.filter((id) => rowIds.has(id))), [checkedList, rowIds]);
	const check = useCallback((id: string) => setChecked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id])), [setChecked]);
	const allChecked = checked.size > 0 && checked.size === rowIds.size;

	// ── columns: the person's order and widths, and what fits ──
	const wrap = useRef<HTMLDivElement>(null);
	const headRow = useRef<HTMLTableRowElement>(null);
	const measureBox = useRef<HTMLDivElement>(null);
	const [available, setAvailable] = useState(Infinity);
	useLayoutEffect(() => {
		const el = wrap.current;
		if (!el) return;
		// A document's rows are inset from the edges (`DOC_INSET` on each side).
		const measure = () => setAvailable(el.clientWidth - (doc ? 2 * DOC_INSET : 0));
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		measure();
		return () => ro.disconnect();
	}, [node.rows.length > 0, doc]);
	// Saved per plugin and table, so the same table keeps its layout on every screen it's on.
	const layoutKey = `toolbelt.table-layout.${surface.split("/")[0]}.${node.id}.v${node.layoutVersion ?? 0}`;
	const [savedRaw, setSavedRaw] = usePersisted<unknown>(layoutKey, null);
	const saved = useMemo(() => readSavedLayout(savedRaw), [savedRaw]);
	// Widths while a column edge is being dragged; saved when it's let go.
	const [liveWidths, setLiveWidths] = useState<Record<string, number> | null>(null);
	const ordered = useMemo(() => orderColumns(allColumns, saved.order), [allColumns, saved.order]);
	// Natural widths of `width: "content"` columns (the widest seen), from the measuring box below.
	const measured = useRef<Record<string, number>>(Object.create(null));
	const [, remeasure] = useState(0);
	const contentColumns = useMemo(() => ordered.filter((c) => !growOf(c) && typeof c.width !== "number"), [ordered]);
	// The trailing cell is always drawn: the ⋯ button, or just its padding.
	const actionsWidth = allActions.length ? ACTIONS_WIDTH : 8;
	const fixedWidth = actionsWidth + (bulk.length ? CHECK_WIDTH : 0);
	const overflow = node.overflow ?? "hide";
	const layout = layoutColumns(ordered, available, { saved: liveWidths ?? saved.widths, content: (c) => measured.current[c.key], fixed: fixedWidth, overflow });
	const hiddenKey = [...layout.hidden].join(",");
	// Content-sized columns at (or above) their measured width fit their sparklines and chips.
	const roomy = contentColumns.filter((c) => !layout.hidden.has(c.key) && measured.current[c.key] !== undefined && layout.widths[c.key] >= measured.current[c.key] - 1).map((c) => c.key).join(",");
	const columns = useMemo(() => ordered.filter((c) => !layout.hidden.has(c.key)), [ordered, hiddenKey]);
	// Hidden columns whose values move to the rows' second line (`Column.fold`).
	const folded = useMemo(() => ordered.filter((c) => c.fold && layout.hidden.has(c.key)), [ordered, hiddenKey]);
	// A phone-width table: group summaries leave their column for the header's own line, groups
	// nest by a smaller step, and rows that need no leading slot (no chevron or dots) leave it out,
	// so their text starts near the edge instead of about 90 px in.
	const narrowTable = available < NARROW_TABLE;
	const indent = narrowTable ? NARROW_INDENT : INDENT;
	const slotless = narrowTable && !usesRowSlot(node.rows);
	useLayoutEffect(() => {
		let changed = false;
		measureBox.current?.querySelectorAll<HTMLElement>("[data-measure]").forEach((el) => {
			const k = el.dataset.measure!;
			// Exact width, rounded up, plus a pixel: offsetWidth rounds down and text would truncate.
			const w = Math.ceil(el.getBoundingClientRect().width) + 1;
			if (w > (measured.current[k] ?? 0) + 2) {
				measured.current[k] = w;
				changed = true;
			}
		});
		if (changed) remeasure((n) => n + 1);
	});
	const saveLayout = useCallback((next: Partial<SavedLayout>) => setSavedRaw({ ...saved, ...next }), [saved, setSavedRaw]);

	// Dragging a header: its edge resizes the column, the rest of it moves the column.
	const suppressClick = useRef(false);
	const [moving, setMoving] = useState<{ key: string; title: string; x: number; y: number; drop?: { key: string; after: boolean; edge: number } } | null>(null);
	const endDrag = (cursor: string) => {
		document.body.style.cursor = cursor;
		document.body.style.userSelect = "";
	};
	// A column's right edge is the boundary with the next one: dragging it keeps the edge under
	// the pointer, the columns to its right pay for it, and nothing to its left moves.
	const boundary = (c: Column) => hasBoundary(columns, columns.indexOf(c));
	const startResize = (e: React.PointerEvent, c: Column) => {
		const index = columns.indexOf(c);
		if (e.button !== 0 || !boundary(c)) return;
		e.preventDefault();
		e.stopPropagation();
		const start = { ...layout.widths };
		const spare = overflow === "scroll" && !columns.some((x) => growOf(x)) ? Infinity : Math.max(0, available - layout.total);
		const x0 = e.clientX;
		let last: Record<string, number> = {};
		document.body.style.cursor = "col-resize";
		document.body.style.userSelect = "none";
		const move = (ev: PointerEvent) => {
			last = dragBoundary(columns, start, index, ev.clientX - x0, spare);
			setLiveWidths({ ...saved.widths, ...last });
		};
		const up = () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			window.removeEventListener("pointercancel", up);
			endDrag("");
			setLiveWidths(null);
			if (Object.keys(last).length) saveLayout({ widths: { ...saved.widths, ...last } });
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
		window.addEventListener("pointercancel", up);
	};
	/** Keyboard resizing (the separator's arrows): the same boundary rule as dragging. */
	const resizeTo = (c: Column, width: number) => {
		const index = columns.indexOf(c);
		const spare = overflow === "scroll" && !columns.some((x) => growOf(x)) ? Infinity : Math.max(0, available - layout.total);
		const next = dragBoundary(columns, layout.widths, index, width - layout.widths[c.key], spare);
		if (Object.keys(next).length) saveLayout({ widths: { ...saved.widths, ...next } });
	};
	/** ⌥← / ⌥→ on a header: the column trades places with its neighbor, and keeps the focus. */
	const moveByKey = (e: React.KeyboardEvent, c: Column) => {
		if (!e.altKey || e.metaKey || e.ctrlKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
		e.preventDefault();
		e.stopPropagation();
		const shown = columns.filter((x) => isReorderable(x, allColumns.indexOf(x)));
		const at = shown.indexOf(c);
		const neighbor = shown[at + (e.key === "ArrowRight" ? 1 : -1)];
		if (at < 0 || !neighbor) return;
		saveLayout({ order: moveColumn(ordered, allColumns, c.key, neighbor.key, e.key === "ArrowRight") });
		requestAnimationFrame(() => {
			const th = [...(headRow.current?.querySelectorAll<HTMLElement>("th[data-col]") ?? [])].find((el) => el.dataset.col === c.key);
			(th?.querySelector<HTMLElement>("[data-col-focus]") ?? th)?.focus();
		});
	};
	/** Double-click an edge: the columns on both sides go back to their own widths. */
	const resetWidth = (c: Column) => {
		const index = columns.indexOf(c);
		const keys = [c, columns[index + 1]].filter((x): x is Column => !!x).map((x) => x.key);
		if (!keys.some((k) => Object.hasOwn(saved.widths, k))) return;
		saveLayout({ widths: Object.fromEntries(Object.entries(saved.widths).filter(([k]) => !keys.includes(k))) });
	};
	const dropAt = (x: number, key: string) => {
		for (const th of headRow.current?.querySelectorAll<HTMLElement>("th[data-col]") ?? []) {
			const r = th.getBoundingClientRect();
			if (x < r.left || x >= r.right) continue;
			const k = th.dataset.col!;
			const i = allColumns.findIndex((c) => c.key === k);
			if (k === key || i < 0 || !isReorderable(allColumns[i], i)) return undefined;
			const after = x > r.left + r.width / 2;
			return { key: k, after, edge: after ? r.right : r.left };
		}
		return undefined;
	};
	const startMove = (e: React.PointerEvent, c: Column) => {
		if (e.button !== 0 || !isReorderable(c, allColumns.indexOf(c))) return;
		const x0 = e.clientX, y0 = e.clientY;
		let active = false, frame = 0, lastX = x0;
		let drop: ReturnType<typeof dropAt>;
		const scrollEdge = () => {
			const el = wrap.current;
			if (el && overflow === "scroll") {
				const r = el.getBoundingClientRect();
				const step = lastX < r.left + 32 ? -12 : lastX > r.right - 32 ? 12 : 0;
				if (step) el.scrollLeft += step;
			}
			frame = requestAnimationFrame(scrollEdge);
		};
		const move = (ev: PointerEvent) => {
			lastX = ev.clientX;
			if (!active) {
				if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
				active = true;
				document.body.style.cursor = "grabbing";
				document.body.style.userSelect = "none";
				frame = requestAnimationFrame(scrollEdge);
			}
			drop = dropAt(ev.clientX, c.key);
			setMoving({ key: c.key, title: c.title, x: ev.clientX, y: ev.clientY, drop });
		};
		const finish = (commit: boolean) => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			window.removeEventListener("pointercancel", cancel);
			window.removeEventListener("keydown", key, true);
			cancelAnimationFrame(frame);
			if (!active) return;
			// The pointer comes up over a header: that's not a click on it (no sorting).
			suppressClick.current = true;
			setTimeout(() => (suppressClick.current = false));
			endDrag("");
			setMoving(null);
			if (commit && drop) saveLayout({ order: moveColumn(ordered, allColumns, c.key, drop.key, drop.after) });
		};
		const up = () => finish(true);
		const cancel = () => finish(false);
		const key = (ev: KeyboardEvent) => {
			if (ev.key !== "Escape" || !active) return;
			ev.preventDefault();
			ev.stopPropagation();
			finish(false);
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
		window.addEventListener("pointercancel", cancel);
		window.addEventListener("keydown", key, true);
	};

	// Group headers (nested, in order of first appearance) and rows with their expanded children.
	// Rows of one group needn't be adjacent in `rows`: they're gathered under the first header.
	// A dropped row shows in its new place until the plugin's next tree arrives.
	// Moves made before the plugin answers pile up (⌘↓ ⌘↓ ⌘↓), each shown on top of the last.
	const [pending, setPending] = useState<{ rows: Row[]; moves: RowMove[] } | null>(null);
	const placement = useRef(new Map<string, { group: string; hiddenBy?: string }>());
	const rows = useMemo(() => (pending && pending.rows === node.rows ? pending.moves.reduce((r, m) => applyMove(r, m, sections), node.rows) : node.rows), [node.rows, pending, sections]);
	const addPending = useCallback((base: Row[], m: RowMove) => setPending((p) => ({ rows: base, moves: [...(p && p.rows === base ? p.moves : []), m] })), []);
	const items = useMemo(() => {
		type GNode = { group: GroupLevel; key: string; level: number; rows: Row[]; kids: Map<string, GNode>; order: GNode[]; muted: boolean; parent?: GNode; section?: Section; /** where its chevron starts */ chevron?: number; /** takes `groupAdd`: no `add: false` on it or above it */ add: boolean };
		const root: GNode = { group: { key: "", label: "" }, key: "", level: -1, rows: [], kids: new Map(), order: [], muted: false, add: true };
		// Declared sections come first, in order, even without rows; so do the sections nested
		// in them, at every depth.
		const declare = (sec: Section, parent: GNode) => {
			const n: GNode = { group: { key: sec.id, label: sec.label, icon: sec.icon, pill: sec.pill }, key: `${parent.key}\u0000${sec.id}`, level: parent.level + 1, rows: [], kids: new Map(), order: [], muted: parent.muted || !!sec.muted, parent, section: sec, add: parent.add && sec.add !== false };
			parent.kids.set(sec.id, n);
			parent.order.push(n);
			for (const sub of sec.sections ?? []) declare(sub, n);
		};
		for (const sec of sections) declare(sec, root);
		for (const r of rows) {
			let at = root;
			// A row in a nested section goes under its ancestors too.
			for (const [i, g] of groupPath(sectionGroup(r.group, parents)).entries()) {
				let next = at.kids.get(g.key);
				if (!next) {
					next = { group: g, key: `${at.key}\u0000${g.key}`, level: i, rows: [], kids: new Map(), order: [], muted: at.muted || !!g.muted, parent: at, add: at.add && g.add !== false };
					at.kids.set(g.key, next);
					at.order.push(next);
				}
				at = next;
			}
			at.rows.push(r);
		}
		// Context rows (`Row.context`) aren't counted; the rows nested under them are. Tables that
		// arrange rows into a tree (`reorderOnto`) count every row at any depth.
		const deep = !!node.reorderOnto;
		const real = (r: Row): number => (r.context ? 0 : 1) + (r.context || deep ? (r.children ?? []).reduce((s, c) => s + real(c), 0) : 0);
		const count = (n: GNode): number => n.rows.reduce((s, r) => s + real(r), 0) + n.order.reduce((s, k) => s + count(k), 0);
		const out: Item[] = [];
		// Each top-level row's innermost group, and the collapsed header hiding it, if any.
		const placed = new Map<string, { group: string; hiddenBy?: string }>();
		const hide = (n: GNode, by: string) => {
			for (const r of n.rows) placed.set(r.id, { group: n.key, hiddenBy: by });
			for (const k of n.order) hide(k, by);
		};
		// A section without a header (`bare`) stands aside: what it holds sits where it would.
		const headed = (n: GNode) => n.level >= 0 && !bareKeys.has(n.key);
		const headedParent = (n: GNode): GNode | undefined => (!n.parent || headed(n.parent) ? n.parent : headedParent(n.parent));
		const add = (n: GNode) => {
			const collapsed = headed(n) && isCollapsed(n.key);
			if (collapsed) hide(n, headerId(n.key));
			else for (const r of n.rows) placed.set(r.id, { group: n.key });
			if (headed(n)) {
				// A header's chevron starts where its parent's icon or title does: one step in.
				const offset = n.parent?.chevron === undefined ? 0 : n.parent.chevron + indent;
				n.chevron = offset;
				const firstChild = n.rows[0]?.id ?? (n.order[0] ? headerId(n.order[0].key) : undefined);
				const above = headedParent(n);
				out.push({ kind: "header", id: headerId(n.key), level: n.level, group: n.group, count: count(n), key: n.key, muted: n.muted, parent: above && above.level >= 0 ? headerId(above.key) : undefined, collapsed, firstChild, section: n.section, offset, add: n.add });
				if (collapsed) return;
			} else if (n.level >= 0) n.chevron = n.parent?.chevron;
			const groupId = n.level >= 0 ? headerId(n.key) : undefined;
			const walk = (r: Row, depth: number, offset: number, parent?: string, level?: number) => {
				const tray: TrayPlace | undefined = level !== undefined ? { level, last: false } : r.tray ? { level: 0, last: false } : undefined;
				out.push({ kind: "row", id: r.id, v: { row: r, depth, parent, offset, group: groupId, ...(tray && { tray }) }, muted: n.muted });
				// The rows right under a tray's heading line up with it.
				const step = !tray ? ROW_STEP : tray.level === 0 ? 0 : TRAY_STEP;
				if (r.children && expanded.has(r.id)) for (const c of r.children) walk(c, depth + 1, offset + step, r.id, tray && tray.level + 1);
				const end = out[out.length - 1]!;
				if (tray?.level === 0 && end.kind === "row") end.v.tray!.last = true;
			};
			for (const r of n.rows) walk(r, 0, rowOffset(n.chevron, hasBulk, indent));
			for (const k of n.order) add(k);
		};
		add(root);
		placement.current = placed;
		return out;
	}, [rows, sections, parents, expanded, isCollapsed, hasBulk, node.reorderOnto, bareKeys, indent]);
	// A row that moves into a collapsed group (archived onto a closed shelf, say) can't be seen
	// arriving: that group's header flashes instead. Collapsing a group yourself doesn't count.
	const [received, setReceived] = useState<Set<string>>(() => new Set());
	const lastPlacement = useRef<Map<string, { group: string; hiddenBy?: string }> | null>(null);
	// Regrouping, filtering or searching moves rows too, but that's a new view, not an arrival.
	const viewChangedAt = useRef(0);
	useEffect(() => {
		const mark = (e: Event) => changesView(e.target as Element | null) && (viewChangedAt.current = performance.now());
		window.addEventListener("pointerdown", mark, true);
		window.addEventListener("keydown", mark, true);
		return () => {
			window.removeEventListener("pointerdown", mark, true);
			window.removeEventListener("keydown", mark, true);
		};
	}, []);
	useEffect(() => {
		const before = lastPlacement.current;
		const now = placement.current;
		lastPlacement.current = now;
		const viewChanged = performance.now() - viewChangedAt.current < VIEW_QUIET_MS;
		// Checked rows that left the table go, and so do those moved out of sight (pure.ts `pruneChecked`).
		const kept = pruneChecked(checkedList, now, viewChanged ? null : before);
		if (kept !== checkedList) setChecked(kept);
		if (!before || viewChanged) return;
		const flash = new Set<string>();
		for (const [id, at] of now) {
			const was = before.get(id);
			if (movedOutOfSight(at, was)) flash.add(at.hiddenBy!);
		}
		if (!flash.size) return;
		setReceived(flash);
		const timer = setTimeout(() => setReceived(new Set()), RECEIVE_MS);
		return () => clearTimeout(timer);
	}, [items]);
	useEffect(() => setPending((p) => (p && p.rows !== node.rows ? null : p)), [node.rows]);

	const current = items.find((it) => it.id === selected) ?? null;
	// Checked rows a collapsed group hides stay checked (the person collapsed it); the bulk bar counts them.
	const hiddenChecked = useMemo(() => (checked.size ? hiddenCount(checked, placement.current) : 0), [checked, items]);
	const domPrefix = `tb${useId().replace(/:/g, "")}`;
	// Expandable rows or groups make it a tree grid (rows announce their level and state).
	const tree = items.some((it) => it.kind === "header" || it.v.depth > 0 || !!it.v.row.children?.length);

	// A context row stands in for another row: selecting it selects that one, when it's shown
	// (unless `contextSelect`: then it's selected itself and acts as that row).
	useEffect(() => {
		if (node.contextSelect) return;
		const stand = current?.kind === "row" ? current.v.row.context : undefined;
		if (stand && items.some((it) => it.id === stand)) select(stand);
	}, [current, items, node.contextSelect]);
	// The row the selection stands for: it and its context rows are highlighted softly.
	const echoOf = current?.kind === "row" && (current.v.row.context !== undefined || items.some((it) => it.kind === "row" && it.v.row.context === current.v.row.id)) ? (current.v.row.context ?? current.v.row.id) : null;

	// `selectEvents`: tell the plugin which row the person is looking at, once it rests there.
	const selectedRow = current?.kind === "row" ? current.v.row.id : null;
	// Nothing selected at first needs no event.
	const sentSelection = useRef<string | null>(null);
	useEffect(() => {
		if (!node.selectEvents || sentSelection.current === selectedRow) return;
		const t = setTimeout(() => {
			sentSelection.current = selectedRow;
			emit("select", payloadFor({ kind: "select", table: node.id, row: selectedRow === null ? null : standFor(selectedRow) }));
		}, SELECT_SETTLE_MS);
		return () => clearTimeout(t);
	}, [node.selectEvents, node.id, selectedRow, emit, standFor]);

	// `ui.lazy-panes`: the drawers of the selected row and the rows beside it, so moving on with
	// the arrow keys finds the next one ready. Asked for as the selection moves, not once it rests.
	const askPane = useContext(PaneAskContext);
	const [asker] = useState(() => Symbol(node.id));
	const lazyRows = useMemo(() => anyLazyPane(node.rows), [node.rows]);
	const paneWanted = useMemo(() => {
		if (!lazyRows || selectedRow === null) return null;
		const at = items.findIndex((it) => it.kind === "row" && it.v.row.id === selectedRow);
		if (at < 0) return null;
		const ids = [selectedRow];
		for (const step of [-1, 1])
			for (let j = at + step; j >= 0 && j < items.length; j += step) {
				const it = items[j];
				if (it.kind !== "row") continue;
				if (it.v.row.lazyPane) ids.push(it.v.row.id);
				break;
			}
		return JSON.stringify(ids);
	}, [lazyRows, selectedRow, items]);
	useEffect(() => askPane?.(asker, paneWanted ? { [node.id]: JSON.parse(paneWanted) as string[] } : null), [askPane, asker, node.id, paneWanted]);
	useEffect(() => () => askPane?.(asker, null), [askPane, asker]);

	const select = useCallback(
		(id: string | null) => {
			setSelected(id);
			if (id) requestAnimationFrame(() => rowElement(wrap.current, id)?.scrollIntoView({ block: "nearest" }));
		},
		[setSelected],
	);

	// An action took the selected row out of view: select what took its place, the next item
	// still shown, else the previous one. Searching or collapsing doesn't move the selection.
	const previousItems = useRef(items);
	useEffect(() => {
		const before = previousItems.current;
		previousItems.current = items;
		if (!selected || Date.now() - lastAction.current > ACTION_REFRESH_MS || items.some((it) => it.id === selected)) return;
		const i = before.findIndex((it) => it.id === selected);
		if (i < 0) return;
		const shown = new Set(items.map((it) => it.id));
		const next = before.slice(i + 1).find((it) => shown.has(it.id)) ?? before.slice(0, i).reverse().find((it) => shown.has(it.id));
		if (next) select(next.id);
	}, [items, selected, select]);

	// ── dragging rows within and between sections (`reorder`) ──
	/** `onto`: a drop onto a row (`reorderOnto`), sent as `reorder` with that row's id. */
	type RowDropTarget = (Omit<RowMove, "rowId"> & { whole: boolean; onto?: string }) | null;
	const [rowDrag, setRowDrag] = useState<{ rowId: string; title: string; x: number; y: number; target?: RowDropTarget; label?: string; mark?: { top: number; left: number; width: number; height: number } } | null>(null);
	const live = useRef({ items, rows, nodeRows: node.rows, sections, columns: allColumns, hidesDrops, onto: node.reorderOnto, standFor });
	live.current = { items, rows, nodeRows: node.rows, sections, columns: allColumns, hidesDrops, onto: node.reorderOnto, standFor };
	// A dropped row slides from under the pointer (set once the row motion below exists).
	const landDrop = useRef((_id: string, _y: number) => {});
	const suppressRowClick = useRef(false);
	const startRowDrag = useCallback(
		/** `onStill`: a touch lift released without moving (its menu opens instead). */
		(e: React.PointerEvent, row: Row, onStill?: () => void) => {
			if (e.button !== 0 || (e.target as HTMLElement).closest("button, a, input, [role=checkbox], [role=menuitem]")) return;
			const x0 = e.clientX, y0 = e.clientY;
			let active = false, frame = 0, x = x0, y = y0;
			let target: RowDropTarget | undefined;
			const firstKey = live.current.columns[0]?.key;
			const firstCell = firstKey ? owned(row.cells, firstKey) : undefined;
			const title = typeof firstCell === "object" && firstCell ? firstCell.text : String(firstCell ?? row.id);
			const from = rowSection(row, live.current.sections);
			const elements = () => [...(body.current?.querySelectorAll<HTMLElement>(":scope > tr[data-row-id]") ?? [])].filter((el) => !el.hasAttribute("data-leaving"));
			const update = () => {
				const els = elements();
				const byId = new Map(live.current.items.map((it) => [it.id, it]));
				const slots: DropSlot[] = els.map((el) => {
					const it = byId.get(el.dataset.rowId!);
					// Sections and sub-sections take drops; groups inside them don't.
					if (it?.kind === "header") return it.section ? { kind: "header", section: it.section.id } : it.level === 0 ? { kind: "header", section: it.group.key } : { kind: "other" };
					if (it?.kind === "row" && it.v.depth === 0) return { kind: "row", id: it.v.row.id, section: rowSection(it.v.row, live.current.sections) };
					return { kind: "other" };
				});
				let index = els.findIndex((el) => {
					const r = el.getBoundingClientRect();
					return y >= r.top && y < r.bottom;
				});
				let lower = false;
				if (index >= 0) {
					const r = els[index]!.getBoundingClientRect();
					lower = y > r.top + r.height / 2;
				} else if (els.length && y >= els[els.length - 1]!.getBoundingClientRect().bottom) {
					index = els.length - 1;
					lower = true;
				}
				// Onto a row (`reorderOnto`): the middle half of any row but the dragged one and those
				// nested under it. A context row stands for the row it names.
				const box = wrap.current?.getBoundingClientRect();
				let onto: { id: string; el: HTMLElement; section: string } | undefined;
				if (live.current.onto && index >= 0) {
					const el = els[index]!;
					const r = el.getBoundingClientRect();
					const it = byId.get(el.dataset.rowId!);
					if (it?.kind === "row" && y > r.top + r.height / 4 && y < r.bottom - r.height / 4) {
						let top = it, inside = it.v.row.id === row.id;
						while (top.v.parent && !inside) {
							const up = byId.get(top.v.parent);
							if (up?.kind !== "row") break;
							top = up;
							inside = top.v.row.id === row.id;
						}
						if (!inside) onto = { id: it.v.row.context ?? it.v.row.id, el, section: rowSection(top.v.row, live.current.sections) };
						if (onto?.id === row.id) onto = undefined;
					}
				}
				const next = onto ? { section: onto.section, before: null, whole: false, onto: onto.id } : resolveDrop(slots, index, lower, live.current.sections, row.id);
				if (next !== undefined) target = next;
				let mark: { top: number; left: number; width: number; height: number } | undefined;
				if (onto && box) {
					const r = onto.el.getBoundingClientRect();
					mark = { top: r.top, left: box.left, width: box.width, height: r.height };
				} else if (target && box) {
					const t = target;
					const inSection = els.filter((_, i) => { const sl = slots[i]!; return sl.kind !== "other" && sl.section === t.section; });
					const header = els.find((_, i) => { const sl = slots[i]!; return sl.kind === "header" && sl.section === t.section; });
					if (t.whole && inSection.length) {
						const a = inSection[0]!.getBoundingClientRect(), b = inSection[inSection.length - 1]!.getBoundingClientRect();
						mark = { top: a.top, left: box.left, width: box.width, height: b.bottom - a.top };
					} else if (!t.whole) {
						const before = t.before !== null ? els.find((el) => el.dataset.rowId === t.before) : undefined;
						const last = inSection.filter((el) => el.dataset.rowId !== row.id).at(-1) ?? header;
						const lineY = before ? before.getBoundingClientRect().top : last ? last.getBoundingClientRect().bottom : undefined;
						if (lineY !== undefined) mark = { top: lineY - 1, left: box.left, width: box.width, height: 2 };
					}
				}
				const sec = target ? flatSections(live.current.sections).find((s) => s.id === target!.section) : undefined;
				const label = target === null ? "Can't drop here" : target?.onto ? live.current.onto : target && target.section !== from ? (sec?.dropLabel ?? `Move to ${sec?.label ?? target.section}`) : undefined;
				setRowDrag({ rowId: row.id, title, x, y, target, label, mark });
			};
			const scrollEdge = () => {
				const el = wrap.current;
				if (el) {
					const r = el.getBoundingClientRect();
					const step = y < r.top + 40 ? -12 : y > r.bottom - 32 ? 12 : 0;
					if (step) (el.scrollTop += step, update());
				}
				frame = requestAnimationFrame(scrollEdge);
			};
			const move = (ev: PointerEvent) => {
				x = ev.clientX;
				y = ev.clientY;
				if (!active) {
					if (Math.hypot(x - x0, y - y0) < 4) return;
					active = true;
					document.body.style.cursor = "grabbing";
					document.body.style.userSelect = "none";
					frame = requestAnimationFrame(scrollEdge);
				}
				update();
			};
			const finish = (commit: boolean) => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", up);
				window.removeEventListener("pointercancel", cancel);
				window.removeEventListener("keydown", key, true);
				cancelAnimationFrame(frame);
				if (!active) return void (commit && onStill?.());
				document.body.style.cursor = "";
				document.body.style.userSelect = "";
				suppressRowClick.current = true;
				setTimeout(() => (suppressRowClick.current = false));
				setRowDrag(null);
				if (!commit || !target) return;
				if (target.onto) {
					emit("reorder", reorderPayload(node.id, { rowId: row.id, section: target.section, before: null, onto: target.onto }, live.current.standFor));
					return;
				}
				const m: RowMove = { rowId: row.id, section: target.section, before: target.before };
				// A nested row has no place of its own among the top-level rows to show early.
				if (!live.current.rows.some((r) => r.id === row.id)) {
					emit("reorder", reorderPayload(node.id, m, live.current.standFor));
					return;
				}
				if (isNoopMove(live.current.rows, m, live.current.sections)) return;
				landDrop.current(row.id, y);
				addPending(live.current.nodeRows, m);
				// Into a collapsed section, the row goes out of sight: don't select what can't be seen.
				if (!live.current.hidesDrops(m.section)) setSelected(row.id);
				// The early move keeps the context row's own id; the event names the row it stands for.
				emit("reorder", reorderPayload(node.id, m, live.current.standFor));
			};
			const up = () => finish(true);
			const cancel = () => finish(false);
			const key = (ev: KeyboardEvent) => {
				if (ev.key !== "Escape" || !active) return;
				ev.preventDefault();
				ev.stopPropagation();
				finish(false);
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", up);
			window.addEventListener("pointercancel", cancel);
			window.addEventListener("keydown", key, true);
		},
		[emit, node.id, setSelected],
	);

	// The keyboard's drag: the same slots and rules as a drop (pure.ts `keyboardMove`).
	const moveByKeyboard = (row: Row, dir: "up" | "down") => {
		const slots: DropSlot[] = items.map((it) =>
			it.kind === "header" ? (it.section ? { kind: "header", section: it.section.id } : it.level === 0 ? { kind: "header", section: it.group.key } : { kind: "other" })
			: it.v.depth === 0 ? { kind: "row", id: it.v.row.id, section: rowSection(it.v.row, sections) } : { kind: "other" });
		const to = keyboardMove(slots, row.id, dir, sections);
		if (!to) return;
		const m: RowMove = { rowId: row.id, ...to };
		if (isNoopMove(rows, m, sections)) return;
		// A collapsed section opens to show the row arriving.
		if (hidesDrops(m.section)) setCollapsedGroups((c) => ({ ...c, ...Object.fromEntries(openingKeys(m.section).map((k) => [k, false])) }));
		addPending(node.rows, m);
		emit("reorder", reorderPayload(node.id, m, standFor));
		requestAnimationFrame(() => rowElement(wrap.current, row.id)?.scrollIntoView({ block: "nearest" }));
	};
	
	// Coming back to this table: where it was scrolled to, and the selection in view.
	const ready = useRef(false);
	useLayoutEffect(() => {
		if (ready.current || !items.length || !wrap.current) return;
		const top = uiState.get<number>(surface, `${node.id}${stateKey}:scroll`);
		if (top) wrap.current.scrollTop = top;
		if (selected) rowElement(wrap.current, selected)?.scrollIntoView({ block: "nearest" });
		requestAnimationFrame(() => (ready.current = true));
	});

	// Rows that move, appear or leave animate (see row-motion.ts); sorting and filtering don't.
	const body = useRef<HTMLTableSectionElement>(null);
	const folding = useMemo(() => JSON.stringify([collapsedGroups, overrides]), [collapsedGroups, overrides]);
	const motion = useRowMotion(items, { container: body, scroller: wrap, context: `${node.id}\0${node.sort?.key ?? ""}\0${node.sort?.desc ?? ""}`, folding, ready });
	const shown = motion.rows;
	landDrop.current = motion.land;

	// `tagOpen` (`ui.cell-tag-open`): a pill that's a link sends its row and its value. Its row is
	// selected first (without opening its details), so Back returns to it.
	const tagAction = node.tagOpen?.disabled ? undefined : node.tagOpen?.id;
	const tagOpen = useMemo(() => (tagAction === undefined ? null : (rowId: string, tag: string) => (select(rowId), emit(tagAction, { table: node.id, rowId: standFor(rowId), tag }))), [tagAction, node.id, emit, standFor, select]);

	// `groupAdd` (`ui.group-add`): adding a row to a group sends the group's path of keys.
	const groupAdd = useMemo<GroupAddUI | null>(() => {
		const action = node.groupAdd;
		return action ? { action, send: (key: string) => emit(action.id, { table: node.id, groups: groupKeys(key) }) } : null;
	}, [node.groupAdd, node.id, emit]);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.ctrlKey || !ownsCollectionKeyboard(wrap.current, e)) return;
			// The drawer's controls keep their keys (Esc there comes back to the table).
			if ((e.target as HTMLElement | null)?.closest?.("[data-inspector]")) return;
			const i = items.findIndex((it) => it.id === selected);
			const cur = items[i];
			// ⌘↑ / ⌘↓ move the selected row, as dragging it would (tables with `reorder`).
			if (e.metaKey && !e.altKey && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && node.reorder && cur?.kind === "row" && cur.v.depth === 0) {
				e.preventDefault();
				moveByKeyboard(cur.v.row, e.key === "ArrowUp" ? "up" : "down");
				return;
			}
			if (e.metaKey) return;
			const moving = ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End", "PageDown", "PageUp"].includes(e.key);
			// Moving through the rows brings the keyboard into the table, wherever it was (a
			// toolbar button, the page), so the next keys carry on here instead of there.
			if (moving && wrap.current && !wrap.current.contains(document.activeElement))
				wrap.current.focus({ preventScroll: true });
			// Nothing selected yet: any move key selects an end row, so the keyboard always has
			// something visible to start from (←/→ included, which otherwise act on a row).
			if (moving && !cur && !e.altKey && !e.shiftKey) {
				e.preventDefault();
				const end = ["ArrowUp", "End", "PageUp"].includes(e.key) ? items[items.length - 1] : items[0];
				if (end) select(end.id);
				return;
			}
			// ⌥ / ⇧ shortcuts ("alt+up") belong to the selected row's actions, never to navigation.
			if (e.altKey || (e.shiftKey && e.key.startsWith("Arrow"))) {
				if (cur?.kind !== "row") return;
				const a = actionForEvent(actionsFor(cur.v.row), e);
				if (a) (e.preventDefault(), trigger(a, cur.v.row));
				return;
			}
			switch (e.key) {
				case "ArrowDown":
				case "ArrowUp": {
					e.preventDefault();
					const next = i < 0 ? items[e.key === "ArrowDown" ? 0 : items.length - 1] : items[Math.max(0, Math.min(items.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
					if (next) select(next.id);
					break;
				}
				case "ArrowRight":
					if (cur?.kind === "header") {
						e.preventDefault();
						if (cur.collapsed) toggleGroup(cur.key);
						else if (cur.firstChild) select(cur.firstChild);
					} else if (cur?.v.row.children?.length) {
						e.preventDefault();
						if (!expanded.has(cur.v.row.id)) toggle(cur.v.row.id);
						else select(cur.v.row.children[0].id);
					} else if (cur && hasPane(cur.v.row) ? focusPane.current(null) : focusDrawer.current()) {
						// Into the drawer: a row's pane, else the first control of its details.
						e.preventDefault();
					}
					break;
				case "ArrowLeft":
					if (!cur) break;
					e.preventDefault();
					if (cur.kind === "header") {
						if (!cur.collapsed) toggleGroup(cur.key);
						else if (cur.parent) select(cur.parent);
					} else if (expanded.has(cur.v.row.id) && !cur.v.tray?.level) toggle(cur.v.row.id);
					else if (cur.v.parent) select(cur.v.parent);
					else if (cur.v.group) select(cur.v.group);
					break;
				case "Enter": {
					if (cur?.kind === "header") {
						e.preventDefault();
						toggleGroup(cur.key);
						break;
					}
					// A tray's heading opens and closes its box, like a group header.
					if (cur?.v.tray?.level === 0) {
						e.preventDefault();
						toggle(cur.v.row.id);
						break;
					}
					const acts = cur ? actionsFor(cur.v.row) : [];
					const a = node.enter ? acts.find((x) => x.id === node.enter && !x.disabled) : acts.find((x) => x.inline);
					if (a) (e.preventDefault(), trigger(a, cur!.v.row));
					// No main action: ↵ opens the row's ⋯ menu, as "." does.
					else if (cur?.kind === "row" && acts.some((x) => !x.disabled)) (e.preventDefault(), setMenuFor(cur.v.row.id));
					break;
				}
				case ".":
					if (cur?.kind === "row" && actionsFor(cur.v.row).length) (e.preventDefault(), setMenuFor(cur.v.row.id));
					break;
				case "Escape":
					if (selected) (e.preventDefault(), setSelected(null));
					break;
				case " ":
					if (bulk.length && cur?.kind === "row" && cur.v.depth === 0) (e.preventDefault(), check(cur.v.row.id));
					break;
				case "Home":
				case "End":
					if (items.length) (e.preventDefault(), select(items[e.key === "Home" ? 0 : items.length - 1].id));
					break;
				case "PageDown":
				case "PageUp": {
					// A screenful of rows at a time.
					e.preventDefault();
					const rowHeight = (cur && rowElement(wrap.current, cur.id)?.offsetHeight) || 48;
					const page = Math.max(1, Math.floor(((wrap.current?.clientHeight ?? 480) - 36) / rowHeight) - 1);
					const next = items[Math.max(0, Math.min(items.length - 1, i + (e.key === "PageDown" ? page : -page)))];
					if (next) select(next.id);
					break;
				}
				default: {
					// F focuses on the selected section, ⇧F gathers it with others (section focus).
					if (e.key.toLowerCase() === "f" && !e.altKey && cur?.kind === "header" && cur.section && focusing && !focusing.focus.length) {
						e.preventDefault();
						if (e.shiftKey || focusing.tray.length) focusing.gather(cur.section.id);
						else focusing.enter([cur.section.id]);
						break;
					}
					// The table's `groupAdd` key on a selected header that takes it (before the toolbar's).
					if (cur?.kind === "header" && cur.add && groupAdd && !groupAdd.action.disabled && actionForEvent([groupAdd.action], e)) {
						e.preventDefault();
						groupAdd.send(cur.key);
						break;
					}
					// An action's own key ("j", "p"…) on the selected row.
					if (cur?.kind !== "row" || e.key.length !== 1) break;
					const a = actionForEvent(actionsFor(cur.v.row), e);
					if (a) (e.preventDefault(), trigger(a, cur.v.row));
				}
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [items, selected, expanded, toggle, toggleGroup, select, actionsFor, trigger, setSelected, bulk, check, node.enter, focusing, groupAdd]);

    const revealedTarget = useRef<string | null>(null);
    useLayoutEffect(() => {
        const key = selectionKey(sharedTarget);
        if (key === revealedTarget.current) return;
        revealedTarget.current = key;
        if (!sharedTarget) return;
        if (sharedTarget.ancestors.some(id => !openIds.has(id)))
            setOverrides(previous => ({ ...previous, ...Object.fromEntries(sharedTarget.ancestors.map(id => [id, true])) }));
        // Sections that start collapsed count as collapsed too.
        if (sharedTarget.groups.some(isCollapsed))
            setCollapsedGroups(previous => ({ ...previous, ...Object.fromEntries(sharedTarget.groups.map(key => [key, false])) }));
        requestAnimationFrame(() => rowElement(wrap.current, sharedTarget.item)?.scrollIntoView({ block: "nearest" }));
    }, [sharedTarget, openIds, isCollapsed, setOverrides, setCollapsedGroups]);

    const handoff = useContext(SelectionHandoffContext);
    const appliedHandoff = useRef<number | null>(null);
    useLayoutEffect(() => {
        if (!handoff || handoff.collection !== `table:${node.id}` || appliedHandoff.current === handoff.token) return;
        appliedHandoff.current = handoff.token;
        setOverrides(previous => ({ ...previous, ...Object.fromEntries(handoff.ancestors.map(id => [id, true])) }));
        setCollapsedGroups(previous => ({ ...previous, ...Object.fromEntries(handoff.groups.map(key => [key, false])) }));
        setSelected(handoff.item);
        requestAnimationFrame(() => {
            wrap.current?.focus({ preventScroll: true });
            rowElement(wrap.current, handoff.item)?.scrollIntoView({ block: "nearest" });
            handoff.onApplied();
        });
    }, [handoff, node.id, setOverrides, setCollapsedGroups, setSelected]);

	// The details drawer: open or closed per plugin, whatever is selected. Only rows with
	// details make one (groups alone don't). It only fits a wide table (`@3xl`, 48rem); narrower,
	// neither the drawer nor its toggle shows. Its toggle goes in the header of the card the table
	// is in, else at the end of the pane's header.
	const [drawerOpen, setDrawerOpen] = usePersisted(`toolbelt.inspector.${surface.split("/")[0]}`, true);
	const cardActions = useContext(CardActionsSlot);
	const headerActions = useContext(PaneActionsContext);
	const paneActions = cardActions ?? headerActions;
	const drawerUseful = useMemo(() => {
		const any = (rows: Row[]): boolean => rows.some((r) => r.details?.length || r.stats?.length || hasPane(r) || (r.children && any(r.children)));
		return any(node.rows);
	}, [node.rows]);
	const outer = useRef<HTMLDivElement>(null);
	const [drawerFits, setDrawerFits] = useState(true);
	// The drawer never takes the table's room: the table keeps at least TABLE_MIN beside it.
	const [outerWidth, setOuterWidth] = useState(0);
	const toggleDrawer = useCallback(() => setDrawerOpen(!drawerOpen), [drawerOpen, setDrawerOpen]);
	// ⌥⌘B (View → Toggle Details), where the toggle is showing.
	useCommand(useCallback((name: string) => { if (name === "toggleDetails" && drawerUseful && paneActions && drawerFits) toggleDrawer(); }, [drawerUseful, paneActions, drawerFits, toggleDrawer]));
	// Into the drawer: at a pane element (`Action.focus`), or its first control. Opens the drawer
	// first when it's closed; false when it can't show (the window is too narrow).
	const focusPane = useRef<(target: string | null, rowId?: string) => boolean>(() => false);
	focusPane.current = (target, rowId) => {
		if (!drawerUseful || !drawerFits) return false;
		if (rowId !== undefined && rowId !== selected) select(rowId);
		const go = () => {
			const aside = outer.current?.querySelector<HTMLElement>("[data-inspector]");
			const box = aside?.querySelector<HTMLElement>(target === null ? "[data-pane]" : `[data-pane-id="${CSS.escape(target)}"]`);
			const el = box ? focusTarget(box) : null;
			el?.focus();
		};
		if (!drawerOpen) setDrawerOpen(true);
		// After the drawer has drawn the row (a newly selected one, or the drawer just opened).
		setTimeout(go, drawerOpen && (rowId === undefined || rowId === selected) ? 0 : 60);
		return true;
	};
	// Into the open drawer's first control (a row's details, a group's summary).
	const focusDrawer = useRef<() => boolean>(() => false);
	focusDrawer.current = () => {
		if (!drawerUseful || !drawerFits || !drawerOpen) return false;
		const aside = outer.current?.querySelector<HTMLElement>("[data-inspector]");
		const first = aside && firstFocusable(aside);
		first?.focus();
		return !!first;
	};
	// An action going into a `lazyPane` drawer that's still on its way goes in once it's there.
	const pendingFocus = useRef<{ target: string; rowId: string; until: number } | null>(null);
	focusInPane.current = (a, rowId) => {
		const row = items.find((it) => it.kind === "row" && it.v.row.id === rowId);
		if (row?.kind !== "row" || !a.focus) return false;
		if (row.v.row.pane) return focusPane.current(a.focus, rowId);
		if (!row.v.row.lazyPane || !drawerUseful || !drawerFits) return false;
		if (rowId !== selected) select(rowId);
		if (!drawerOpen) setDrawerOpen(true);
		pendingFocus.current = { target: a.focus, rowId, until: Date.now() + 3000 };
		return true;
	};
	useEffect(() => {
		const p = pendingFocus.current;
		if (!p) return;
		if (Date.now() > p.until || selected !== p.rowId) return void (pendingFocus.current = null);
		const row = items.find((it) => it.kind === "row" && it.v.row.id === p.rowId);
		if (row?.kind === "row" && row.v.row.pane) {
			pendingFocus.current = null;
			focusPane.current(p.target, p.rowId);
		}
	}, [items, selected]);
	// Narrower than the drawer needs on a phone or touch screen, a tapped row's details open in a
	// sheet from the bottom instead; a tapped row without details opens or closes its children, and a tapped
	// group header collapses or expands. Double clicks then do nothing more.
	const [sheetOpen, setSheetOpen] = useState(false);
	const tapLive = useRef({ narrow: false, items, toggle });
	// Only on a phone-width window or a touch screen: a medium-width Mac window keeps clicks
	// selecting. The Mac popover is narrow too, but keeps its desktop behavior.
	const tapScreen = document.documentElement.dataset.surface !== "popover" && (window.innerWidth < 768 || touchPrimary);
	tapLive.current = { narrow: tapScreen && (drawerUseful ? !drawerFits : (outer.current?.clientWidth ?? Infinity) < 48 * 16), items, toggle };
	const activate = useCallback((id: string, kind: "tap" | "double") => {
		const { narrow, items, toggle } = tapLive.current;
		const it = items.find((x) => x.kind === "row" && x.v.row.id === id);
		// A tray's heading opens and closes its box, like a group header.
		if (it?.kind === "row" && it.v.tray?.level === 0) {
			if (kind === "tap") toggle(id);
			return true;
		}
		if (!narrow) return false;
		if (kind === "double") return true;
		if (it?.kind !== "row") return false;
		if (it.v.row.details?.length || it.v.row.stats?.length || hasPane(it.v.row)) setSheetOpen(true);
		else if (it.v.row.children?.length) toggle(id);
		return true;
	}, []);
	useLayoutEffect(() => {
		const el = outer.current;
		if (!el) return;
		const check = () => {
			const rem = parseFloat(getComputedStyle(document.documentElement).fontSize || "16");
			setDrawerFits(el.clientWidth >= 48 * rem);
			setOuterWidth(el.clientWidth - TABLE_MIN * rem);
		};
		const ro = new ResizeObserver(check);
		ro.observe(el);
		check();
		return () => ro.disconnect();
	}, [node.rows.length > 0]);

	// A handoff asking for details (an agent showing the person a row) opens the row's drawer, or
	// its sheet on a phone or touch screen where the drawer doesn't fit. Measured now: the size
	// check above may not have run yet on the table's first render.
	const detailsHandoff = useRef<number | null>(null);
	useLayoutEffect(() => {
		if (!handoff?.details || handoff.collection !== `table:${node.id}` || detailsHandoff.current === handoff.token) return;
		detailsHandoff.current = handoff.token;
		const find = (rows: Row[]): Row | undefined => {
			for (const r of rows) {
				const hit = r.id === handoff.item ? r : r.children && find(r.children);
				if (hit) return hit;
			}
		};
		const row = find(node.rows);
		if (!row || !(row.details?.length || row.stats?.length || hasPane(row))) return;
		const rem = parseFloat(getComputedStyle(document.documentElement).fontSize || "16");
		const fits = outer.current ? outer.current.clientWidth >= 48 * rem : drawerFits;
		if (fits) setDrawerOpen(true);
		else if (tapScreen) setSheetOpen(true);
	}, [handoff, node.id, node.rows, drawerFits, setDrawerOpen, tapScreen]);

	// The person is done with a row (`moveOn`, sent by the plugin for this view): where it's
	// selected, a table beside its drawer selects the row that took its place; a phone's sheet
	// closes and nothing stays selected, so no row is read unseen.
	const moveOnLive = useRef({ selected, items, sections, standFor, select });
	moveOnLive.current = { selected, items, sections, standFor, select };
	useEffect(() => {
		const plugin = surface.split("/")[0];
		const onMoveOn = (from: string, row: string) => {
			const { selected, items, sections, standFor, select } = moveOnLive.current;
			if (from !== plugin || !selected || (selected !== row && standFor(selected) !== row)) return;
			if (tapLive.current.narrow) {
				setSheetOpen(false);
				select(null);
				return;
			}
			select(followingRow(items.map((it) => (it.kind === "row" ? { id: it.id, depth: it.v.depth, section: rowSection(it.v.row, sections) } : null)), selected));
		};
		moveOnListeners.add(onMoveOn);
		return () => void moveOnListeners.delete(onMoveOn);
	}, [surface]);

	// The table takes the keyboard when it appears, unless something else already has it.
	useEffect(() => {
		if (focusIsIdle(wrap.current)) wrap.current?.focus({ preventScroll: true });
	}, [node.rows.length > 0]);

	// Swipe actions (`ui.row-swipe`), unless the table scrolls sideways: a sideways swipe scrolls it.
	const rowOf = useCallback((id: string) => {
		const it = tapLive.current.items.find((x) => x.kind === "row" && x.id === id);
		return it?.kind === "row" ? it.v.row : null;
	}, []);
	const swipes = !Number.isFinite(available) || layout.total <= available + 1;
	const swipe = useRowSwipe({
		wrap,
		enabled: swipes,
		actionsOf: (id) => {
			const row = rowOf(id);
			return row && actionsFor(row);
		},
		onRun: (a, id) => {
			const row = rowOf(id);
			if (row) trigger(a, row);
		},
	});

	const sendMore = (section: Section) => void (section.more && emit(section.more.id, { table: node.id, section: section.id }));
	if (!node.rows.length) return node.empty ? <EmptyState {...node.empty} /> : null;

	const sortBy = (c: Column) => {
		const desc = node.sort?.key === c.key ? !node.sort.desc : (c.sortDesc ?? false);
		emit("sort", { table: node.id, key: c.key, desc });
	};

	return (
		<SectionMore.Provider value={sendMore}>
		<TagOpen.Provider value={tagOpen}>
		<GroupAdd.Provider value={groupAdd}>
		<div ref={outer} data-table className="@container flex min-h-0 min-w-0 w-full flex-1">
			<div className="flex min-w-0 flex-1 flex-col">
				{checked.size > 0 && (
					<div className="flex shrink-0 items-center gap-2 border-b bg-muted/40 px-4 py-2 animate-in fade-in-0 slide-in-from-top-1 duration-200">
						<span className="text-sm tabular-nums">
							{checked.size} selected
							{hiddenChecked > 0 && <span className="text-muted-foreground" title="In collapsed groups; the bulk actions include them">{` · ${hiddenChecked} hidden`}</span>}
						</span>
						<Button variant="ghost" size="sm" onClick={() => setChecked([])}>
							Clear
						</Button>
						<div className="ml-auto flex items-center gap-2">
							<ActionButtons actions={bulk} onRun={(a) => run(a, { rows: [...checked] })} />
						</div>
					</div>
				)}
				{/* The keyboard's home on this pane: menus and dialogs hand focus back here. The scroll
				    padding keeps rows moved to from hiding under the sticky header. */}
				<div
					ref={wrap}
					tabIndex={0}
					role={tree ? "treegrid" : "grid"}
					aria-label={`${columns[0]?.title ?? "Rows"} table`}
					aria-activedescendant={current ? itemDomId(domPrefix, current.id) : undefined}
					aria-multiselectable={bulk.length > 0 || undefined}
					data-table-focus
                    data-navigation-collection={`table:${node.id}`}
                    onFocusCapture={() => {
                        if (!wrap.current?.closest("[data-keyboard-pane]")) return;
                        const id = current?.id;
                        if (id) select(id);
                    }}
					onScroll={(e) => uiState.set(surface, `${node.id}${stateKey}:scroll`, e.currentTarget.scrollTop)}
					onClickCapture={(e) => suppressRowClick.current && (e.stopPropagation(), e.preventDefault())}
					className="relative min-h-0 min-w-0 flex-1 scroll-pt-9 overflow-auto outline-none"
					style={doc ? { paddingInline: DOC_INSET } : undefined}
				>
					{swipe.panel}
					<table role="presentation" className="border-separate border-spacing-0 text-left" style={{ tableLayout: "fixed", width: Number.isFinite(available) ? Math.max(available, layout.total) : "100%" }}>
							<colgroup>
								{bulk.length > 0 && <col style={{ width: CHECK_WIDTH }} />}
								{columns.map((c) => <col key={c.key} style={{ width: layout.widths[c.key] }} />)}
								{/* Spare room (no growing column, or all at their maximum) sits after the last column. */}
								<col style={{ width: actionsWidth + (Number.isFinite(available) ? Math.max(0, available - layout.total) : 0) }} />
							</colgroup>
						<thead role="rowgroup" className="sticky top-0 z-10 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
							<tr ref={headRow} role="row">
								{bulk.length > 0 && (
									<th role="columnheader" aria-label="Checked" className="border-b pl-4">
										<Checkbox checked={allChecked ? true : checked.size ? "indeterminate" : false} onCheckedChange={() => setChecked(allChecked ? [] : [...rowIds])} aria-label="Select all" />
									</th>
								)}
								{columns.map((c, i) => {
									const sorted = node.sort?.key === c.key;
									const Arrow = sorted && node.sort!.desc ? ArrowDown : ArrowUp;
									return (
										<th
											key={c.key}
											role="columnheader"
											data-col={c.key}
												data-view-control
												aria-sort={sorted ? (node.sort!.desc ? "descending" : "ascending") : undefined}
												// Columns that can move but not sort take focus themselves, for ⌥←/⌥→.
												tabIndex={!c.sortable && isReorderable(c, allColumns.indexOf(c)) ? 0 : undefined}
												data-key-hint={!c.sortable && isReorderable(c, allColumns.indexOf(c)) ? "⌥← ⌥→ move this column" : undefined}
												{...(!c.sortable && isReorderable(c, allColumns.indexOf(c)) && { "aria-description": "⌥← ⌥→ move this column" })}
												onKeyDown={(e) => moveByKey(e, c)}
												onPointerDown={(e) => startMove(e, c)}
												onClickCapture={(e) => suppressClick.current && (e.stopPropagation(), e.preventDefault())}
												className={cn("relative h-9 overflow-hidden border-b px-3 text-xs font-medium whitespace-nowrap text-ellipsis text-muted-foreground transition-opacity duration-200 focus-visible:rounded-md focus-visible:outline-offset-[-2px]", i === 0 && !slotless && "pl-9", c.align === "right" && "text-right", moving?.key === c.key && "opacity-40")}
											>
											{c.sortable ? (
												<button
													data-col-focus
													onClick={() => sortBy(c)}
													title={`Sort by ${c.title.toLowerCase()}`}
													data-key-hint={`↵ sort by ${c.title.toLowerCase()}${isReorderable(c, allColumns.indexOf(c)) ? " · ⌥← ⌥→ move this column" : ""}`}
													{...(isReorderable(c, allColumns.indexOf(c)) && { "aria-description": "⌥← ⌥→ move this column" })}
													className={cn("group/sort -mx-1.5 inline-flex items-center gap-1 rounded px-1.5 py-1 transition-colors duration-200 hover:bg-accent hover:text-foreground", sorted && "text-foreground", c.align === "right" && "flex-row-reverse")}
												>
													{c.title}
													<Arrow className={cn("size-3 transition-[opacity,transform] duration-200", sorted ? "opacity-100" : "opacity-0 group-hover/sort:opacity-40")} />
												</button>
											) : (
													c.title
												)}
												{boundary(c) && (
													<ResizeHandle
														label={`Resize ${c.title}`}
														value={layout.widths[c.key] ?? 0}
														min={c.minWidth ?? 40}
														max={c.maxWidth ?? Math.max(available, (layout.widths[c.key] ?? 0) + 800)}
														onResize={(w) => resizeTo(c, w)}
														onReset={() => resetWidth(c)}
														title="Drag to resize · double-click to reset"
														onPointerDown={(e) => startResize(e, c)}
														onDoubleClick={(e) => (e.stopPropagation(), resetWidth(c))}
														className="group/resize absolute top-0 right-0 z-10 flex h-full w-2 cursor-col-resize justify-center rounded-sm focus-visible:bg-ring/15"
													>
														<span className="my-2 w-px bg-border transition-colors duration-200 group-hover/resize:bg-ring/70 group-focus-visible/resize:w-0.5 group-focus-visible/resize:bg-ring" />
													</ResizeHandle>
												)}
											</th>
									);
								})}
								<th role="columnheader" aria-label="Actions" className="border-b" />
							</tr>
						</thead>
						<tbody ref={body} role="rowgroup">
							{shown.map((it) =>
								it.kind === "header" ? (
									<GroupHeader key={it.id} domPrefix={domPrefix} item={it} doc={doc} columns={columns} narrow={narrowTable} bulk={bulk.length > 0} selected={!it.leaving && it.id === selected} leaving={it.leaving} received={received.has(it.id) || (!!it.section && !!focusing?.left.includes(it.section.id))} focusing={it.section && !it.leaving ? focusing : null} onSelect={() => (select(it.id), tapLive.current.narrow && toggleGroup(it.key))} onToggle={() => !tapLive.current.narrow && toggleGroup(it.key)} />
								) : (
									<TableRow
										key={it.v.row.id}
										domPrefix={domPrefix}
										v={it.v}
										leaving={it.leaving}
										doc={doc}
										muted={it.muted}
										sig={JSON.stringify(it.v.row) + it.v.depth + it.v.offset + (it.v.tray ? `t${it.v.tray.level}${it.v.tray.last}` : "") + (slotless ? "/" : "")}
										slotless={slotless}
											columns={columns}
											folded={folded}
											roomy={roomy}
											actions={actionsFor(it.v.row)}
										selected={!it.leaving && it.v.row.id === selected}
										echo={echoOf !== null && it.v.row.id !== selected && (it.v.row.context ?? it.v.row.id) === echoOf}
										expanded={expanded.has(it.v.row.id)}
										menuOpen={menuFor === it.v.row.id}
										choosing={choosing?.row === it.v.row.id ? choosing.action : null}
										onChoose={setChoosing}
										onSelect={select}
										onActivate={activate}
										onToggle={toggle}
										onMenu={setMenuFor}
										checked={checked.has(it.v.row.id)}
										onCheck={bulk.length ? check : undefined}
										onDragStart={node.reorder ? startRowDrag : undefined}
										dragDeep={!!node.reorderOnto}
										dragging={rowDrag?.rowId === it.v.row.id}
										onSwipe={swipes && !it.leaving ? swipe.press : undefined}
										run={runRow}
										ready={ready}
									/>
								),
							)}
						</tbody>
					</table>
				</div>
			</div>
			{contentColumns.length > 0 && (
				// Natural widths of `width: "content"` columns: their cells drawn unconstrained, off screen.
				<div ref={measureBox} aria-hidden className="pointer-events-none invisible fixed top-0 left-0 -z-10 h-0 overflow-hidden">
					{contentColumns.map((c) => {
						const first = ordered[0] === c;
						return (
							<div key={c.key} data-measure={c.key} className="w-max">
								<div className={cn("px-3 text-xs font-medium whitespace-nowrap", first && !slotless && "pl-9")}>
									{c.title}
									{c.sortable && <span className="inline-block w-4" />}
								</div>
								{measureRows(items).map((v) => (
									<div key={v.row.id} className="w-max px-3 text-sm whitespace-nowrap" style={first ? { paddingLeft: 12 + (slotless ? 0 : ROW_SLOT) + v.offset } : undefined}>
										<CellView cell={owned(v.row.cells, c.key)} col={c} measure />
									</div>
								))}
							</div>
						);
					})}
				</div>
			)}
			{moving &&
				createPortal(
					<>
						{moving.drop && wrap.current && (
							<div className="pointer-events-none fixed z-50 w-0.5 rounded-full bg-ring" style={{ left: moving.drop.edge - 1, top: wrap.current.getBoundingClientRect().top, height: wrap.current.clientHeight }} />
						)}
						<div className="pointer-events-none fixed z-50 rounded-md border bg-popover px-3 py-1.5 text-xs font-medium text-popover-foreground shadow-md" style={{ left: moving.x + 8, top: moving.y + 8 }}>
							{moving.title}
						</div>
					</>,
					document.body,
				)}
			{rowDrag &&
				createPortal(
					<>
						{rowDrag.mark && <div className={cn("pointer-events-none fixed z-50 rounded-sm", rowDrag.target?.whole ? "bg-ring/10 ring-2 ring-ring ring-inset" : "bg-ring")} style={rowDrag.mark} />}
						<div className="pointer-events-none fixed z-50 flex max-w-80 items-center gap-2 rounded-md border bg-popover px-3 py-1.5 text-xs font-medium text-popover-foreground shadow-md" style={{ left: rowDrag.x + 12, top: rowDrag.y + 12 }}>
							<span className="truncate">{rowDrag.title}</span>
							{rowDrag.label && (
								<span className={cn("flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5", rowDrag.target === null ? "bg-destructive/15 text-destructive" : "bg-primary text-primary-foreground")}>
									{rowDrag.target && (() => { const icon = flatSections(sections).find((sec) => sec.id === rowDrag.target!.section)?.dropIcon; return icon ? <Icon name={icon} className="size-3" /> : null; })()}
									{rowDrag.label}
								</span>
							)}
						</div>
					</>,
					document.body,
				)}
			{drawerUseful && !drawerFits && tapLive.current.narrow && (
				<DetailSheet
					open={sheetOpen && current?.kind === "row" && !!(current.v.row.details || current.v.row.stats?.length || hasPane(current.v.row))}
					onOpenChange={setSheetOpen}
					pane={current?.kind === "row" && hasPane(current.v.row)}
				>
					{current?.kind === "row" && (
						<InspectorBody item={current} selected actions={actionsFor(current.v.row)} enter={node.enter} sheet run={runRow} emit={emitAction} onToggleGroup={toggleGroup} />
					)}
				</DetailSheet>
			)}
			{drawerUseful && (
				<Inspector
					open={drawerOpen}
					room={outerWidth}
					sticky={!!cardActions}
					selected={!!current}
					item={current?.kind === "row" && (current.v.row.details || current.v.row.stats?.length || hasPane(current.v.row)) ? current : current?.kind === "header" ? current : null}
					actions={current?.kind === "row" ? actionsFor(current.v.row) : []}
					enter={node.enter}
					run={runRow}
					emit={emitAction}
					onLeave={() => wrap.current?.focus({ preventScroll: true })}
					onToggleGroup={toggleGroup}
				/>
			)}
			{drawerUseful && paneActions && drawerFits && createPortal(
				<ShortcutTooltip label={drawerOpen ? "Hide details" : "Show details"} keys="⌥⌘B" align="end">
					<Button data-drawer-toggle variant="ghost" size="icon-sm" aria-pressed={drawerOpen} aria-label={drawerOpen ? "Hide details" : "Show details"} aria-keyshortcuts="Alt+Meta+B" onClick={toggleDrawer} className="text-muted-foreground">
						{drawerOpen ? <PanelRightClose /> : <PanelRightOpen />}
					</Button>
				</ShortcutTooltip>,
				paneActions,
			)}
			{dialog}
		</div>
		</GroupAdd.Provider>
		</TagOpen.Provider>
		</SectionMore.Provider>
	);
}

/** A group header: a section (level 0: where jobs run), a declared sub-section (drawn like a
 *  section, indented under it) or a group inside them (a folder). It can be selected (and moved
 *  through with the keyboard) and collapsed. */
function GroupHeader({ domPrefix, item, doc, columns, narrow, bulk, selected, leaving, received, focusing, onSelect, onToggle }: { domPrefix: string; item: Extract<Item, { kind: "header" }>; doc?: boolean; columns: Column[]; /** A phone-width table: the summary shares the label's line or wraps under it, not in its column. */ narrow?: boolean; bulk: boolean; selected: boolean; leaving?: boolean; received?: boolean; /** a declared section the person can focus on (`ui.section-focus`) */ focusing?: FocusUI | null; onSelect: () => void; onToggle: () => void }) {
	const { group: g, level, count, muted, collapsed } = item;
	// Section focus: a button on the header, and a menu from a right click or a long press.
	const sectionId = item.section?.id ?? "";
	const focused = !!focusing?.focus.length;
	const gathered = !!focusing?.tray.includes(sectionId);
	const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
	const held = useRef(false);
	// `groupAdd` (`ui.group-add`): a button that adds a row to this group, and its menu item.
	const groupAdd = useContext(GroupAdd);
	const adding = item.add && !leaving ? groupAdd : null;
	const menuable = !!focusing || !!adding;
	const hoverButtons = (!!focusing && !focused && !touchPrimary) || !!adding;
	const top = level === 0 || !!item.section;
	const { index, labelSpan: colSpan } = groupSummaryLayout(columns, narrow ? undefined : g.summary?.column, bulk);
	// In a document, headers sit on the page like headings: no tint, no line under them.
	const background = cn(selected ? "bg-selected text-selected-foreground" : doc ? "group-hover/row:bg-accent" : top ? "bg-muted/60 group-hover/row:bg-accent" : "bg-background group-hover/row:bg-accent", !doc && "border-b");
	const summary = g.summary && <Tooltip><TooltipTrigger asChild><span tabIndex={-1} aria-label={`${g.summary.label}: ${g.summary.value}`} className="inline-block shrink-0 rounded font-mono text-xs text-muted-foreground tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring">{g.summary.value}</span></TooltipTrigger><TooltipContent className="max-w-xs"><div className="font-medium">{g.summary.label}</div>{g.summary.description && <p className="mt-1 leading-relaxed">{g.summary.description}</p>}</TooltipContent></Tooltip>;
	return (
		<tr id={itemDomId(domPrefix, item.id)} role="row" aria-selected={selected} aria-level={level + 1} aria-expanded={!collapsed} data-row-id={item.id} data-group-level={level} data-selected={selected} {...(leaving ? leavingProps : {})}
			onClick={(e) => {
				// A long press already opened the menu: not also a tap.
				if (held.current) return void (held.current = false);
				onSelect();
				refocusTable(e.currentTarget);
			}}
			onDoubleClick={onToggle}
			onPointerDown={(e) => {
				if (!menuable || e.pointerType !== "touch") return;
				held.current = false;
				const at = { x: e.clientX, y: e.clientY };
				watchHold(e, { onHold: () => ((held.current = true), setMenu(at)) });
			}}
			onContextMenu={(e) => {
				if (!menuable) return;
				e.preventDefault();
				if ((e.nativeEvent as PointerEvent).pointerType !== "touch") setMenu({ x: e.clientX, y: e.clientY });
			}}
			className={cn("group/row cursor-default", doc && DOC_ROW, leaving && LEAVING)}>
			<td
				role="gridcell"
				colSpan={colSpan}
				className={cn(
					"transition-colors duration-200",
                    background,
					top ? "py-2" : "py-1",
					received && "tb-received",
				)}
				style={{ paddingLeft: 12 + item.offset, paddingRight: index === 0 ? 12 : 24 }}
			>
				{/* w-0 + min-w-full: the header never makes the table wider than the window; long
				    labels truncate instead. */}
				{/* Phone-width (`narrow`): the label's part and the summary share the line when they fit;
				    otherwise the summary wraps under it, at the right, and the label keeps the width. */}
				<div className={cn("flex w-0 min-w-full items-center gap-2", narrow && "flex-wrap gap-y-0.5", top ? "text-[15px]" : "text-xs", muted && !selected && "opacity-70")}>
					<div className={narrow ? "flex min-w-0 flex-[1_1_auto] items-center gap-2" : "contents"}>
					<button
						tabIndex={-1}
						aria-label={collapsed ? "Expand group" : "Collapse group"}
						onClick={(e) => (e.stopPropagation(), onToggle())}
						className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
					>
						<ChevronRight className={cn("size-3.5 transition-transform duration-200", !collapsed && "rotate-90")} />
					</button>
					{g.icon && <Icon name={g.icon} className={cn("shrink-0 text-muted-foreground", isFileIcon(g.icon) ? (top ? "size-7" : "size-5") : top ? "size-5" : "size-4")} />}
					{g.pill ? (
						// `Section.pill`: the label as the pill rows show for the same value, at the header's size.
						<span style={shadeStyle(g.pill.color, g.pill.shade)} className={cn("min-w-0 truncate rounded-md font-semibold", top ? "px-2 py-0.5 text-[13px] leading-5" : "px-1.5 py-0.5 text-[11px] leading-4", !shadeStyle(g.pill.color, g.pill.shade) && pillClass(g.pill.color))}>
							<Strong text={g.label} strong={g.strong} />
						</span>
					) : top ? (
						<span className={cn("truncate font-semibold", selected ? "text-selected-foreground" : "text-group")}>
							<Strong text={g.label} strong={g.strong} />
						</span>
					) : (
						// A group inside a section (a folder): a blue pill, beside its violet branch pill.
						<span className={cn("min-w-0 truncate rounded-md px-1.5 py-0.5 font-mono text-[11px] font-medium", pillClass("blue"))}>
							<Strong text={g.label} strong={g.strong} />
						</span>
					)}
					{g.sub && (
						// The branch: a violet pill, so it stands out from the path next to it.
						<span className={cn("tb-pill-violet flex min-w-0 shrink-[2] items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-medium", selected ? "bg-selected-foreground/15 text-selected-foreground" : "bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300")}>
							<Icon name="git-branch" className="size-3 shrink-0" />
							<span className="truncate">
								<Hl text={g.sub} />
							</span>
						</span>
					)}
					{g.tag && (
						<Badge variant="outline" className="shrink-0 text-[10px] font-normal text-muted-foreground">
							{g.tag}
						</Badge>
					)}
					<span aria-label={`${count} ${count === 1 ? "item" : "items"}`} className={cn("shrink-0 rounded-md px-1.5 py-0.5 text-[11px] leading-none font-medium tabular-nums", selected ? "bg-selected-foreground/15 text-selected-foreground" : "bg-muted text-muted-foreground")}>{count}</span>
					{count === 0 && item.section?.empty && <span className="truncate text-xs font-normal text-muted-foreground">{item.section.empty}</span>}
					{menuable && (
						<DropdownMenu open={!!menu} onOpenChange={(o) => !o && setMenu(null)}>
							<DropdownMenuTrigger asChild>
								<span aria-hidden className="pointer-events-none fixed size-0" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
							</DropdownMenuTrigger>
							<DropdownMenuContent align="start" onClick={(e) => e.stopPropagation()}>
								{adding && (
									<DropdownMenuItem disabled={!!adding.action.disabled} onSelect={() => adding.send(item.key)}>
										<Icon name={adding.action.icon ?? "plus"} />
										{adding.action.label}
										{adding.action.key && !touchPrimary && <DropdownMenuShortcut>{formatKey(adding.action.key)}</DropdownMenuShortcut>}
									</DropdownMenuItem>
								)}
								{adding && focusing && <DropdownMenuSeparator />}
								{focusing && !focused && (
									<DropdownMenuItem onSelect={() => focusing.enter([sectionId])}>
										Focus on {g.label}
										{!touchPrimary && <DropdownMenuShortcut>F</DropdownMenuShortcut>}
									</DropdownMenuItem>
								)}
								{focusing && !focused && (
									<DropdownMenuItem onSelect={() => (touchPrimary && !gathered ? (focusing.gather(sectionId), focusing.pick()) : focusing.gather(sectionId))}>
										{gathered ? "Take out of focus" : touchPrimary ? "Add to focus…" : "Add to focus"}
										{!touchPrimary && <DropdownMenuShortcut>⇧F</DropdownMenuShortcut>}
									</DropdownMenuItem>
								)}
								{focusing && focused && focusing.focus.includes(sectionId) && (
									<DropdownMenuItem onSelect={() => (focusing.focus.length > 1 ? focusing.enter(focusing.focus.filter((id) => id !== sectionId)) : focusing.leave())}>Remove from focus</DropdownMenuItem>
								)}
								{focusing && focused && <DropdownMenuItem onSelect={focusing.pick}>Change the focus…</DropdownMenuItem>}
								<DropdownMenuSeparator />
								<DropdownMenuItem onSelect={onToggle}>{collapsed ? "Expand" : "Collapse"}</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
					)}
					{item.section?.more && <MoreButton section={item.section} />}
					{/* Buttons shown on hover (and on the selected header): at the header's right end. */}
					{hoverButtons && (
						<span className="ml-auto flex shrink-0 items-center gap-1">
							{focusing && !focused && !touchPrimary && (
								<Tooltip>
									<TooltipTrigger asChild>
										<button
											tabIndex={-1}
											aria-label={`Focus on ${g.label}`}
											aria-keyshortcuts="F"
											aria-pressed={gathered || undefined}
											onClick={(e) => (e.stopPropagation(), e.metaKey || e.shiftKey || focusing.tray.length ? focusing.gather(sectionId) : focusing.enter([sectionId]))}
											onDoubleClick={(e) => e.stopPropagation()}
											className={cn(
												"flex size-5 shrink-0 items-center justify-center rounded transition-opacity duration-200 focus-visible:opacity-100",
												gathered ? "bg-group/15 text-group opacity-100" : selected ? "text-selected-foreground/80 opacity-100 hover:bg-selected-foreground/15" : "text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:bg-accent hover:text-foreground",
											)}
										>
											<FocusMark className="size-3.5" />
										</button>
									</TooltipTrigger>
									<TooltipContent>
										{gathered ? "Take out" : focusing.tray.length ? "Add to focus" : `Focus on ${g.label}`} <Kbd className="ml-1">{focusing.tray.length ? "⇧F" : "F"}</Kbd>
										{!focusing.tray.length && <span className="ml-2 text-muted-foreground">⌘-click to combine</span>}
									</TooltipContent>
								</Tooltip>
							)}
							{adding && <GroupAddButton add={adding} groupKey={item.key} label={g.label} selected={selected} />}
						</span>
					)}
					</div>
                    {(narrow || g.summary?.column === undefined || index === 0) && <span className={cn((!hoverButtons || narrow) && "ml-auto")}>{summary}</span>}
				</div>
			</td>
			{index >= 0 && columns.slice(Math.max(1, index)).map((c, offset) => <td key={c.key} role="gridcell" className={cn("px-3 whitespace-nowrap transition-colors duration-200", background, c.align === "right" && "text-right", muted && !selected && "text-muted-foreground")} >{index > 0 && offset === 0 && summary}</td>)}
			{index >= 0 && <td role="gridcell" className={cn("transition-colors duration-200", background)} />}
		</tr>
	);
}

type InspectorItem = Extract<Item, { kind: "row" }> | Extract<Item, { kind: "header" }>;

/**
 * The details drawer on the right. Open or closed is the person's choice for the plugin (the
 * toggle in the pane header), not the selection's: it stays as they left it while they move
 * through rows. Drag its left edge to resize (remembered). A row shows its title, figures,
 * sectioned details and grouped actions; a group header shows what it holds and collapse /
 * expand; with nothing to show it says so.
 */
/** How much of a table's width (rem) the details drawer leaves it, however wide the drawer was made. */
const TABLE_MIN = 26;
const DRAWER_MIN = 280;
const DRAWER_MAX = 720;

/** The details drawer. `room`: the most it may take beside its table (0 before it is measured).
 *  `sticky`: the table is in a card on a scrolling page, so the drawer's content stays in view
 *  while the page scrolls past a long table. */
function Inspector({ open, room, sticky, item, selected, actions, enter, run, emit, onLeave, onToggleGroup }: { open: boolean; room: number; sticky?: boolean; item: InspectorItem | null; selected: boolean; actions: Action[]; enter?: string; run: Run; emit: Emit; onLeave: () => void; onToggleGroup: (key: string) => void }) {
	const [saved, setWidth] = usePersisted("toolbelt.inspectorWidth", 340);
	// The width the person chose, kept while the table is too narrow for it; drawn narrower.
	const max = room > 0 ? Math.max(DRAWER_MIN, Math.min(DRAWER_MAX, room)) : DRAWER_MAX;
	const width = Math.min(saved, max);
	const [dragging, setDragging] = useState(false);
	const onPointerDown = (e: React.PointerEvent) => {
		e.preventDefault();
		const el = e.currentTarget as HTMLElement;
		el.setPointerCapture(e.pointerId);
		const startX = e.clientX;
		const startW = width;
		document.body.style.cursor = "col-resize";
		setDragging(true);
		const move = (ev: PointerEvent) => setWidth(Math.round(Math.max(DRAWER_MIN, Math.min(max, startW + startX - ev.clientX))));
		const up = () => {
			document.body.style.cursor = "";
			setDragging(false);
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerup", up);
		};
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerup", up);
	};
	return (
		<aside
			data-inspector
			data-focus-region="drawer"
			aria-label="Details"
			// Closed, it's 0 px wide: nothing inside may take focus or be read.
			inert={!open}
			aria-hidden={!open}
			onKeyDown={(e) => {
				// Esc in the drawer goes back to the table, unless a control used it (an editor
				// putting its text back) or it came from a menu or picker outside the drawer.
				if (e.key !== "Escape" || e.defaultPrevented || !e.currentTarget.contains(e.target as globalThis.Node)) return;
				e.preventDefault();
				onLeave();
			}}
			className={cn("relative hidden shrink-0 overflow-clip bg-muted/20 @3xl:flex", open && "border-l", !dragging && "transition-[width] duration-200 ease-out")}
			style={{ width: open ? width : 0 }}
		>
			{open && <ResizeHandle label="Resize details" value={width} min={DRAWER_MIN} max={max} grows="ArrowLeft" onResize={setWidth} onReset={() => setWidth(340)} onPointerDown={onPointerDown} onDoubleClick={() => setWidth(340)} className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-col-resize after:absolute after:inset-y-0 after:left-0 after:w-px after:transition-colors after:duration-200 hover:after:bg-ring/60" />}
			<div className={cn("flex shrink-0 flex-col transition-opacity duration-200", sticky ? "sticky top-0 max-h-[calc(100svh-4rem)] self-start" : "h-full", open ? "opacity-100" : "opacity-0")} style={{ width }}>
				<InspectorBody item={item} selected={selected} actions={actions} enter={enter} run={run} emit={emit} onToggleGroup={onToggleGroup} />
			</div>
		</aside>
	);
}

/** What the details drawer (or, on a narrow screen, the details sheet) shows for an item. */
function InspectorBody({ item, selected, actions, enter, sheet, run, emit, onToggleGroup }: { item: InspectorItem | null; selected: boolean; actions: Action[]; enter?: string; sheet?: boolean; run: Run; emit: Emit; onToggleGroup: (key: string) => void }) {
	if (!item)
		return (
			<div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-sm text-muted-foreground">
				<PanelRight className="size-5 opacity-60" />
				{selected ? "No details for this row." : "Select a row to see its details."}
			</div>
		);
	if (item.kind === "header") return <GroupSummary item={item} onToggle={() => onToggleGroup(item.key)} />;
	if (hasPane(item.v.row)) return <RowPane key={item.v.row.id} row={item.v.row} pane={item.v.row.pane} actions={actions} enter={enter} sheet={sheet} run={run} emit={emit} />;
	return <RowDetails row={item.v.row} actions={actions} enter={enter} sheet={sheet} run={run} />;
}

const ignore: Emit = () => {};

/**
 * What a row's details drawer, or a dialog, showed when an agent asked to change it, for the
 * approval's View details (docs/agent-interface.md, Approvals): drawn by the drawer's and the
 * dialog's own components in read-only mode, with every action taken out and no events sent.
 * `surface` keys presentation state (collapsed cards) apart from the screens'.
 */
export function ReadOnlyDetails({ details, surface }: { details: ApprovalDetails; surface: string }) {
	// What the agent read had its typed values written out; any left are formatted as screens are.
	const prefs = usePreferences();
	const content = useMemo(() => formatTree(withoutActions(details), prefs), [details, prefs]);
	const body = (nodes: Node[]) => nodes.map((n, i) => <Render key={(n as { id?: string }).id ?? `${n.type}${i}`} node={n} emit={ignore} />);
	return (
		<ReadOnly.Provider value>
			<Marks.Provider value={details.marks ?? null}>
				<SurfaceContext.Provider value={surface}>
					<LocalSelectionProvider>
						{content.kind === "dialog" ? (
							<InDialog.Provider value>
								<div data-read-only-details className="min-h-0 flex-1 space-y-4 overflow-auto px-4 py-4">{body(content.dialog.children)}</div>
							</InDialog.Provider>
						) : content.row.pane ? (
							<PaneRow.Provider value={content.row.id}>
								<div data-read-only-details data-drawer-body className="min-h-0 flex-1 space-y-5 overflow-auto px-4 pt-3 pb-8">{body(content.row.pane)}</div>
							</PaneRow.Provider>
						) : (
							<div data-read-only-details className="flex min-h-0 flex-1 flex-col">
								<RowDetails row={content.row} actions={[]} run={() => {}} />
							</div>
						)}
					</LocalSelectionProvider>
				</SurfaceContext.Provider>
			</Marks.Provider>
		</ReadOnly.Provider>
	);
}

/**
 * A narrow screen's details: a sheet from the bottom with a grab handle, which a downward swipe
 * (on the handle or header, or on content scrolled to its top), a tap outside or Esc closes. Editable panes get a fixed tall sheet, so it doesn't jump as they
 * change; details fit their content. The pane height is `!important`: SheetContent's
 * `data-[side=bottom]:h-auto` outranks a plain class, and the sheet would grow past the screen.
 */
function DetailSheet({ open, onOpenChange, pane, children }: { open: boolean; onOpenChange: (open: boolean) => void; pane: boolean; children: ReactNode }) {
	const swipe = useSheetDrag({ side: "bottom", onDismiss: () => onOpenChange(false) });
	// Keep the last content while the sheet slides away.
	const last = useRef(children);
	if (open) last.current = children;
	return (
		<Sheet open={open} onOpenChange={onOpenChange}>
<SheetContent ref={swipe} side="bottom" showCloseButton={false} aria-describedby={undefined} onOpenAutoFocus={(e) => (e.preventDefault(), (e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true }))} className={cn("gap-0 overflow-hidden rounded-t-2xl bg-background p-0 pb-[env(safe-area-inset-bottom)] duration-200 ease-out data-open:slide-in-from-bottom-full! data-closed:slide-out-to-bottom-full!", pane ? "h-[88svh]!" : "max-h-[85svh]")}>
				<SheetTitle className="sr-only">Details</SheetTitle>
				<div aria-hidden data-sheet-handle className="flex h-5 shrink-0 items-center justify-center"><div className="h-1.5 w-10 rounded-full bg-muted-foreground/30" /></div>
				<div data-detail-sheet className="flex min-h-0 flex-1 flex-col">{open ? children : last.current}</div>
			</SheetContent>
		</Sheet>
	);
}

function DrawerHeader({ icon, dot, title, sub, children }: { icon?: string; dot?: DotNode; title: string; sub?: string; children?: ReactNode }) {
	return (
		<div className="flex items-start gap-3 border-b px-4 py-3.5">
			{icon ? (
				<div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background">
					<Icon name={icon} className="size-4.5" />
				</div>
			) : (
				dot && <Dot dot={dot} className="mt-2" />
			)}
			<div className="min-w-0 flex-1">
				<div className="line-clamp-2 font-medium break-words select-text">
					<Hl text={title} />
				</div>
				{sub && <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{sub}</div>}
				{children}
			</div>
		</div>
	);
}

function GroupSummary({ item, onToggle }: { item: Extract<Item, { kind: "header" }>; onToggle: () => void }) {
	const g = item.group;
	return (
		<>
			<DrawerHeader icon={g.icon ?? "folder"} title={g.label} sub={item.level === 0 ? "Section" : item.section ? "Sub-section" : "Group"}>
				{(g.sub || g.tag) && (
					<div className="mt-2 flex flex-wrap items-center gap-1.5">
						{g.sub && (
							<Badge variant="outline" className="gap-1 font-mono font-normal">
								<Icon name="git-branch" className="size-3" />
								{g.sub}
							</Badge>
						)}
						{g.tag && <Badge variant="secondary" className="font-normal">{g.tag}</Badge>}
					</div>
				)}
			</DrawerHeader>
			<div className="min-h-0 flex-1 overflow-auto p-4">
				<div className="grid grid-cols-2 gap-2">
					<StatTile label="Items" value={String(item.count)} />
					<StatTile label="State" value={item.collapsed ? "Collapsed" : "Expanded"} />
                    {g.summary && <StatTile label={g.summary.label} value={g.summary.value} />}
				</div>
                {g.summary?.description && <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{g.summary.description}</p>}
			</div>
			<div className="flex flex-wrap gap-2 border-t p-3">
				{item.add && <GroupAddButton groupKey={item.key} label={g.label} summary />}
				{item.section?.more && <MoreButton section={item.section} summary />}
				<Button size="sm" variant="outline" aria-keyshortcuts="Enter" onClick={onToggle}>
					<ChevronRight className={cn("transition-transform duration-200", !item.collapsed && "rotate-90")} />
					{item.collapsed ? "Expand" : "Collapse"}
					<KeyHint keys="↵" />
				</Button>
			</div>
		</>
	);
}

/**
 * A drawer row's stats grid (`Row.stats`) by count: two a row below 28rem of drawer, three from
 * there; a last tile alone on its row takes the row's width.
 */
function rowStatsGrid(n: number): string {
	if (n === 1) return "grid gap-2";
	if (n === 2) return "grid grid-cols-2 gap-2";
	return cn("grid grid-cols-2 gap-2 @md/rowstats:grid-cols-3", lastSpansTwo(n), n % 3 === 1 ? "@md/rowstats:[&>*:last-child]:col-span-3" : lastSpansTwo(n) && "@md/rowstats:[&>*:last-child]:col-span-1");
}

function StatTile({ label, value, spark, tone }: { label: string; value: string; spark?: number[]; tone?: Tone }) {
	return (
		<div className="min-w-0 rounded-lg border bg-background px-3 py-2">
			<div className="truncate text-[11px] text-muted-foreground">{label}</div>
			<div className={cn("truncate text-sm font-semibold tabular-nums", textClass(tone ?? "default"))}>{value}</div>
			{spark && spark.length > 1 ? <Spark values={spark} tone={tone} fill /> : spark && <div className="h-4" />}
		</div>
	);
}

function RowDetails({ row, actions, enter, sheet, run }: { row: Row; actions: Action[]; enter?: string; sheet?: boolean; run: Run }) {
	const first = row.cells[Object.keys(row.cells)[0]];
	const title = first && typeof first === "object" ? first.text : String(first ?? row.id);
	const sub = first && typeof first === "object" ? first.sub : undefined;
	const icon = first && typeof first === "object" ? first.icon : undefined;
	const dot = first && typeof first === "object" ? first.dot : undefined;
	const chips = Object.values(row.cells).flatMap((c) => (c && typeof c === "object" && c.chips ? c.chips : []));
	const tags = first && typeof first === "object" ? (first.tags ?? []) : [];
	const runAction = (a: Action, target?: string) => run(a, { row: row.id, ...(target ? { target } : {}) });
	const dock = actions.length > 0;
	return (
		<>
			<DrawerHeader icon={icon} dot={dot} title={title.replace(/^⤷ /, "")} sub={sub}>
				{(chips.length > 0 || tags.length > 0) && (
					<div className="mt-2 flex flex-wrap items-center gap-1">
						{tags.map((t) => (
							<TagPill key={t.text} tag={t} />
						))}
						{chips.map((c) => (
							<Badge key={c} variant="outline" className="font-mono text-[0.7rem] font-normal">
								{c}
							</Badge>
						))}
					</div>
				)}
			</DrawerHeader>
			<div className="relative flex min-h-0 flex-1 flex-col">
			<div data-drawer-body className={cn("min-h-0 flex-1 space-y-4 overflow-auto px-4 pt-4", !dock ? "pb-4" : sheet ? "pb-4" : DOCK_ROOM)}>
				{row.stats && row.stats.length > 0 && (
					// Measured on the drawer's own width: two a row in a narrow drawer or a phone's sheet, three from 28rem.
					<div className="@container/rowstats">
						<div className={rowStatsGrid(row.stats.length)}>
							{row.stats.map((s) => (
								<StatTile key={s.label} {...s} />
							))}
						</div>
					</div>
				)}
				{detailSections(row.details ?? []).map((s, i) => (
					<section key={s.title ?? i} data-drawer-section className="space-y-2">
						{s.title && <h3 className={cn("px-1", DRAWER_SECTION_TITLE)}>{s.title}</h3>}
						<dl className="divide-y overflow-hidden rounded-lg border bg-background">
							{s.items.map((d) => (
								<DetailRow key={d.label + (d.actionRow ?? "") + (d.target ?? "")} d={d} run={(a) => run(a, { row: d.actionRow ?? row.id, ...(d.target !== undefined ? { target: d.target } : {}) })} />
							))}
						</dl>
					</section>
				))}
			</div>
			{dock && <ActionDock actions={actions} row={row} enter={enter} sheet={sheet} run={runAction} />}
			</div>
		</>
	);
}

/** A drawer menu closed: focus stays where its action put it (a composer), or goes to the table. */
const paneMenuClosed = (e: Event) => {
	e.preventDefault();
	if (document.activeElement?.closest("[data-pane]")) return;
	(document.querySelector(TABLE) as HTMLElement | null)?.focus({ preventScroll: true });
};

/** A group header's key (`\0` before each level's key) as the group keys from the top. */
const groupKeys = (key: string) => key.split("\u0000").slice(1);

/** Opens what a row's pill names (`Table.tagOpen`, `ui.cell-tag-open`): set by each table that has it. */
const TagOpen = createContext<((row: string, value: string) => void) | null>(null);

/** The table's `groupAdd` (`ui.group-add`) and how to send it for a header's key: set by each table. */
type GroupAddUI = { action: Action; send: (key: string) => void };
const GroupAdd = createContext<GroupAddUI | null>(null);

/**
 * Adds a row to a group (`ui.group-add`): on its header an icon button shown on hover and
 * selection (always on touch screens), in its summary in the drawer a labeled one.
 */
function GroupAddButton({ add, groupKey, label, selected, summary }: { add?: GroupAddUI | null; groupKey: string; label: string; selected?: boolean; summary?: boolean }) {
	const fromContext = useContext(GroupAdd);
	const a = add ?? fromContext;
	if (!a) return null;
	const { action } = a;
	const icon = action.icon ?? "plus";
	if (summary)
		return (
			<Button size="sm" variant="outline" disabled={!!action.disabled} onClick={() => a.send(groupKey)}>
				<Icon name={icon} />
				{action.label}
				{action.key && <KeyHint keys={formatKey(action.key)} />}
			</Button>
		);
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<button
					type="button"
					tabIndex={-1}
					aria-label={`${action.label}: ${label}`}
					aria-keyshortcuts={action.key}
					disabled={!!action.disabled}
					onClick={(e) => (e.stopPropagation(), a.send(groupKey))}
					onDoubleClick={(e) => e.stopPropagation()}
					className={cn(
						"flex size-5 shrink-0 items-center justify-center rounded transition-opacity duration-200 focus-visible:opacity-100 disabled:pointer-events-none disabled:opacity-40",
						selected ? "text-selected-foreground/80 opacity-100 hover:bg-selected-foreground/15" : cn("text-muted-foreground hover:bg-accent hover:text-foreground", touchPrimary ? "opacity-100" : "opacity-0 group-hover/row:opacity-100"),
					)}
				>
					<Icon name={icon} className="size-3.5" />
				</button>
			</TooltipTrigger>
			<TooltipContent>
				{action.label} <span className="text-muted-foreground">· {label}</span>
				{action.key && <Kbd className="ml-1">{formatKey(action.key)}</Kbd>}
			</TooltipContent>
		</Tooltip>
	);
}

/** Sends a section's `more` (`ui.section-more`) for the table it's in: set by each table. */
const SectionMore = createContext<((section: Section) => void) | null>(null);

/** A section's `more` button: quiet on its header, outlined in its summary. */
function MoreButton({ section, summary }: { section: Section; summary?: boolean }) {
	const send = useContext(SectionMore);
	const more = section.more;
	if (!more || !send) return null;
	if (summary)
		return (
			<Button size="sm" variant="outline" onClick={() => send(section)}>
				{more.icon && <Icon name={more.icon} />}
				{more.label}
			</Button>
		);
	return (
		<button
			type="button"
			tabIndex={-1}
			onClick={(e) => (e.stopPropagation(), send(section))}
			onDoubleClick={(e) => e.stopPropagation()}
			className="shrink-0 truncate rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground underline-offset-2 hover:bg-accent hover:text-foreground hover:underline"
		>
			{more.label}
		</button>
	);
}

/** Whether a row has a details drawer of its own: its `pane`, or one the plugin sends when asked (`lazyPane`). */
const hasPane = (r: Row) => !!r.pane || !!r.lazyPane;
const anyLazyPane = (rows: Row[]): boolean => rows.some((r) => r.lazyPane || (r.children && anyLazyPane(r.children)));

/**
 * A `lazyPane` drawer on its way from the plugin: nothing for a moment (it usually comes at
 * once), then quiet placeholder lines, so a slow plugin doesn't leave an empty drawer.
 */
function PaneLoading() {
	const [shown, setShown] = useState(false);
	useEffect(() => {
		const t = setTimeout(() => setShown(true), 150);
		return () => clearTimeout(t);
	}, []);
	if (!shown) return null;
	return (
		<div role="status" aria-label="Loading details" className="space-y-3 pt-1 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200">
			<Skeleton className="h-5 w-2/3" />
			<Skeleton className="h-4 w-full" />
			<Skeleton className="h-4 w-5/6" />
			<Skeleton className="mt-5 h-16 w-full" />
		</div>
	);
}

/**
 * A row's own drawer (`Row.pane`): the plugin's nodes, with the row's actions in the dock
 * floating over the bottom (`ActionDock`). Events from the nodes carry the row.
 */
function RowPane({ row, pane, actions, enter, sheet, run, emit }: { row: Row; pane: Node[] | undefined; actions: Action[]; enter?: string; sheet?: boolean; run: Run; emit: Emit }) {
	const paneEmit = useCallback<Emit>((name, payload) => emit(name, inPane({ ...(payload as object | undefined) }, row.id)), [emit, row.id]);
	const runAction = useCallback((a: Action, target?: string) => run(a, { row: row.id, ...(target ? { target } : {}) }), [run, row.id]);
	const dock = actions.length > 0;
	return (
		<div className="relative flex min-h-0 flex-1 flex-col">
			<div data-pane data-drawer-body className={cn("min-h-0 flex-1 space-y-5 overflow-auto px-4 pt-3", !dock ? "pb-8" : sheet ? "pb-6" : DOCK_ROOM)}>
				<PaneRow.Provider value={row.id}>
					{/* The drawer's lists choose within the drawer: hovering or picking one of their
					    items must not replace the table's selected row, which would close the drawer.
					    One item for the whole drawer, whichever section it's in. */}
					<PaneSelectionProvider key={row.id}>
						{pane ? pane.map((n, i) => {
							const key = (n as { id?: string }).id ?? `${n.type}${i}`;
							// An Add button that leads the sections after it takes their rule above it (index.css).
							return leadsSection(n, pane[i + 1]) ? <div key={key} data-leads-section><Render node={n} emit={paneEmit} /></div> : <Render key={key} node={n} emit={paneEmit} />;
						}) : <PaneLoading />}
					</PaneSelectionProvider>
				</PaneRow.Provider>
			</div>
			{dock && <ActionDock actions={actions} row={row} enter={enter} sheet={sheet} run={runAction} />}
		</div>
	);
}

/**
 * Room under a drawer's content for the floating dock, and its fade: the last line can scroll
 * clear of the dock, and what passes under it fades instead of showing through.
 */
const DOCK_ROOM = "pb-24 [mask-image:linear-gradient(to_bottom,black_calc(100%-4.75rem),transparent_calc(100%-0.75rem))]";

/** A dock button's look: the main action filled, the rest quiet; icon-only ones square. */
const DOCK_BUTTON = "h-8 gap-1.5 rounded-[10px] px-2.5 text-[0.8125rem] font-medium shadow-none";
const dockLabel = (a: Action) => a.label.replace(/…$/, "");

/** A dock action's tooltip: its label, then ↵ when it's the table's `enter`, then its key. */
function DockTip({ a, enter }: { a: Action; enter?: string }) {
	return (
		<TooltipContent side="top">
			{a.label}
			{a.id === enter && <KeyHint keys="↵" />}
			{a.key && <KeyHint keys={formatKey(a.key)} />}
		</TooltipContent>
	);
}

/**
 * One action in the dock: a button (labeled, or an icon with its label in the tooltip); with
 * `menu`, a split button whose chevron opens the alternatives; with targets on the row, a button
 * that asks which one. `main` is the filled first action; `stacked` is the phone's bar.
 */
function DockAction({ a, row, enter, label, main, stacked, run }: { a: Action; row: Row; enter?: string; label?: boolean; main?: boolean; stacked?: boolean; run: (a: Action, target?: string) => void }) {
	const [open, setOpen] = useState<"" | "alt" | null>(null);
	const targets = choicesFor(row, a);
	const ariaKeys = [a.id === enter && "Enter", a.key && ariaShortcut(a.key)].filter(Boolean).join(" ") || undefined;
	const tone = a.tone === "destructive";
	const variant = main ? (tone ? "destructive" : "default") : "ghost";
	const look = stacked
		? cn("flex h-auto min-w-0 flex-1 flex-col gap-1 rounded-xl px-1 py-1.5 text-[0.6875rem] font-medium", main ? "text-primary" : tone ? "text-destructive" : "text-muted-foreground")
		: cn(DOCK_BUTTON, !label && !main && "w-8 px-0", !main && (tone ? "text-destructive/85 hover:bg-destructive/12 hover:text-destructive" : "text-muted-foreground hover:bg-foreground/10 hover:text-foreground"), a.menu?.length && !targets && "rounded-r-none");
	const body = (
		<>
			<Icon name={a.icon ?? "circle"} className={stacked ? "size-5" : undefined} />
			{(label || main || stacked) && <span className={cn("truncate", stacked && "max-w-full")}>{dockLabel(a)}</span>}
		</>
	);
	const button = (
		<Button data-dock-button variant={stacked ? "ghost" : variant} size="sm" disabled={a.disabled} aria-label={label || main || stacked ? undefined : a.label} aria-keyshortcuts={ariaKeys} className={look} onClick={targets ? undefined : () => run(a)}>
			{body}
		</Button>
	);
	const withTip = (trigger: ReactNode) =>
		stacked ? (
			trigger
		) : (
			<Tooltip>
				<TooltipTrigger asChild>{trigger}</TooltipTrigger>
				<DockTip a={a} enter={enter} />
			</Tooltip>
		);
	if (targets)
		return (
			<DropdownMenu open={open === ""} onOpenChange={(o) => setOpen(o ? "" : null)}>
				{withTip(<DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>)}
				<DropdownMenuContent side="top" align="center" className="w-72" onCloseAutoFocus={paneMenuClosed} onKeyDown={pickByDigit(targets, (t) => (setOpen(null), run(a, t.id)))}>
					<TargetItems a={a} targets={targets} onPick={(t) => run(a, t.id)} />
				</DropdownMenuContent>
			</DropdownMenu>
		);
	if (!a.menu?.length || stacked) return withTip(button);
	return (
		<span role="group" aria-label={a.label} className="inline-flex shrink-0 items-stretch">
			{withTip(button)}
			<DropdownMenu open={open === "alt"} onOpenChange={(o) => setOpen(o ? "alt" : null)}>
				<Tooltip>
					<TooltipTrigger asChild>
						<DropdownMenuTrigger asChild>
							<Button data-dock-button variant={variant} size="sm" aria-label={`Other ways: ${a.label}`} disabled={a.menu.every((m) => m.disabled)} className={cn("h-8 w-4 min-w-0 rounded-l-none rounded-r-[10px] px-0", !main && "text-muted-foreground hover:bg-foreground/10 hover:text-foreground", main && "border-l border-l-primary-foreground/25")}>
								<ChevronDown className="size-3" />
							</Button>
						</DropdownMenuTrigger>
					</TooltipTrigger>
					<TooltipContent side="top">Other ways: {a.label}</TooltipContent>
				</Tooltip>
				<DropdownMenuContent side="top" align="end" className="min-w-48" onCloseAutoFocus={paneMenuClosed} onKeyDown={runByKey(a.menu, (m) => (setOpen(null), run(m)))}>
					{a.menu.map((m) => (
						<AlternativeItem key={m.id} a={m} onRun={(x) => run(x)} />
					))}
				</DropdownMenuContent>
			</DropdownMenu>
		</span>
	);
}

/**
 * The details drawer's actions (every plugin's): a pill floating over the bottom of the drawer.
 * The first action of the first group is the main one, filled and labeled; the rest follow in
 * their groups, with dividers between groups, as icons with their label and key in a tooltip,
 * labeled when there's room (`fitDock`); what doesn't fit, destructive actions included until
 * everything fits, is under ⋯, which `.` opens. It refits as the drawer is resized. ←/→ move
 * between its buttons. On a phone (`sheet`) it's a bar of labeled icons along the sheet's bottom.
 */
function ActionDock({ actions, row, enter, sheet, run }: { actions: Action[]; row: Row; enter?: string; sheet?: boolean; run: (a: Action, target?: string) => void }) {
	// Everyday groups first, destructive ones last, as the drawer's buttons always ordered them.
	const groups = useMemo(() => {
		const all = groupActions(actions);
		const risky = (g: Action[]) => g.every((a) => a.tone === "destructive");
		return [...all.filter((g) => !risky(g)), ...all.filter(risky)];
	}, [actions]);
	const ordered = groups.flat();
	const main = ordered[0]!;
	const groupOf = useMemo(() => new Map(groups.flatMap((g, i) => g.map((a) => [a.id, i] as const))), [groups]);
	const piece = (a: Action): DockPiece => ({ id: a.id, group: groupOf.get(a.id) ?? 0, ...(a.tone === "destructive" && { destructive: true }) });
	const first = (groups[0] ?? []).slice(1).map(piece);
	const later = groups.slice(1).flat().map(piece);
	const byId = useMemo(() => new Map(ordered.map((a) => [a.id, a])), [ordered]);

	const box = useRef<HTMLDivElement>(null);
	const measurer = useRef<HTMLDivElement>(null);
	const [room, setRoom] = useState(0);
	const [widths, setWidths] = useState<DockWidths | null>(null);
	// Measured again when the actions' labels, icons or split menus change.
	const signature = ordered.map((a) => `${a.id}\u0000${a.label}\u0000${a.icon ?? ""}\u0000${a.menu?.length ?? 0}\u0000${choicesFor(row, a) ? 1 : 0}`).join("\n");
	useLayoutEffect(() => {
		const el = measurer.current;
		if (!el || sheet) return;
		const w = (name: string) => el.querySelector<HTMLElement>(`[data-w="${CSS.escape(name)}"]`)?.getBoundingClientRect().width ?? 0;
		setWidths({ main: w("main"), more: w("more"), sep: 9, gap: 2, pad: 10, icon: Object.fromEntries(ordered.map((a) => [a.id, w(`icon:${a.id}`)])), label: Object.fromEntries(ordered.map((a) => [a.id, w(`label:${a.id}`)])) });
	}, [signature, sheet]);
	useLayoutEffect(() => {
		const el = box.current;
		if (!el) return;
		const update = () => setRoom(el.clientWidth);
		update();
		const ro = new ResizeObserver(update);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);
	const layout: DockLayout = useMemo(() => {
		if (sheet) {
			// The phone's bar: as many slots as fit at 76 px each (room for a short label), the last one More when needed.
			const slots = Math.max(2, Math.floor(room / 76));
			const rest = [...first, ...later.filter((p) => !p.destructive)];
			const fits = rest.length + 1 <= slots && later.every((p) => !p.destructive);
			const shown = fits ? rest : rest.slice(0, slots - 2);
			const ids = new Set(shown.map((p) => p.id));
			return { items: shown.map((p) => ({ id: p.id, label: true })), overflow: [...first, ...later].filter((p) => !ids.has(p.id)).map((p) => p.id) };
		}
		return widths && room ? fitDock(piece(main), first, later, widths, room - 24) : { items: [], overflow: [...first, ...later].map((p) => p.id) };
	}, [sheet, room, widths, signature]);

	// ⋯: what doesn't show, in its groups, with alternatives under their action; ".", or a key, from inside.
	const [menu, setMenu] = useState(false);
	const [choosing, setChoosing] = useState<Action | null>(null);
	const menuBox = useRef<HTMLDivElement>(null);
	const overflow = layout.overflow.map((id) => byId.get(id)!).filter(Boolean);
	const overflowGroups = groups.map((g) => g.filter((a) => layout.overflow.includes(a.id))).filter((g) => g.length);
	const fromMenu = (a: Action, target?: string) => (setMenu(false), setChoosing(null), run(a, target));
	const choosingTargets = choosing ? choicesFor(row, choosing) : undefined;
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "." || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || !overflow.length) return;
			const region = box.current?.closest("[data-inspector], [data-detail-sheet]");
			const t = e.target as HTMLElement | null;
			if (!region || !t || !region.contains(t) || t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role=menu], [role=dialog]")) return;
			e.preventDefault();
			setMenu(true);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [overflow.length]);
	// ←/→ between the dock's buttons.
	const rove = (e: React.KeyboardEvent<HTMLDivElement>) => {
		if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
		const buttons = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-dock-button]:not(:disabled)")];
		const at = buttons.indexOf(document.activeElement as HTMLElement);
		if (at < 0) return;
		e.preventDefault();
		buttons[(at + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
	};

	const more = overflow.length > 0 && (
		<DropdownMenu open={menu || !!choosingTargets} onOpenChange={(o) => (setMenu(o), !o && setChoosing(null))}>
			<Tooltip>
				<TooltipTrigger asChild>
					<DropdownMenuTrigger asChild>
						<Button data-dock-button variant="ghost" size="sm" aria-label="More actions" aria-keyshortcuts="." className={sheet ? "flex h-auto min-w-0 flex-1 flex-col gap-1 rounded-xl px-1 py-1.5 text-[0.6875rem] font-medium text-muted-foreground" : cn(DOCK_BUTTON, "w-8 px-0 text-muted-foreground hover:bg-foreground/10 hover:text-foreground data-[state=open]:bg-foreground/10 data-[state=open]:text-foreground")}>
							<MoreHorizontal className={sheet ? "size-5" : undefined} />
							{sheet && <span>More</span>}
						</Button>
					</DropdownMenuTrigger>
				</TooltipTrigger>
				{!sheet && (
					<TooltipContent side="top">
						More actions <KeyHint keys="." />
					</TooltipContent>
				)}
			</Tooltip>
			<DropdownMenuContent
				ref={menuBox}
				side="top"
				align="end"
				sideOffset={10}
				className={choosingTargets ? "w-72" : "min-w-56"}
				onCloseAutoFocus={paneMenuClosed}
				onKeyDown={choosing && choosingTargets ? pickByDigit(choosingTargets, (t) => fromMenu(choosing, t.id)) : runByKey(actions, (a) => (choicesFor(row, a) ? (setChoosing(a), focusFirstItem(menuBox.current)) : fromMenu(a)))}
			>
				{choosing && choosingTargets ? (
					<TargetItems a={choosing} targets={choosingTargets} onPick={(t) => fromMenu(choosing, t.id)} />
				) : (
					overflowGroups.map((g, gi) => (
						<Fragment key={gi}>
							{gi > 0 && <DropdownMenuSeparator />}
							<DropdownMenuGroup>
								{g.map((a) => {
									const targets = choicesFor(row, a);
									const item = (
										<>
											{a.icon && <Icon name={a.icon} />}
											{a.label}
											{a.key && <DropdownMenuShortcut>{formatKey(a.key)}</DropdownMenuShortcut>}
										</>
									);
									if (targets)
										return (
											<DropdownMenuSub key={a.id}>
												<DropdownMenuSubTrigger disabled={a.disabled}>{item}</DropdownMenuSubTrigger>
												<DropdownMenuSubContent className="w-72">
													<TargetItems a={a} targets={targets} onPick={(t) => fromMenu(a, t.id)} />
												</DropdownMenuSubContent>
											</DropdownMenuSub>
										);
									return (
										<Fragment key={a.id}>
											<DropdownMenuItem disabled={a.disabled} variant={a.tone === "destructive" ? "destructive" : "default"} onSelect={() => fromMenu(a)}>
												{item}
											</DropdownMenuItem>
											{a.menu?.map((m) => <AlternativeItem key={m.id} a={m} onRun={(x) => fromMenu(x)} inset />)}
										</Fragment>
									);
								})}
							</DropdownMenuGroup>
						</Fragment>
					))
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);

	if (sheet)
		return (
			<div ref={box} role="toolbar" aria-label="Actions" onKeyDown={rove} className="flex shrink-0 items-stretch gap-1 border-t bg-popover/90 px-2 pt-1.5 pb-1.5 backdrop-blur-md">
				<DockAction a={main} row={row} enter={enter} main stacked run={run} />
				{layout.items.map(({ id }) => (
					<DockAction key={id} a={byId.get(id)!} row={row} enter={enter} stacked run={run} />
				))}
				{more}
			</div>
		);
	let group = groupOf.get(main.id);
	return (
		// The full-width box reads the room; the pill itself is centered in it and lets clicks through around it.
		<div ref={box} className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-3">
			<div
				role="toolbar"
				aria-label="Actions"
				onKeyDown={rove}
				className={cn(
					"pointer-events-auto flex items-center gap-0.5 rounded-[14px] border bg-popover/85 p-1 whitespace-nowrap shadow-[0_12px_32px_-8px_rgb(0_0_0/0.35),0_2px_6px_-2px_rgb(0_0_0/0.2)] backdrop-blur-md backdrop-saturate-150 transition-opacity duration-200",
					!widths && "opacity-0",
				)}
			>
				<DockAction a={main} row={row} enter={enter} main run={run} />
				{layout.items.map(({ id, label }) => {
					const g = groupOf.get(id);
					const divider = g !== group;
					group = g;
					return (
						<Fragment key={id}>
							{divider && <span aria-hidden className="mx-1 h-[18px] w-px shrink-0 bg-border" />}
							<DockAction a={byId.get(id)!} row={row} enter={enter} label={label} run={run} />
						</Fragment>
					);
				})}
				{overflow.length > 0 && <span aria-hidden className="mx-1 h-[18px] w-px shrink-0 bg-border" />}
				{more}
			</div>
			{/* Every piece once, unseen, to measure: the main action, each action as an icon and labeled, ⋯. */}
			<div ref={measurer} aria-hidden inert className="pointer-events-none invisible absolute top-0 left-0 flex items-center whitespace-nowrap">
				<Button data-w="main" size="sm" className={DOCK_BUTTON}>
					<Icon name={main.icon ?? "circle"} />
					{dockLabel(main)}
				</Button>
				{ordered.map((a) => (
					<Fragment key={a.id}>
						<span data-w={`icon:${a.id}`} className="inline-flex">
							<Button size="sm" variant="ghost" className={cn(DOCK_BUTTON, "w-8 px-0")}>
								<Icon name={a.icon ?? "circle"} />
							</Button>
							{a.menu?.length && !choicesFor(row, a) ? <span className="w-4" /> : null}
						</span>
						<span data-w={`label:${a.id}`} className="inline-flex">
							<Button size="sm" variant="ghost" className={DOCK_BUTTON}>
								<Icon name={a.icon ?? "circle"} />
								{dockLabel(a)}
							</Button>
							{a.menu?.length && !choicesFor(row, a) ? <span className="w-4" /> : null}
						</span>
					</Fragment>
				))}
				<Button data-w="more" size="sm" variant="ghost" className={cn(DOCK_BUTTON, "w-8 px-0")}>
					<MoreHorizontal />
				</Button>
			</div>
		</div>
	);
}

function DetailRow({ d, run }: { d: DetailItem; run: (a: Action) => void }) {
	const mark = useMark((at) => "detail" in at && at.detail === d.label);
	const [copied, setCopied] = useState(false);
	const [all, setAll] = useState(false);
	const acts = d.actions ?? [];
	const canCopy = !acts.length && (d.copy ?? d.mono);
	const long = d.markdown ? d.value.length > 600 || d.value.split("\n").length > 12 : d.value.length > 200;
	return (
		<div data-mark={mark?.kind} className="group/detail relative px-3 py-2">
			{(d.label || d.dot) && (
				<dt className={cn("flex items-center gap-1.5 text-[11px] text-muted-foreground", acts.length > 0 && (acts.length > 1 ? "pr-14" : "pr-6"))}>
					{d.dot && <Dot dot={d.dot} className="size-1.5" />}
					{d.label}
				</dt>
			)}
			{acts.length > 0 && (
				// The item's own actions (Peek or open one of the processes listed here).
				<div className="absolute top-1.5 right-1.5 flex items-center gap-0.5">
					{acts.map((a) => (
						<Tooltip key={a.id}>
							<TooltipTrigger asChild>
								<Button variant="ghost" size="icon-xs" className="text-muted-foreground hover:text-foreground" aria-label={a.label} disabled={a.disabled} onClick={() => run(a)}>
									<Icon name={a.icon} />
								</Button>
							</TooltipTrigger>
							<TooltipContent>{a.label}</TooltipContent>
						</Tooltip>
					))}
				</div>
			)}
			{d.markdown ? (
				<dd className={cn(!d.label && acts.length > 0 && (acts.length > 1 ? "pr-14" : "pr-6"), "relative mt-0.5", long && !all && "max-h-48 overflow-hidden mask-b-from-70%")}>
					<Markdown text={d.value} className="space-y-2" />
				</dd>
			) : (
				<dd className={cn(acts.length > 1 ? "pr-14" : "pr-6", "text-sm break-words select-text", d.mono && "font-mono text-[0.8rem]", long && !all && "line-clamp-4", textClass(d.tone ?? "default"))}>
					<Hl text={d.value} />
				</dd>
			)}
			{mark && <MarkNote mark={mark} />}
			{long && (
				<button onClick={() => setAll((a) => !a)} className="mt-0.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
					{all ? "Show less" : "Show all"}
				</button>
			)}
			{canCopy && (
				<Button
					variant="ghost"
					size="icon-xs"
					className="absolute top-1.5 right-1.5 text-muted-foreground opacity-0 transition-opacity duration-200 group-hover/detail:opacity-100 focus-visible:opacity-100"
					aria-label={`Copy ${d.label}`}
					title="Copy"
					onClick={() => {
						void copyText(d.value);
						setCopied(true);
						setTimeout(() => setCopied(false), 1500);
					}}
				>
					{copied ? <Check className="text-emerald-500" /> : <Copy />}
				</Button>
			)}
		</div>
	);
}

// ── compact list ─────────────────────────────────────────────────────────
/** ↑/↓ move through the items, ↵ runs the item's first action. `keyboard` turns it on. */
function List({ node, emit, keyboard = true }: { node: Extract<Node, { type: "list" }>; emit: Emit; keyboard?: boolean }) {
	const { run, dialog } = useConfirm(emit);
	const marks = useContext(Marks);
	const markOf = (item: string) => markAt(marks, (at) => "item" in at && at.list === node.id && at.item === item);
    const self = useRef<HTMLDivElement>(null);
	const [active, setActive, sharedTarget] = useCollectionSelection(`${node.id}:active`, `list:${node.id}`);
	const domPrefix = `ls${useId().replace(/:/g, "")}`;
	const [pointerMoved] = useState(pointerTracker);
	// An action with `input` asks for its text in a line under the item.
	const [asking, setAsking] = useState<{ item: string; action: Action } | null>(null);
	// In a row's drawer the event's `rowId` is the drawer's row, so the item is named as `open` names it: `{ list, item }`.
	const paneRow = useContext(PaneRow);
	const itemAt = useCallback((id: string): ActionAt => (paneRow !== undefined ? { list: node.id, item: id } : { row: id }), [paneRow, node.id]);
	const runItem = useCallback((a: Action, id: string) => (a.input ? (setActive(id), setAsking({ item: id, action: a })) : run(a, itemAt(id))), [run, setActive, itemAt]);
	useEffect(() => {
		if (!keyboard) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.metaKey || e.ctrlKey || !ownsCollectionKeyboard(self.current, e)) return;
			if ((e.target as HTMLElement).closest("button, a, [role=switch]")) return;
			const i = node.items.findIndex((it) => it.id === active);
			const step = stepIndex(node.items.length, i, e.key, "vertical");
			// Nothing selected: ←/→ select the first item too, so a key never leaves nothing to see.
			const start = i < 0 && (e.key === "ArrowLeft" || e.key === "ArrowRight") ? 0 : null;
			if ((step !== null || start !== null) && !e.altKey && !e.shiftKey) {
			e.preventDefault();
			const next = node.items[start ?? step!];
				if (next) {
					setActive(next.id);
					requestAnimationFrame(() => self.current?.querySelector(`[data-item-id="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: "nearest" }));
				}
            } else if (i >= 0) {
                const item = node.items[i]!;
                // `open`: ↵ follows the item's link.
                if (e.key === "Enter" && node.open && !node.open.disabled) { e.preventDefault(); emit(node.open.id, payloadFor({ kind: "action", action: node.open.id, list: node.id, item: item.id })); return; }
                const action = e.key === "Enter" ? item.actions?.find(a => !a.disabled) : actionForEvent(item.actions ?? [], e);
                if (action) { e.preventDefault(); runItem(action, item.id); }
            }
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [keyboard, node.items, node.open, node.id, emit, active, setActive, runItem]);
    const revealedTarget = useRef<string | null>(null);
    useLayoutEffect(() => {
        const key = selectionKey(sharedTarget);
        if (key === revealedTarget.current) return;
        revealedTarget.current = key;
        if (sharedTarget) requestAnimationFrame(() => self.current?.querySelector(`[data-item-id="${CSS.escape(sharedTarget.item)}"]`)?.scrollIntoView({ block: "nearest" }));
    }, [sharedTarget]);
    const restoreSelection = () => {
        const item = node.items.find(it => it.id === active);
        if (!item) return;
        requestAnimationFrame(() => self.current?.querySelector(`[data-item-id="${CSS.escape(item.id)}"]`)?.scrollIntoView({ block: "nearest" }));
    };
    const handoff = useContext(SelectionHandoffContext);
    const appliedHandoff = useRef<number | null>(null);
	const motion = useRowMotion(node.items, { container: self, attr: "data-item-id", context: node.id });
	// In a drawer section, each item is an entry on the section's rail.
	const rail = useContext(RailContext);
    useLayoutEffect(() => {
        if (!handoff || handoff.collection !== `list:${node.id}` || appliedHandoff.current === handoff.token) return;
        appliedHandoff.current = handoff.token;
        setActive(handoff.item);
        requestAnimationFrame(() => {
            self.current?.focus({ preventScroll: true });
            self.current?.querySelector(`[data-item-id="${CSS.escape(handoff.item)}"]`)?.scrollIntoView({ block: "nearest" });
            handoff.onApplied();
        });
    }, [handoff, node.id, setActive]);
	if (!node.items.length) return node.empty ? <EmptyState {...node.empty} /> : null;
	// `appearance: "subject"`: what a dialog is about, on a soft panel, its title large and whole.
	const subject = node.appearance === "subject";
	return (
		<div ref={self} tabIndex={keyboard ? 0 : undefined} data-navigation-collection={keyboard ? `list:${node.id}` : undefined}
		role={keyboard ? "listbox" : "list"} aria-label={`${node.items.length} ${node.items.length === 1 ? "item" : "items"}`}
		aria-activedescendant={keyboard && node.items.some((it) => it.id === active) ? itemDomId(domPrefix, active!) : undefined}
		onFocusCapture={restoreSelection}
		// In a drawer, a selection is only where the keyboard or pointer is: the drawer holds one
		// item for all its sections (PaneSelectionProvider), and leaving the list (focus, or the
		// pointer when the list hasn't the focus) clears it, so no section shows an item selected
		// that keys no longer reach.
		onBlur={paneRow !== undefined ? (e) => { if (active !== null && !e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) setActive(null); } : undefined}
		onMouseLeave={paneRow !== undefined ? (e) => { if (active !== null && !e.currentTarget.contains(document.activeElement)) setActive(null); } : undefined}
		className="flex flex-col outline-none">
			{motion.rows.map((it, i) => (
				<Fragment key={it.id}>
				<OnRail rail={rail} first={i === 0} last={i === motion.rows.length - 1} current={it.current} planned={it.planned} plannedNext={motion.rows[i + 1]?.planned} dot={it.railDot && segmentClass(it.railDot, true)}>
				<div id={itemDomId(domPrefix, it.id)} aria-current={it.current || undefined} role={keyboard ? "option" : "listitem"} aria-selected={keyboard ? it.id === active : undefined} data-item-id={it.id} data-active={it.id === active} data-mark={markOf(it.id)?.kind} {...(it.leaving ? leavingProps : motion.entering.has(it.id) ? { style: enterStyle } : {})} onMouseEnter={(e) => { if (canHoverNavigate(self.current) && pointerMoved(e)) { focusPopoverCollection(self.current); setActive(it.id); } }}
                    onMouseMove={(e) => { if (canHoverNavigate(self.current) && pointerMoved(e) && (active !== it.id || !self.current?.contains(document.activeElement))) { focusPopoverCollection(self.current); setActive(it.id); } }}
                    onPointerDown={() => { focusPopoverCollection(self.current); setActive(it.id); }}
                    // `open`: the item is a link; its action buttons stop the click themselves.
                    // A planned item isn't there yet: nothing to open.
                    onClick={node.open && !node.open.disabled && !it.planned ? (e) => { if (!(e.target as HTMLElement).closest("button")) emit(node.open!.id, payloadFor({ kind: "action", action: node.open!.id, list: node.id, item: it.id })); } : undefined}
                    title={it.planned ? undefined : node.open?.label}
                    className={cn("group/row flex items-start gap-3 rounded-lg px-2.5 py-2 data-[active=true]:bg-selected data-[active=true]:text-selected-foreground", subject && "items-start rounded-xl bg-muted/60 px-4 py-3.5 data-[active=true]:bg-muted/60 data-[active=true]:text-foreground dark:bg-muted/40", it.planned && "border border-dashed border-muted-foreground/40", node.open && !it.planned && "cursor-pointer hover:bg-accent", it.leaving ? LEAVING : motion.entering.has(it.id) && ENTERING)}>
                    {/* The icon, the meta and the actions sit on the title's line, not the middle of a taller item. */}
                    {it.icon ? <Icon name={it.icon} className={cn("size-4 shrink-0", subject ? "mt-1" : "mt-0.5")} /> : node.inset && <span aria-hidden className="size-4 shrink-0" />}
					<div className="min-w-0 flex-1">
						{/* Dots sit before the title, the unread one nearest it, as in tables. On a section's
						    rail the unread one follows the title, so titles line up beside the rail's dots. */}
						<div className={cn("flex items-center gap-1.5 text-sm", it.unread ? "font-semibold" : it.planned ? "font-normal text-muted-foreground italic" : "font-medium", subject && "items-start gap-2 text-lg leading-snug font-semibold tracking-tight")}>
							{it.number && <span className="shrink-0 text-muted-foreground tabular-nums not-italic">{it.number}</span>}
							{it.dot && <Dot dot={it.dot} />}
							{it.unread && !rail && <UnreadDot />}
							{it.prefix && <TagPill tag={it.prefix} className={subject ? "mt-[3px] h-5 px-2 text-xs tracking-normal" : undefined} />}
							<span className={cn("min-w-0", subject ? "break-words" : "truncate", styleClass(it.titleStyle))}>{it.title}</span>
							{it.suffix && <TagPill tag={it.suffix} plain className={subject ? "mt-[3px] h-5 px-2 text-xs tracking-normal" : undefined} />}
							{it.unread && rail && <UnreadDot />}
						</div>
						{it.tags?.length ? (
							// Pills on the second line, before the subtitle, as in a table's cell.
							<div className={cn("mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground", subject && "mt-1.5")}>
								{it.tags.map((t) => <TagPill key={t.text} tag={t} />)}
								{it.subtitle && <span className={cn("truncate", it.subtitleMono && "font-mono")}>{it.subtitle}</span>}
							</div>
						) : (
							// Prose by default; `subtitleMono` for a path, an id or a command.
							it.subtitle && <div className={cn("truncate text-xs text-muted-foreground", it.subtitleMono && "font-mono")}>{it.subtitle}</div>
						)}
						{/* A planned item's meta is its second line, leaving the right side to its buttons. */}
						{it.planned && (it.meta || it.metaAt !== undefined) && <div className="mt-0.5 text-xs break-words text-muted-foreground tabular-nums">{it.metaAt !== undefined ? <When at={it.metaAt} /> : it.meta}</div>}
						{markOf(it.id) && <MarkNote mark={markOf(it.id)!} />}
					</div>
					{/* The meta gives way to the item's actions when it's highlighted; with none, it stays. */}
					{!it.planned && (it.meta || it.metaAt !== undefined) && <span className={cn("mt-0.5 text-xs text-muted-foreground tabular-nums group-data-[active=true]/row:text-selected-foreground/70", it.actions?.length && "group-data-[active=true]/row:hidden", subject && "mt-0 shrink-0 pt-1 group-data-[active=true]/row:text-muted-foreground")}>{it.metaAt !== undefined ? <When at={it.metaAt} /> : it.meta}</span>}
					{/* A planned item's actions are labeled buttons that always show. */}
					{it.planned && it.actions?.map((a) => (
						<Button key={a.id} type="button" size="xs" tabIndex={-1} className="-mt-0.5 shrink-0" disabled={a.disabled} onClick={() => runItem(a, it.id)}>
							{a.icon && <Icon name={a.icon} />}
							{a.label}
						</Button>
					))}
					{!it.planned && it.actions && it.actions.length > 0 && (
						<div className="-my-0.5 hidden items-center gap-0.5 group-data-[active=true]/row:flex">
							{withAlternatives(it.actions).map((a, i) => (
								<Tooltip key={a.id}>
									<TooltipTrigger asChild>
										<Button variant="ghost" size="icon-xs" tabIndex={-1} className="hover:bg-selected-foreground/15 hover:text-selected-foreground" disabled={a.disabled} onClick={() => runItem(a, it.id)} aria-label={a.label}>
											<Icon name={a.icon} />
										</Button>
									</TooltipTrigger>
									<TooltipContent>
										{a.label}
										{/* ↵ runs the first action, unless the item is a link (`open`): then it follows it. */}
										{i === 0 && !node.open && " ↵"}
										{a.key && <KeyHint keys={formatKey(a.key)} />}
									</TooltipContent>
								</Tooltip>
							))}
						</div>
					)}
				</div>
				</OnRail>
				{asking?.item === it.id && (
					<ItemInput
						action={asking.action}
						onSend={(text) => {
							run(asking.action, { ...itemAt(it.id), text });
							setAsking(null);
							self.current?.focus({ preventScroll: true });
						}}
						onCancel={() => {
							setAsking(null);
							self.current?.focus({ preventScroll: true });
						}}
					/>
				)}
				</Fragment>
			))}
			{dialog}
		</div>
	);
}

/** A list item on its drawer section's rail (the line through it and its dot), or as it is. */
function OnRail({ rail, first, last, current, planned, plannedNext, dot, children }: { rail: RailPlace | null; first: boolean; last: boolean; current?: boolean; planned?: boolean; plannedNext?: boolean; dot?: string; children: ReactNode }) {
	if (!rail) return <>{children}</>;
	return (
		<div role="none" className={cn("relative [--rail-dot-y:0.875rem]", RAIL_PAD)}>
			<RailMarks first={rail.first && first} last={rail.last && last} current={current} planned={planned} plannedNext={plannedNext} dot={dot} />
			{children}
		</div>
	);
}

/** A line under a list item for an action's text (`Action.input`): ↵ sends, Esc cancels. */
function ItemInput({ action, onSend, onCancel }: { action: Action; onSend: (text: string) => void; onCancel: () => void }) {
	const [v, setV] = useState("");
	return (
		<div className="flex items-center gap-2 py-1 pr-1 pl-8 animate-in fade-in-0 slide-in-from-top-1 duration-150">
			<Input
				autoFocus
				value={v}
				aria-label={action.label}
				placeholder={action.input?.placeholder ?? action.label}
				onChange={(e) => setV(e.target.value)}
				onBlur={() => !v.trim() && onCancel()}
				onKeyDown={(e) => {
					if (e.nativeEvent.isComposing) return;
					if (e.key === "Enter" && v.trim()) (e.preventDefault(), onSend(v.trim()));
					if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), onCancel());
				}}
				className="h-7 text-sm"
			/>
			<KeyHint keys="↵" />
		</div>
	);
}

/** Stats tiles per row by count: up to two where the stats are narrow (a phone, a drawer, the popover), up to four from 36rem. */
const STATS_NARROW = ["grid-cols-1", "grid-cols-1", "grid-cols-2"] as const;
const STATS_WIDE = ["@xl/stats:grid-cols-1", "@xl/stats:grid-cols-1", "@xl/stats:grid-cols-2", "@xl/stats:grid-cols-3", "@xl/stats:grid-cols-4"] as const;
/** In a grid of two a row, an odd count's last tile takes the whole row (so it doesn't read as a gap). */
const lastSpansTwo = (n: number) => n > 2 && n % 2 === 1 && "[&>*:last-child]:col-span-2";

function Stats({ node }: { node: Extract<Node, { type: "stats" }> }) {
	const n = node.items.length;
	return (
		// Measured on its own width, not the window's: the same stats sit in pages, drawers and dialogs.
		<div className="@container/stats min-w-0">
			<div className={cn("grid gap-3", STATS_NARROW[Math.min(n, 2)], lastSpansTwo(n), STATS_WIDE[Math.min(n, 4)], lastSpansTwo(n) && "@xl/stats:[&>*:last-child]:col-span-1")}>
				{node.items.map((s, i) => (
					<Card key={s.label || `#${i}`} className="min-w-0 gap-1 py-3 @xl/stats:py-4">
						<CardHeader className="px-3 @xl/stats:px-4">
							{/* An empty label draws no line: the figure starts as close to the top as its hint ends to the bottom. */}
							{s.label && <CardDescription className="text-xs">{s.label}</CardDescription>}
							<CardTitle className={cn("text-xl font-semibold break-words tabular-nums @xl/stats:text-2xl", textClass(s.tone ?? "default"))}>{s.at !== undefined ? <When at={s.at} /> : s.value}</CardTitle>
						</CardHeader>
						{s.hint && <CardContent className="px-3 text-xs text-muted-foreground @xl/stats:px-4">{s.hint}</CardContent>}
					</Card>
				))}
			</div>
		</div>
	);
}

// ── forms (settings) ─────────────────────────────────────────────────────
/** True inside a plugin's dialog: forms there drop their card and line up in two columns. */
export const InDialog = createContext(false);
/** Inside a card: its tables fill it (`fillingColumns`). */
const InCard = createContext(false);
/** The end of a boxed card's header: a table inside puts its details drawer's toggle there. */
const CardActionsSlot = createContext<HTMLElement | null>(null);

/** Fields whose label names a group of controls rather than one input. */
const GROUP_LABEL = new Set<Field["type"]>(["environment", "tags", "color", "options"]);

function Form({ node, emit }: { node: Extract<Node, { type: "form" }>; emit: Emit }) {
	// Fields drawn somewhere else stay fields of the form, but not rows of it: an `options` grid's
	// cells (`ui.options-columns`), and a `color` that is a card's title dot (`ui.card-color`).
	const hosted = useContext(HostedColors);
	const inCells = useMemo(() => cellFields(node.fields), [node.fields]);
	const shown = useMemo(() => {
		const fields = node.fields.filter((f) => !inCells.has(f.id) && !hosted?.colors.has(hostedKey(node.id, f.id)));
		return fields.length === node.fields.length ? node : { ...node, fields };
	}, [node, inCells, hosted]);
	const cell = useCallback(
		(fieldId: string) => {
			const f = inCells.has(fieldId) ? node.fields.find((x) => x.id === fieldId) : undefined;
			if (!f) return null;
			return (
				<Compact.Provider value>
					<FieldControl id={`${node.id}-${f.id}`} field={f} onChange={(v, currency) => emit("field", fieldEvent(node.id, f, v, currency))} onOpen={openTag(node.id, f, emit)} onCreate={createTag(node.id, f, emit)} />
				</Compact.Provider>
			);
		},
		[node, inCells, emit],
	);
	return (
		<Frozen>
			<FormCells.Provider value={inCells.size ? cell : null}>{node.appearance === "inline" ? <InlineForm node={shown} emit={emit} /> : <BoxedForm node={shown} emit={emit} />}</FormCells.Provider>
		</Frozen>
	);
}

/** Fields that take the room left on a row form's line (`appearance: "row"`); the others keep their own width. */
const ROW_GROWS = new Set<Field["type"]>(["text", "textarea", "combobox"]);

/** A sub-field's label (`indent`): on a rail like History's, each a dot, the line joining a run of them. */
const SUB_LABEL = "relative pl-7";

/**
 * A drawer's property sheet: labels in a narrow column, controls drawn like text until hovered
 * or focused (see `[data-inline-form]` in index.css), each field committing on its own.
 */
function InlineForm({ node, emit }: { node: Extract<Node, { type: "form" }>; emit: Emit }) {
	const change = (field: Field, value: FieldValue, currency?: string) => emit("field", fieldEvent(node.id, field, value, currency));
	const marks = useContext(Marks);
	const subs = subFieldPlaces(node.fields);
	return (
		<div data-inline-form className="grid grid-cols-[minmax(4.5rem,max-content)_minmax(0,1fr)] items-start gap-x-3 gap-y-px">
			{node.fields.map((f, i) => {
				const id = `${node.id}-${f.id}`;
				// FieldControl marks itself; the inline-only controls are marked here.
				const mark = markAt(marks, (at) => "field" in at && at.form === node.id && at.field === f.id);
				const control =
					f.type === "text" && f.heading ? (
						<Marked mark={mark}><HeadingField id={id} field={f} onChange={(v) => change(f, v)} /></Marked>
					) : f.type === "text" ? (
						<Marked mark={mark}><TextField id={id} field={f} onChange={(v) => change(f, v)} className="h-8 w-full" /></Marked>
					) : f.type === "textarea" && f.markdown ? (
						<Marked mark={mark}><InlineMarkdown id={id} field={f} onChange={(v) => change(f, v)} /></Marked>
					) : (
						<FieldControl id={id} field={f} onChange={(v, currency) => change(f, v, currency)} onOpen={openTag(node.id, f, emit)} onCreate={createTag(node.id, f, emit)} fill />
					);
				if (!f.label || (f.type === "text" && f.heading))
					return (
						// A label-less field with `indent` (a description under the heading) is set in beside a dim
						// rule, except Markdown, whose box (a composer's) already sets it apart.
						<div key={f.id} data-pane-id={f.id} className={cn("col-span-2 min-w-0", f.type === "text" && f.heading ? "mb-1.5" : "mt-1.5", f.indent && !(f.type === "text" && f.heading) && (f.type === "textarea" && f.markdown ? "mt-0 mb-3" : "mt-0 mb-3 ml-0.5 border-l-2 border-border/80 pl-3"))}>
							{/* `note`: a small pill above the heading (an id), like a cell's `prefix`. */}
							{f.type === "text" && f.heading && f.note && <div className="mb-1 flex select-text"><TagPill tag={{ text: f.note }} /></div>}
							{control}
						</div>
					);
				return (
					<Fragment key={f.id}>
						{/* The sheet has no room for descriptions: one shows on the label's hover. */}
						<label htmlFor={id} title={f.description} className={cn("flex min-h-8 items-center truncate text-xs text-muted-foreground", subs[i] && SUB_LABEL)}>
							{subs[i] && <RailMarks {...subs[i]!} gap="-bottom-px" />}
							{f.label}
						</label>
						<div data-pane-id={f.id} className={cn("flex min-h-8 min-w-0 items-center *:max-w-full", f.type === "tags" && "py-0.5")}>
							{control}
						</div>
					</Fragment>
				);
			})}
		</div>
	);
}

/** The title of what a drawer edits: large, wrapping; ↵ or leaving commits, Esc puts it back. */
function HeadingField({ id, field, onChange }: { id: string; field: Extract<Field, { type: "text" }>; onChange: (v: string) => void }) {
	const [v, setV] = useState(field.value);
	useEffect(() => setV(field.value), [field.value]);
	const box = useRef<HTMLTextAreaElement>(null);
	const cancelled = useRef(false);
	// As tall as its text; measured again when the drawer's width changes (it may start hidden).
	useLayoutEffect(() => {
		const el = box.current;
		if (!el) return;
		const fit = () => {
			el.style.height = "auto";
			if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`;
		};
		fit();
		const ro = new ResizeObserver(fit);
		ro.observe(el);
		return () => ro.disconnect();
	}, [v]);
	return (
		<textarea
			ref={box}
			id={id}
			rows={1}
			value={v}
			aria-label={field.label || "Title"}
			placeholder={field.placeholder}
			onChange={(e) => setV(e.target.value.replace(/\n/g, " "))}
			onBlur={() => {
				if (cancelled.current) (cancelled.current = false), setV(field.value);
				else if (v.trim() && v !== field.value) onChange(v.trim());
				else setV(field.value);
			}}
			onKeyDown={(e) => {
				if (e.nativeEvent.isComposing) return;
				if (e.key === "Enter") (e.preventDefault(), e.currentTarget.blur(), leaveToCollection(e.currentTarget));
				if (e.key === "Escape") cancelled.current = true;
			}}
			className="-mx-2 block w-[calc(100%+1rem)] resize-none overflow-hidden rounded-md bg-transparent px-2 py-1 text-[1.05rem] leading-snug font-semibold outline-none transition-colors duration-150 placeholder:text-muted-foreground hover:bg-accent/60 focus:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
		/>
	);
}

function BoxedForm({ node, emit }: { node: Extract<Node, { type: "form" }>; emit: Emit }) {
	const change = (field: Field, value: FieldValue, currency?: string) => emit("field", fieldEvent(node.id, field, value, currency));
	const subs = subFieldPlaces(node.fields);
	// A sub-field's label carries its piece of the rail (the dialog's rows are 1rem apart).
	const label = (f: Field, className?: string, sub?: RailPlace | null) => {
		const rail = sub && <RailMarks {...sub} gap="-bottom-4" />;
		return GROUP_LABEL.has(f.type) ? (
			<div className={cn("text-sm font-medium", className)}>
				{rail}
				{f.label}
			</div>
		) : (
			<Label htmlFor={`${node.id}-${f.id}`} className={className}>
				{rail}
				{f.label}
			</Label>
		);
	};
	const floating = useContext(FloatingSurface);
	const inDialog = useContext(InDialog);
	const phone = usePhone();
	if (inDialog && node.appearance === "row" && !phone)
		// A few short fields that belong together, side by side on one line (`ui.form-row`): each
		// after its label, text fields sharing the room left. A description is its label's tooltip.
		return (
			<div className={cn("space-y-4", node.title && DIALOG_SECTION)}>
				{(node.title || node.description) && (
					<div className="space-y-1">
						{node.title && <h3 className={DIALOG_SECTION_TITLE}>{node.title}</h3>}
						{node.description && <p className="text-sm text-muted-foreground">{node.description}</p>}
					</div>
				)}
				<div data-form-fields data-form-row className={cn("flex flex-wrap items-start gap-x-5 gap-y-3", node.title && DIALOG_SECTION_BODY)}>
					{node.fields.map((f) => (
						<div key={f.id} title={f.description} className={cn("flex min-w-0 items-center gap-2.5", ROW_GROWS.has(f.type) ? "flex-[1_1_12rem]" : "max-w-full")}>
							{label(f, "shrink-0 whitespace-nowrap")}
							<AutoFocus on={!!f.autofocus} className="flex min-h-8 min-w-0 flex-1 items-center *:max-w-full">
								<FieldControl id={`${node.id}-${f.id}`} field={f} onChange={(v, currency) => change(f, v, currency)} onOpen={openTag(node.id, f, emit)} onCreate={createTag(node.id, f, emit)} fill />
							</AutoFocus>
						</div>
					))}
				</div>
			</div>
		);
	if (floating && !inDialog)
		// A floating window is narrow and already a frame: no card, each label above its control
		// at full width, the description under it. Switches stay beside their label.
		return (
			<div className="space-y-4">
				{(node.title || node.description) && (
					<div className="space-y-1">
						{node.title && <div className="text-sm font-medium">{node.title}</div>}
						{node.description && <p className="text-xs text-muted-foreground">{node.description}</p>}
					</div>
				)}
				<div data-form-fields className="flex flex-col gap-4">
					{node.fields.map((f) =>
						f.type === "switch" ? (
							<div key={f.id} className="flex items-center justify-between gap-4">
								<div className="min-w-0 space-y-0.5">
									{label(f)}
									{f.description && <p className="text-xs text-muted-foreground">{f.description}</p>}
								</div>
								<FieldControl id={`${node.id}-${f.id}`} field={f} onChange={(v, currency) => change(f, v, currency)} onOpen={openTag(node.id, f, emit)} onCreate={createTag(node.id, f, emit)} />
							</div>
						) : (
							<div key={f.id} className="min-w-0 space-y-1.5">
								{label(f)}
								<div className="flex min-h-8 items-center *:w-full *:max-w-full">
									<FieldControl id={`${node.id}-${f.id}`} field={f} onChange={(v, currency) => change(f, v, currency)} onOpen={openTag(node.id, f, emit)} onCreate={createTag(node.id, f, emit)} fill />
								</div>
								{f.description && <p className="text-xs leading-relaxed text-muted-foreground">{f.description}</p>}
							</div>
						),
					)}
				</div>
			</div>
		);
	if (inDialog)
		// Labels in a column of their own, controls lined up beside them and as wide as the
		// dialog allows; descriptions under their control. A titled form is a section of the
		// dialog: its heading stands out from the labels, and a rule sets it off from what's above.
		return (
			<div className={cn("space-y-4", node.title && DIALOG_SECTION)}>
				{(node.title || node.description) && (
					<div className="space-y-1">
						{node.title && <h3 className={DIALOG_SECTION_TITLE}>{node.title}</h3>}
						{node.description && <p className="text-sm text-muted-foreground">{node.description}</p>}
					</div>
				)}
				{/* One label width for every form in a dialog, so forms stacked in it line up; longer
				    labels wrap. */}
				<div data-form-fields className={cn("grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-[7rem_minmax(0,1fr)]", node.title && DIALOG_SECTION_BODY)}>
					{node.fields.map((f) =>
						f.type === "switch" ? (
							// A switch stays beside its label at every width, as in a card or a floating
							// window: across both columns, its label and description at the left.
							<div key={f.id} className="flex items-center justify-between gap-4 sm:col-span-2">
								<div className="min-w-0 space-y-1">
									{label(f, cn("leading-snug", subs[node.fields.indexOf(f)] && SUB_LABEL), subs[node.fields.indexOf(f)])}
									{f.description && <p className="text-xs text-muted-foreground">{f.description}</p>}
								</div>
								<AutoFocus on={!!f.autofocus} className="flex shrink-0">
									<FieldControl id={`${node.id}-${f.id}`} field={f} onChange={(v, currency) => change(f, v, currency)} onOpen={openTag(node.id, f, emit)} onCreate={createTag(node.id, f, emit)} />
								</AutoFocus>
							</div>
						) : f.type === "select" && f.appearance === "cards" ? (
							// Choice cards take the dialog's width, their label (the question) above them.
							<div key={f.id} className="space-y-2.5 sm:col-span-2">
								{label(f, "leading-snug")}
								{f.description && <p className="text-xs text-muted-foreground">{f.description}</p>}
								<AutoFocus on={!!f.autofocus}>
									<FieldControl id={`${node.id}-${f.id}`} field={f} onChange={(v, currency) => change(f, v, currency)} onOpen={openTag(node.id, f, emit)} onCreate={createTag(node.id, f, emit)} />
								</AutoFocus>
							</div>
						) : f.type === "options" && f.columns?.length ? (
							// A grid of options takes the dialog's width, its label above it (`ui.options-columns`).
							<div key={f.id} className="min-w-0 space-y-2 sm:col-span-2">
								<div className="space-y-1">
									{label(f, "leading-snug")}
									{f.description && <p className="text-xs text-muted-foreground">{f.description}</p>}
								</div>
								<AutoFocus on={!!f.autofocus}>
									<FieldControl id={`${node.id}-${f.id}`} field={f} onChange={(v, currency) => change(f, v, currency)} onOpen={openTag(node.id, f, emit)} onCreate={createTag(node.id, f, emit)} fill />
								</AutoFocus>
							</div>
						) : f.type === "environment" ? (
							<div key={f.id} className="space-y-2 sm:col-span-2">
								{label(f)}
								{f.description && <p className="text-sm text-muted-foreground">{f.description}</p>}
								<FieldControl id={`${node.id}-${f.id}`} field={f} onChange={(v, currency) => change(f, v, currency)} onOpen={openTag(node.id, f, emit)} onCreate={createTag(node.id, f, emit)} />
							</div>
						) : (
							<div key={f.id} className="contents">
								{label(f, cn("sm:flex sm:min-h-8 sm:items-center sm:self-start sm:leading-snug sm:break-words", f.type === "textarea" && "sm:items-start sm:pt-2", subs[node.fields.indexOf(f)] && SUB_LABEL), subs[node.fields.indexOf(f)])}
								<AutoFocus on={!!f.autofocus} className="min-w-0 space-y-1.5">
									<div className={cn("flex min-h-8 items-center *:max-w-full", f.type === "textarea" && "*:w-full", (f.type === "tags" || f.type === "color") && "py-1", f.type === "options" && "self-start")}>
										<FieldControl id={`${node.id}-${f.id}`} field={f} onChange={(v, currency) => change(f, v, currency)} onOpen={openTag(node.id, f, emit)} onCreate={createTag(node.id, f, emit)} fill />
									</div>
									{f.description && <p className="text-xs text-muted-foreground">{f.description}</p>}
								</AutoFocus>
							</div>
						),
					)}
				</div>
			</div>
		);
	return (
		<Card>
			{(node.title || node.description) && (
				<CardHeader>
					{node.title && <CardTitle>{node.title}</CardTitle>}
					{node.description && <CardDescription>{node.description}</CardDescription>}
				</CardHeader>
			)}
			<CardContent data-form-fields className="@container/form divide-y">
				{node.fields.map((f) => (
					// Label and control side by side; in a narrow card (a phone) the control goes under
					// its label at full width. Switches stay beside their label.
					<div key={f.id} className={cn("py-4 first:pt-0 last:pb-0", isWide(f) ? "space-y-3" : f.type === "switch" ? "flex items-center justify-between gap-6" : "flex flex-col items-stretch gap-3 @md/form:flex-row @md/form:items-center @md/form:justify-between @md/form:gap-6 @max-md/form:[&>*:last-child]:w-full")}>
						<div className={cn("min-w-0 space-y-1 @md/form:flex-1", f.type === "switch" && "flex-1")}>
							{label(f)}
							{f.description && <p className="text-sm text-muted-foreground">{f.description}</p>}
						</div>
						<FieldControl id={`${node.id}-${f.id}`} field={f} onChange={(v, currency) => change(f, v, currency)} onOpen={openTag(node.id, f, emit)} onCreate={createTag(node.id, f, emit)} />
					</div>
				))}
			</CardContent>
		</Card>
	);
}

/**
 * A field's box. With `on`, its control takes focus when it appears in an open dialog: the
 * dialog opening prefers it to the first field, and a form the plugin swaps in focuses it.
 */
function AutoFocus({ on, className, children }: { on: boolean; className?: string; children: ReactNode }) {
	const box = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!on) return;
		// Children's effects ran first, so an editor control exists by now. When the dialog is
		// just opening, its own open focus comes after this and prefers this field too.
		const el = box.current?.querySelector<HTMLElement>(FIRST_FIELD);
		if (el && box.current?.closest("[role=dialog]")) el.focus({ preventScroll: true });
	}, [on]);
	return (
		<div ref={box} data-autofocus={on || undefined} className={className}>
			{children}
		</div>
	);
}

type FieldValue = string | boolean | number | null | EnvironmentEntry[] | TagValue[] | OptionItem[] | Recurrence | Money;
/**
 * A `field` event. A Keychain-backed field's names its secret (or prefix), so ToolBelt stores what
 * was typed and drops the event rather than hand the value to the plugin if the field changed. A
 * money field's empty amount carries its currency, so a currency picked beside it isn't lost.
 */
const fieldEvent = (form: string, f: Field, value: FieldValue, currency?: string) =>
	payloadFor({
		kind: "field",
		form,
		field: f.id,
		value,
		currency: f.type === "money" && value === null ? currency : undefined,
		secret: f.type === "text" && f.secret !== undefined ? f.secret : f.type === "environment" && f.secretPrefix !== undefined ? f.secretPrefix : undefined,
	});
/** `fill`: as wide as the space it's given (dialog forms), instead of the control's usual width. */
/** A `tags` field's `open`: a pill's text sends it with the pill's key and value. */
/** A `tags` field's `create`, from a key's Add value picker: sends the key, and the typed search as `text`. */
const createTag = (form: string, f: Field, emit: Emit) =>
	f.type === "tags" && f.create && !f.create.disabled ? (key: string, text: string) => emit(f.create!.id, payloadFor({ kind: "action", action: f.create!.id, form, field: f.id, tag: { key }, ...(text ? { text } : {}) })) : undefined;
const openTag = (form: string, f: Field, emit: Emit) => (f.type === "tags" && f.open && !f.open.disabled ? (t: TagValue) => emit(f.open!.id, payloadFor({ kind: "action", action: f.open!.id, form, field: f.id, tag: t })) : undefined);

/** A field's control (`FieldControlOf`), marked when View details has a mark on it (ids are `<form>-<field>`). */
function FieldControl(props: { id: string; field: Field; onChange: (v: FieldValue, currency?: string) => void; onOpen?: (tag: TagValue) => void; onCreate?: (key: string, text: string) => void; fill?: boolean }) {
	const form = props.id.endsWith(`-${props.field.id}`) ? props.id.slice(0, -props.field.id.length - 1) : props.id;
	const mark = useMark((at) => "field" in at && at.form === form && at.field === props.field.id);
	return <Marked mark={mark}><FieldControlOf {...props} /></Marked>;
}

function FieldControlOf({ id, field, onChange, onOpen, onCreate, fill }: { id: string; field: Field; onChange: (v: FieldValue, currency?: string) => void; onOpen?: (tag: TagValue) => void; onCreate?: (key: string, text: string) => void; fill?: boolean }) {
	const readOnly = useContext(ReadOnly);
	// In an `options` grid's cell no label stands beside the control: it names itself.
	const compact = useContext(Compact);
	switch (field.type) {
		case "environment":
            return <EnvironmentEditor value={field.value} onChange={onChange} keychain={field.secretPrefix !== undefined} />;
        case "select":
			if (field.appearance === "cards") return <ChoiceCards id={id} field={field} onChange={onChange} />;
			if (field.appearance === "segmented") return <SegmentedField id={id} field={field} onChange={onChange} />;
			return (
				// Read-only, Radix's own `disabled` too: it opens on pointerdown, which a disabled fieldset doesn't stop.
				<Select value={field.value} onValueChange={onChange} disabled={readOnly}>
					<SelectTrigger id={id} className={fill ? "w-full max-w-sm" : "w-48"}>
						{/* A value no option has (`ui.select-unpicked`): nothing is picked yet. */}
						<SelectValue placeholder="Choose…" />
					</SelectTrigger>
					<SelectContent>
						{field.options.map((o) => (
							<SelectItem key={o.value} value={o.value}>
								{o.description ? (
									<span className="flex flex-col">
										{o.label}
										<span className="text-xs text-muted-foreground">{o.description}</span>
									</span>
								) : (
									o.label
								)}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			);
		case "switch":
			return <Switch id={id} checked={field.value} onCheckedChange={onChange} aria-label={compact ? field.label : undefined} />;
		case "text":
			return <TextField id={id} field={field} onChange={onChange} className={fill ? "w-full" : "w-64"} />;
		case "textarea":
			// Read-only, a Markdown text is its formatted text: the editor isn't a native control a disabled form stops.
			if (readOnly && field.markdown)
				return (
					<div id={id} className="w-full rounded-lg border border-input px-3 py-2 dark:bg-input/30">
						{field.value.trim() ? <Markdown text={field.value} className="space-y-2" /> : <span className="text-sm text-muted-foreground">{field.placeholder || "Empty"}</span>}
					</div>
				);
			return <TextAreaField id={id} field={field} onChange={onChange} />;
		case "datetime":
			return <DateTimeField id={id} field={field} onChange={onChange} />;
		case "color":
			return <ColorField id={id} field={field} onChange={onChange} />;
		case "combobox":
			return <ComboboxField id={id} field={field} onChange={onChange} className={fill ? "w-full" : undefined} />;
		case "tags":
			return <TagsField id={id} field={field} onChange={onChange} onOpen={onOpen} onCreate={onCreate} />;
		case "options":
			return <OptionsField id={id} field={field} onChange={onChange} />;
		case "duration":
			return <DurationField id={id} field={field} onChange={onChange} fill={fill} />;
		case "recurrence":
			return <RecurrenceField id={id} field={field} onChange={onChange} fill={fill} />;
		case "money":
			return <MoneyField id={id} field={field} onChange={onChange} fill={fill} />;
		case "number":
			return <NumberField id={id} field={field} onChange={onChange} fill={fill} />;
	}
}

function TextField({ id, field, onChange, className }: { id: string; field: Extract<Field, { type: "text" }>; onChange: (v: string | null) => void; className?: string }) {
	if (field.secret !== undefined) return <SecretField id={id} field={field} onChange={onChange} className={className} />;
	return <PlainTextField id={id} field={field} onChange={onChange} className={className} />;
}

function PlainTextField({ id, field, onChange, className }: { id: string; field: Extract<Field, { type: "text" }>; onChange: (v: string) => void; className?: string }) {
	const [v, setV] = useState(field.value);
	useEffect(() => setV(field.value), [field.value]);
	// ↵ then leaving is one commit.
	const send = useCommit(field.value, onChange);
	const commit = () => send(v);
	// In a dialog, ↵ also runs its default action, after the value.
	const submit = useContext(EnterSubmit);
	return (
		<Input
			id={id}
			type={field.sensitive ? "password" : "text"}
			className={className}
			value={v}
			placeholder={field.placeholder}
			onChange={(e) => setV(e.target.value)}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
				commit();
				if (submit && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) (e.preventDefault(), submit());
			}}
		/>
	);
}

// ── cards, details, logs, progress ───────────────────────────────────────
const cardTone: Record<Tone, string> = {
	default: "",
	muted: "bg-muted/30",
	success: "border-emerald-500/40",
	warning: "border-amber-500/50 bg-amber-500/5",
	danger: "border-red-500/50 bg-red-500/5",
	info: "border-sky-500/40 bg-sky-500/5",
};

/**
 * A collapsible card's open state (`ui.collapsible-cards`): the person's, kept per surface and
 * card (and drawer row), following the plugin's `open` only when it changes (`cardOpen`).
 */
function useCardOpen(name: string, planned: boolean | undefined, active: boolean): [boolean, () => void] {
	const [kept, setKept] = useUIState<CardOpen | null>(name, null);
	const state = cardOpen(kept, planned);
	useEffect(() => {
		if (active && state !== kept) setKept(state);
	}, [active, state, kept, setKept]);
	const toggle = useCallback(
		() =>
			setKept((prev) => {
				const s = cardOpen(prev, planned);
				return { ...s, open: !s.open };
			}),
		[setKept, planned],
	);
	return [state.open, toggle];
}

/** A collapsible card's children: their height animates open (200 ms) and closed (150 ms). */
function CardCollapse({ id, open, className, children }: { id: string; open: boolean; className: string; children: ReactNode }) {
	return (
		<div id={id} inert={!open} className={cn("grid transition-[grid-template-rows,opacity,margin] ease-out motion-reduce:transition-none", open ? "-mb-1 grid-rows-[1fr] duration-200" : "grid-rows-[0fr] opacity-0 duration-150")}>
			{/* Bottom padding inside the clip, taken back outside while open, keeps the last child's focus ring. */}
			<div className="min-h-0 overflow-hidden">
				<div className={cn("pb-1", className)}>{children}</div>
			</div>
		</div>
	);
}

/** A card's `segments` (`ui.card-segments`): a small bar of marks, which its description puts in words. */
function Segments({ segments }: { segments?: Segment[] }) {
	if (!segments?.length) return null;
	const runs = segmentRuns(segments);
	const merged = segments.length > SEGMENTS_EACH;
	return (
		<span aria-hidden data-segments className={cn("flex shrink-0 items-center gap-0.5", merged && "w-[6.125rem]")}>
			{runs.map((s, i) => (
				<span key={i} style={merged ? { flexGrow: s.count } : undefined} className={cn("block h-[5px] rounded-[2px]", merged ? "min-w-1 basis-0" : "w-2", segmentClass(s))} />
			))}
		</span>
	);
}

/**
 * A drawer section's action with `focus`: goes to that pane element instead of being sent, and
 * with `focusKey` opens a `tags` field's Add picker at that key. False when the element isn't
 * in this pane, and the action is sent as usual.
 */
function focusInThisPane(from: HTMLElement, a: Action): boolean {
	if (!a.focus) return false;
	const box = from.closest("[data-pane]")?.querySelector<HTMLElement>(`[data-pane-id="${CSS.escape(a.focus)}"]`);
	if (!box) return false;
	const add = a.focusKey !== undefined ? box.querySelector<HTMLElement>("[data-tag-add]") : null;
	if (add) {
		// The picker opens at the button that asked for it, not at the field's own Add.
		add.dispatchEvent(new CustomEvent(TAG_ADD_EVENT, { detail: { key: a.focusKey, anchor: from } }));
		return true;
	}
	const el = focusTarget(box);
	if (!el) return false;
	el.scrollIntoView({ block: "nearest" });
	el.focus();
	return true;
}

/**
 * A card's description and its `descriptionAt` (`ui.card-description-at`), written as a history
 * writes times: how long ago within six hours, else the day and time ("Last updated 3h ago",
 * "Last updated yesterday 14:05"), kept current.
 */
function Description({ text, at }: { text?: string; at?: number }) {
	if (at === undefined) return <>{text}</>;
	return <DescriptionAt text={text} at={at} />;
}
function DescriptionAt({ text, at }: { text?: string; at: number }) {
	const now = useNow(30_000);
	const prefs = usePreferences();
	const when = historyRelative(at, now, prefs);
	return (
		<>
			{text ? `${text} ` : ""}
			<time dateTime={new Date(at).toISOString()} title={moment(at, prefs)}>
				{/* After words, "Just now", "Today" and "Yesterday" read lowercase; a date ("Dec 12") keeps its capital. */}
				{text && /^(Just now|Today|Yesterday)\b/.test(when) ? when.charAt(0).toLowerCase() + when.slice(1) : when}
			</time>
		</>
	);
}

/** A drawer section's title (a pane's titled card, a row's details): large enough to find at a glance. */
const DRAWER_SECTION_TITLE = "text-sm font-semibold tracking-[-0.005em] text-foreground";

/**
 * A drawer section's action on its header: a quiet icon button with its label as a tooltip, or
 * `primary` a small filled one, so a section's main action (Add) can't pass for the chevron.
 * `showLabel` (capability `ui.section-button-label`) writes the label beside the icon ("Settle
 * it"): a short label that stays on one line; the header moves the buttons under the title when
 * they don't fit beside it.
 */
export function SectionActionButton({ action: a, onClick }: { action: Action; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void }) {
	if (a.showLabel)
		return (
			<Button
				variant={a.primary ? "default" : "outline"}
				size="xs"
				disabled={a.disabled}
				className={cn("max-w-full whitespace-nowrap", a.primary && "shadow-xs", a.tone === "destructive" && !a.primary && "text-destructive hover:text-destructive")}
				onClick={onClick}
			>
				{a.icon && <Icon name={a.icon} />}
				<span className="truncate">{a.label}</span>
			</Button>
		);
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					variant={a.primary ? "default" : "ghost"}
					size="icon-xs"
					aria-label={a.label}
					disabled={a.disabled}
					className={a.primary ? "rounded-md shadow-xs" : "text-muted-foreground hover:text-foreground"}
					onClick={onClick}
				>
					<Icon name={a.icon ?? "circle"} />
				</Button>
			</TooltipTrigger>
			<TooltipContent>{a.label}</TooltipContent>
		</Tooltip>
	);
}

/** A dialog's section (a titled form or card): ruled off from what's above it, unless it comes first. */
const DIALOG_SECTION = "border-t pt-4 first:border-t-0 first:pt-0";
/** A dialog section's content, set in under its heading. */
const DIALOG_SECTION_BODY = "pl-4 phone:pl-3";
/** A dialog section's heading: a step above the field labels, so the sections read at a glance. */
const DIALOG_SECTION_TITLE = "text-base leading-snug font-semibold tracking-[-0.01em] text-foreground";

/** A titled card in a dialog: a section like a titled form's, not a box in a box. */
/**
 * A card's `icon` before its title (capability `ui.card-icon`): what kind of thing the card holds,
 * in the card's tone when it has one, else muted. Decoration: the title says it in words.
 */
export function CardTitleIcon({ node, className }: { node: Pick<Extract<Node, { type: "card" }>, "icon" | "tone">; className?: string }) {
	if (!node.icon) return null;
	return <Icon name={node.icon} aria-hidden data-card-icon className={cn("size-4 shrink-0", node.tone && node.tone !== "default" ? textClass(node.tone) : "text-muted-foreground", className)} />;
}

/**
 * A card's title dot (capability `ui.card-color`): the `color` field of a form in the same dialog
 * that the card names, picked from the swatches the dot opens. The form doesn't draw that field.
 */
function CardTitleDot({ node, emit }: { node: Extract<Node, { type: "card" }>; emit: Emit }) {
	const hosted = useContext(HostedColors);
	const readOnly = useContext(ReadOnly);
	const mark = useMark((at) => "field" in at && at.form === node.color?.form && at.field === node.color?.field);
	const field = hosted && node.color && drawsTitleDot(node) && hosted.colors.has(hostedKey(node.color.form, node.color.field)) ? cardColorField(node, hosted.forms) : null;
	if (!field || !node.color) return null;
	const form = node.color.form;
	return (
		<span data-card-color data-mark={mark?.kind} className="-my-1 -ml-1 flex shrink-0">
			<ColorDot id={`${form}-${field.id}`} label={field.label} color={field.value} dot="size-3.5" onPick={readOnly ? undefined : (c) => emit("field", fieldEvent(form, field, c))} />
		</span>
	);
}

function DialogSection({ node, emit }: { node: Extract<Node, { type: "card" }>; emit: Emit }) {
	return (
		<section className={cn("space-y-3", DIALOG_SECTION)} data-pane-id={node.id}>
			{(node.title || node.description) && (
				<div className="space-y-1">
					{node.title && (
						<h3 className={cn(DIALOG_SECTION_TITLE, (node.icon || node.color) && "flex items-center gap-2")}>
							<CardTitleDot node={node} emit={emit} />
							<CardTitleIcon node={node} />
							{node.title}
						</h3>
					)}
					{node.description && <p className="text-sm text-muted-foreground">{node.description}</p>}
				</div>
			)}
			<div className={cn("flex flex-col gap-3", DIALOG_SECTION_BODY)}>
				{node.children.map((c, i) => (
					<Render key={i} node={c} emit={emit} />
				))}
			</div>
		</section>
	);
}

function CardNode({ node, emit }: { node: Extract<Node, { type: "card" }>; emit: Emit }) {
	const inDialog = useContext(InDialog);
	const paneRow = useContext(PaneRow);
	return (
		<InCard.Provider value>
			{inDialog && paneRow === undefined && !node.actions?.length && !node.collapsible && !node.boxed ? <DialogSection node={node} emit={emit} /> : <BoxedCard node={node} emit={emit} />}
		</InCard.Provider>
	);
}

function BoxedCard({ node, emit }: { node: Extract<Node, { type: "card" }>; emit: Emit }) {
	const { run, dialog } = useConfirm(emit);
	const [slot, setSlot] = useState<HTMLElement | null>(null);
	const paneRow = useContext(PaneRow);
	const collapsible = !!(node.collapsible && node.id && node.title);
	const [open, toggle] = useCardOpen(`card:${paneRow ?? ""}:${node.id ?? ""}`, node.open, collapsible);
	const contentId = useId();
	// The description in its tone (`descriptionTone`): muted unless the plugin says otherwise.
	const descriptionClass = node.descriptionTone && node.descriptionTone !== "default" ? textClass(node.descriptionTone) : "text-muted-foreground";
	// Drawer sections key children by id, boxes by position (as before collapsing existed).
	const children = node.children.map((c, i) => <Render key={paneRow !== undefined ? ((c as { id?: string }).id ?? `${c.type}${i}`) : i} node={c} emit={emit} />);
	// In a drawer, a card is a titled section, not a box, its content set in beside a dim line
	// where History's and Updates' timelines draw theirs (they keep their own).
	if (paneRow !== undefined) {
		const ruled = !node.children.some((c) => c.type === "history" || c.type === "timeline");
		// Each node is an entry on the rail; a list puts each of its items there instead.
		const body = ruled ? (
			<div data-section-body className="flex flex-col">
				{node.children.map((c, i) => {
					const place = { first: i === 0, last: i === node.children.length - 1 };
					const key = (c as { id?: string }).id ?? `${c.type}${i}`;
					return c.type === "list" ? (
						<RailContext.Provider key={key} value={place}>
							<Render node={c} emit={emit} />
						</RailContext.Provider>
					) : (
						<div key={key} className={cn("relative py-1", RAIL_PAD)}>
							<RailMarks {...place} />
							<Render node={c} emit={emit} />
						</div>
					);
				})}
			</div>
		) : (
			children
		);
		const titleClass = cn("shrink-0", DRAWER_SECTION_TITLE);
		// What the section adds up to, right-aligned against its actions: the bar, then the words.
		const summary = (node.description || node.descriptionAt !== undefined || node.segments?.length) && (
			<span className="ml-auto flex min-w-0 items-center justify-end gap-2 pl-3">
				<Segments segments={node.segments} />
				{(node.description || node.descriptionAt !== undefined) && (
					<span className={cn("truncate text-xs font-normal normal-case", descriptionClass)}>
						<Description text={node.description} at={node.descriptionAt} />
					</span>
				)}
			</span>
		);
		const pinned = node.pinned?.length ? (
			// Under a collapsible title, it starts where the title's text does (past the chevron: 12 px and a 6 px gap).
			<div data-section-pinned className={cn("flex flex-col gap-2", collapsible && "pt-2 pl-[1.125rem]")}>
				{node.pinned.map((c, i) => (
					<Render key={(c as { id?: string }).id ?? `${c.type}${i}`} node={c} emit={emit} />
				))}
			</div>
		) : null;
		return (
			// Spacing and the rule between neighbouring sections: index.css, `[data-drawer-section]`.
			<section className={cn(RAIL_IN_SECTION, !collapsible && "space-y-2")} data-drawer-section data-collapsible={collapsible || undefined} data-pane-id={node.id}>
				{!!(node.title || node.actions?.length) && (
					// A labelled action (`Action.showLabel`) wraps under the title when they don't both fit
					// beside each other: the title side keeps at least 12 rem before the buttons move down.
					<div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
						{collapsible ? (
							// The heading holds the button (a button holds phrasing content only); the whole line opens it.
							<h3 className="flex min-w-0 flex-[1_1_12rem]">
								<button type="button" aria-expanded={open} aria-controls={contentId} onClick={toggle} className="group/toggle -mx-1 flex min-h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 text-left outline-none transition-colors duration-200 hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">
									<ChevronRight aria-hidden className={cn("size-3 shrink-0 text-muted-foreground transition-transform duration-200 ease-out motion-reduce:transition-none group-hover/toggle:text-foreground", open && "rotate-90")} />
									<CardTitleIcon node={node} className="size-3.5" />
									<span className={cn(titleClass, "transition-colors duration-200 group-hover/toggle:text-foreground")}>{node.title}</span>
									{summary}
								</button>
							</h3>
						) : (
							<div className="flex min-w-0 flex-[1_1_12rem] items-center gap-1.5">
								{node.title && <CardTitleIcon node={node} className="size-3.5" />}
								{node.title && <h3 className={titleClass}>{node.title}</h3>}
								{summary}
							</div>
						)}
						{!!node.actions?.length && (
							<div className="ml-auto flex shrink-0 items-center gap-1">
								{node.actions.map((a) => (
									<SectionActionButton key={a.id} action={a} onClick={(e) => focusInThisPane(e.currentTarget, a) || run(a)} />
								))}
							</div>
						)}
					</div>
				)}
				{pinned}
				{collapsible ? (
					<CardCollapse id={contentId} open={open} className="space-y-2 pt-2">
						{body}
					</CardCollapse>
				) : (
					body
				)}
				{dialog}
			</section>
		);
	}
	const hasHeader = !!(node.title || node.description || node.actions?.length);
	const heading = (
		<>
			{node.title && (
				<CardTitle className={cn("text-sm", (node.icon || node.color) && "flex items-center gap-1.5")}>
					<CardTitleDot node={node} emit={emit} />
					<CardTitleIcon node={node} />
					{node.title}
				</CardTitle>
			)}
			{(node.description || node.descriptionAt !== undefined || node.segments?.length) && (
				<CardDescription className={cn("flex items-center gap-2 text-xs", descriptionClass)}>
					<Segments segments={node.segments} />
					<Description text={node.description} at={node.descriptionAt} />
				</CardDescription>
			)}
		</>
	);
	return (
		<CardActionsSlot.Provider value={hasHeader ? slot : null}>
		{/* Clipped, not hidden: a table's sticky details drawer scrolls with the page, not the card. */}
		<Card className={cn("overflow-clip py-4", collapsible ? "gap-0" : "gap-3", cardTone[node.tone ?? "default"])}>
			{hasHeader && (
				<CardHeader className="flex flex-wrap items-start gap-3 px-4">
					{/* The title keeps a readable width; actions that don't fit beside it wrap below. */}
					{collapsible ? (
						<button
							type="button"
							aria-expanded={open}
							aria-controls={contentId}
							onClick={toggle}
							className="group/toggle -m-1 flex min-w-[min(13rem,100%)] flex-1 basis-0 items-start gap-1.5 rounded-md p-1 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
						>
							<ChevronRight aria-hidden className={cn("mt-px size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out motion-reduce:transition-none group-hover/toggle:text-foreground", open && "rotate-90")} />
							{/* Spans: a button holds phrasing content only. */}
							<span className="block min-w-0 space-y-1">
								<span className={cn("font-heading text-sm leading-snug font-medium", node.icon ? "flex items-center gap-1.5" : "block")}>
									<CardTitleIcon node={node} />
									{node.title}
								</span>
								{(node.description || node.descriptionAt !== undefined || node.segments?.length) && (
									<span className={cn("flex items-center gap-2 text-xs", descriptionClass)}>
										<Segments segments={node.segments} />
										<Description text={node.description} at={node.descriptionAt} />
									</span>
								)}
							</span>
						</button>
					) : (
						<div className="min-w-[min(13rem,100%)] flex-1 basis-0 space-y-1">{heading}</div>
					)}
					{/* The card's actions, then the details drawer toggle of a table inside (CardActionsSlot). */}
					<div className={cn("max-w-full flex-wrap items-center gap-2", node.actions?.length ? "flex" : "hidden has-[[data-drawer-toggle]]:flex")}>
						{!!node.actions?.length && <ActionButtons actions={node.actions} onRun={(a) => run(a, { card: node.id })} />}
						<span ref={setSlot} className="contents" />
					</div>
				</CardHeader>
			)}
			{/* `pinned`: shown open or closed, above the children. */}
			{!!node.pinned?.length && (
				<CardContent className={cn("flex flex-col gap-3 px-4", collapsible && "pt-3")}>
					{node.pinned.map((c, i) => (
						<Render key={i} node={c} emit={emit} />
					))}
				</CardContent>
			)}
			{collapsible ? (
				<CardCollapse id={contentId} open={open} className="flex flex-col gap-3 px-4 pt-3">
					{children}
				</CardCollapse>
			) : (
				node.children.length > 0 && <CardContent className="flex flex-col gap-3 px-4">{children}</CardContent>
			)}
			{dialog}
		</Card>
		</CardActionsSlot.Provider>
	);
}

function Details({ items }: { items: Extract<Node, { type: "details" }>["items"] }) {
	return (
		<dl className="grid grid-cols-[minmax(7rem,max-content)_1fr] gap-x-4 gap-y-2 text-sm">
			{items.map((d) => (
				<div key={d.label} className="contents">
					<dt className="text-muted-foreground">{d.label}</dt>
					<dd className={cn("min-w-0 break-words select-text", d.mono && "font-mono text-[0.8rem]", textClass(d.tone ?? "default"))}>{d.value}</dd>
				</div>
			))}
		</dl>
	);
}

/** Command output. With `follow`, stays scrolled to the newest line unless the person scrolled up. */
function Log({ node }: { node: Extract<Node, { type: "log" }> }) {
	const box = useRef<HTMLDivElement>(null);
	const pinned = useRef(true);
	useLayoutEffect(() => {
		const el = box.current;
		if (el && node.follow && pinned.current) el.scrollTop = el.scrollHeight;
	}, [node.lines, node.follow]);
	if (!node.lines.length) return <p className="text-sm text-muted-foreground">{node.empty ?? "No output."}</p>;
	return (
		<div
			ref={box}
			onScroll={(e) => {
				const el = e.currentTarget;
				pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
			}}
			className="max-h-80 overflow-auto rounded-md border bg-muted/40 px-3 py-2 font-mono text-[0.75rem] leading-relaxed select-text"
		>
			{node.lines.map((l, i) => (
				<div key={i} className={cn("break-all whitespace-pre-wrap", textClass(l.tone ?? "default"))}>
					{l.at !== undefined && <span className="mr-2 text-muted-foreground/70">{timeOfDay(l.at, true)}</span>}
					{l.text}
				</div>
			))}
		</div>
	);
}

function ProgressNode({ node }: { node: Extract<Node, { type: "progress" }> }) {
	const known = typeof node.value === "number";
	return (
		<div className="space-y-1.5">
			<div className="flex items-center gap-2 text-xs text-muted-foreground">
				<span className={cn("min-w-0 flex-1 truncate", textClass(node.tone ?? "default"))}>{node.label ?? "Working…"}</span>
				{known && <span className="tabular-nums">{Math.round(node.value! * 100)}%</span>}
				{node.at !== undefined && <Elapsed at={node.at} />}
			</div>
			{known ? (
				<Progress value={Math.max(0, Math.min(1, node.value!)) * 100} />
			) : (
				<div className="relative h-1 w-full overflow-hidden rounded-full bg-muted">
					<div className="absolute inset-y-0 w-1/3 animate-[tb-indeterminate_1.4s_ease-in-out_infinite] rounded-full bg-primary" />
				</div>
			)}
		</div>
	);
}

// ── markdown ─────────────────────────────────────────────────────────────
/** `light`: only paragraphs, lists, emphasis and code (an approval preview): links, headings and the rest as plain text. */
export function Markdown({ text, className, light }: { text: string; className?: string; light?: boolean }) {
	const blocks = useMemo(() => (light ? lightMarkdown(parseMarkdown(text)) : parseMarkdown(text)), [text, light]);
	return <div data-md className={cn("space-y-3 text-sm leading-relaxed break-words select-text", className)}>{blocks.map((b, i) => <MdBlock key={i} b={b} />)}</div>;
}

const headingSize = ["", "text-lg font-semibold", "text-base font-semibold", "text-sm font-semibold", "text-sm font-medium", "text-sm font-medium", "text-xs font-medium uppercase text-muted-foreground"];

function MdBlock({ b }: { b: Block }): ReactNode {
	switch (b.t) {
		case "heading":
			return (
				<div role="heading" aria-level={b.level} className={cn(headingSize[b.level], "pt-1")}>
					<MdInline nodes={b.children} />
				</div>
			);
		case "paragraph":
			return (
				<p>
					<MdInline nodes={b.children} />
				</p>
			);
		case "code":
			return <pre className="overflow-auto rounded-md bg-muted px-3 py-2 font-mono text-[0.75rem]">{b.text}</pre>;
		case "quote":
			return (
				<blockquote className="space-y-3 border-l-2 pl-3 text-muted-foreground">
					{b.children.map((c, i) => (
						<MdBlock key={i} b={c} />
					))}
				</blockquote>
			);
		case "rule":
			return <hr className="border-border" />;
		case "list": {
			const Tag = b.ordered ? "ol" : "ul";
			return (
				<Tag start={b.ordered ? b.start : undefined} className={cn("space-y-1 pl-5", b.ordered ? "list-decimal" : "list-disc")}>
					{b.items.map((item, i) => (
						<li key={i} className="space-y-1 [&>p]:inline">
							{item.map((c, j) => (
								<MdBlock key={j} b={c} />
							))}
						</li>
					))}
				</Tag>
			);
		}
		case "table":
			return (
				<div className="overflow-auto">
					<table className="w-full border-collapse text-left text-xs">
						<thead>
							<tr>
								{b.head.map((c, i) => (
									<th key={i} className="border-b px-2 py-1 font-medium">
										<MdInline nodes={c} />
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{b.rows.map((r, i) => (
								<tr key={i}>
									{r.map((c, j) => (
										<td key={j} className="border-b border-border/50 px-2 py-1">
											<MdInline nodes={c} />
										</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
				</div>
			);
	}
}

function MdInline({ nodes }: { nodes: Inline[] }): ReactNode {
	return nodes.map((n, i) => {
		switch (n.t) {
			case "text":
				return n.text;
			case "code":
				return (
					<code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.8em]">
						{n.text}
					</code>
				);
			case "strong":
				return (
					<strong key={i} className="font-semibold">
						<MdInline nodes={n.children} />
					</strong>
				);
			case "em":
				return (
					<em key={i}>
						<MdInline nodes={n.children} />
					</em>
				);
			case "del":
				return (
					<del key={i}>
						<MdInline nodes={n.children} />
					</del>
				);
			case "link":
				return safeHref(n.href) ? (
					<a
						key={i}
						href={n.href}
						title={n.href}
						className="text-sky-600 underline-offset-2 hover:underline dark:text-sky-400"
						onClick={(e) => {
							e.preventDefault();
							openUrl(n.href);
						}}
					>
						<MdInline nodes={n.children} />
					</a>
				) : (
					<MdInline key={i} nodes={n.children} />
				);
		}
	});
}
