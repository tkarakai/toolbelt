// The History screen (docs/architecture.md, "History"), in the Mac's main window, with its two tabs
// in a second sidebar: Changes (the change journal newest first, searchable and filtered by plugin,
// who, result, kind and time, and breaks the journal's start check found) and Restore (each
// plugin's snapshots with Restore…). Settings → Plugins has each plugin's history size,
// Delete history… and the size cap (`HistorySettings`). Paired devices get history later.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ChevronRight, History as HistoryIcon, Loader2, RotateCcw, Search, Trash2, X } from "lucide-react";
import { Button } from "./components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "./components/ui/input-group";
import { TimeRangeFilter, rangeBounds, type TimeRange } from "./components/time-range-filter";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./components/ui/table";
import { SettingsGroup, SettingsRow } from "./components/settings-layout";
import { Icon } from "./lib/icon";
import { cn } from "./lib/utils";
import { agentAudit, historyListeners, rpc } from "./lib/store";
import { AROUND_MS, openActivity } from "./lib/activity-link";
import { OPERATION_LABELS, type AuditRecord } from "../shared/agents";
import { relative, useNow } from "./lib/time";
import { humanize, recordText, revertOutcome, rowsText, what } from "./lib/history-names";
import { pillClass } from "./renderer/colors";
import { ENTERING, enterStyle } from "./renderer/row-motion";
import { ACTIVE_QUERY, FilterMenu } from "./renderer/Render";
import { overlayOpen, ownsKey, useRovingFocus, useWindowKeys } from "./lib/keyboard";
import { DateTimeField } from "./renderer/DateTimeField";
import { isoDate } from "./renderer/datetime";
import {
	CAP_CHOICES,
	formatBytes,
	type HistoryActorFilter,
	type HistoryEntriesFilter,
	type HistoryEntriesPage,
	type HistoryEntry,
	type HistoryKind,
	type HistoryOutcome,
	type HistoryOverview,
	type HistoryPlugin,
	type HistoryRecord,
	type HistoryRecordsPage,
	type HistoryRequest,
	type RevertResult,
	type RestorePoint,
	type RestorePreview,
	type RestoreResult,
} from "../shared/history";

const PAGE = 50;
const PARTLY = { label: "Partly done", tone: "warning" as const };
const OUTCOMES: Record<HistoryEntry["outcome"], { label: string; tone: "success" | "warning" | "danger" | "default" }> = {
	ok: { label: "Done", tone: "success" },
	"not-handled": { label: "Not handled", tone: "default" },
	error: { label: "Failed", tone: "danger" },
	"no-answer": { label: "No answer", tone: "warning" },
};
/** The Changes list's result filter (not-handled entries aren't listed). */
const RESULT_FILTER: { value: HistoryOutcome; label: string; dot: "success" | "danger" | "warning" }[] = [
	{ value: "ok", label: "Done", dot: "success" },
	{ value: "error", label: "Failed or partly done", dot: "danger" },
	{ value: "no-answer", label: "No answer", dot: "warning" },
];
const KIND_FILTER: { value: HistoryKind; label: string; section: string }[] = [
	{ value: "write", label: "Edits", section: "Changes" },
	{ value: "external", label: "Reached outside", section: "Changes" },
	{ value: "destructive", label: "Destructive", section: "Changes" },
	{ value: "revert", label: "Reverts", section: "ToolBelt" },
	{ value: "restore", label: "Restores", section: "ToolBelt" },
];
const REASONS: Record<RestorePoint["reason"], string> = { change: "after changes", start: "when it started", restore: "before a restore", upgrade: "before an upgrade" };

const ask = <T,>(req: HistoryRequest) => rpc.request.history(req) as Promise<T>;

/** "Tue 14:05", or with the date when it isn't this week: "12 Nov 14:05". */
export function when(at: number) {
	const d = new Date(at);
	const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
	const days = (Date.now() - at) / 86_400_000;
	if (days < 6 && days > -1) return `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
	return `${d.toLocaleDateString([], { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) })} ${time}`;
}

/** Who made a change, in words. */
function who(actor: HistoryEntry["actor"]) {
	if (actor.kind === "agent") return actor.client;
	if (actor.via === "remote") return actor.device ?? "A paired device";
	return actor.via === "popover" ? "You (menu bar)" : "You";
}

/** The overview, reloaded when the history changes and every 15 s while shown. */
export function useHistoryOverview(): [HistoryOverview | null, () => void, string | null] {
	const [overview, setOverview] = useState<HistoryOverview | null>(null);
	const [error, setError] = useState<string | null>(null);
	const load = useCallback(() => {
		ask<HistoryOverview>({ kind: "overview" }).then(
			(o) => (setOverview(o), setError(null)),
			(e) => setError(e instanceof Error ? e.message : String(e)),
		);
	}, []);
	useEffect(() => {
		load();
		historyListeners.add(load);
		const timer = setInterval(load, 15_000);
		return () => {
			historyListeners.delete(load);
			clearInterval(timer);
		};
	}, [load]);
	return [overview, load, error];
}

/** The History page's tabs, in its second sidebar. */
export const HISTORY_TABS = [
	{ id: "changes", label: "Changes", icon: "list" },
	{ id: "restore", label: "Restore", icon: "rotate-ccw" },
] as const;
export type HistoryTab = (typeof HISTORY_TABS)[number]["id"];

export function HistoryScreen({ tab }: { tab: HistoryTab }) {
	const [overview, reload, error] = useHistoryOverview();
	const [restoring, setRestoring] = useState<HistoryPlugin | null>(null);
	const now = useNow(30_000);
	return (
		<div className="space-y-8">
			{/* Changes says itself when it can't read the journal. */}
			{tab === "restore" && error && overview && <p role="alert" className="px-1 text-sm text-destructive">{error}</p>}
			{tab === "changes" && overview && overview.journal.breakCount > 0 && <JournalBreaks journal={overview.journal} />}
			{tab === "changes" && <Changes plugins={overview?.plugins ?? []} agents={overview?.agents ?? []} />}
			{tab === "restore" && (
				<SettingsGroup title="Plugin snapshots" description="ToolBelt keeps snapshots of each plugin’s data after changes, for 30 days. Restoring puts a plugin’s data back as it was at a time you choose; ToolBelt snapshots the current data first, so you can undo it.">
					{!overview && error ? (
						<p role="alert" className="px-5 py-6 text-sm text-destructive">{error}</p>
					) : !overview ? (
						<p className="flex items-center gap-2 px-5 py-6 text-sm text-muted-foreground">
							<Loader2 className="size-4 animate-spin" /> Reading history…
						</p>
					) : overview.plugins.length === 0 ? (
						<p className="px-5 py-6 text-sm text-muted-foreground">No plugin has history yet.</p>
					) : (
						overview.plugins.map((p) => (
							<SettingsRow
								key={p.id}
								title={p.name}
								description={
									<span className="block space-y-0.5">
										<span className="block">{summary(p, now)}</span>
										{p.restore && <span className="block">Restored {relative(p.restore.at, now).toLowerCase()}; the data from before stays until the next restore.</span>}
										{p.error && <span className="block text-destructive">Snapshots are failing: {p.error}</span>}
									</span>
								}
							>
								<Button variant="outline" size="sm" disabled={!p.restorable} title={p.restorable ? undefined : unrestorable(p)} onClick={() => setRestoring(p)}>
									<RotateCcw />
									Restore…
								</Button>
							</SettingsRow>
						))
					)}
				</SettingsGroup>
			)}
			<RestoreDialog plugin={restoring} onClose={() => setRestoring(null)} onRestored={reload} />
		</div>
	);
}

function summary(p: HistoryPlugin, now: number) {
	if (p.optedOut) return "Doesn’t keep snapshots (the plugin opts out).";
	if (!p.snapshots) return "No snapshots yet.";
	return `${p.snapshots} snapshot${p.snapshots === 1 ? "" : "s"} · ${formatBytes(p.bytes)} · newest ${p.newest ? relative(p.newest, now).toLowerCase() : "—"}`;
}

function unrestorable(p: HistoryPlugin) {
	if (!p.installed) return "Install the plugin again to restore its data";
	if (p.optedOut) return "This plugin doesn’t keep snapshots";
	return "No snapshot this version of the plugin can use";
}

function JournalBreaks({ journal }: { journal: HistoryOverview["journal"] }) {
	return (
		<SettingsGroup
			title={<span className="inline-flex items-center gap-2"><AlertTriangle className="size-4 text-amber-600 dark:text-amber-400" />Change journal problems</span>}
			description={`ToolBelt checks the change journal when it starts. ${journal.breakCount} line${journal.breakCount === 1 ? " doesn’t" : "s don’t"} match the chain: the file was edited, lines were removed, or ToolBelt stopped while writing. ToolBelt never repairs the journal; entries after a break are still read.`}
		>
			<ul className="divide-y">
				{journal.breaks.map((b, i) => (
					<li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 text-sm sm:px-5">
						<span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", pillClass(b.kind === "torn" ? "warning" : "danger"))}>{b.kind}</span>
						<span className="min-w-0 font-mono text-xs break-all text-muted-foreground">{b.file ?? "journal"}:{b.line}</span>
						<span className="min-w-0 basis-full break-words sm:basis-auto">{b.detail}</span>
					</li>
				))}
				{journal.breakCount > journal.breaks.length && <li className="px-4 py-3 text-sm text-muted-foreground sm:px-5">…and {journal.breakCount - journal.breaks.length} more.</li>}
			</ul>
		</SettingsGroup>
	);
}

type Filters = { query: string; plugins: string[]; actors: HistoryActorFilter[]; outcomes: HistoryOutcome[]; kinds: HistoryKind[]; range: TimeRange };
const NO_FILTERS: Filters = { query: "", plugins: [], actors: [], outcomes: [], kinds: [], range: null };

function useDebounced<T>(value: T, ms: number) {
	const [v, setV] = useState(value);
	useEffect(() => {
		const t = setTimeout(() => setV(value), ms);
		return () => clearTimeout(t);
	}, [value, ms]);
	return v;
}

/** The journal, newest first, searchable and filtered by plugin, who, result, kind and time; new entries fade in at the top. */
function Changes({ plugins, agents }: { plugins: HistoryPlugin[]; agents: string[] }) {
	const [filters, setFilters] = useState<Filters>(NO_FILTERS);
	const [rows, setRows] = useState<HistoryEntry[]>([]);
	const [more, setMore] = useState(false);
	const [loading, setLoading] = useState<"first" | "more" | null>("first");
	const [error, setError] = useState<string | null>(null);
	const [fresh, setFresh] = useState<Set<number>>(new Set());
	const [expanded, setExpanded] = useState<Set<number>>(new Set());
	const [flash, setFlash] = useState<number | null>(null);
	const [reverting, setReverting] = useState<HistoryEntry | null>(null);
	const toggle = (seq: number) => setExpanded((x) => (x.has(seq) ? new Set([...x].filter((s) => s !== seq)) : new Set([...x, seq])));
	/** A revert's original change, when it's listed: opened, scrolled to and flashed. */
	const showOriginal = (seq: number) => {
		setExpanded((x) => new Set([...x, seq]));
		setFlash(seq);
		requestAnimationFrame(() => document.querySelector(`[data-entry-seq="${seq}"]`)?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
		setTimeout(() => setFlash((f) => (f === seq ? null : f)), 1600);
	};
	const generation = useRef(0);
	const rowsRef = useRef(rows);
	rowsRef.current = rows;
	const now = useNow(30_000);
	const names = useMemo(() => new Map(plugins.map((p) => [p.id, p.name])), [plugins]);
	const query = useDebounced(filters.query.trim(), 200);
	const filter = useMemo<HistoryEntriesFilter>(
		() => ({
			...(query ? { query } : {}),
			...(filters.plugins.length ? { plugins: filters.plugins } : {}),
			...(filters.actors.length ? { actors: filters.actors } : {}),
			...(filters.outcomes.length ? { outcomes: filters.outcomes } : {}),
			...(filters.kinds.length ? { kinds: filters.kinds } : {}),
			...rangeBounds(filters.range),
		}),
		[query, filters.plugins, filters.actors, filters.outcomes, filters.kinds, filters.range],
	);
	const active = filters.query !== "" || filters.plugins.length > 0 || filters.actors.length > 0 || filters.outcomes.length > 0 || filters.kinds.length > 0 || filters.range !== null;
	const set = <K extends keyof Filters>(key: K, value: Filters[K]) => setFilters((f) => ({ ...f, [key]: value }));
	// ⌘F or / goes to the search, as in plugins' screens.
	const search = useRef<HTMLInputElement>(null);
	useWindowKeys((e) => {
		if (e.defaultPrevented || !((e.metaKey && !e.altKey && !e.ctrlKey && e.key === "f") || (e.key === "/" && !e.metaKey && !ownsKey(e) && !overlayOpen()))) return;
		e.preventDefault();
		search.current?.focus();
		search.current?.select();
	});
	/** A renderer filter menu's `filter` event → this filter's values. */
	const pick = (key: "plugins" | "actors" | "outcomes" | "kinds") => (_name: string, payload?: unknown) => set(key, ((payload as { values?: string[] })?.values ?? []) as never);

	useEffect(() => {
		const g = ++generation.current;
		setLoading("first");
		setError(null);
		ask<HistoryEntriesPage>({ kind: "entries", limit: PAGE, ...filter })
			.then((page) => {
				if (g !== generation.current) return;
				setRows(page.entries);
				setMore(page.more);
				setFresh(new Set());
			})
			.catch((e) => g === generation.current && setError(e instanceof Error ? e.message : String(e)))
			.finally(() => g === generation.current && setLoading(null));
	}, [filter]);

	// Newer entries (a restore, changes made meanwhile) fade in at the top.
	const refresh = useCallback(() => {
		const g = generation.current;
		ask<HistoryEntriesPage>({ kind: "entries", limit: PAGE, ...filter })
			.then((page) => {
				if (g !== generation.current) return;
				// Against the rows as they are when this lands: two refreshes in flight never add an
				// entry twice. Entries already shown take the page's (a revert since, its counts).
				const latest = new Map(page.entries.map((e) => [e.seq, e]));
				const shown = rowsRef.current;
				const top = shown[0]?.seq ?? 0;
				const added = page.entries.filter((e) => e.seq > top);
				const changed = shown.some((e) => latest.has(e.seq) && JSON.stringify(latest.get(e.seq)) !== JSON.stringify(e));
				if (!added.length && !changed) return;
				setRows((r) => {
					const newest = r[0]?.seq ?? 0;
					return [...added.filter((e) => e.seq > newest), ...r.map((e) => latest.get(e.seq) ?? e)];
				});
				if (!added.length) return;
				rowsRef.current = [...added, ...shown];
				setFresh(new Set(added.map((e) => e.seq)));
			})
			.catch(() => {});
	}, [filter]);
	useEffect(() => {
		historyListeners.add(refresh);
		const timer = setInterval(refresh, 10_000);
		return () => {
			historyListeners.delete(refresh);
			clearInterval(timer);
		};
	}, [refresh]);

	/** In the table, as in plugins' tables: ↑ ↓ move between changes that open, → opens one, ← closes it, Home and End go to the first and last. */
	const rowKeys = (ev: React.KeyboardEvent) => {
		const target = ev.target as HTMLElement;
		if (!target.matches("[data-entry-toggle]") || ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
		const all = [...ev.currentTarget.querySelectorAll<HTMLElement>("[data-entry-toggle]")];
		const at = all.indexOf(target);
		const open = target.getAttribute("aria-expanded") === "true";
		const next = ev.key === "ArrowDown" ? all[at + 1] : ev.key === "ArrowUp" ? all[at - 1] : ev.key === "Home" ? all[0] : ev.key === "End" ? all.at(-1) : undefined;
		if (next) next.focus();
		else if ((ev.key === "ArrowRight" && !open) || (ev.key === "ArrowLeft" && open)) target.click();
		else if (!["ArrowDown", "ArrowUp", "Home", "End", "ArrowRight", "ArrowLeft"].includes(ev.key)) return;
		ev.preventDefault();
		next?.scrollIntoView({ block: "nearest" });
	};

	const loadMore = async () => {
		const g = generation.current;
		setLoading("more");
		try {
			const page = await ask<HistoryEntriesPage>({ kind: "entries", limit: PAGE, before: rows.at(-1)?.seq, ...filter });
			if (g !== generation.current) return;
			setRows((r) => [...r, ...page.entries]);
			setMore(page.more);
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		} finally {
			if (g === generation.current) setLoading(null);
		}
	};

	const pluginOptions = useMemo(() => {
		const ids = new Set([...plugins.map((p) => p.id), ...rows.map((r) => r.plugin), ...filters.plugins]);
		return [...ids].map((id) => ({ value: id, label: names.get(id) ?? id })).sort((a, b) => a.label.localeCompare(b.label));
	}, [plugins, rows, filters.plugins, names]);
	const actorOptions = useMemo(() => {
		const seen = new Set([...agents, ...rows.flatMap((r) => (r.actor.kind === "agent" ? [r.actor.client] : []))]);
		return [
			{ value: "you", label: "You (this Mac)", section: "People" },
			{ value: "devices", label: "Paired devices", section: "People" },
			{ value: "agents", label: "Any agent", section: "Agents" },
			...[...seen].sort().map((name) => ({ value: `agent:${name}`, label: name, section: "Agents" })),
		];
	}, [agents, rows]);

	return (
		<section aria-label="Changes" className="min-w-0 space-y-3">
			<p className="px-1 text-sm text-muted-foreground">Every change made through a plugin’s screens, by you, your paired devices and agents, newest first. Changes plugins make on their own aren’t listed.</p>
			<div className="flex flex-wrap items-center gap-2">
				<InputGroup data-view-control data-filtering={!!filters.query} className={cn("h-8 min-w-40 flex-1 basis-full transition-colors duration-200 sm:basis-40", !!filters.query && ACTIVE_QUERY)}>
					<InputGroupAddon>
						<Search />
					</InputGroupAddon>
					<InputGroupInput ref={search} value={filters.query} onChange={(e) => set("query", e.target.value)} onKeyDown={(e) => e.key === "Escape" && filters.query && (e.preventDefault(), set("query", ""))} placeholder="Search changes" aria-label="Search changes" aria-keyshortcuts="Meta+F /" />
					{filters.query && (
						<InputGroupAddon align="inline-end">
							<InputGroupButton size="icon-xs" onClick={() => set("query", "")} aria-label="Clear search">
								<X />
							</InputGroupButton>
						</InputGroupAddon>
					)}
				</InputGroup>
				<FilterMenu filter={{ id: "plugins", label: "Plugin", icon: "puzzle", options: pluginOptions, selected: filters.plugins }} emit={pick("plugins")} />
				<FilterMenu filter={{ id: "actors", label: "Who", icon: "users", options: actorOptions, selected: filters.actors }} emit={pick("actors")} />
				<FilterMenu filter={{ id: "outcomes", label: "Result", icon: "circle-check", options: RESULT_FILTER, selected: filters.outcomes }} emit={pick("outcomes")} />
				<FilterMenu filter={{ id: "kinds", label: "Kind", icon: "tag", options: KIND_FILTER, selected: filters.kinds }} emit={pick("kinds")} />
				<TimeRangeFilter value={filters.range} onChange={(range) => set("range", range)} />
				{active && (
					<Button variant="ghost" size="sm" onClick={() => setFilters(NO_FILTERS)}>
						Clear filters
					</Button>
				)}
			</div>
			<RevertDialog entry={reverting} plugin={reverting ? (names.get(reverting.plugin) ?? reverting.plugin) : ""} onClose={() => setReverting(null)} onReverted={refresh} />
			<div className="@container min-w-0 overflow-hidden rounded-xl border bg-card shadow-sm">
				{error && <p role="alert" className={cn("px-5 py-3 text-sm text-destructive", rows.length > 0 && "border-b")}>{error}</p>}
				{loading === "first" && !rows.length && !error ? (
					<p className="flex items-center gap-2 px-5 py-6 text-sm text-muted-foreground">
						<Loader2 className="size-4 animate-spin" /> Reading the journal…
					</p>
				) : rows.length === 0 ? (
					// Unread (the error says why) isn't empty.
					!error && <div className="space-y-3 px-5 py-8 text-center">
						<p className="text-sm font-medium">{active ? "No changes match" : "No changes yet"}</p>
						<p className="text-sm text-muted-foreground">{active ? "Try other filters or a shorter search." : "Changes appear here as you, your devices and agents make them."}</p>
						{active && (
							<Button variant="ghost" size="sm" onClick={() => setFilters(NO_FILTERS)}>
								Clear filters
							</Button>
						)}
					</div>
				) : (
					<>
						<Table aria-label="Changes" aria-busy={loading !== null} className={cn("transition-opacity duration-200", loading === "first" && "opacity-60")}>
							<TableHeader className="bg-muted/40">
								<TableRow className="hover:bg-transparent">
									<TableHead className="hidden w-32 pl-5 @lg:table-cell">Time</TableHead>
									<TableHead className="pl-5 @lg:pl-2">Change</TableHead>
									<TableHead className="hidden @xl:table-cell">Plugin</TableHead>
									<TableHead className="hidden @md:table-cell">Who</TableHead>
									<TableHead className="w-24 pr-5 text-right">Outcome</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody onKeyDown={rowKeys}>
								{rows.map((e) => (
									<EntryRow
										key={e.seq}
										entry={e}
										plugin={names.get(e.plugin) ?? e.plugin}
										now={now}
										fresh={fresh.has(e.seq)}
										open={expanded.has(e.seq)}
										flash={flash === e.seq}
										onToggle={() => toggle(e.seq)}
										onRevert={() => setReverting(e)}
										onOriginal={rows.some((r) => r.seq === e.reverted?.seq) ? () => showOriginal(e.reverted!.seq) : undefined}
									/>
								))}
							</TableBody>
						</Table>
						<div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3 text-xs text-muted-foreground">
							<span>
								{rows.length} {rows.length === 1 ? "change" : "changes"}
								{active ? " matching" : ""}
								{!more ? " · the beginning of the journal" : ""}
							</span>
							{more && (
								<Button variant="outline" size="sm" onClick={() => void loadMore()} disabled={loading === "more"}>
									{loading === "more" && <Loader2 className="animate-spin" />}
									Display more…
								</Button>
							)}
						</div>
					</>
				)}
			</div>
		</section>
	);
}

/** One journal entry: what, who and how it went; it opens to its records, and to its agent's audit entries. */
function EntryRow({ entry: e, plugin, now, fresh, open, flash, onToggle, onRevert, onOriginal }: { entry: HistoryEntry; plugin: string; now: number; fresh: boolean; open: boolean; flash: boolean; onToggle: () => void; onRevert: () => void; onOriginal?: () => void }) {
	// A revert that put some records back (it kept their records) and not others.
	const outcome = e.name === "toolbelt:revert" && e.outcome === "error" && e.records ? PARTLY : OUTCOMES[e.outcome];
	const opens = !!e.records || e.actor.kind === "agent" || !!e.reverted;
	const detailsId = `entry-${e.seq}-details`;
	return (
		<>
			<TableRow data-entry-seq={e.seq} className={cn("align-top transition-colors duration-200", fresh && ENTERING, flash && "bg-accent", open && "border-b-0")} style={fresh ? enterStyle : undefined}>
				<TableCell className="hidden pl-5 text-xs whitespace-nowrap text-muted-foreground tabular-nums @lg:table-cell">
					<time dateTime={new Date(e.at).toISOString()} title={new Date(e.at).toLocaleString()}>
						{relative(e.at, now)}
					</time>
				</TableCell>
				<TableCell className="max-w-0 min-w-40 pl-5 whitespace-normal @lg:pl-2">
					<div className="flex min-w-0 items-start gap-1">
						{opens ? (
							<button type="button" data-entry-toggle onClick={onToggle} aria-expanded={open} aria-controls={open ? detailsId : undefined} className="-ml-1 flex min-w-0 items-start gap-1 rounded-md px-1 text-left font-medium break-words outline-none hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-ring">
								<ChevronRight aria-hidden className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none", open && "rotate-90")} />
								<span className="min-w-0">{what(e)}</span>
							</button>
						) : (
							<div className="pl-5 font-medium break-words">{what(e)}</div>
						)}
					</div>
					{/* Narrow: the hidden Plugin and Who columns, under the change (the time goes under the outcome). */}
					<div className="truncate pl-5 text-xs text-muted-foreground @xl:hidden">{[plugin, who(e.actor)].join(" · ")}</div>
					<div className="mt-0.5 pl-5 text-xs break-words text-muted-foreground">
						{[
							rowsText(e),
							e.effect !== "write" ? e.effect : "",
							e.approval === "once" ? "you allowed it" : e.approval === "grant" ? "allowed by a grant" : "",
							e.snapshot ? `to the snapshot of ${when(snapshotTime(e.snapshot))}` : "",
							e.reverted?.at ? `the change from ${when(e.reverted.at)}` : "",
							e.revertedRecords ? (e.revertedRecords === e.records ? "reverted since" : `${e.revertedRecords} of ${e.records} reverted since`) : "",
							e.error ?? "",
						]
							.filter(Boolean)
							.join(" · ")}
					</div>
				</TableCell>
				<TableCell className="hidden text-sm @xl:table-cell">{plugin}</TableCell>
				<TableCell className="hidden text-sm @md:table-cell">
					<span className="block max-w-56 truncate" title={who(e.actor)}>{who(e.actor)}</span>
				</TableCell>
				<TableCell className="pr-5 text-right">
					<span className={cn("inline-block rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", pillClass(outcome.tone))}>{outcome.label}</span>
					<time className="mt-1 ml-auto block max-w-24 text-xs text-muted-foreground tabular-nums @lg:hidden" dateTime={new Date(e.at).toISOString()} title={new Date(e.at).toLocaleString()}>
						{relative(e.at, now)}
					</time>
				</TableCell>
			</TableRow>
			{open && (
				<TableRow className={cn("hover:bg-transparent", flash && "bg-accent")}>
					<TableCell colSpan={5} id={detailsId} className="px-5 pt-0 pb-4 whitespace-normal">
						<EntryDetails entry={e} plugin={plugin} onOriginal={onOriginal} onRevert={onRevert} />
					</TableCell>
				</TableRow>
			)}
		</>
	);
}

/** An entry's records (row, field, from → to), a revert's original change, and an agent's audit entries. */
function EntryDetails({ entry: e, plugin, onOriginal, onRevert }: { entry: HistoryEntry; plugin: string; onOriginal?: () => void; onRevert: () => void }) {
	const [records, setRecords] = useState<HistoryRecord[] | null>(e.records ? null : []);
	const [audit, setAudit] = useState<AuditRecord[] | null>(e.event ? null : []);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		if (!e.records) return;
		let live = true;
		ask<HistoryRecordsPage>({ kind: "records", plugin: e.plugin, seq: e.seq }).then(
			(p) => live && setRecords(p.records),
			(x) => live && setError(x instanceof Error ? x.message : String(x)),
		);
		return () => void (live = false);
	}, [e.plugin, e.seq, e.records]);
	useEffect(() => {
		if (!e.event) return;
		let live = true;
		agentAudit({ limit: 10, filter: { event: e.event, plugins: [e.plugin], since: e.at - AROUND_MS, until: e.at + AROUND_MS } }).then(
			(p) => live && setAudit(p.entries),
			() => live && setAudit([]),
		);
		return () => void (live = false);
	}, [e.event, e.plugin, e.at]);
	const label = what(e);
	return (
		<div className="ml-5 space-y-3 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm animate-in fade-in-0 duration-200 motion-reduce:animate-none">
			{e.reverted && (
				<p className="text-muted-foreground">
					Reverts “{what(e.reverted)}”{e.reverted.at ? ` from ${when(e.reverted.at)}` : ""}.{" "}
					{onOriginal ? (
						<button type="button" onClick={onOriginal} className="rounded font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">
							Show that change
						</button>
					) : (
						<span>It’s further down the list.</span>
					)}
				</p>
			)}
			{error && <p role="alert" className="text-destructive">{error}</p>}
			{e.records ? (
				records === null ? (
					<p className="flex items-center gap-2 text-muted-foreground">
						<Loader2 className="size-4 animate-spin" /> Reading what changed…
					</p>
				) : records.length ? (
					<ul aria-label="What changed" className="space-y-1">
						{records.map((r) => (
							<li key={r.id} className="flex min-w-0 flex-wrap gap-x-2">
								{r.row && <span className="max-w-full truncate font-medium">{e.titles?.[r.row] ? `“${e.titles[r.row]}”` : `Row ${r.row}`}</span>}
								<span className="min-w-0 break-words">{recordText(r)}</span>
								{r.revertedBy !== undefined ? <span className="text-xs text-muted-foreground">reverted</span> : r.revertible && <span className="text-xs text-muted-foreground">can be reverted</span>}
							</li>
						))}
					</ul>
				) : (
					<p className="text-muted-foreground">Its records were deleted.</p>
				)
			) : (
				!e.reverted && e.actor.kind !== "agent" && <p className="text-muted-foreground">No record of what it changed.</p>
			)}
			{!!e.revertible && (
				<Button variant="outline" size="xs" data-revert-seq={e.seq} onClick={onRevert}>
					<RotateCcw />
					{e.revertible === e.records ? "Revert…" : `Revert ${e.revertible} of ${e.records}…`}
				</Button>
			)}
			{e.event && (
				<div className="space-y-1 border-t pt-2.5">
					<p className="text-xs font-medium text-muted-foreground">What {e.actor.kind === "agent" ? e.actor.client : "the agent"} asked for</p>
					{audit === null ? (
						<p className="flex items-center gap-2 text-muted-foreground">
							<Loader2 className="size-4 animate-spin" /> Reading agent activity…
						</p>
					) : audit.length ? (
						<ul className="space-y-0.5">
							{audit.map((a) => (
								<li key={a.id} className="break-words">
									{OPERATION_LABELS[a.operation] ?? a.operation}
									<span className="text-muted-foreground">
										{" · "}
										{[a.action ? `“${a.action === e.name && e.label ? e.label : humanize(a.action)}”` : "", a.approval ? APPROVALS[a.approval] : "", a.mode === "autonomous" ? "autonomous" : "", when(a.at)].filter(Boolean).join(" · ")}
									</span>
								</li>
							))}
						</ul>
					) : (
						<p className="text-muted-foreground">No agent activity names this change.</p>
					)}
					<Button variant="ghost" size="xs" className="-ml-2" onClick={() => openActivity({ event: e.event!, plugin: e.plugin, at: e.at, label: `${label} in ${plugin}` })}>
						Open in Agents › Activity
						<ChevronRight />
					</Button>
				</div>
			)}
		</div>
	);
}

const APPROVALS: Record<NonNullable<AuditRecord["approval"]>, string> = {
	none: "no approval needed",
	grant: "allowed by a grant",
	once: "you allowed it",
	denied: "not allowed",
	"timed out": "no answer in time",
	cancelled: "withdrawn by the agent",
	changed: "the screen changed first",
};

/** Revert…: what reverting the whole entry does, then how it went (which records weren't put back, and why). */
function RevertDialog({ entry: open, plugin, onClose, onReverted }: { entry: HistoryEntry | null; plugin: string; onClose: () => void; onReverted: () => void }) {
	const last = useRef<HistoryEntry | null>(null);
	if (open) last.current = open;
	const e = open ?? last.current;
	const [busy, setBusy] = useState(false);
	const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null);
	useEffect(() => {
		if (open) setOutcome(null);
	}, [open]);
	const revert = async () => {
		if (!e) return;
		setBusy(true);
		const result = await ask<RevertResult>({ kind: "revert", plugin: e.plugin, seq: e.seq }).catch((x): RevertResult => ({ ok: false, error: x instanceof Error ? x.message : String(x), reverted: [], failed: [] }));
		setBusy(false);
		onReverted();
		const said = revertOutcome(result);
		if (said.ok) {
			toast.success(`Reverted “${what(e)}”`, { description: said.text === "Reverted." ? undefined : said.text });
			onClose();
		} else setOutcome(said);
	};
	const n = e?.revertible ?? 0;
	const total = e?.records ?? 0;
	return (
		<Dialog open={!!open} onOpenChange={(o) => !o && !busy && onClose()}>
			<DialogContent
				className="gap-4"
				// Revert… is gone once nothing is left to revert: focus goes back to the change's row then.
				onCloseAutoFocus={(ev) => {
					if (!e || document.querySelector(`[data-revert-seq="${e.seq}"]`)) return;
					ev.preventDefault();
					document.querySelector<HTMLElement>(`[data-entry-seq="${e.seq}"] [data-entry-toggle]`)?.focus();
				}}
			>
				<DialogHeader>
					<DialogTitle icon={<RotateCcw className="size-5" />} className="pr-7">
						Revert “{e ? what(e) : ""}”?
					</DialogTitle>
					<DialogDescription>
						{n === 1 ? "ToolBelt puts back what this change did" : `ToolBelt puts back each of the ${n} things this change did`}
						{total > n ? ` that can be put back (${total - n} of its ${total} can’t)` : ""} in {plugin}, unless it changed again since. The revert is a change of its own, so it can be reverted too.
					</DialogDescription>
				</DialogHeader>
				{e && rowsText(e) && <p className="rounded-lg border bg-muted/30 px-3 py-2 text-sm break-words">{rowsText(e)}</p>}
				{outcome && (
					<p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm break-words text-destructive">
						{outcome.text}
					</p>
				)}
				<DialogFooter>
					<Button variant="outline" autoFocus aria-keyshortcuts="Escape" disabled={busy} onClick={onClose}>
						{outcome ? "Close" : "Cancel"}
					</Button>
					{!outcome && (
						<Button disabled={busy} onClick={() => void revert()}>
							{busy && <Loader2 className="animate-spin" />}
							{busy ? "Reverting…" : "Revert"}
						</Button>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

/** A snapshot id's time (`20261129T140501123Z-1`). */
export function snapshotTime(id: string) {
	const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z/.exec(id);
	return m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!, +m[7]!) : 0;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** A time as the date-time field's value (local `YYYY-MM-DDTHH:MM`). */
const fieldValue = (at: number) => {
	const d = new Date(at);
	return `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
/** The end of the minute a field value names (local). */
const fieldTime = (value: string) => {
	const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(value);
	if (!m) return null;
	return new Date(+m[1]!, +m[2]! - 1, +m[3]!, m[4] ? +m[4] : 23, m[5] ? +m[5] : 59, 59, 999).getTime();
};

/**
 * Restore…: a time picker over the plugin's restore points (the newest at or before the chosen
 * time), the preview (changes lost, by whom, and what reached outside), then a confirmation.
 */
function RestoreDialog({ plugin: open, onClose, onRestored }: { plugin: HistoryPlugin | null; onClose: () => void; onRestored: () => void }) {
	// While it closes (its exit animation) the dialog still shows the plugin it was for.
	const last = useRef<HistoryPlugin | null>(null);
	if (open) last.current = open;
	const plugin = open ?? last.current;
	const [points, setPoints] = useState<RestorePoint[] | null>(null);
	const [value, setValue] = useState("");
	const [preview, setPreview] = useState<RestorePreview | null>(null);
	const [step, setStep] = useState<"pick" | "confirm" | "busy">("pick");
	const [error, setError] = useState<string | null>(null);
	const id = open?.id;
	useEffect(() => {
		if (!id) return;
		setPoints(null);
		setPicked(null);
		setPreview(null);
		setStep("pick");
		setError(null);
		ask<RestorePoint[]>({ kind: "points", plugin: id }).then(
			(p) => {
				setPoints(p);
				if (p.length) setValue(fieldValue(p.at(-1)!.at));
			},
			(e) => setError(e instanceof Error ? e.message : String(e)),
		);
	}, [id]);
	const chosen = fieldTime(value);
	// The newest snapshots at or before the chosen time (newest first); the newest is the default,
	// and the others can be picked when several fall in the same minute.
	const near = useMemo(() => (points && chosen !== null ? points.filter((p) => p.at <= chosen).slice(-4).reverse() : []), [points, chosen]);
	const [picked, setPicked] = useState<string | null>(null);
	/** A time the person chose: the newest snapshot at or before it, or, for the latest restore's time, the snapshot taken before that restore. */
	const choose = (next: string) => {
		const before = points?.find((p) => p.id === plugin?.restore?.before);
		setValue(next);
		setPicked(before && next === fieldValue(before.at) ? before.id : null);
	};
	const point = near.find((p) => p.id === picked) ?? near[0];
	useEffect(() => {
		if (!id) return;
		setPreview(null);
		if (!point) return;
		let live = true;
		ask<RestorePreview>({ kind: "preview", plugin: id, snapshot: point.id }).then(
			(p) => live && setPreview(p),
			(e) => live && setError(e instanceof Error ? e.message : String(e)),
		);
		return () => void (live = false);
	}, [id, point?.id]);
	const presets = useMemo(() => {
		if (!points?.length) return [];
		const newest = points.at(-1)!.at;
		const out = [{ label: "Newest snapshot", value: fieldValue(newest) }];
		for (const [label, ago] of [["An hour ago", 3_600_000], ["Yesterday", 86_400_000], ["A week ago", 7 * 86_400_000]] as const) if (Date.now() - ago >= points[0]!.at) out.push({ label, value: fieldValue(Date.now() - ago) });
		const before = points.find((p) => p.id === plugin?.restore?.before);
		if (before) out.push({ label: "Before the latest restore", value: fieldValue(before.at) });
		return out;
	}, [points, plugin?.restore?.before]);


	const restore = async () => {
		if (!id || !point) return;
		setStep("busy");
		setError(null);
		const result = await ask<RestoreResult>({ kind: "restore", plugin: id, snapshot: point.id }).catch((e): RestoreResult => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
		onRestored();
		if (result.ok) {
			toast.success(`Restored ${plugin!.name}`, { description: `Its data is as it was ${when(point.at)}.${result.migrated ? " Its migration updated it for this version." : ""}` });
			onClose();
		} else {
			setError(result.error);
			setStep("pick");
		}
	};

	const busy = step === "busy";
	return (
		<Dialog open={!!open} onOpenChange={(o) => !o && !busy && onClose()}>
			<DialogContent className="gap-4">
				<DialogHeader>
					<DialogTitle icon={<HistoryIcon className="size-5" />} className="pr-7">
						{step === "pick" ? `Restore ${plugin?.name}` : `Restore ${plugin?.name} to ${point ? when(point.at) : ""}?`}
					</DialogTitle>
					<DialogDescription>
						{step === "pick"
							? "Choose a time. ToolBelt restores the newest snapshot at or before it."
							: "Its data is replaced with the snapshot’s. ToolBelt snapshots the current data first, so you can restore it again later."}
					</DialogDescription>
				</DialogHeader>
				{error && (
					<p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm break-words text-destructive">
						{step === "pick" && error ? `Not restored: ${error}` : error}
					</p>
				)}
				{step === "pick" && (
					<div className="min-w-0 space-y-4">
						{points === null ? (
							<p className="flex items-center gap-2 text-sm text-muted-foreground">
								<Loader2 className="size-4 animate-spin" /> Reading snapshots…
							</p>
						) : !points.length ? (
							<p className="text-sm text-muted-foreground">No snapshot this version of {plugin?.name} can use.</p>
						) : (
							<>
								<div className="space-y-1.5">
									<label htmlFor="restore-time" className="text-sm font-medium">Restore to</label>
									<DateTimeField id="restore-time" past field={{ type: "datetime", id: "restore-time", label: "Restore to", value, time: true, presets }} onChange={(v) => choose(v || fieldValue(points.at(-1)!.at))} />
								</div>
								{near.length > 1 && <SnapshotChoices points={near} chosen={point?.id} onChoose={setPicked} />}
								<div aria-live="polite" className="min-h-16 space-y-2 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm">
									{!point ? (
										<p className="text-muted-foreground">No snapshot that early. The oldest is from {when(points[0]!.at)}.</p>
									) : (
										<PreviewText plugin={plugin!} point={point} preview={preview} />
									)}
								</div>
							</>
						)}
					</div>
				)}
				{step !== "pick" && point && (
					<div className="rounded-lg border bg-muted/30 px-3 py-2.5 text-sm">
						<PreviewText plugin={plugin!} point={point} preview={preview} />
					</div>
				)}
				<DialogFooter>
					{step === "pick" ? (
						<>
							<Button variant="outline" autoFocus aria-keyshortcuts="Escape" onClick={onClose}>
								Cancel
							</Button>
							<Button disabled={!point || !preview} onClick={() => (setError(null), setStep("confirm"))}>
								Restore…
							</Button>
						</>
					) : (
						<>
							<Button variant="outline" autoFocus aria-keyshortcuts="Escape" disabled={busy} onClick={() => setStep("pick")}>
								Keep current data
							</Button>
							<Button variant="destructive" disabled={busy} onClick={() => void restore()}>
								{busy && <Loader2 className="animate-spin" />}
								{busy ? "Restoring…" : "Restore"}
							</Button>
						</>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

/** The snapshots at or before the chosen time: one stop for Tab, arrows move and choose. */
function SnapshotChoices({ points, chosen, onChoose }: { points: RestorePoint[]; chosen?: string; onChoose: (id: string) => void }) {
	const group = useRef<HTMLDivElement>(null);
	const roving = useRovingFocus(group, { items: "[role=radio]", orientation: "both", selectOnFocus: true });
	return (
		<div className="space-y-1">
			<p id="snapshot-choices" className="text-xs text-muted-foreground">Snapshots at or before that time</p>
			<div ref={group} role="radiogroup" aria-labelledby="snapshot-choices" onKeyDown={roving} className="flex flex-wrap gap-1.5">
				{points.map((p) => {
					const on = p.id === chosen;
					return (
						<button
							key={p.id}
							type="button"
							role="radio"
							aria-checked={on}
							onClick={() => onChoose(p.id)}
							className={cn("rounded-md border px-2 py-1 text-xs tabular-nums outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring", on ? "border-transparent bg-selected text-selected-foreground" : "hover:bg-accent hover:text-accent-foreground")}
						>
							{new Date(p.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })} · {REASONS[p.reason]}
						</button>
					);
				})}
			</div>
		</div>
	);
}

/** "Restores OnTrack to Tue 14:00. 7 changes since then will be lost (5 by you, 2 by Claude Code). Not undone: …" */
function PreviewText({ plugin, point, preview }: { plugin: HistoryPlugin; point: RestorePoint; preview: RestorePreview | null }) {
	if (!preview || preview.point.id !== point.id)
		return (
			<p className="flex items-center gap-2 text-muted-foreground">
				<Loader2 className="size-4 animate-spin" /> Counting changes since {when(point.at)}…
			</p>
		);
	const { lost, external } = preview;
	const by = [lost.you && `${lost.you} by you`, lost.devices && `${lost.devices} from paired devices`, ...lost.agents.map((a) => `${a.count} by ${a.name}`)].filter(Boolean).join(", ");
	return (
		<div className="space-y-1.5 animate-in fade-in-0 duration-200 motion-reduce:animate-none">
			<p>
				Restores {plugin.name} to the snapshot of <span className="font-medium">{when(point.at)}</span> <span className="text-muted-foreground">(taken {REASONS[point.reason]})</span>.{" "}
				{lost.total ? (
					<>
						<span className="font-medium">{lost.total} change{lost.total === 1 ? "" : "s"}</span> since then will be lost ({by}).
					</>
				) : (
					"No changes made through its screens since then will be lost."
				)}
			</p>
			{point.migrate && <p className="text-muted-foreground">The snapshot’s data is from an earlier version; {plugin.name}’s migration updates it.</p>}
			{external.length > 0 && (
				<div>
					<p className="font-medium">
						Not undone: {external.length} change{external.length === 1 ? "" : "s"} that reached outside {plugin.name}
					</p>
					<ul className="mt-1 space-y-0.5 text-muted-foreground">
						{external.slice(0, 5).map((e, i) => (
							<li key={i} className="flex min-w-0 gap-2">
								<span className="min-w-0 truncate">{e.label ?? humanize(e.name)}</span>
								<span className="shrink-0 tabular-nums">{when(e.at)}</span>
							</li>
						))}
						{external.length > 5 && <li>…and {external.length - 5} more</li>}
					</ul>
				</div>
			)}
			<p className="text-muted-foreground">Changes the plugin made on its own since then are replaced too. Excluded folders, secrets and ToolBelt’s settings stay as they are.</p>
		</div>
	);
}

/** Settings → Plugins → History: the size cap, each plugin's history size and Delete history…. */
export function HistorySettings({ onOpen }: { onOpen: () => void }) {
	const [overview, reload, error] = useHistoryOverview();
	const [deleting, setDeleting] = useState<HistoryPlugin | null>(null);
	// Shown while the dialog closes, too.
	const lastDeleting = useRef<HistoryPlugin | null>(null);
	if (deleting) lastDeleting.current = deleting;
	const target = deleting ?? lastDeleting.current;
	const [busy, setBusy] = useState(false);
	const shown = overview?.plugins.filter((p) => p.snapshots > 0 || p.installed) ?? [];
	const setCap = async (bytes: number) => {
		try {
			await ask({ kind: "cap", bytes });
			reload();
		} catch (e) {
			toast.error("Couldn’t change the size limit", { description: e instanceof Error ? e.message : String(e) });
		}
	};
	return (
		<SettingsGroup
			title="History"
			description="Snapshots of each plugin’s data, kept for 30 days, for restoring it to an earlier time, and records of what each change did, kept for 90 days, for reverting a change."
			actions={
				<Button variant="ghost" size="sm" onClick={onOpen}>
					<HistoryIcon />
					Open History
				</Button>
			}
		>
			{error && <p role="alert" className="px-5 py-3 text-sm text-destructive">{error}</p>}
			<SettingsRow title="Size limit per plugin" description="When a plugin’s snapshots take more, its oldest snapshots are deleted first.">
				<Select value={overview ? String(overview.capBytes) : undefined} onValueChange={(v) => void setCap(Number(v))} disabled={!overview}>
					<SelectTrigger aria-label="Size limit per plugin" className="w-32">
						<SelectValue placeholder="…" />
					</SelectTrigger>
					<SelectContent>
						{[...new Set([...(overview ? [overview.capBytes] : []), ...CAP_CHOICES])]
							.sort((a, b) => a - b)
							.map((b) => (
								<SelectItem key={b} value={String(b)}>
									{formatBytes(b)}
								</SelectItem>
							))}
					</SelectContent>
				</Select>
			</SettingsRow>
			{shown.map((p) => (
				<div key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
					<div className="flex min-w-[min(12rem,100%)] flex-1 items-center gap-3">
						<span className="flex size-7 shrink-0 items-center justify-center rounded-lg border bg-muted/40 text-muted-foreground">
							<Icon name={p.icon ?? "box"} className="size-4" />
						</span>
						<div className="min-w-0">
							<div className="truncate text-sm font-medium">{p.name}{!p.installed && <span className="font-normal text-muted-foreground"> (removed)</span>}</div>
							<div className="text-sm text-muted-foreground tabular-nums">
								{[p.optedOut ? "No snapshots (the plugin opts out)" : p.snapshots ? `${formatBytes(p.bytes)} · ${p.snapshots} snapshot${p.snapshots === 1 ? "" : "s"}` : "No snapshots yet", p.recordBytes ? `${formatBytes(p.recordBytes)} of records` : ""].filter(Boolean).join(" · ")}
							</div>
						</div>
					</div>
					<Button variant="outline" size="sm" disabled={!p.snapshots && !p.recordBytes} onClick={() => setDeleting(p)}>
						<Trash2 />
						Delete history…
					</Button>
				</div>
			))}
			<Dialog open={!!deleting} onOpenChange={(open) => !open && !busy && setDeleting(null)}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle icon={<Trash2 className="size-5" />}>Delete {target?.name}’s history?</DialogTitle>
						<DialogDescription>
							This deletes its {target?.snapshots} snapshot{target?.snapshots === 1 ? "" : "s"} ({formatBytes(target?.bytes ?? 0)}) and its records of what each change did ({formatBytes(target?.recordBytes ?? 0)}), so it can’t be restored to an earlier time and its changes can’t be reverted. Its data stays as it is, and the change journal keeps its entries.
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button variant="outline" autoFocus aria-keyshortcuts="Escape" disabled={busy} onClick={() => setDeleting(null)}>
							Keep history
						</Button>
						<Button
							variant="destructive"
							disabled={busy}
							onClick={async () => {
								setBusy(true);
								try {
									await ask({ kind: "delete", plugin: deleting!.id });
									toast.success(`Deleted ${deleting!.name}’s history`);
									setDeleting(null);
								} catch (e) {
									toast.error("Couldn’t delete the history", { description: e instanceof Error ? e.message : String(e) });
								} finally {
									setBusy(false);
									reload();
								}
							}}
						>
							{busy && <Loader2 className="animate-spin" />}
							Delete history
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</SettingsGroup>
	);
}
