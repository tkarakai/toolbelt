// When the host snapshots plugin data (docs/architecture.md, "History"): after journaled changes
// (coalesced), when a plugin starts with files that differ from its newest snapshot, and before
// upgrades. Each snapshot clones the data folder into staging while that plugin's events wait,
// then cuts and stores pieces (src/bun/history-store.ts) in the background. A snapshot that fails
// never holds up or fails an event: it is logged once and reported in `status()`. Per-record
// history (`records.sqlite`, src/bun/history-records.ts) lives in the same folder: the journal
// hands it each entry's events (`keep`), and it's pruned and deleted with the snapshots.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { HistoryDeclaration } from "../shared/protocol";
import type { EventSettled } from "./host";
import type { JournalEntry } from "./journal";
import { RECORDS_CAP, RECORDS_FILE, RecordStore, recordsOf, type HistoryRecord, type NewRecord } from "./history-records";
import type { HistoryActorCount, HistoryActorFilter } from "../shared/history";
import { cloneData, differs, prune, PieceStore, type CutStats, type PruneResult, type RestoreRecordMark, type Snapshot, type SnapshotReason } from "./history-store";
import type { RestoreActor, RestoreSource } from "./packages";

/** A change snapshot waits for this long without further changes (ms)… */
export const QUIET_MS = 10_000;
/** …but no longer than this after the first change it covers (ms). */
export const MAX_WAIT_MS = 60_000;
/** The default size cap of each plugin's history (bytes). */
export const DEFAULT_CAP = 1024 ** 3;
/** Pruning of every plugin, and the journal's old files, runs this often (ms). */
export const MAINTENANCE_MS = 24 * 3_600_000;

/** What the host knows about a plugin when it snapshots it. */
export type PluginHistoryInfo = { version: string; schema: number | null; history?: HistoryDeclaration };

/** What `History` needs from the plugin host. */
export type HistorySource = {
	/** Runs `work` while the plugin's events wait (they're sent, in order, once it ends). */
	hold<T>(plugin: string, work: () => Promise<T>): Promise<T>;
	/** Null when the plugin isn't known. */
	info(plugin: string): PluginHistoryInfo | null;
	/** The plugin's records changed (kept, pruned, deleted): screens with `history` nodes refill. */
	recordsChanged?(plugin: string): void;
};

export type PluginHistoryStatus = {
	snapshots: number;
	newest?: { id: string; at: number; reason: SnapshotReason };
	/** Bytes on disk, as of the last prune. */
	bytes?: number;
	/** A change snapshot is waiting for the plugin to go quiet. */
	pending: boolean;
	/** The latest failure, until a snapshot succeeds again. */
	error?: string;
	/** Snapshots that failed since start. */
	failures: number;
	/** Snapshot lists that couldn't be read (ignored). */
	problems: number;
	/** Per-record history: its database's bytes on disk, and its latest failure until an operation succeeds. */
	records?: { bytes: number; error?: string; failures: number };
	/** The latest restore that stood; its `before` snapshot is kept until the next one. */
	restore?: RestoreRecordMark;
};

export type HistoryStatus = { root: string; plugins: Record<string, PluginHistoryStatus> };

/** A snapshot taken, with what it cost. */
export type Taken = { snapshot: Snapshot; stats: CutStats; cloneMs: number; cutMs: number };

/** A short summary of a snapshot, for lists. */
export const summary = (s: Snapshot) => ({ id: s.id, at: s.at, reason: s.reason, seq: s.seq, version: s.version, schema: s.schema, exclude: s.exclude, files: s.files.length, bytes: s.bytes });

type PluginState = { timer?: ReturnType<typeof setTimeout>; first?: number; error?: string; failures: number; bytes?: number };

export class History {
	private source?: HistorySource;
	private stores = new Map<string, PieceStore>();
	private recordStores = new Map<string, RecordStore>();
	private states = new Map<string, PluginState>();
	/** Per plugin: the end of its queued work (snapshots and prunes run one at a time). */
	private queues = new Map<string, Promise<unknown>>();
	/** Per plugin: snapshots a restore in progress is using (never pruned meanwhile). */
	private using = new Map<string, Set<string>>();
	private stopped = false;

	constructor(
		/** `history/` in the profile. */
		readonly root: string,
		private readonly opts: {
			/** The folder that holds each plugin's data folder. */
			data: string;
			/** The plugin's newest change journal seq (writing an entry it still holds first). */
			seq?: (plugin: string) => number;
			/** The per-plugin size cap (bytes); `DEFAULT_CAP` without it. */
			cap?: () => number;
			/** The per-plugin cap of records (bytes); `RECORDS_CAP` without it. */
			recordsCap?: () => number;
			log?: (line: string) => void;
			quietMs?: number;
			maxWaitMs?: number;
			now?: () => number;
		},
	) {}

	/** Connects the plugin host (`PluginHost` does it when given a history). */
	attach(source: HistorySource) {
		this.source = source;
	}

	store(plugin: string): PieceStore {
		let s = this.stores.get(plugin);
		if (!s) this.stores.set(plugin, (s = new PieceStore(join(this.root, plugin))));
		return s;
	}

	/** The plugin's per-record history (opened on first use). */
	records(plugin: string): RecordStore {
		let s = this.recordStores.get(plugin);
		if (!s) this.recordStores.set(plugin, (s = new RecordStore(join(this.root, plugin), (line) => this.log(line))));
		return s;
	}

	/**
	 * A journal entry was written (`ChangeJournal.written`): keeps the records its events carry, or
	 * the host's own field record (`recordsOf`), under its seq. Never throws.
	 */
	keep(entry: JournalEntry, events: readonly EventSettled[]) {
		this.keepRecords(entry, recordsOf(entry, events));
	}

	/** Keeps records under a journal entry's seq (a revert's too). Returns their ids. */
	keepRecords(entry: Pick<JournalEntry, "plugin" | "seq" | "at" | "actor">, records: NewRecord[]): number[] {
		if (!records.length) return [];
		const ids = this.records(entry.plugin).insert(entry.seq, entry.at, entry.actor, records);
		if (ids.length) this.recordsChanged(entry.plugin);
		return ids;
	}

	/** Marks records as put back by the `toolbelt:revert` entry `by`, and redraws the plugin's history nodes. */
	markReverted(plugin: string, ids: readonly number[], by: number) {
		if (!ids.length) return;
		this.records(plugin).markReverted(ids, by);
		this.recordsChanged(plugin);
	}

	/** Tells the plugin host the plugin's records changed (never throws). */
	private recordsChanged(plugin: string) {
		try {
			this.source?.recordsChanged?.(plugin);
		} catch (error) {
			this.log(`can't redraw ${plugin}'s history: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	/** A row's records, newest first (`history` nodes): none, without opening anything, when the plugin has no records yet. */
	rowRecords(plugin: string, row: string, limit: number, before?: number, actors?: readonly HistoryActorFilter[]): { records: HistoryRecord[]; more: boolean } {
		if (!this.recordStores.has(plugin) && !existsSync(join(this.root, plugin, RECORDS_FILE))) return { records: [], more: false };
		return this.records(plugin).byRow(row, { limit, ...(before !== undefined ? { before } : {}), ...(actors?.length ? { actors } : {}) });
	}

	/** Who made a row's records, as filters name them, with how many each made; none, without opening anything, when the plugin has no records yet. */
	rowActors(plugin: string, row: string): HistoryActorCount[] {
		if (!this.recordStores.has(plugin) && !existsSync(join(this.root, plugin, RECORDS_FILE))) return [];
		return this.records(plugin).rowActors(row);
	}

	private state(plugin: string): PluginState {
		let s = this.states.get(plugin);
		if (!s) this.states.set(plugin, (s = { failures: 0 }));
		return s;
	}

	private now() {
		return (this.opts.now ?? Date.now)();
	}

	/** Queues work for one plugin behind its earlier work; failures are the work's own business. */
	private run<T>(plugin: string, work: () => Promise<T>): Promise<T> {
		const previous = this.queues.get(plugin) ?? Promise.resolve();
		const next = previous.then(work, work);
		const tail = next.catch(() => {});
		this.queues.set(plugin, tail);
		void tail.then(() => {
			if (this.queues.get(plugin) === tail) this.queues.delete(plugin);
		});
		return next;
	}

	/**
	 * A settled event: a journaled change (any outcome but `not-handled`) schedules a snapshot once
	 * the plugin has been quiet for `QUIET_MS`, at most `MAX_WAIT_MS` after the first such change.
	 */
	changed(e: EventSettled) {
		if (this.stopped || !e.change || e.outcome === "not-handled") return;
		this.schedule(e.plugin);
	}

	/** Schedules a `change` snapshot of the plugin, as a journaled change does (a revert calls it directly). */
	schedule(plugin: string) {
		if (this.stopped) return;
		const s = this.state(plugin);
		const now = this.now();
		s.first ??= now;
		clearTimeout(s.timer);
		const delay = Math.max(0, Math.min(this.opts.quietMs ?? QUIET_MS, s.first + (this.opts.maxWaitMs ?? MAX_WAIT_MS) - now));
		s.timer = setTimeout(() => {
			s.timer = undefined;
			s.first = undefined;
			void this.run(plugin, () => this.take(plugin, "change", true)).catch(() => {});
		}, delay);
		s.timer.unref?.();
	}

	/** The plugin started (active mode): snapshot it if its files differ from its newest snapshot. */
	started(plugin: string) {
		if (this.stopped) return;
		void this.run(plugin, async () => {
			const info = this.source?.info(plugin);
			if (!info || info.history?.snapshots === false) return;
			if (!differs(join(this.opts.data, plugin), this.store(plugin).newest(), info.history?.exclude ?? [])) return;
			await this.take(plugin, "start", true);
		}).catch(() => {});
	}

	/**
	 * Before an upgrade (the plugin is stopped): resolves once its data is cloned; pieces are cut
	 * afterwards. Never rejects. `info` overrides the version and schema (the installed ones).
	 */
	beforeUpgrade(plugin: string, info?: Partial<PluginHistoryInfo>): Promise<void> {
		if (this.stopped) return Promise.resolve();
		let cloned!: () => void;
		const ready = new Promise<void>((r) => (cloned = r));
		void this.run(plugin, () => this.take(plugin, "upgrade", false, info, cloned)).catch(() => {}).finally(() => cloned());
		return ready;
	}

	/** Takes a snapshot now and waits for it (the debug API); null when the plugin opts out. */
	snapshotNow(plugin: string, reason: SnapshotReason = "change"): Promise<Taken | null> {
		return this.run(plugin, () => this.take(plugin, reason, true));
	}

	/**
	 * One snapshot: clone (holding the plugin's events when `hold`), cut and store, then prune.
	 * Throws only for the caller's information; failures are logged once and kept in `status()`.
	 */
	private async take(plugin: string, reason: SnapshotReason, hold: boolean, override?: Partial<PluginHistoryInfo>, cloned?: () => void): Promise<Taken | null> {
		const known = this.source?.info(plugin);
		const info: PluginHistoryInfo | null = known || override ? { version: "", schema: null, ...known, ...override } : null;
		if (!info) {
			cloned?.();
			return null;
		}
		// Unknown declarations (the plugin hasn't said hello this session): those of the newest snapshot.
		const declared = info.history ?? (known ? undefined : this.store(plugin).newest() ? { exclude: this.store(plugin).newest()!.exclude } : undefined);
		if (declared?.snapshots === false) {
			cloned?.();
			return null;
		}
		const exclude = declared?.exclude ?? [];
		const store = this.store(plugin);
		const staging = join(store.stagingDir, randomUUID());
		const data = join(this.opts.data, plugin);
		try {
			if (!existsSync(data)) {
				cloned?.();
				return null;
			}
			const t0 = performance.now();
			mkdirSync(store.stagingDir, { recursive: true, mode: 0o700 });
			let seq = 0;
			const clone = async () => {
				seq = this.opts.seq?.(plugin) ?? 0;
				return cloneData(data, staging, exclude);
			};
			const staged = hold && this.source ? await this.source.hold(plugin, clone) : await clone();
			const at = this.now();
			cloned?.();
			const t1 = performance.now();
			const { snapshot, stats } = await store.write(staged, { at, reason, seq, version: info.version, schema: info.schema, exclude });
			const t2 = performance.now();
			const s = this.state(plugin);
			if (s.error) this.log(`snapshots of ${plugin} work again`);
			s.error = undefined;
			this.prunePlugin(plugin);
			return { snapshot, stats, cloneMs: t1 - t0, cutMs: t2 - t1 };
		} catch (error) {
			this.failed(plugin, error);
			throw error;
		} finally {
			cloned?.();
			rmSync(staging, { recursive: true, force: true });
		}
	}

	private failed(plugin: string, error: unknown) {
		const message = error instanceof Error ? error.message : String(error);
		const s = this.state(plugin);
		s.failures++;
		if (s.error !== message) this.log(`can't snapshot ${plugin}: ${message}`);
		s.error = message;
	}

	/** What pruning never deletes: the snapshot before the latest restore, and those a restore is using. */
	protectedSnapshots(plugin: string): Set<string> {
		const keep = new Set(this.using.get(plugin) ?? []);
		const mark = this.store(plugin).restoreMark();
		for (const before of [mark?.latest?.before, mark?.pending?.before]) if (before) keep.add(before);
		return keep;
	}

	/** Prunes one plugin's store and its records now (call inside its queue). */
	private prunePlugin(plugin: string): PruneResult | null {
		// Records first: they don't depend on the snapshots, and never fail the run (RecordStore catches).
		if (this.records(plugin).prune(this.now(), this.opts.recordsCap?.() ?? RECORDS_CAP)) this.recordsChanged(plugin);
		try {
			const r = prune(this.store(plugin), { now: this.now(), cap: this.opts.cap?.() ?? DEFAULT_CAP, protect: this.protectedSnapshots(plugin) });
			this.state(plugin).bytes = r.size;
			return r;
		} catch (error) {
			this.log(`can't prune the history of ${plugin}: ${error instanceof Error ? error.message : String(error)}`);
			return null;
		}
	}

	/** Prunes one plugin, after its queued work. */
	prune(plugin: string): Promise<PruneResult | null> {
		return this.run(plugin, async () => this.prunePlugin(plugin));
	}

	/**
	 * Prunes every plugin's history (at start and daily): retention, the cap, unused pieces,
	 * temporary files and staging left by an interruption.
	 */
	async pruneAll(): Promise<void> {
		let names: string[] = [];
		try {
			names = readdirSync(this.root);
		} catch {
			return;
		}
		await Promise.all(names.filter((n) => !n.startsWith(".")).map((n) => this.prune(n)));
	}

	/** Deletes a plugin's history (its data is being deleted), after its queued work. */
	async delete(plugin: string): Promise<void> {
		const s = this.states.get(plugin);
		if (s) clearTimeout(s.timer);
		await this.run(plugin, async () => {
			this.recordStores.get(plugin)?.close();
			this.recordStores.delete(plugin);
			rmSync(join(this.root, plugin), { recursive: true, force: true });
			this.stores.delete(plugin);
			this.states.delete(plugin);
			this.recordsChanged(plugin);
		}).catch((error) => this.log(`can't delete the history of ${plugin}: ${error instanceof Error ? error.message : String(error)}`));
	}

	/** The folders the plugin leaves out: as it declared them, else as its newest snapshot did. */
	exclusions(plugin: string): string[] {
		const info = this.source?.info(plugin);
		return info?.history?.exclude ?? (info?.history ? [] : (this.store(plugin).newest()?.exclude ?? []));
	}

	/** Whether the plugin declared `history: { snapshots: false }` (as far as this session knows). */
	optedOut(plugin: string): boolean {
		return this.source?.info(plugin)?.history?.snapshots === false;
	}

	/**
	 * What restoring one of the plugin's snapshots needs (`PackageManager.restoreData` runs it):
	 * the whole restore runs in the plugin's queue, so no snapshot or prune overlaps it, and the
	 * snapshot it restores is never pruned meanwhile. Before the swap it snapshots the current
	 * data (`restore`) and records it in `restore.json` as pending; `restored` makes it the latest
	 * once the restore stands. Both are kept across restarts until the next restore replaces them.
	 * Throws for a snapshot that isn't kept (or whose list can't be read).
	 */
	restoreSource(plugin: string, id: string, actor?: RestoreActor): RestoreSource {
		const snapshot = this.store(plugin).get(id);
		if (!snapshot) throw new Error(`${plugin} has no snapshot ${id}`);
		return {
			snapshot: id,
			schema: snapshot.schema,
			version: snapshot.version,
			...(actor ? { actor } : {}),
			exclusive: (work) =>
				this.run(plugin, async () => {
					// The store as it is now (Delete history may have run before the queue got here).
					if (!existsSync(join(this.root, plugin)) || !this.store(plugin).get(id)) throw new Error(`${plugin}'s snapshot ${id} is no longer kept`);
					let using = this.using.get(plugin);
					if (!using) this.using.set(plugin, (using = new Set()));
					using.add(id);
					try {
						return await work();
					} finally {
						using.delete(id);
						if (!using.size) this.using.delete(plugin);
					}
				}),
			before: async (installed) => {
				// The installed version and schema: a disabled plugin isn't known to the host this session.
				const taken = await this.take(plugin, "restore", false, { version: installed.version, schema: installed.dataSchema ?? installed.manifest.data.schema });
				const store = this.store(plugin);
				const latest = store.restoreMark()?.latest;
				store.markRestore({ ...(latest ? { latest } : {}), pending: { at: this.now(), restored: id, before: taken?.snapshot.id ?? null } });
			},
			abandoned: () => {
				// A restore that didn't stand: its pending mark goes; the latest one keeps protecting.
				const store = this.store(plugin);
				const mark = store.restoreMark();
				if (mark?.pending?.restored === id) store.markRestore(mark.latest ? { latest: mark.latest } : {});
			},
			rebuild: async (staged, current) => {
				this.store(plugin).rebuild(id, staged);
				// Excluded folders aren't in the snapshot: the current ones stay as they are.
				for (const folder of new Set([...snapshot.exclude, ...this.exclusions(plugin)])) {
					rmSync(join(staged, folder), { recursive: true, force: true });
					const from = join(current, folder);
					if (!existsSync(from)) continue;
					mkdirSync(dirname(join(staged, folder)), { recursive: true, mode: 0o700 });
					cpSync(from, join(staged, folder), { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
				}
			},
		};
	}

	/**
	 * A restore of the plugin to `snapshot` stood (also called by startup recovery for one that
	 * stood before an interruption): its pending mark becomes the latest restore. Idempotent.
	 */
	restored(plugin: string, snapshot: string) {
		try {
			if (!existsSync(join(this.root, plugin))) return;
			const store = this.store(plugin);
			const mark = store.restoreMark();
			if (mark?.pending?.restored !== snapshot) return;
			store.markRestore({ latest: mark.pending });
		} catch (error) {
			this.log(`can't record the restore of ${plugin}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	/** The plugin's snapshots, oldest first. */
	list(plugin: string): Snapshot[] {
		return existsSync(join(this.root, plugin)) ? this.store(plugin).snapshots() : [];
	}

	/** The plugin's history on disk (bytes), measured now. */
	size(plugin: string): number {
		return existsSync(join(this.root, plugin)) ? this.store(plugin).size() : 0;
	}

	status(): HistoryStatus {
		const plugins: Record<string, PluginHistoryStatus> = {};
		const names = new Set<string>(this.states.keys());
		try {
			for (const n of readdirSync(this.root)) if (!n.startsWith(".")) names.add(n);
		} catch {}
		for (const plugin of names) {
			const s = this.states.get(plugin);
			const list = this.list(plugin);
			const newest = list.at(-1);
			const mark = list.length ? this.store(plugin).restoreMark()?.latest : undefined;
			const records = this.recordStores.get(plugin);
			const recordBytes = records?.size() ?? (existsSync(join(this.root, plugin, "records.sqlite")) ? this.records(plugin).size() : 0);
			plugins[plugin] = {
				snapshots: list.length,
				...(newest ? { newest: { id: newest.id, at: newest.at, reason: newest.reason } } : {}),
				...(s?.bytes !== undefined ? { bytes: s.bytes } : {}),
				pending: !!s?.timer,
				...(s?.error ? { error: s.error } : {}),
				failures: s?.failures ?? 0,
				problems: this.stores.get(plugin)?.problems.length ?? 0,
				...(mark ? { restore: mark } : {}),
				...(recordBytes || records?.failures ? { records: { bytes: recordBytes, ...(records?.error ? { error: records.error } : {}), failures: records?.failures ?? 0 } } : {}),
			};
		}
		return { root: this.root, plugins };
	}

	/** Every plugin's queued work, done (tests, quitting). */
	async idle() {
		while (this.queues.size) await Promise.all([...this.queues.values()]);
	}

	/** Stops scheduling: pending change snapshots are dropped (the next start's check catches them). Records stay open for entries still settling. */
	stop() {
		this.stopped = true;
		for (const s of this.states.values()) clearTimeout(s.timer);
	}

	/** Closes every records database (tests, quitting after the journal's last write). */
	closeRecords() {
		for (const s of this.recordStores.values()) s.close();
		this.recordStores.clear();
	}

	private log(line: string) {
		(this.opts.log ?? ((l: string) => console.error(l)))(`history: ${line}`);
	}
}

/**
 * The debug API's history routes (the app's debug channel and the browser preview):
 * `GET /history` (status), `GET /history/snapshots?plugin=<id>`, `GET /history/size?plugin=<id>`
 * and `POST /history/snapshot?plugin=<id>` (take one now). Undefined for other paths.
 */
export async function historyRoute(history: History, req: Request, url: URL): Promise<Response | undefined> {
	if (url.pathname !== "/history" && !url.pathname.startsWith("/history/")) return undefined;
	const plugin = url.searchParams.get("plugin") ?? "";
	const named = () => (/^[a-z0-9][\w.-]*$/i.test(plugin) ? null : Response.json({ error: "plugin=<id> required" }, { status: 400 }));
	switch (url.pathname) {
		case "/history":
			return Response.json(history.status());
		case "/history/snapshots":
			return named() ?? Response.json({ plugin, snapshots: history.list(plugin).map(summary) });
		case "/history/size":
			return named() ?? Response.json({ plugin, bytes: history.size(plugin), snapshots: history.list(plugin).length });
		case "/history/snapshot": {
			if (req.method !== "POST") return new Response("POST", { status: 405 });
			const bad = named();
			if (bad) return bad;
			try {
				const taken = await history.snapshotNow(plugin, "change");
				if (!taken) return Response.json({ plugin, taken: false, reason: "the plugin isn't running or opts out of snapshots" });
				return Response.json({ plugin, taken: true, snapshot: summary(taken.snapshot), stats: taken.stats, cloneMs: taken.cloneMs, cutMs: taken.cutMs, bytes: history.size(plugin) });
			} catch (error) {
				return Response.json({ plugin, taken: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
			}
		}
	}
	return new Response("Not found", { status: 404 });
}
