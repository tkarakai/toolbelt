// The `history` node (capability `ui.history`; docs/plugins.md, "The history element"): a row's
// records as the host filled them, newest first, down a rail like a timeline, a stretch of it for each day under its heading.
// Each record is one line: its dot says who made it (you solid, a paired device hollow, each agent
// in a color of its own), then the field, the new value and when. A line opens to the old value
// (struck through) above the new one, with Revert for records the host marked `revertible` (the
// Mac's screens only), a host action: it asks first, then reverts the record through the `history`
// request and says how it went, here (the popover has no toasts). The legend above names the dots,
// counts each actor's changes and is the Who filter: the loaded records filter at once, and older
// ones are paged from the host already filtered. "Show more" pages older records (`rowHistory`).
// Read-only mode (View details) shows the records and the legend without Revert, paging or filtering.
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Loader2, RotateCcw } from "lucide-react";
import type { FilledHistory, HistoryNodeRecord } from "../../shared/protocol";
import { actorGroup, matchesActors, sortActorGroups, type HistoryActorCount, type HistoryActorFilter, type HistoryActorGroup, type RevertResult } from "../../shared/history";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SurfaceContext } from "@/lib/uistate";
import { rpc } from "@/lib/store";
import { byWho, mergeRecords, recordText, revertOutcome, revertText, shown } from "@/lib/history-names";
import { relative, useNow } from "@/lib/time";
import { PaneRow } from "./compose";
import { ReadOnly } from "./read-only";
import { ENTERING, enterStyle, LEAVING, leavingProps, useRowMotion } from "./row-motion";
import { RAIL_PAD, RAIL_PULL, RailMarks } from "./Rail";
import { historyStart } from "./pure";

type Shown = HistoryNodeRecord & { id: number };

/** A group as the legend names it: the agent's client, or the people's groups. */
const groupLabel = (g: HistoryActorGroup) => (g === "you" ? "You" : g === "devices" ? "Paired devices" : g.slice("agent:".length));

/** Agents' dots, by their order in the legend: a color each, every other one square, so two agents differ by more than hue. */
const AGENT_DOTS = ["bg-blue-600 dark:bg-blue-400", "rounded-[2px] bg-teal-600 dark:bg-teal-400", "bg-violet-600 dark:bg-violet-400", "rounded-[2px] bg-amber-600 dark:bg-amber-400", "bg-rose-600 dark:bg-rose-400", "rounded-[2px] bg-blue-600 dark:bg-blue-400"];

/** A group's dot: you solid, paired devices hollow, agents in their colors. */
function dotClass(group: HistoryActorGroup, groups: readonly HistoryActorGroup[]) {
	if (group === "you") return "bg-foreground";
	if (group === "devices") return "border-2 border-foreground bg-background";
	const at = groups.filter((g) => g.startsWith("agent:")).indexOf(group);
	return AGENT_DOTS[(at < 0 ? 0 : at) % AGENT_DOTS.length]!;
}

const DAY = 86_400_000;
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
/** The day a record falls under: "Today", "Yesterday", "28 Nov" (with the year when it isn't this one). */
function dayLabel(at: number, now: number) {
	if (sameDay(at, now)) return "Today";
	if (sameDay(at, now - DAY)) return "Yesterday";
	const d = new Date(at);
	return d.toLocaleDateString([], { day: "numeric", month: "short", ...(d.getFullYear() !== new Date(now).getFullYear() ? { year: "numeric" } : {}) });
}
/** When, beside a record under its day: how long ago for the last six hours, else the time of day. */
const timeLabel = (at: number, now: number) => (now - at < 6 * 3_600_000 ? relative(at, now) : new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));

/** A record's line: what it names (the field, or that something was added or removed) and the value it shows closed. */
function lineOf(r: HistoryNodeRecord, creates = false): { label: string; value?: string; gone?: boolean } {
	// The record that added the row itself is where its history starts (`created`).
	if (creates) return { label: "Created" };
	if (r.kind === "add") return { label: r.field ? `Added ${r.field}` : "Added", ...(r.to ? { value: r.to } : {}) };
	if (r.kind === "remove") return { label: r.field ? `Removed ${r.field}` : "Removed", ...(r.from ? { value: r.from, gone: true } : {}) };
	return { label: r.field ?? "Changed", value: shown(r.to) };
}

const STROKE = { fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** "Becomes", on a closed line between the field and its new value. */
function Arrow() {
	return (
		<svg aria-hidden viewBox="0 0 14 9" className="mx-1 inline-block h-[9px] w-3.5 align-baseline text-muted-foreground" {...STROKE}>
			<path d="M1 4.5h11.5M9 1l3.5 3.5L9 8" />
		</svg>
	);
}

/**
 * From the old value's first line down to the new value's, in the gutter left of both: a curve
 * that leaves the old value, runs down and turns into the new one. Its ends keep their shape and
 * the middle stretches when the old value wraps.
 */
function Curve() {
	return (
		<span aria-hidden className="absolute top-2.5 -bottom-2.5 -left-[1.1875rem] flex w-3.5 flex-col text-muted-foreground">
			<svg viewBox="0 0 14 9" className="h-[9px] w-3.5 flex-none overflow-visible" {...STROKE}>
				<path d="M10 0Q4 4 4 9" />
			</svg>
			<span className="ml-[3.3px] min-h-0 w-[1.4px] flex-1 bg-current" />
			<svg viewBox="0 0 14 9" className="h-[9px] w-3.5 flex-none overflow-visible" {...STROKE}>
				<path d="M4 0Q4 5 10 9" />
				<path d="M-4 -3.2 0 0-4 3.2" transform="translate(10 9) rotate(34)" />
			</svg>
		</span>
	);
}

/**
 * A day's heading: the header of that day's records, out at the rail (under the section title's
 * first letter) rather than set in with them. Each day is its own stretch of the rail, so the
 * line stops at the day's last record and starts again at the next day's first.
 */
function DayHeading({ label, first }: { label: string; first: boolean }) {
	return <div className={cn("pb-0.5 pl-[calc(var(--rail-x,0.6875rem)-0.1875rem)] text-[0.6875rem] font-medium text-muted-foreground", RAIL_PULL, !first && "pt-3")}>{label}</div>;
}

/** Where a row's history starts (`created`): "Created" at its time, under its day, the line's last entry. */
function CreatedEntry({ at, now, first, newDay }: { at: number; now: number; first: boolean; newDay: boolean }) {
	return (
		<li data-created title={new Date(at).toLocaleString()} className={cn("relative", RAIL_PAD)}>
			{newDay && <DayHeading label={dayLabel(at, now)} first={first} />}
			<div className={cn("relative", RAIL_PULL, RAIL_PAD)}>
				{/* Hollow: the row came to be here; who made it isn't recorded. */}
				<RailMarks first={first || newDay} last dot="border border-muted-foreground bg-background" />
				<div className="-ml-1 flex w-[calc(100%+0.25rem)] min-w-0 items-baseline gap-2 py-1.5 pr-1.5 pl-1 text-sm">
					<span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">Created</span>
					<time dateTime={new Date(at).toISOString()} className="shrink-0 text-xs text-muted-foreground tabular-nums">
						{timeLabel(at, now)}
					</time>
					<span aria-hidden className="w-3.5 shrink-0" />
				</div>
			</div>
		</li>
	);
}

export function HistoryTimeline({ node }: { node: FilledHistory }) {
	const key = useContext(SurfaceContext);
	const slash = key.indexOf("/");
	const plugin = key.slice(0, slash);
	const surface = key.slice(slash + 1);
	const readOnly = useContext(ReadOnly);
	const inPane = useContext(PaneRow) !== undefined;
	const records = Array.isArray(node.records) ? node.records : [];
	// Older pages the person loaded, and records the node showed since (so none fall in between).
	const [older, setOlder] = useState<HistoryNodeRecord[]>([]);
	const [olderMore, setOlderMore] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// A page was loaded: `olderMore` says whether older records follow, not the node.
	const [paged, setPaged] = useState(false);
	const kept = useRef(new Map<number, HistoryNodeRecord>());
	// Who (the filter): none shows everyone. `rowActors`: everyone in the row's whole history, once the host said.
	const [who, setWho] = useState<HistoryActorFilter[]>([]);
	const [rowActors, setRowActors] = useState<HistoryActorCount[]>([]);
	// The lines the person opened, by record id.
	const [opened, setOpened] = useState<Set<number>>(new Set());
	const now = useNow(30_000);
	const filtering = who.length > 0;
	// Pages asked for under another filter or row are dropped when they land.
	const generation = useRef(0);
	const restart = () => {
		generation.current++;
		setOlder([]);
		setOlderMore(false);
		setPaged(false);
		setLoading(false);
		kept.current.clear();
		setError(null);
	};
	useEffect(() => {
		restart();
		setWho([]);
		setRowActors([]);
		setOpened(new Set());
	}, [node.row, key]);
	// A history that was deleted starts again from the node.
	useEffect(() => {
		if (!records.length && older.length) restart();
	}, [records.length, older.length]);
	if (older.length) for (const r of records) kept.current.set(r.id, r);
	const all = useMemo(() => {
		const loaded = older.length ? mergeRecords([...kept.current.values(), ...records], older) : records;
		return who.length ? loaded.filter((r) => matchesActors(r.by, who)) : loaded;
	}, [records, older, who]);
	// Filtered, the node's 20 newest aren't a page of the filter's: older ones come from the host.
	const more = paged ? olderMore : node.more === true && !filtering;

	const page = (before: number | undefined, actors: HistoryActorFilter[]) => rpc.request.rowHistory({ plugin, surface, row: node.row, ...(before !== undefined ? { before } : {}), ...(actors.length ? { actors } : {}) });
	// With older records than the node holds, the host says who else changed the row and how often
	// (again when the row gets a new record).
	const newest = records[0]?.id;
	useEffect(() => {
		if (readOnly || node.more !== true) return;
		let live = true;
		page(undefined, []).then(
			(p) => live && setRowActors(p.actors),
			() => {},
		);
		return () => void (live = false);
	}, [node.row, key, node.more, readOnly, newest]);
	const groups = useMemo(() => sortActorGroups([...records, ...older].map((r) => actorGroup(r.by)).concat(rowActors.map((a) => a.group), who as HistoryActorGroup[])), [records, older, rowActors, who]);
	// How many changes each made: the node's records are the whole history unless older ones follow, and then the host counted.
	const counts = useMemo(() => {
		const out = new Map<HistoryActorGroup, number>();
		if (node.more !== true) for (const r of records) out.set(actorGroup(r.by), (out.get(actorGroup(r.by)) ?? 0) + 1);
		else for (const a of rowActors) out.set(a.group, a.count);
		return out;
	}, [records, rowActors, node.more]);
	const toggleWho = (group: HistoryActorGroup) => {
		const values = who.includes(group) ? who.filter((w) => w !== group) : [...who, group];
		restart();
		setWho(values);
		if (!values.length || node.more !== true) return;
		// The filter's first page, from the newest record: the node's records may hold none of theirs.
		const g = generation.current;
		setLoading(true);
		page(undefined, values)
			.then((p) => {
				if (g !== generation.current) return;
				setOlder(p.records);
				setOlderMore(p.more);
				setPaged(true);
				setRowActors(p.actors);
			})
			.catch((e) => g === generation.current && setError(e instanceof Error ? e.message : String(e)))
			.finally(() => g === generation.current && setLoading(false));
	};

	const list = useRef<HTMLOListElement>(null);
	const items = useMemo(() => all.map((r) => ({ ...r, key: String(r.id), id: String(r.id), record: r })), [all]);
	const motion = useRowMotion(items, { container: list, attr: "data-record" });

	const showMore = async () => {
		const last = all.at(-1);
		if (!last) return;
		const g = generation.current;
		setLoading(true);
		setError(null);
		try {
			const next = await page(last.id, who);
			if (g !== generation.current) return;
			for (const r of records) kept.current.set(r.id, r);
			setOlder((o) => [...o, ...next.records]);
			setOlderMore(next.more);
			setPaged(true);
			setRowActors(next.actors);
		} catch (e) {
			if (g === generation.current) setError(e instanceof Error ? e.message : String(e));
		} finally {
			if (g === generation.current) setLoading(false);
		}
	};

	const [asking, setAsking] = useState<Shown | null>(null);
	// Shown while the dialog closes, too.
	const lastAsked = useRef<Shown | null>(null);
	if (asking) lastAsked.current = asking;
	const target = asking ?? lastAsked.current;
	const [busy, setBusy] = useState(false);
	const [refusal, setRefusal] = useState<string | null>(null);
	const [status, setStatus] = useState<string | null>(null);
	useEffect(() => {
		if (!status) return;
		const t = setTimeout(() => setStatus(null), 6000);
		return () => clearTimeout(t);
	}, [status]);
	const revert = async () => {
		if (!asking) return;
		setBusy(true);
		setRefusal(null);
		const result = (await rpc.request.history({ kind: "revert", plugin, seq: asking.seq, record: asking.id }).catch((e: unknown): RevertResult => ({ ok: false, error: e instanceof Error ? e.message : String(e), reverted: [], failed: [] }))) as RevertResult;
		setBusy(false);
		const outcome = revertOutcome(result);
		if (outcome.ok) {
			setAsking(null);
			setStatus(asking.field ? `Reverted ${asking.field}.` : outcome.text);
		} else setRefusal(outcome.text);
	};

	// `created` (`ui.history-created`): the history ends where the row began, once the oldest
	// record is in (and no Who filter hides anyone). A record that added the row is that start.
	const { createdBy, origin } = historyStart(all, node.created, !more && !filtering);
	const empty = filtering ? (loading ? "Reading changes…" : `No changes by ${who.map((w) => groupLabel(w as HistoryActorGroup)).join(" or ")}.`) : (node.empty ?? "No changes recorded yet.");
	// One actor's history has nothing to choose between: its legend only names the dot.
	const canFilter = !readOnly && (groups.length > 1 || filtering);
	const chip = "inline-flex h-6 max-w-full items-center gap-1.5 rounded-full border px-2 text-xs";
	return (
		<section aria-label={node.title ?? "History"} className="min-w-0 space-y-1.5">
			{node.title && <h3 className="px-1 text-xs font-medium text-muted-foreground">{node.title}</h3>}
			{groups.length > 0 && (
				<div role={canFilter ? "group" : undefined} aria-label={canFilter ? "Show changes by" : undefined} className="flex min-w-0 flex-wrap items-center gap-1.5 px-1 pb-0.5">
					{groups.map((g) => {
						const inside = (
							<>
								<span aria-hidden className={cn("size-2 shrink-0 rounded-full", dotClass(g, groups))} />
								<span className="truncate">{groupLabel(g)}</span>
								{counts.has(g) && <span className="text-muted-foreground tabular-nums [[aria-pressed=true]_&]:text-inherit [[aria-pressed=true]_&]:opacity-70">{counts.get(g)}</span>}
							</>
						);
						return canFilter ? (
							<button
								key={g}
								type="button"
								data-view-control
								data-who={g}
								aria-pressed={who.includes(g)}
								onClick={() => toggleWho(g)}
								className={cn(
									chip,
									"outline-none transition-[color,background-color,border-color,opacity] duration-200 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-transparent aria-pressed:bg-selected aria-pressed:text-selected-foreground",
									filtering && !who.includes(g) && "opacity-60",
								)}
							>
								{inside}
							</button>
						) : (
							<span key={g} className={chip}>
								{inside}
							</span>
						);
					})}
					{loading && filtering && !paged && <Loader2 aria-hidden className="size-3.5 animate-spin text-muted-foreground" />}
				</div>
			)}
			<p role="status" aria-live="polite" className={cn("px-1 text-xs text-emerald-700 dark:text-emerald-400", !status && "sr-only")}>
				{status}
			</p>
			{!all.length && origin === undefined ? (
				<p className={cn("px-1 text-muted-foreground", inPane ? "text-xs" : "text-sm")}>{empty}</p>
			) : (
				<ol ref={list} aria-label={node.title ?? "History"} className="relative flex flex-col">
					{motion.rows.map((item, i) => {
						const r = item.record;
						const canRevert = !readOnly && r.revertible === true && !r.reverted && !item.leaving;
						const line = lineOf(r, r.id === createdBy);
						// A change opens to its old value; anything else only when there's a Revert to reach.
						const opens = r.kind === "change" || canRevert;
						const open = opens && opened.has(r.id);
						const detailsId = `${key}-${node.row}-record-${r.id}`;
						const day = dayLabel(r.at, now);
						const newDay = i === 0 || dayLabel(motion.rows[i - 1]!.record.at, now) !== day;
						// The day's last record ends its stretch of the rail (the next day's heading interrupts it).
						const next = motion.rows[i + 1]?.record.at ?? origin;
						const dayEnds = next === undefined || dayLabel(next, now) !== day;
						const lineClass = "-ml-1 flex w-[calc(100%+0.25rem)] min-w-0 items-baseline gap-2 rounded-md py-1.5 pr-1.5 pl-1 text-left text-sm";
						const inside = (
							<>
								<span className={cn("min-w-0 flex-1", open ? "break-words" : "truncate", r.reverted && "opacity-50")}>
									<span className="sr-only">{byWho(r.by)}: </span>
									<span className="text-xs text-muted-foreground">{line.label}</span>
									{/* Opened, the line names only the field: the values are below. */}
									{!open && line.value !== undefined && (
										<>
											<Arrow />
											<span className={cn(line.gone && "text-muted-foreground line-through decoration-muted-foreground/70")}>{line.value}</span>
										</>
									)}
								</span>
								{r.reverts && <span className="shrink-0 rounded-sm bg-muted px-1 py-px text-[0.6875rem] font-medium text-muted-foreground">Revert</span>}
								{r.reverted && <span className="shrink-0 rounded-sm bg-muted px-1 py-px text-[0.6875rem] font-medium text-muted-foreground">Reverted</span>}
								<time dateTime={new Date(r.at).toISOString()} className="shrink-0 text-xs text-muted-foreground tabular-nums">
									{timeLabel(r.at, now)}
								</time>
								{opens ? (
									<ChevronRight aria-hidden className={cn("size-3.5 shrink-0 self-center text-muted-foreground/70 transition-transform duration-200 motion-reduce:transition-none", open && "rotate-90")} />
								) : (
									<span aria-hidden className="w-3.5 shrink-0" />
								)}
							</>
						);
						return (
							<li
								key={item.id}
								{...(item.leaving ? leavingProps : motion.entering.has(item.id) ? { style: enterStyle } : {})}
								data-record={item.id}
								title={`${byWho(r.by)} · ${new Date(r.at).toLocaleString()}`}
								className={cn("relative", RAIL_PAD, item.leaving ? LEAVING : motion.entering.has(item.id) && ENTERING)}
							>
								{newDay && <DayHeading label={day} first={i === 0} />}
								<div className={cn("relative", RAIL_PULL, RAIL_PAD)}>
									<RailMarks first={newDay} last={dayEnds} dot={dotClass(actorGroup(r.by), groups)} />
									{opens ? (
										<button
											type="button"
											aria-expanded={open}
											aria-controls={detailsId}
											onClick={() => setOpened((o) => new Set(o.has(r.id) ? [...o].filter((id) => id !== r.id) : [...o, r.id]))}
											className={cn(lineClass, "outline-none transition-colors duration-200 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring")}
										>
											{inside}
										</button>
									) : (
										<div className={lineClass}>{inside}</div>
									)}
									{opens && (
										<div id={detailsId} inert={!open} className={cn("grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
											<div className="min-h-0 overflow-hidden">
												<div className={cn("pt-0.5 pr-1.5 pb-2.5 text-sm break-words", r.kind === "change" ? "pl-5" : "pl-0", r.reverted && "opacity-50")}>
													{r.kind === "change" && (
														<div className="relative text-muted-foreground">
															<Curve />
															{r.from === undefined || r.from === "" ? shown(r.from) : <s className="decoration-muted-foreground/70">{r.from}</s>}
														</div>
													)}
													<div className="flex min-w-0 items-start gap-1.5">
														<span className={cn("min-w-0 flex-1", line.gone && "text-muted-foreground line-through decoration-muted-foreground/70")}>{r.kind === "change" ? shown(r.to) : (line.value ?? "")}</span>
														{canRevert && (
															<Button type="button" variant="outline" size="xs" className="-mt-0.5 shrink-0 text-muted-foreground hover:text-foreground" onClick={() => (setRefusal(null), setAsking(r as Shown))}>
																<RotateCcw />
																Revert
															</Button>
														)}
													</div>
												</div>
											</div>
										</div>
									)}
								</div>
							</li>
						);
					})}
					{origin !== undefined && <CreatedEntry at={origin} now={now} first={!motion.rows.length} newDay={!motion.rows.length || dayLabel(motion.rows.at(-1)!.record.at, now) !== dayLabel(origin, now)} />}
				</ol>
			)}
			{error && <p role="alert" className="px-1 text-xs break-words text-destructive">{error}</p>}
			{more && !readOnly && (
				<Button type="button" variant="ghost" size="xs" className="ml-6 text-muted-foreground" disabled={loading} onClick={() => void showMore()}>
					{loading && <Loader2 className="animate-spin" />}
					Show more
				</Button>
			)}
			<Dialog open={!!asking} onOpenChange={(o) => !o && !busy && setAsking(null)}>
				<DialogContent className="sm:max-w-sm">
					<DialogHeader>
						<DialogTitle icon={<RotateCcw className="size-5" />}>Revert this change?</DialogTitle>
						<DialogDescription>{target ? revertText(target) : ""} The revert is a change of its own, so it can be reverted too.</DialogDescription>
					</DialogHeader>
					{target && (
						<p className="rounded-lg border bg-muted/30 px-3 py-2 text-sm break-words">
							<span className="text-muted-foreground">{byWho(target.by)} · </span>
							{recordText(target)}
						</p>
					)}
					{refusal && (
						<p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm break-words text-destructive">
							{refusal}
						</p>
					)}
					<DialogFooter>
						<Button variant="outline" autoFocus aria-keyshortcuts="Escape" disabled={busy} onClick={() => setAsking(null)}>
							{refusal ? "Close" : "Cancel"}
						</Button>
						{!refusal && (
							<Button disabled={busy} onClick={() => void revert()}>
								{busy && <Loader2 className="animate-spin" />}
								{busy ? "Reverting…" : "Revert"}
							</Button>
						)}
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</section>
	);
}
