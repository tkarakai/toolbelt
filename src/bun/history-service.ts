// What the History screen, Settings and the debug API ask of the history (docs/architecture.md,
// "History"): the journal's entries, each plugin's snapshots and size, restore points, the restore
// preview, restoring, deleting a plugin's history and the size cap, and per-record history: reading
// records and reverting them. Restoring runs through the package manager's transaction
// (`PackageManager.restoreData`) inside the plugin's history queue. Reverting a form field's record
// sets the field back in an instance of the host's own; reverting an action's asks the plugin
// (`revert`). Only the person reverts, on the Mac or a paired device; agents read history only.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { History } from "./history";
import type { Snapshot } from "./history-store";
import { canonical, type ChangeJournal, type JournalEntry } from "./journal";
import { offerings, screenNames, type ScreenNames } from "../shared/actions";
import { isRevertible, type ActionDeclaration, type Field, type FormDeclaration, type Node, type RevertRecord, type ViewState } from "../shared/protocol";
import { recordText, WINDOW, type Actor, type EventSettled, type PersonActor } from "./host";
import { recordsOf, type FieldRevert, type NewRecord, type RecordSummary, type StoredRecord } from "./history-records";
import { restoreMigration, type Installed, type PackageManager, type RestoreActor, type RestoreRecord } from "./packages";
import {
	actorGroup,
	kindOf,
	matchesActors,
	matchesQuery,
	queryWords,
	type HistoryActorFilter,
	type HistoryEntriesFilter,
	type HistoryKind,
	type HistoryOutcome,
	type HistoryEntriesPage,
	type HistoryEntry,
	type HistoryOverview,
	type HistoryPlugin,
	type HistoryRequest,
	type HistoryResponse,
	type HistoryRecordsPage,
	type RestorePoint,
	type RestorePreview,
	type RestoreResult,
	type RevertResult,
	type RevertedEntry,
	type HistoryRecord,
} from "../shared/history";

/** The surface a ToolBelt change is journaled under. */
export const HISTORY_SURFACE = "toolbelt:history";

/**
 * A restore stood (the package manager's `restored` hook): its pending mark becomes the history's
 * latest restore, and it's journaled (`toolbelt:restore`, effect `write`, naming the snapshot).
 * Startup recovery calls this again for a committed restore whose transaction remained: then the
 * journal is searched for an entry with its transaction id first.
 */
export function recordRestore(history: History, journal: ChangeJournal, r: RestoreRecord) {
	history.restored(r.id, r.snapshot);
	if (r.recovered && journal.find(r.tx)) return;
	journal.host({ at: r.at, event: r.tx, actor: r.actor, plugin: r.id, surface: HISTORY_SURFACE, name: "toolbelt:restore", effect: "write", outcome: "ok", snapshot: r.snapshot });
}

const entryOf = ({ hash: _h, event: _e, ...rest }: HistoryEntry & { hash?: string; event?: string }): HistoryEntry => rest;

/**
 * Entries the History screen and `read_history` list: changes, so not events the plugin didn't
 * handle (it changed nothing, such as a pick that only opens a dialog). The journal keeps them.
 */
const changed = (e: { outcome: HistoryEntry["outcome"] }) => e.outcome !== "not-handled";
/** Changes a restore loses: those that went through (a failed or unhandled event changed nothing it reported). */
const wentThrough = (e: { outcome: HistoryEntry["outcome"] }) => e.outcome === "ok" || e.outcome === "no-answer";

/** Row titles kept per plugin, so a row gone from its screens still has the name it had. */
const REMEMBERED_ROWS = 5000;
/** How far before a time filter's start the journal is still read: entries are in time order give or take a held field edit or an approval's wait. */
const TIME_SLACK_MS = 10 * 60_000;

/** How long a revert waits for its own instance of a screen to render (ms). */
export const REVERT_RENDER_MS = 4000;

/** What reverting needs from the plugin host (`PluginHost` has it). */
export type RevertHost = {
	open(plugin: string, surface: string, instance?: string, view?: ViewState): unknown;
	close(plugin: string, surface: string, instance?: string): void;
	setView(plugin: string, surface: string, instance: string, view: ViewState): void;
	snapshot(plugin: string, surface: string, instance?: string): { tree: Node | null; error?: string } | null;
	personView(plugin: string, surface: string): ViewState;
	nextTree(plugin: string, surface: string, instance: string, ms: number): Promise<boolean>;
	hostFieldEvent(plugin: string, surface: string, instance: string, payload: Record<string, unknown>, actor: PersonActor): Promise<EventSettled> | { refused: string };
	revert(plugin: string, record: RevertRecord, actor: PersonActor): Promise<EventSettled> | { refused: string };
	declarations(plugin: string): { actions: Record<string, ActionDeclaration>; forms: Record<string, FormDeclaration> } | null;
};

/** A revert refused before anything was sent (who's asking, a missing change, nothing to revert). */
export class RevertRefusal extends Error {}

/** One record's revert: put back (with the records the revert made), or why not; `sent` when the plugin may have changed something. */
type Reverted = { record: number; ok: true; records: NewRecord[]; rows: string[] } | { record: number; ok: false; error: string; sent: boolean; rows: string[] };

export class HistoryService {
	constructor(
		private readonly o: {
			history: History;
			journal: ChangeJournal;
			packages: PackageManager;
			cap: () => number;
			setCap: (bytes: number) => void;
			/** Something the History screen shows changed (a restore, a deletion, the cap). */
			changed?: () => void;
			/** What a plugin's screens, as last rendered, call its actions, fields and rows. */
			names?: (plugin: string) => ScreenNames;
			/** The plugin host, for reverting (without it reverts are refused). */
			host?: RevertHost;
			revertRenderMs?: number;
		},
	) {}

	/** Per plugin: the end of its queued reverts (one at a time, so two don't race on a field). */
	private reverting = new Map<string, Promise<unknown>>();

	/** Per plugin: what its screens have called things while ToolBelt ran (the newest name wins). */
	private remembered = new Map<string, ScreenNames>();

	/** What a plugin's screens call things now, over what they called them earlier. */
	private namesOf(plugin: string): ScreenNames {
		const now = this.o.names?.(plugin);
		let kept = this.remembered.get(plugin);
		if (!kept) this.remembered.set(plugin, (kept = { actions: new Map(), fields: new Map(), rows: new Map() }));
		if (now)
			for (const k of ["actions", "fields", "rows"] as const)
				for (const [id, name] of now[k]) {
					kept[k].delete(id);
					kept[k].set(id, name);
				}
		for (const k of ["actions", "fields", "rows"] as const) for (const id of kept[k].keys()) if (kept[k].size > REMEMBERED_ROWS) kept[k].delete(id); else break;
		return kept;
	}

	/**
	 * An entry with its action's or field's label and its rows' titles, where the screens name them,
	 * else where its records do (`rowTitle`: rows no screen shows, such as a plugin's settings).
	 */
	private named(e: HistoryEntry, names: Map<string, ScreenNames>, recorded: Record<string, string> = {}): HistoryEntry {
		let n = names.get(e.plugin);
		if (!n) names.set(e.plugin, (n = this.namesOf(e.plugin)));
		// ToolBelt's own changes (a revert's rows) get row titles, never a plugin's action names.
		const own = e.name.startsWith("toolbelt:");
		const label = own ? undefined : n.actions.get(e.name);
		const field = label || own ? undefined : n.fields.get(e.name);
		const titles = Object.fromEntries((e.rows ?? []).flatMap((id) => (n.rows.has(id) ? [[id, n.rows.get(id)!]] : Object.hasOwn(recorded, id) ? [[id, recorded[id]!]] : [])));
		return { ...e, ...(label ? { label } : {}), ...(field ? { field } : {}), ...(Object.keys(titles).length ? { titles } : {}) };
	}

	private installed(plugin: string): Installed | undefined {
		const p = this.o.packages.registry().plugins[plugin];
		return p && !p.removed ? p : undefined;
	}

	overview(): HistoryOverview {
		const registry = this.o.packages.registry().plugins;
		const status = this.o.history.status().plugins;
		const ids = new Set([...Object.keys(registry), ...Object.keys(status)]);
		const plugins: HistoryPlugin[] = [];
		for (const id of ids) {
			const record = registry[id];
			const s = status[id];
			// A removed plugin without history has nothing to show.
			if ((!record || record.removed) && !s?.snapshots && !s?.records?.bytes) continue;
			plugins.push({
				id,
				name: record?.manifest.name ?? id,
				...(record?.manifest.icon ? { icon: record.manifest.icon } : {}),
				installed: !!record && !record.removed,
				// As of the last prune (after each snapshot, at start and daily), else measured now.
				bytes: s?.snapshots ? (s.bytes ?? this.o.history.size(id)) : 0,
				snapshots: s?.snapshots ?? 0,
				...(s?.newest ? { newest: s.newest.at } : {}),
				restorable: this.points(id).length,
				recordBytes: s?.records?.bytes ?? 0,
				optedOut: this.o.history.optedOut(id),
				...(s?.error ? { error: s.error } : {}),
				...(s?.restore ? { restore: { at: s.restore.at, restored: s.restore.restored, before: s.restore.before } } : {}),
			});
		}
		plugins.sort((a, b) => Number(b.installed) - Number(a.installed) || a.name.localeCompare(b.name));
		const j = this.o.journal.status();
		const agents = [...new Set(this.o.journal.read(1000).flatMap((e) => (e.actor.kind === "agent" ? [e.actor.client] : [])))].sort();
		return {
			plugins,
			capBytes: this.o.cap(),
			agents,
			journal: { entries: j.entries, breakCount: j.breakCount, breaks: j.breaks, writable: j.writable, ...(j.error ? { error: j.error } : {}), dropped: j.dropped },
		};
	}

	/**
	 * Journal entries, newest first, matching the filter (by plugin, who, result, kind, time and
	 * words, as the screens name things); `before` pages by seq.
	 */
	entries(q: HistoryEntriesFilter & { before?: number; limit?: number } = {}): HistoryEntriesPage {
		const limit = Math.max(1, Math.min(500, Math.floor(q.limit ?? 100)));
		const plugins = q.plugins?.length ? new Set(q.plugins) : null;
		const outcomes = q.outcomes?.length ? new Set<string>(q.outcomes) : null;
		const kinds = q.kinds?.length ? new Set<string>(q.kinds) : null;
		const words = queryWords(q.query);
		const names = new Map<string, ScreenNames>();
		const registry = words.length ? this.o.packages.registry().plugins : {};
		const found = this.o.journal.read(limit + 1, {
			before: q.before,
			match: (e) =>
				changed(e) &&
				(!plugins || plugins.has(e.plugin)) &&
				matchesActors(e.actor, q.actors) &&
				(!outcomes || outcomes.has(e.outcome)) &&
				(!kinds || kinds.has(kindOf(e))) &&
				(q.since === undefined || e.at >= q.since) &&
				(q.until === undefined || e.at <= q.until) &&
				(!words.length || matchesQuery(this.named(entryOf(e), names), words, registry[e.plugin]?.manifest.name)),
			...(q.since !== undefined ? { stop: (e: JournalEntry) => e.at < q.since! - TIME_SLACK_MS } : {}),
		});
		return { entries: this.described(found.slice(0, limit)), more: found.length > limit };
	}

	/**
	 * Journal entries as the History screen and agents get them: named as the screens name things,
	 * an agent's with its event id (its audit entry names it too), with how many records each has
	 * and how many can be reverted, and a revert's with the change it reverted.
	 */
	private described(found: JournalEntry[]): HistoryEntry[] {
		const names = new Map<string, ScreenNames>();
		const counts = new Map<string, Map<number, RecordSummary>>();
		for (const plugin of new Set(found.map((e) => e.plugin)))
			if (existsSync(join(this.o.history.root, plugin, "records.sqlite")))
				counts.set(plugin, this.o.history.records(plugin).summaries(found.filter((e) => e.plugin === plugin).map((e) => e.seq)));
		const reverted = this.revertedOf(found, names);
		return found.map((e) => {
			const c = counts.get(e.plugin)?.get(e.seq);
			const entry = entryOf(e);
			// A change whose event names no row (a dialog's Save) is named by the rows its records changed.
			if (!entry.rows?.length && c?.rows.length) entry.rows = c.rows;
			return {
				...this.named(entry, names, c?.titles),
				...(e.actor.kind === "agent" ? { event: e.event } : {}),
				...(c?.records ? { records: c.records } : {}),
				...(c?.revertible ? { revertible: c.revertible } : {}),
				...(c?.reverted ? { revertedRecords: c.reverted } : {}),
				...(e.revert ? { reverted: reverted.get(e.revert.seq) ?? { seq: e.revert.seq, name: "" } } : {}),
			};
		});
	}

	/** The changes `toolbelt:revert` entries reverted (two levels: a revert of a revert names both), by seq. */
	private revertedOf(found: JournalEntry[], names: Map<string, ScreenNames>, depth = 0): Map<number, RevertedEntry> {
		const out = new Map<number, RevertedEntry>();
		const wanted = new Set(found.flatMap((e) => (e.revert ? [e.revert.seq] : [])));
		if (!wanted.size || depth > 1) return out;
		const lowest = Math.min(...wanted);
		const originals = this.o.journal.read(wanted.size, { match: (e) => wanted.has(e.seq), stop: (e) => e.seq < lowest });
		const deeper = this.revertedOf(originals, names, depth + 1);
		for (const o of originals) {
			const n = this.named(entryOf(o), names);
			out.set(o.seq, {
				seq: o.seq,
				at: o.at,
				name: o.name,
				...(n.label ? { label: n.label } : {}),
				...(n.field ? { field: n.field } : {}),
				...(o.revert && deeper.has(o.revert.seq) ? { reverted: deeper.get(o.revert.seq)! } : {}),
			});
		}
		return out;
	}

	/**
	 * The plugin's journal entries for agents (`read_history`), newest first: only `row`'s (entries
	 * that name it), from `since` on, made by whom `by` keeps; each with its records, masked as
	 * reads always are (never revert payloads).
	 */
	agentEntries(plugin: string, q: { row?: string; since?: number; by?: (actor: JournalEntry["actor"]) => boolean; limit?: number } = {}): { entries: (HistoryEntry & { changes: HistoryRecord[] })[]; more: boolean } {
		const limit = Math.max(1, Math.min(100, Math.floor(q.limit ?? 20)));
		// A field edit the journal still holds (coalescing) is written first, so the read has it.
		this.o.journal.commit(plugin);
		const found = this.o.journal.read(limit + 1, {
			match: (e) => changed(e) && e.plugin === plugin && (q.row === undefined || (e.rows ?? []).includes(q.row)) && (q.by?.(e.actor) ?? true),
			...(q.since !== undefined ? { stop: (e: JournalEntry) => e.at < q.since! - 60_000 } : {}),
		}).filter((e) => q.since === undefined || e.at >= q.since);
		const page = found.slice(0, limit);
		const store = existsSync(join(this.o.history.root, plugin, "records.sqlite")) ? this.o.history.records(plugin) : null;
		return {
			entries: this.described(page).map((e) => ({ ...e, changes: store ? store.bySeq(e.seq) : [] })),
			more: found.length > limit,
		};
	}

	/**
	 * The snapshots the plugin can be restored to, oldest first: an installed plugin's readable
	 * snapshots whose data it reads, or converts with its migration. Never a newer schema's.
	 */
	points(plugin: string): RestorePoint[] {
		const installed = this.installed(plugin);
		if (!installed || this.o.history.optedOut(plugin) || !existsSync(join(this.o.history.root, plugin))) return [];
		const out: RestorePoint[] = [];
		for (const s of this.o.history.list(plugin)) {
			const how = restoreMigration(installed, s.schema);
			if (how === "none" || how === "migrate") out.push(pointOf(s, how === "migrate"));
		}
		return out;
	}

	private point(plugin: string, snapshot: string): RestorePoint {
		const point = this.points(plugin).find((p) => p.id === snapshot);
		if (!point) throw new Error(this.installed(plugin) ? `${plugin} can't be restored to snapshot ${snapshot}` : `${plugin} isn't installed`);
		return point;
	}

	/** What restoring the snapshot loses: the plugin's journaled changes since it, by who, and what reached outside. */
	preview(plugin: string, snapshot: string): RestorePreview {
		const point = this.point(plugin, snapshot);
		const lost = this.o.journal.since(plugin, point.seq).filter(wentThrough);
		const counts = { total: lost.length, you: 0, devices: 0, agents: [] as { name: string; count: number }[] };
		const agents = new Map<string, number>();
		for (const e of lost) {
			const g = actorGroup(e.actor);
			if (g === "you") counts.you++;
			else if (g === "devices") counts.devices++;
			else agents.set(g.slice(6), (agents.get(g.slice(6)) ?? 0) + 1);
		}
		counts.agents = [...agents].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
		const names = this.namesOf(plugin);
		return {
			plugin,
			name: this.installed(plugin)?.manifest.name ?? plugin,
			point,
			lost: counts,
			external: lost
				.filter((e) => e.effect === "external")
				.map((e) => ({ name: e.name, ...(names.actions.has(e.name) ? { label: names.actions.get(e.name)! } : {}), at: e.at, surface: e.surface })),
		};
	}

	/** Restores the plugin's data to the snapshot (by the person). */
	async restore(plugin: string, snapshot: string, actor?: RestoreActor) {
		this.point(plugin, snapshot);
		try {
			return await this.o.packages.restoreData(plugin, this.o.history.restoreSource(plugin, snapshot, actor));
		} finally {
			this.o.changed?.();
		}
	}

	/**
	 * The plugin's records, newest first: a row's (`row`), a journal entry's (`seq`), or all of them;
	 * paged by record id (`before`). Sensitive values read masked and revert payloads never leave.
	 */
	records(plugin: string, q: { row?: string; seq?: number; before?: number; limit?: number } = {}): HistoryRecordsPage {
		if (!existsSync(join(this.o.history.root, plugin, "records.sqlite"))) return { records: [], more: false };
		const store = this.o.history.records(plugin);
		if (q.seq !== undefined) return { records: store.bySeq(q.seq).reverse(), more: false };
		return q.row !== undefined ? store.byRow(q.row, q) : store.newest(q);
	}

	/**
	 * Reverts a journal entry's records (all of them, as a whole, or only `record`), by the person on
	 * the Mac or a paired device: agents are refused. Each revertible record is put back, newest
	 * first: a form field's in an instance of the host's own, set to the value it had, unless it
	 * changed since; an action's by the plugin (`revert`). When anything was sent, the revert is
	 * journaled (`toolbelt:revert`, naming the entry and the records tried) with the records it made,
	 * and the plugin is snapshotted. Throws `RevertRefusal` when nothing could be tried.
	 */
	async revert(plugin: string, seq: number, actor: Actor = WINDOW, only?: number): Promise<RevertResult> {
		if (actor.kind !== "person") throw new RevertRefusal("Only the person reverts changes: agents can read history but not revert it.");
				const host = this.o.host;
		if (!host) throw new RevertRefusal("Reverting isn't available here.");
		const previous = this.reverting.get(plugin) ?? Promise.resolve();
		const work = previous.then(
			() => this.revertNow(host, plugin, seq, actor, only),
			() => this.revertNow(host, plugin, seq, actor, only),
		);
		const tail = work.catch(() => {});
		this.reverting.set(plugin, tail);
		void tail.then(() => this.reverting.get(plugin) === tail && this.reverting.delete(plugin));
		try {
			return await work;
		} finally {
			this.o.changed?.();
		}
	}

	private async revertNow(host: RevertHost, plugin: string, seq: number, actor: PersonActor, only?: number): Promise<RevertResult> {
		if (!this.installed(plugin)) throw new RevertRefusal(`${plugin} isn't installed.`);
		const entry = this.o.journal.read(1, { match: (e) => e.seq === seq, stop: (e) => e.seq < seq })[0];
		if (!entry || entry.plugin !== plugin) throw new RevertRefusal(`${plugin} has no change ${seq}.`);
		let records = existsSync(join(this.o.history.root, plugin, "records.sqlite")) ? this.o.history.records(plugin).bySeq(seq, true) : [];
		if (only !== undefined) records = records.filter((r) => r.id === only);
		if (!records.length) throw new RevertRefusal(only !== undefined ? `Change ${seq} has no record ${only}.` : `Change ${seq} has no records to revert.`);
		// A whole entry reverts what wasn't put back already.
		if (only === undefined) {
			const left = records.filter((r) => r.revertedBy === undefined);
			if (!left.length) throw new RevertRefusal(`Change ${seq} was already reverted.`);
			records = left;
		}
		const names = this.namesOf(plugin);
		const results: Reverted[] = [];
		// Newest first: two records of one field go back in the order they came.
		for (const r of [...records].reverse()) results.push(await this.revertOne(host, plugin, entry, r, actor, names));
		const tried = results.filter((x) => x.ok || x.sent);
		const failed = results.flatMap((x) => (x.ok ? [] : [{ record: x.record, error: x.error }]));
		const reverted = results.flatMap((x) => (x.ok ? [x.record] : []));
		if (!tried.length) return { ok: false, reverted, failed };
		const rows = [...new Set(tried.flatMap((x) => x.rows).filter(Boolean))].slice(0, 200);
		const written = this.o.journal.host({
			at: Date.now(),
			event: crypto.randomUUID(),
			actor,
			plugin,
			surface: HISTORY_SURFACE,
			name: "toolbelt:revert",
			effect: "write",
			...(rows.length ? { rows } : {}),
			outcome: failed.length ? "error" : "ok",
			...(failed.length ? { error: `${failed.length} of ${results.length} not reverted: ${failed.map((f) => f.error).join("; ")}`.slice(0, 500) } : {}),
			revert: { seq, records: tried.map((x) => x.record) },
		});
		if (written) {
			// The records put back can't be reverted again; the revert's records name the change they put back.
			this.o.history.markReverted(plugin, reverted, written.seq);
			this.o.history.keepRecords(written, tried.flatMap((x) => (x.ok ? x.records.map((r) => ({ ...r, reverts: seq })) : [])));
		}
		this.o.history.schedule(plugin);
		return { ok: !failed.length, ...(written ? { seq: written.seq } : {}), reverted, failed };
	}

	/** Puts back one record, or says why it can't. */
	private async revertOne(host: RevertHost, plugin: string, entry: JournalEntry, r: StoredRecord, actor: PersonActor, names: ScreenNames): Promise<Reverted> {
		const title = r.row ? (names.rows.get(r.row) ?? r.rowTitle) : undefined;
		const rowName = r.row ? (title ? JSON.stringify(title) : `#${r.row}`) : "";
		const what = r.field ? (rowName ? `${rowName}'s ${r.field}` : r.field) : rowName || "It";
		const refuse = (error: string, sent = false): Reverted => ({ record: r.id, ok: false, error, sent, rows: [r.row] });
		if (entry.effect === "external") return refuse(`${what} reached outside the plugin and can't be reverted`);
		if (!r.revertible) return refuse(`${what} can't be reverted: the plugin didn't say how to put it back`);
		if (r.revertedBy !== undefined) return refuse(`${what} was already reverted`);
		if (r.source === "field") return this.revertField(host, plugin, r, actor, what, refuse);
		const declared = host.declarations(plugin)?.actions;
		if (!declared || !Object.hasOwn(declared, r.name) || !isRevertible(declared[r.name])) return refuse(`${what} can't be reverted: the plugin no longer declares ${JSON.stringify(r.name)} revertible`);
		const record: RevertRecord = {
			row: r.row,
			kind: r.kind,
			...(r.field !== undefined ? { field: r.field } : {}),
			...(!r.sensitive && r.from !== undefined ? { from: r.from } : {}),
			...(!r.sensitive && r.to !== undefined ? { to: r.to } : {}),
			revert: r.revert,
			at: r.at,
			seq: r.seq,
			name: r.name,
			surface: r.surface,
		};
		const sent = host.revert(plugin, record, actor);
		if ("refused" in sent) return refuse(`${what} wasn't reverted: ${sent.refused}`);
		const settled = await sent;
		if (settled.outcome === "ok") return { record: r.id, ok: true, records: recordsOf({ name: r.name, effect: "write", surface: r.surface }, [settled]), rows: [r.row] };
		if (settled.outcome === "not-handled") return refuse(settled.error ?? `${what} wasn't reverted: the plugin didn't put it back`);
		return refuse(settled.outcome === "error" ? `${what}: ${settled.error ?? "the plugin failed"}` : `${what}: ${settled.error ?? "no answer"}`, true);
	}

	/**
	 * A form field's record: open its screen in an instance of the host's own (with the person's view,
	 * then the screen's defaults if that hides the row), check the field still shows the record's
	 * `to`, and set it to the value before, as the person.
	 */
	private async revertField(host: RevertHost, plugin: string, r: StoredRecord, actor: PersonActor, what: string, refuse: (error: string, sent?: boolean) => Reverted): Promise<Reverted> {
		const rev = r.revert as FieldRevert | undefined;
		if (!rev || typeof rev.form !== "string" || typeof rev.field !== "string") return refuse(`${what} can't be reverted: its record is incomplete`);
		const instance = `toolbelt:revert:${crypto.randomUUID()}`;
		const wait = this.o.revertRenderMs ?? REVERT_RENDER_MS;
		const person = host.personView(plugin, r.surface);
		const views = canonical(person) === "{}" ? [{}] : [person, {}];
		const row = r.row || undefined;
		let spot: { field: Field } | undefined;
		let rowShown = false;
		const rendered = host.nextTree(plugin, r.surface, instance, wait);
		try {
			host.open(plugin, r.surface, instance, views[0]);
		} catch (error) {
			return refuse(`${what} can't be reverted: ${error instanceof Error ? error.message : String(error)}`);
		}
		try {
			for (let i = 0; i < views.length && !spot; i++) {
				if (i === 0) await rendered;
				else {
					const next = host.nextTree(plugin, r.surface, instance, wait);
					host.setView(plugin, r.surface, instance, views[i]);
					await next;
				}
				const tree = host.snapshot(plugin, r.surface, instance)?.tree;
				if (!tree) continue;
				spot = offerings(tree).fields.find((f) => !f.control && f.form === rev.form && f.field.id === rev.field && f.row === row) as { field: Field } | undefined;
				rowShown ||= row === undefined || screenNames(tree).rows.has(row);
			}
			if (!spot) return refuse(rowShown ? `${what} is no longer there` : `${what} can't be reverted: ${r.row ? `#${r.row}` : "the form"} is gone`);
			const current = spot.field.value;
			const same = canonical(current) === canonical(rev.to) || (!r.sensitive && r.to !== undefined && recordText(spot.field, current) === r.to);
			if (!same) return refuse(`${what} changed again since`);
			const sent = host.hostFieldEvent(plugin, r.surface, instance, { form: rev.form, field: rev.field, value: rev.from as never, ...(row !== undefined ? { rowId: row } : {}) }, actor);
			if ("refused" in sent) return refuse(`${what} wasn't reverted: ${sent.refused}`);
			const settled = await sent;
			if (settled.outcome === "ok") return { record: r.id, ok: true, records: recordsOf({ name: `${rev.form}.${rev.field}`, effect: "write", surface: r.surface }, [settled]), rows: [r.row] };
			if (settled.outcome === "not-handled") return refuse(`${what} wasn't reverted: ${settled.error ?? "the plugin didn't handle it"}`);
			return refuse(`${what}: ${settled.error ?? settled.outcome}`, true);
		} finally {
			host.close(plugin, r.surface, instance);
		}
	}

	/** Deletes the plugin's snapshots (its journal entries stay). */
	async delete(plugin: string) {
		await this.o.history.delete(plugin);
		this.o.changed?.();
	}

	setCap(bytes: number) {
		if (!Number.isSafeInteger(bytes) || bytes < 1024 ** 2) throw new Error("The cap must be at least 1 MB");
		this.o.setCap(bytes);
		void this.o.history.pruneAll();
		this.o.changed?.();
	}

	/** The `history` request of a person's screen (the Mac's window or a paired device; `actor` says which). */
	async handle(req: HistoryRequest, actor?: RestoreActor): Promise<HistoryResponse> {
		const named = (plugin: unknown) => {
			if (typeof plugin !== "string" || !/^[a-z0-9][\w.-]*$/i.test(plugin)) throw new Error("plugin required");
			return plugin;
		};
		switch (req?.kind) {
			case "overview":
				return this.overview();
			case "entries": {
				const strings = <T extends string>(v: unknown, allowed?: readonly T[]) => (Array.isArray(v) ? v.filter((x): x is T => typeof x === "string" && (!allowed || allowed.includes(x as T))) : undefined);
				const time = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
				return this.entries({
					plugins: Array.isArray(req.plugins) ? req.plugins.map(named) : undefined,
					actors: strings<HistoryActorFilter>(req.actors),
					outcomes: strings<HistoryOutcome>(req.outcomes, ["ok", "error", "no-answer"]),
					kinds: strings<HistoryKind>(req.kinds, ["write", "external", "destructive", "restore", "revert"]),
					query: typeof req.query === "string" ? req.query.slice(0, 200) : undefined,
					since: time(req.since),
					until: time(req.until),
					before: typeof req.before === "number" ? req.before : undefined,
					limit: typeof req.limit === "number" ? req.limit : undefined,
				});
			}
			case "points":
				return this.points(named(req.plugin));
			case "preview":
				return this.preview(named(req.plugin), String(req.snapshot));
			case "restore":
				return this.restore(named(req.plugin), String(req.snapshot), actor).then(
					(r): RestoreResult => ({ ok: true, tx: r.tx, migrated: r.migrated }),
					(error): RestoreResult => ({ ok: false, error: error instanceof Error ? error.message : String(error) }),
				);
			case "delete":
				await this.delete(named(req.plugin));
				return { ok: true };
			case "records":
				return this.records(named(req.plugin), {
					...(typeof req.row === "string" ? { row: req.row } : {}),
					...(typeof req.seq === "number" ? { seq: req.seq } : {}),
					...(typeof req.before === "number" ? { before: req.before } : {}),
					...(typeof req.limit === "number" ? { limit: req.limit } : {}),
				});
			case "revert":
				if (typeof req.seq !== "number") throw new Error("seq required");
				return this.revert(named(req.plugin), req.seq, actor ?? WINDOW, typeof req.record === "number" ? req.record : undefined).catch(
					(error): RevertResult => ({ ok: false, error: error instanceof Error ? error.message : String(error), reverted: [], failed: [] }),
				);
			case "cap":
				this.setCap(req.bytes);
				return { ok: true };
		}
		throw new Error("Unknown history request");
	}

	/**
	 * The debug API's restore routes (the app's debug channel and the browser preview):
	 * `GET /history/points?plugin=<id>`, `GET /history/preview?plugin=<id>&snapshot=<id>` (or
	 * `at=<ms>`: the newest restore point at or before it), `POST /history/restore?plugin=<id>&snapshot=<id>`
	 * (or `at=`) and `POST /history/delete?plugin=<id>`; per-record history's
	 * `GET /history/records?plugin=<id>` (with `row=<id>` or `seq=<n>`, and `before=<record id>`,
	 * `limit=`) and `POST /history/revert?plugin=<id>&seq=<n>` (optionally `record=<id>`), as the
	 * person in the window. Undefined for other paths.
	 */
	async route(req: Request, url: URL): Promise<Response | undefined> {
		const routes = ["/history/points", "/history/preview", "/history/restore", "/history/delete", "/history/records", "/history/revert"];
		if (!routes.includes(url.pathname)) return undefined;
		const plugin = url.searchParams.get("plugin") ?? "";
		if (!/^[a-z0-9][\w.-]*$/i.test(plugin)) return Response.json({ error: "plugin=<id> required" }, { status: 400 });
		const pick = () => {
			const id = url.searchParams.get("snapshot");
			if (id) return id;
			const at = Number(url.searchParams.get("at"));
			if (!Number.isFinite(at) || !url.searchParams.get("at")) throw new Error("snapshot=<id> or at=<ms> required");
			const point = this.points(plugin).filter((p) => p.at <= at).at(-1);
			if (!point) throw new Error(`${plugin} has no restore point at or before ${new Date(at).toISOString()}`);
			return point.id;
		};
		try {
			switch (url.pathname) {
				case "/history/points":
					return Response.json({ plugin, points: this.points(plugin) });
				case "/history/preview":
					return Response.json(this.preview(plugin, pick()));
				case "/history/restore": {
					if (req.method !== "POST") return new Response("POST", { status: 405 });
					const snapshot = pick();
					const r = await this.restore(plugin, snapshot);
					return Response.json({ plugin, restored: true, snapshot, tx: r.tx, migrated: r.migrated });
				}
				case "/history/delete":
					if (req.method !== "POST") return new Response("POST", { status: 405 });
					await this.delete(plugin);
					return Response.json({ plugin, deleted: true });
				case "/history/records": {
					const num = (k: string) => (url.searchParams.has(k) && Number.isSafeInteger(Number(url.searchParams.get(k))) ? Number(url.searchParams.get(k)) : undefined);
					const row = url.searchParams.get("row");
					return Response.json({
						plugin,
						...this.records(plugin, { ...(row !== null ? { row } : {}), ...(num("seq") !== undefined ? { seq: num("seq") } : {}), ...(num("before") !== undefined ? { before: num("before") } : {}), ...(num("limit") !== undefined ? { limit: num("limit") } : {}) }),
					});
				}
				case "/history/revert": {
					if (req.method !== "POST") return new Response("POST", { status: 405 });
					const seq = Number(url.searchParams.get("seq"));
					if (!Number.isSafeInteger(seq) || seq < 1) throw new Error("seq=<n> required");
					const record = url.searchParams.get("record");
					return Response.json({ plugin, ...(await this.revert(plugin, seq, WINDOW, record !== null ? Number(record) : undefined)) });
				}
			}
		} catch (error) {
			return Response.json({ plugin, error: error instanceof Error ? error.message : String(error) }, { status: 409 });
		}
		return undefined;
	}
}

const pointOf = (s: Snapshot, migrate: boolean): RestorePoint => ({ id: s.id, at: s.at, reason: s.reason, seq: s.seq, version: s.version, schema: s.schema, migrate });

