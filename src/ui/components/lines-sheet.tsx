// The sheet of lines (capability `ui.lines`): what every plugin has for the person, in the menu
// bar popover and under "For you" on a paired device. A closed line says what and why now. Opening
// it shows what to read first (a note, a few facts) and only then its buttons, so nothing runs from
// a line that wasn't opened. One line is open at a time. A handled line stays where it was until
// the view starts over (`epoch`), saying what happened, with the plugin's Undo while a toast would
// show it.
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { ArrowUpRight, Check, ChevronRight } from "lucide-react";
import type { LineUrgency, Tone } from "../../shared/protocol";
import type { PluginInfo } from "../../shared/rpc";
import { groupLines, lineTime, nextLineChange, pressing, sheetLines, URGENCY_TITLES, type PopoverSettings, type SheetGroup, type SheetLine } from "../../shared/lines";
import { lineKey, pressLine, undoLine, useLineState, withHandled, type LineTransport } from "@/lib/lines";
import { PluginGlyph, PluginTile } from "@/lib/plugin-icon";
import { itemDomId } from "@/lib/keyboard";
import { Button } from "@/components/ui/button";
import { dotClass, textClass } from "@/renderer/colors";
import { cn } from "@/lib/utils";

export type LinesSheetHandle = {
	/** A key pressed while the sheet has the keyboard; true when it used it. */
	key: (event: KeyboardEvent) => boolean;
};

const URGENCY_TONE: Record<LineUrgency, Tone> = { waiting: "warning", late: "danger", soon: "muted", later: "muted" };

/** The lines the settings let through, each handled one where it was, under their headings. */
export function useSheet(plugins: PluginInfo[], settings: Pick<PopoverSettings, "show" | "plugins">, group: PopoverSettings["group"]) {
	const [now, setNow] = useState(() => Date.now());
	const { handled, notes } = useLineState();
	const all = useMemo(() => plugins.flatMap((p) => p.lines ?? []), [plugins]);
	// Times beside lines stay current, and a coming line turns late when its time passes.
	useEffect(() => {
		const timer = setTimeout(() => setNow(Date.now()), nextLineChange(all, now));
		return () => clearTimeout(timer);
	}, [all, now]);
	const order = useRef<string[]>([]);
	const lines = useMemo(() => withHandled(sheetLines(plugins, settings, now), handled, order.current), [plugins, settings.show, settings.plugins, now, handled]);
	order.current = lines.map((l) => lineKey(l.plugin, l.line.id));
	const groups = useMemo(() => groupLines(lines, group), [lines, group]);
	const live = lines.filter((l) => !Object.hasOwn(handled, lineKey(l.plugin, l.line.id)));
	return { groups, lines, live, handled, notes, now };
}

/** The keyboard's stop after a group's shown lines, standing for its "+N more". */
const moreKey = (group: string) => `more:${group}`;
const isMore = (key: string | null) => !!key?.startsWith("more:");

export function LinesSheet({ plugins, sheet, group, perGroup, transport, onOpen, openFirst, epoch, handle, onEnterHint, keyboard = false, roomy = false, className }: {
	plugins: PluginInfo[];
	sheet: ReturnType<typeof useSheet>;
	group: PopoverSettings["group"];
	perGroup: number;
	transport: LineTransport;
	/** Show a plugin's screen in the window, on a line's item when given. */
	onOpen: (plugin: PluginInfo, line?: SheetLine) => void;
	/** Open the first line when the view starts over. */
	openFirst: boolean;
	/** Changes when the view starts over (the popover opens): selection, open line and folds reset. */
	epoch: number;
	handle?: Ref<LinesSheetHandle>;
	/** What ↵ does now, for a key hint: "Open", the open line's main button, or null with no line selected (or, with `keyboard`, while the list doesn't have focus). */
	onEnterHint?: (hint: string | null) => void;
	/**
	 * The list is one Tab stop that holds the keyboard itself (the popover): ↑/↓ move through the lines,
	 * each group's "+N more" included. The selected line shows only while the list has focus, so
	 * what's highlighted always says where keys go.
	 */
	keyboard?: boolean;
	/** A page for fingers (a paired device) instead of the compact popover: larger text and targets. */
	roomy?: boolean;
	className?: string;
}) {
	const { groups, handled, notes, now } = sheet;
	const [selected, setSelected] = useState<string | null>(null);
	const [open, setOpen] = useState<string | null>(null);
	const [more, setMore] = useState<Set<string>>(() => new Set());
	const [folded, setFolded] = useState<Set<string>>(() => new Set());
	const root = useRef<HTMLDivElement>(null);
	const [focused, setFocused] = useState(false);
	const byId = useMemo(() => new Map(plugins.map((p) => [p.manifest.id, p])), [plugins]);

	const shownIn = useCallback((g: SheetGroup) => (folded.has(g.key) ? [] : group === "none" || more.has(g.key) ? g.lines : g.lines.slice(0, perGroup)), [folded, more, group, perGroup]);
	// The stops the keyboard moves through: shown lines the person hasn't handled, and a group's
	// "+N more" after its lines.
	const keys = useMemo(() => groups.flatMap((g) => {
		const shown = shownIn(g);
		const lines = shown.map((l) => lineKey(l.plugin, l.line.id)).filter((k) => !Object.hasOwn(handled, k));
		return !folded.has(g.key) && shown.length < g.lines.length ? [...lines, moreKey(g.key)] : lines;
	}), [groups, shownIn, handled, folded]);
	const lineOf = useCallback((key: string | null) => groups.flatMap((g) => g.lines).find((l) => lineKey(l.plugin, l.line.id) === key), [groups]);

	// The view starts over: nothing folded, and the first line selected (open, when asked).
	const started = useRef(-1);
	useEffect(() => {
		// Before the plugins' lines arrive there's nothing to open: start with the first that do.
		if (started.current === epoch || !keys.length) return;
		started.current = epoch;
		setMore(new Set());
		setFolded(new Set());
		setSelected(keys[0] ?? null);
		setOpen(openFirst && !isMore(keys[0] ?? null) ? (keys[0] ?? null) : null);
	}, [epoch, keys, openFirst]);
	// A line that went away (its plugin dropped it, or it was handled) passes the selection on.
	useEffect(() => {
		if (selected === null ? keys.length > 0 : !keys.includes(selected)) setSelected(keys[0] ?? null);
		if (open !== null && !keys.includes(open)) setOpen(null);
	}, [keys, selected, open]);
	useEffect(() => {
		if (selected !== null) root.current?.querySelector(`[${isMore(selected) ? "data-more" : "data-line"}="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: "nearest" });
	}, [selected, open]);

	const press = (line: SheetLine, index: number) => {
		const action = line.line.actions?.[index];
		if (!action) return;
		const key = lineKey(line.plugin, line.line.id);
		// The selection moves to the line after the one handled, where the eye already is.
		if (!action.leaves) {
			const at = keys.indexOf(key);
			setSelected(keys[at + 1] ?? keys[at - 1] ?? null);
			setOpen(null);
		}
		void pressLine(transport, line, action);
	};
	// "+N more": the group shows every line, and the first of those it hid takes the selection.
	const showMore = (g: SheetGroup) => {
		const revealed = g.lines.slice(shownIn(g).length).map((l) => lineKey(l.plugin, l.line.id)).find((k) => !Object.hasOwn(handled, k));
		setMore((m) => new Set(m).add(g.key));
		if (revealed) setSelected(revealed);
		setOpen(null);
	};
	const groupOfMore = (key: string) => groups.find((g) => moreKey(g.key) === key);
	// A click on a line or "+N more" leaves the keyboard with the list, as an arrow would.
	const keepFocus = () => { if (keyboard) root.current?.focus({ preventScroll: true }); };
	const openTool = (line: SheetLine) => {
		const plugin = byId.get(line.plugin);
		if (plugin) onOpen(plugin, line);
	};

	const enterLine = lineOf(selected);
	const enterHint = keyboard && !focused ? null : isMore(selected) ? "Show all" : !enterLine ? null : open !== selected ? "Open" : (enterLine.line.actions?.[0]?.label ?? byId.get(enterLine.plugin)?.manifest.name ?? "Open");
	useEffect(() => onEnterHint?.(enterHint), [enterHint, onEnterHint]);

	useImperativeHandle(handle, () => ({
		key: (event) => {
			const at = selected === null ? -1 : keys.indexOf(selected);
			const line = lineOf(selected);
			if (event.key === "z" && event.metaKey && !event.shiftKey && !event.altKey) {
				const undo = Object.entries(handled).reverse().find(([, h]) => h.undo);
				if (!undo) return false;
				undoLine(transport, undo[0]);
				return true;
			}
			if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
				if (!line) return false;
				openTool(line);
				return true;
			}
			if (event.metaKey || event.ctrlKey || event.altKey) return false;
			const more = selected !== null && isMore(selected) ? groupOfMore(selected) : undefined;
			switch (event.key) {
				case "ArrowDown":
				case "ArrowUp": {
					const next = keys[at < 0 ? 0 : at + (event.key === "ArrowDown" ? 1 : -1)];
					if (next === undefined) return keys.length > 0;
					setSelected(next);
					setOpen(null);
					return true;
				}
				case "Home":
				case "End": {
					const next = event.key === "Home" ? keys[0] : keys[keys.length - 1];
					if (next === undefined) return false;
					setSelected(next);
					setOpen(null);
					return true;
				}
				case " ":
					// Space opens or closes the line, as a click does; on "+N more", shows them.
					if (more) { showMore(more); return true; }
					if (!line) return false;
					setOpen(open === selected ? null : selected);
					return true;
				case "ArrowRight":
					if (!line || open === selected) return false;
					setOpen(selected);
					return true;
				case "ArrowLeft":
				case "Escape":
					if (open === null) return false;
					setOpen(null);
					return true;
				case "Enter":
					if (more) { showMore(more); return true; }
					if (!line) return false;
					if (open !== selected) setOpen(selected);
					else if (line.line.actions?.length) press(line, 0);
					else openTool(line);
					return true;
			}
			return false;
		},
	}));

	if (!groups.length)
		return (
			<div className={cn("px-4 py-8 text-center", className)}>
				<div className="text-sm font-semibold">Nothing needs you</div>
				<div className="mt-0.5 text-xs text-muted-foreground">Lines show up here when a tool has something for you.</div>
			</div>
		);

	return (
		<div ref={root} className={cn(keyboard && "outline-none", className)}
			{...(keyboard ? {
				tabIndex: 0, role: "group", "aria-label": "Lines for you", "data-lines-list": "", "data-region-default": "",
				"aria-activedescendant": focused && selected !== null && keys.includes(selected) ? itemDomId("tb-line", selected) : undefined,
				onFocus: (e: React.FocusEvent) => { if (e.target === e.currentTarget) setFocused(true); },
				onBlur: (e: React.FocusEvent) => { if (e.target === e.currentTarget) setFocused(false); },
			} : {})}>
			{groups.map((g, gi) => {
				const live = g.lines.filter((l) => !Object.hasOwn(handled, lineKey(l.plugin, l.line.id)));
				const shown = shownIn(g);
				const rest = folded.has(g.key) ? 0 : g.lines.length - shown.length;
				const plugin = g.plugin !== undefined ? byId.get(g.plugin) : undefined;
				const title = g.urgency ? URGENCY_TITLES[g.urgency] : plugin?.manifest.name;
				return (
					<section key={g.key} aria-label={title} className={cn(gi > 0 && "mt-1 border-t pt-1")}>
						{title !== undefined && (
							<button type="button" tabIndex={-1} aria-expanded={!folded.has(g.key)}
								onClick={() => setFolded((f) => { const next = new Set(f); if (!next.delete(g.key)) next.add(g.key); return next; })}
								className={cn("flex w-full items-center gap-2 rounded-md px-2.5 text-left font-semibold outline-none hover:bg-accent", roomy ? "min-h-10 py-2 text-[15px]" : "py-1 text-[13px]")}>
								<ChevronRight className={cn("size-3 shrink-0 text-muted-foreground/60 transition-transform duration-200 ease-out motion-reduce:transition-none", !folded.has(g.key) && "rotate-90")} />
								{g.urgency ? <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", dotClass(URGENCY_TONE[g.urgency], g.urgency === "later"))} />
									: <PluginGlyph plugin={plugin?.manifest.id} icon={plugin?.manifest.icon} className="size-3.5 shrink-0" />}
								<span className="min-w-0 flex-1 truncate">{title}</span>
								{live.length > 0 && <Count n={live.length} hot={live.some((l) => pressing(l.urgency))} />}
							</button>
						)}
						{shown.map((l) => {
							const key = lineKey(l.plugin, l.line.id);
							const done = Object.hasOwn(handled, key) ? handled[key] : undefined;
							if (done)
								return (
									<div key={key} className={cn("flex items-center gap-2.5 px-2.5 py-1.5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200", roomy ? "min-h-12 text-[15px]" : "min-h-9 text-[13px]")}>
										<span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white"><Check className="size-3" strokeWidth={3} /></span>
										<span className="min-w-0 flex-1 truncate">{done.text} <span className="text-muted-foreground">· {l.line.title}</span></span>
										{done.undo && <Button variant="link" size={roomy ? "default" : "xs"} className={cn("shrink-0 px-0", !roomy && "h-auto")} onClick={() => undoLine(transport, key)}>{done.undo.label}</Button>}
									</div>
								);
							const isOpen = open === key;
							// Highlighted only while the list has the keyboard (the popover), never on a page for fingers.
							const active = keyboard && focused && selected === key;
							const time = lineTime(l.line, now);
							const tool = byId.get(l.plugin);
							const reason = [l.line.reason, time].filter(Boolean).join(" · ");
							return (
								<div key={key} data-line={key} className={cn("rounded-lg", isOpen && "bg-muted/50")}>
									<button type="button" tabIndex={-1} id={keyboard ? itemDomId("tb-line", key) : undefined} aria-expanded={isOpen} data-active={active}
										onClick={() => { setSelected(key); setOpen(isOpen ? null : key); keepFocus(); }}
										className={cn("flex w-full items-start gap-2.5 rounded-lg px-2.5 text-left outline-none hover:bg-accent data-[active=true]:bg-selected data-[active=true]:text-selected-foreground", roomy ? "py-2.5" : "py-1.5")}>
										{group !== "tool" && <PluginTile plugin={tool?.manifest.id} icon={tool?.manifest.icon} className="mt-0.5 size-5 rounded-md" iconClassName="size-3" />}
										<span className="min-w-0 flex-1">
											<span className={cn("block font-medium", roomy ? "text-[15px] leading-5" : "truncate text-[13px] leading-5")}>{l.line.title}</span>
											{reason && <span className={cn("block", roomy ? "text-[13px]" : "truncate text-xs", textClass(URGENCY_TONE[l.urgency]))}>{reason}</span>}
										</span>
										{l.line.tag && <span className="mt-0.5 max-w-24 shrink-0 truncate rounded-full bg-muted px-1.5 py-px text-[11px] text-muted-foreground">{l.line.tag}</span>}
										<ChevronRight aria-hidden="true" className={cn("mt-1 size-3.5 shrink-0 text-muted-foreground/60 transition-transform duration-200 ease-out motion-reduce:transition-none", isOpen && "rotate-90")} />
									</button>
									{Object.hasOwn(notes, key) && <div role="status" className={cn("px-2.5 pb-1.5 text-xs", group !== "tool" && "pl-10", textClass("warning"))}>{notes[key].text}</div>}
									<div className={cn("grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none", isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
										<div className="min-h-0 overflow-hidden" inert={!isOpen}>
											<div className={cn("space-y-2 px-2.5 pb-2.5 pt-1", group !== "tool" && "pl-10", roomy && "text-[14px]")}>
												{l.line.detail?.note && <p className={cn("whitespace-pre-line rounded-md bg-background/70 px-2.5 py-2 leading-relaxed", roomy ? "text-[14px]" : "text-xs")}>{l.line.detail.note}</p>}
												{l.line.detail?.facts && (
													<dl className={cn("grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5", roomy ? "text-[14px]" : "text-xs")}>
														{l.line.detail.facts.map((f, i) => (
															<div key={i} className="contents">
																<dt className="text-muted-foreground">{f.label}</dt>
																<dd className="min-w-0 break-words">{f.value}</dd>
															</div>
														))}
													</dl>
												)}
												<div className="flex flex-wrap items-center gap-1.5 pt-0.5">
													{l.line.actions?.map((a, i) => (
														<Button key={a.id} size={roomy ? "lg" : "sm"} variant={i === 0 ? "default" : "secondary"} onClick={() => press(l, i)}
															title={a.leaves ? "Opens where this is done" : undefined}>
															{a.label}
															{a.leaves && <ArrowUpRight aria-hidden="true" />}
														</Button>
													))}
													{tool && (
														<Button size={roomy ? "lg" : "sm"} variant="ghost" className="ml-auto text-muted-foreground" onClick={() => openTool(l)} title={`Show this in ${tool.manifest.name}`}>
															{tool.manifest.name}
															<ArrowUpRight aria-hidden="true" />
														</Button>
													)}
												</div>
											</div>
										</div>
									</div>
								</div>
							);
						})}
						{rest > 0 && (
							<button type="button" tabIndex={-1} id={keyboard ? itemDomId("tb-line", moreKey(g.key)) : undefined} data-active={keyboard && focused && selected === moreKey(g.key)} data-more={moreKey(g.key)}
								onClick={() => { showMore(g); keepFocus(); }}
								className={cn("block w-full rounded-md px-2.5 text-left text-muted-foreground outline-none hover:bg-accent hover:text-foreground data-[active=true]:bg-selected data-[active=true]:text-selected-foreground", roomy ? "min-h-10 py-2 text-[13px]" : "py-1 text-xs", group !== "tool" && "pl-10")}>
								+{rest} more
							</button>
						)}
					</section>
				);
			})}
		</div>
	);
}

/** A small count; `hot` when something in it needs the person now. */
export function Count({ n, hot, className }: { n: number; hot?: boolean; className?: string }) {
	return <span className={cn("inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums", hot ? "bg-amber-500 text-black" : "bg-muted text-muted-foreground", className)}>{n}</span>;
}
