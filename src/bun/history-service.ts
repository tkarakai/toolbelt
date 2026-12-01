// What the History screen, Settings and the debug API ask of the history (docs/architecture.md,
// "History"): the journal's entries, each plugin's snapshots and size, restore points, the restore
// preview, restoring, deleting a plugin's history and the size cap. Restoring runs through the
// package manager's transaction (`PackageManager.restoreData`) inside the plugin's history queue.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { History } from "./history";
import type { Snapshot } from "./history-store";
import type { ChangeJournal } from "./journal";
import type { ScreenNames } from "../shared/actions";
import { restoreMigration, type Installed, type PackageManager, type RestoreActor, type RestoreRecord } from "./packages";
import {
	actorGroup,
	matchesActors,
	type HistoryActorFilter,
	type HistoryEntriesPage,
	type HistoryEntry,
	type HistoryOverview,
	type HistoryPlugin,
	type HistoryRequest,
	type HistoryResponse,
	type RestorePoint,
	type RestorePreview,
	type RestoreResult,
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

/** Changes a restore loses: those that went through (a failed or unhandled event changed nothing it reported). */
const wentThrough = (e: { outcome: HistoryEntry["outcome"] }) => e.outcome === "ok" || e.outcome === "no-answer";

/** Row titles kept per plugin, so a row gone from its screens still has the name it had. */
const REMEMBERED_ROWS = 5000;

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
		},
	) {}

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

	/** An entry with its action's or field's label and its rows' titles, where the screens name them. */
	private named(e: HistoryEntry, names: Map<string, ScreenNames>): HistoryEntry {
		if (e.name.startsWith("toolbelt:")) return e;
		let n = names.get(e.plugin);
		if (!n) names.set(e.plugin, (n = this.namesOf(e.plugin)));
		const label = n.actions.get(e.name);
		const field = label ? undefined : n.fields.get(e.name);
		const titles = Object.fromEntries((e.rows ?? []).flatMap((id) => (n.rows.has(id) ? [[id, n.rows.get(id)!]] : [])));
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
			if ((!record || record.removed) && !s?.snapshots) continue;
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

	/** Journal entries, newest first, filtered by plugin and by who made them; `before` pages by seq. */
	entries(q: { plugins?: string[]; actors?: HistoryActorFilter[]; before?: number; limit?: number } = {}): HistoryEntriesPage {
		const limit = Math.max(1, Math.min(500, Math.floor(q.limit ?? 100)));
		const plugins = q.plugins?.length ? new Set(q.plugins) : null;
		const found = this.o.journal.read(limit + 1, {
			before: q.before,
			match: (e) => (!plugins || plugins.has(e.plugin)) && matchesActors(e.actor, q.actors),
		});
		const names = new Map<string, ScreenNames>();
		return { entries: found.slice(0, limit).map((e) => this.named(entryOf(e), names)), more: found.length > limit };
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

	/** The `history` request of the web view (the Mac's window; paired devices are refused by the caller). */
	async handle(req: HistoryRequest, actor?: RestoreActor): Promise<HistoryResponse> {
		const named = (plugin: unknown) => {
			if (typeof plugin !== "string" || !/^[a-z0-9][\w.-]*$/i.test(plugin)) throw new Error("plugin required");
			return plugin;
		};
		switch (req?.kind) {
			case "overview":
				return this.overview();
			case "entries":
				return this.entries({
					plugins: Array.isArray(req.plugins) ? req.plugins.map(named) : undefined,
					actors: Array.isArray(req.actors) ? req.actors.filter((a): a is HistoryActorFilter => typeof a === "string") : undefined,
					before: typeof req.before === "number" ? req.before : undefined,
					limit: typeof req.limit === "number" ? req.limit : undefined,
				});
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
	 * (or `at=`) and `POST /history/delete?plugin=<id>`. Undefined for other paths.
	 */
	async route(req: Request, url: URL): Promise<Response | undefined> {
		const routes = ["/history/points", "/history/preview", "/history/restore", "/history/delete"];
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
			}
		} catch (error) {
			return Response.json({ plugin, error: error instanceof Error ? error.message : String(error) }, { status: 409 });
		}
		return undefined;
	}
}

const pointOf = (s: Snapshot, migrate: boolean): RestorePoint => ({ id: s.id, at: s.at, reason: s.reason, seq: s.seq, version: s.version, schema: s.schema, migrate });

