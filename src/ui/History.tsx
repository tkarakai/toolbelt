// The History screen (docs/architecture.md, "History"), in the Mac's main window: the change
// journal newest first with filters by plugin and by who, each plugin's snapshots with Restore…,
// and breaks the journal's start check found. Settings → Plugins has each plugin's history size,
// Delete history… and the size cap (`HistorySettings`). Paired devices get history later.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, History as HistoryIcon, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "./components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./components/ui/table";
import { SettingsGroup, SettingsRow } from "./components/settings-layout";
import { Icon } from "./lib/icon";
import { cn } from "./lib/utils";
import { historyListeners, rpc } from "./lib/store";
import { relative, useNow } from "./lib/time";
import { pillClass } from "./renderer/colors";
import { ENTERING, enterStyle } from "./renderer/row-motion";
import { FilterMenu } from "./renderer/Render";
import { DateTimeField } from "./renderer/DateTimeField";
import { isoDate } from "./renderer/datetime";
import {
	CAP_CHOICES,
	formatBytes,
	type HistoryActorFilter,
	type HistoryEntriesPage,
	type HistoryEntry,
	type HistoryOverview,
	type HistoryPlugin,
	type HistoryRequest,
	type RestorePoint,
	type RestorePreview,
	type RestoreResult,
} from "../shared/history";

const PAGE = 50;
const OUTCOMES: Record<HistoryEntry["outcome"], { label: string; tone: "success" | "warning" | "danger" | "default" }> = {
	ok: { label: "Done", tone: "success" },
	"not-handled": { label: "Not handled", tone: "default" },
	error: { label: "Failed", tone: "danger" },
	"no-answer": { label: "No answer", tone: "warning" },
};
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

/** What changed, in words: the action or form field, and how many rows. */
function what(e: HistoryEntry) {
	if (e.name === "toolbelt:restore") return "Restored a snapshot";
	return e.name;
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

export function HistoryScreen() {
	const [overview, reload, error] = useHistoryOverview();
	const [restoring, setRestoring] = useState<HistoryPlugin | null>(null);
	const now = useNow(30_000);
	return (
		<div className="space-y-8">
			{error && <p role="alert" className="px-1 text-sm text-destructive">{error}</p>}
			{overview && overview.journal.breakCount > 0 && <JournalBreaks journal={overview.journal} />}
			<SettingsGroup title="Restore" description="ToolBelt keeps snapshots of each plugin’s data after changes, for 30 days. Restoring puts a plugin’s data back as it was at a time you choose; ToolBelt snapshots the current data first, so you can undo it.">
				{!overview ? (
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
			<Changes plugins={overview?.plugins ?? []} agents={overview?.agents ?? []} />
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

/** The journal, newest first, filtered by plugin and by who; new entries fade in at the top. */
function Changes({ plugins, agents }: { plugins: HistoryPlugin[]; agents: string[] }) {
	const [pluginFilter, setPluginFilter] = useState<string[]>([]);
	const [actorFilter, setActorFilter] = useState<HistoryActorFilter[]>([]);
	const [rows, setRows] = useState<HistoryEntry[]>([]);
	const [more, setMore] = useState(false);
	const [loading, setLoading] = useState<"first" | "more" | null>("first");
	const [error, setError] = useState<string | null>(null);
	const [fresh, setFresh] = useState<Set<number>>(new Set());
	const generation = useRef(0);
	const rowsRef = useRef(rows);
	rowsRef.current = rows;
	const now = useNow(30_000);
	const names = useMemo(() => new Map(plugins.map((p) => [p.id, p.name])), [plugins]);
	const filter = useMemo(() => ({ ...(pluginFilter.length ? { plugins: pluginFilter } : {}), ...(actorFilter.length ? { actors: actorFilter } : {}) }), [pluginFilter, actorFilter]);
	const active = pluginFilter.length > 0 || actorFilter.length > 0;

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
				const top = rowsRef.current[0]?.seq ?? 0;
				const added = page.entries.filter((e) => e.seq > top);
				if (!added.length) return;
				setRows((r) => [...added, ...r]);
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
		const ids = new Set([...plugins.map((p) => p.id), ...rows.map((r) => r.plugin), ...pluginFilter]);
		return [...ids].map((id) => ({ value: id, label: names.get(id) ?? id })).sort((a, b) => a.label.localeCompare(b.label));
	}, [plugins, rows, pluginFilter, names]);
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
			<div className="flex min-h-6 flex-wrap items-center justify-between gap-3 px-1">
				<h2 className="text-base font-semibold">Changes</h2>
			</div>
			<p className="px-1 text-sm text-muted-foreground">Every change made through a plugin’s screens, by you, your paired devices and agents, newest first. Changes plugins make on their own aren’t listed.</p>
			<div className="flex flex-wrap items-center gap-2">
				<FilterMenu filter={{ id: "plugins", label: "Plugin", icon: "puzzle", options: pluginOptions, selected: pluginFilter }} emit={(_n, payload) => setPluginFilter(((payload as { values?: string[] })?.values ?? []) as string[])} />
				<FilterMenu filter={{ id: "actors", label: "Who", icon: "users", options: actorOptions, selected: actorFilter }} emit={(_n, payload) => setActorFilter(((payload as { values?: string[] })?.values ?? []) as HistoryActorFilter[])} />
				{active && (
					<Button variant="ghost" size="sm" onClick={() => (setPluginFilter([]), setActorFilter([]))}>
						Clear filters
					</Button>
				)}
			</div>
			<div className="@container min-w-0 overflow-hidden rounded-xl border bg-card shadow-sm">
				{error && <p className="border-b px-5 py-3 text-sm text-destructive">{error}</p>}
				{loading === "first" && !rows.length ? (
					<p className="flex items-center gap-2 px-5 py-6 text-sm text-muted-foreground">
						<Loader2 className="size-4 animate-spin" /> Reading the journal…
					</p>
				) : rows.length === 0 ? (
					<div className="space-y-3 px-5 py-8 text-center">
						<p className="text-sm font-medium">{active ? "No changes match" : "No changes yet"}</p>
						<p className="text-sm text-muted-foreground">{active ? "Try other filters." : "Changes appear here as you, your devices and agents make them."}</p>
					</div>
				) : (
					<>
						<Table aria-label="Changes" aria-busy={loading !== null} className={cn("transition-opacity duration-200", loading === "first" && "opacity-60")}>
							<TableHeader className="bg-muted/40">
								<TableRow className="hover:bg-transparent">
									<TableHead className="w-32 pl-5">Time</TableHead>
									<TableHead>Change</TableHead>
									<TableHead className="hidden @xl:table-cell">Plugin</TableHead>
									<TableHead className="hidden @md:table-cell">Who</TableHead>
									<TableHead className="w-24 pr-5 text-right">Outcome</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{rows.map((e) => {
									const outcome = OUTCOMES[e.outcome];
									const plugin = names.get(e.plugin) ?? e.plugin;
									return (
										<TableRow key={e.seq} className={cn("align-top", fresh.has(e.seq) && ENTERING)} style={fresh.has(e.seq) ? enterStyle : undefined}>
											<TableCell className="pl-5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
												<time dateTime={new Date(e.at).toISOString()} title={new Date(e.at).toLocaleString()}>
													{relative(e.at, now)}
												</time>
											</TableCell>
											<TableCell className="max-w-0 min-w-40 whitespace-normal">
												<div className="font-medium break-words">{what(e)}</div>
												<div className="truncate text-xs text-muted-foreground @xl:hidden">{[plugin, who(e.actor)].join(" · ")}</div>
												<div className="mt-0.5 text-xs break-words text-muted-foreground">
													{[
														e.rows?.length ? `${e.rows.length === 1 ? "Row" : "Rows"} ${e.rows.slice(0, 5).join(", ")}${e.rows.length > 5 ? ` and ${e.rows.length - 5} more` : ""}` : "",
														e.effect !== "write" ? e.effect : "",
														e.approval === "once" ? "you allowed it" : e.approval === "grant" ? "allowed by a grant" : "",
														e.snapshot ? `to the snapshot of ${when(snapshotTime(e.snapshot))}` : "",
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
											</TableCell>
										</TableRow>
									);
								})}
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
								{near.length > 1 && (
									<div role="radiogroup" aria-label="Snapshot" className="space-y-1">
										<p className="text-xs text-muted-foreground">Snapshots at or before that time</p>
										<div className="flex flex-wrap gap-1.5">
											{near.map((p) => {
												const on = p.id === point?.id;
												return (
													<button
														key={p.id}
														type="button"
														role="radio"
														aria-checked={on}
														onClick={() => setPicked(p.id)}
														className={cn("rounded-md border px-2 py-1 text-xs tabular-nums outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring", on ? "border-transparent bg-selected text-selected-foreground" : "hover:bg-accent hover:text-accent-foreground")}
													>
														{new Date(p.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })} · {REASONS[p.reason]}
													</button>
												);
											})}
										</div>
									</div>
								)}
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
								<span className="min-w-0 truncate">{e.name}</span>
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
			description="Snapshots of each plugin’s data, kept for 30 days, for restoring it to an earlier time."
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
							<div className="text-sm text-muted-foreground tabular-nums">{p.optedOut ? "No snapshots (the plugin opts out)" : p.snapshots ? `${formatBytes(p.bytes)} · ${p.snapshots} snapshot${p.snapshots === 1 ? "" : "s"}` : "No snapshots yet"}</div>
						</div>
					</div>
					<Button variant="outline" size="sm" disabled={!p.snapshots} onClick={() => setDeleting(p)}>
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
							This deletes its {target?.snapshots} snapshot{target?.snapshots === 1 ? "" : "s"} ({formatBytes(target?.bytes ?? 0)}), so it can’t be restored to an earlier time. Its data stays as it is, and the change journal keeps its entries.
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
