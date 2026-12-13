// The History screen and Settings' history controls (docs/architecture.md, "History"): what the
// web view asks the main process (the `history` request) and what comes back.
import type { JournalBreak, JournalEntry } from "../bun/journal";
import type { SnapshotReason } from "../bun/history-store";
import type { HistoryRecord } from "../bun/history-records";
import type { HistoryNodeRecord } from "./protocol";
import { humanize } from "./humanize";

export type { HistoryRecord };

/**
 * A journal entry as the History screen shows it. The journal holds ids only; `label` (an action's),
 * `field` (a form field's label) and `titles` (row id → title) are what the plugin's screens call
 * them now, or called them earlier while ToolBelt ran, when they're known.
 */
export type HistoryEntry = Omit<JournalEntry, "hash" | "event"> & {
	label?: string;
	field?: string;
	titles?: Record<string, string>;
	/** An agent's change: its event id, which its agent audit entry names too (`AuditFilter.event`). */
	event?: string;
	/** How many records it has, how many of them can still be reverted, and how many were reverted since (absent: none). */
	records?: number;
	revertible?: number;
	revertedRecords?: number;
	/** A `toolbelt:revert`: the change it reverted, named as the screens name it. */
	reverted?: RevertedEntry;
};

/** The change a `toolbelt:revert` entry reverted (and, for a revert of a revert, the one before). */
export type RevertedEntry = { seq: number; at?: number; name: string; label?: string; field?: string; reverted?: RevertedEntry };

/** Whose changes: everyone, the person on the Mac, paired devices, any agent, or one agent (by client name). */
export type HistoryActorFilter = "anyone" | "you" | "devices" | "agents" | `agent:${string}`;

/** What a change was: an edit, one that reached outside the plugin, a destructive one, or ToolBelt's restore or revert. */
export type HistoryKind = "write" | "external" | "destructive" | "restore" | "revert";

/** Results the Changes list shows (not-handled entries aren't changes). */
export type HistoryOutcome = "ok" | "error" | "no-answer";

/**
 * What the person filters History → Changes by. Every part given must match; a list matches any of
 * its values.
 */
export type HistoryEntriesFilter = {
	/** Words that must all appear in the entry: what changed (as the screens name it), its rows, plugin, who, effect, result, error. */
	query?: string;
	plugins?: string[];
	actors?: HistoryActorFilter[];
	outcomes?: HistoryOutcome[];
	kinds?: HistoryKind[];
	/** Entries at or after this time (epoch ms). */
	since?: number;
	/** Entries at or before this time (epoch ms). */
	until?: number;
};

export function kindOf(e: Pick<HistoryEntry, "name" | "effect">): HistoryKind {
	if (e.name === "toolbelt:restore") return "restore";
	if (e.name === "toolbelt:revert") return "revert";
	return e.effect;
}

/** Whether a named entry (`label`, `field`, `titles` as the screens give them) matches a filter's words. */
export function matchesQuery(e: Pick<HistoryEntry, "name" | "label" | "field" | "titles" | "rows" | "actor" | "error" | "effect" | "approval" | "plugin" | "outcome">, words: readonly string[], plugin = e.plugin): boolean {
	if (!words.length) return true;
	const dot = e.name.lastIndexOf(".");
	const kind = kindOf(e);
	const text = [
		e.name,
		humanize(dot > 0 ? e.name.slice(dot + 1) : e.name),
		kind === "restore" ? "restored snapshot" : kind === "revert" ? "reverted" : dot > 0 || e.field ? "edited" : "",
		e.label,
		e.field,
		...Object.values(e.titles ?? {}),
		...(e.rows ?? []),
		e.plugin,
		plugin,
		e.actor.kind === "agent" ? `${e.actor.client} agent` : e.actor.via === "remote" ? `${e.actor.device ?? ""} paired device` : "you",
		e.effect,
		e.approval,
		RESULT_WORDS[e.outcome],
		e.error,
	]
		.filter(Boolean)
		.join(" ")
		.toLowerCase();
	return words.every((w) => text.includes(w));
}

/** Results in the words the History screen shows them in. */
const RESULT_WORDS: Record<HistoryEntry["outcome"], string> = { ok: "done", error: "failed", "no-answer": "no answer", "not-handled": "not handled" };

/** A query as the words it must match. */
export const queryWords = (query: string | undefined) => (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);

export type HistoryPlugin = {
	id: string;
	/** Its name as installed, else its id (a removed plugin's history). */
	name: string;
	icon?: string;
	/** Installed and not removed: only those can be restored. */
	installed: boolean;
	/** Its snapshots' bytes on disk. */
	bytes: number;
	snapshots: number;
	/** The newest snapshot's time. */
	newest?: number;
	/** Snapshots it can be restored to now. */
	restorable: number;
	/** Its per-record history's bytes on disk. */
	recordBytes: number;
	/** It declared `history: { snapshots: false }`. */
	optedOut: boolean;
	/** The latest snapshot failure, until one succeeds. */
	error?: string;
	/** The latest restore. */
	restore?: { at: number; restored: string; before: string | null };
};

export type HistoryOverview = {
	plugins: HistoryPlugin[];
	/** The per-plugin size cap (bytes). */
	capBytes: number;
	/** Agents (client names) among the newest journal entries, for the filter. */
	agents: string[];
	journal: { entries: number; breakCount: number; breaks: JournalBreak[]; writable: boolean; error?: string; dropped: number };
};

export type HistoryEntriesPage = { entries: HistoryEntry[]; more: boolean };

/** A snapshot the plugin can be restored to. */
export type RestorePoint = {
	id: string;
	at: number;
	reason: SnapshotReason;
	seq: number;
	version: string;
	schema: number | null;
	/** Its data is an older schema the plugin's migration converts. */
	migrate: boolean;
};

export type RestorePreview = {
	plugin: string;
	name: string;
	point: RestorePoint;
	/** The plugin's journaled changes since the snapshot that went through, which the restore loses (failed and not-handled ones aside). */
	lost: { total: number; you: number; devices: number; agents: { name: string; count: number }[] };
	/** Changes since the snapshot that reached outside the plugin (effect `external`): a restore can't undo them. */
	external: { name: string; label?: string; at: number; surface: string }[];
};

export type RestoreResult = { ok: true; tx: string; migrated: boolean } | { ok: false; error: string };

/** A page of a row's records as its `history` node shows them (`rowHistory`), and everyone who made any of the row's records, with how many. */
export type RowHistoryPage = { records: HistoryNodeRecord[]; more: boolean; actors: HistoryActorCount[] };

/** How many of a row's records one group made. */
export type HistoryActorCount = { group: HistoryActorGroup; count: number };

/** What a `rowHistory` caller sent as its Who filter, as filters: strings only, at most 50. */
export const actorFilters = (value: unknown): HistoryActorFilter[] | undefined => (Array.isArray(value) ? (value.filter((v) => typeof v === "string").slice(0, 50) as HistoryActorFilter[]) : undefined);

/** A page of records, newest first; `more`: older ones follow (page with `before`, a record id). */
export type HistoryRecordsPage = { records: HistoryRecord[]; more: boolean };

/**
 * What reverting a journal entry (or one of its records) did. `ok`: every record asked for was put
 * back. `seq`: the `toolbelt:revert` entry, when anything was sent to the plugin. `reverted`: the
 * records put back; `failed`: the others, each with why (a refusal sends nothing).
 */
export type RevertResult = { ok: boolean; seq?: number; reverted: number[]; failed: { record: number; error: string }[] } | { ok: false; error: string; reverted: []; failed: [] };

export type HistoryRequest =
	| { kind: "overview" }
	/** Newest first, matching the filter; `before` pages by seq. */
	| ({ kind: "entries"; before?: number; limit?: number } & HistoryEntriesFilter)
	| { kind: "points"; plugin: string }
	| { kind: "preview"; plugin: string; snapshot: string }
	| { kind: "restore"; plugin: string; snapshot: string }
	| { kind: "delete"; plugin: string }
	/** A row's records (`row`), a journal entry's (`seq`), or the plugin's newest; newest first, paged by record id. */
	| { kind: "records"; plugin: string; row?: string; seq?: number; before?: number; limit?: number }
	/** Reverts a journal entry's records, or only `record` (by the person, on the Mac or a paired device). */
	| { kind: "revert"; plugin: string; seq: number; record?: number }
	| { kind: "cap"; bytes: number };

export type HistoryResponse = HistoryOverview | HistoryEntriesPage | RestorePoint[] | RestorePreview | RestoreResult | HistoryRecordsPage | RevertResult | { ok: true };

/** Cap choices Settings offers (bytes). */
export const CAP_CHOICES = [256, 512, 1024, 2048, 5120, 10240].map((mb) => mb * 1024 ** 2);

/** Who made a change, as far as a filter needs: a journal entry's actor or a record's (`HistoryNodeActor`). */
export type FilteredActor = { kind: "person"; via: string } | { kind: "agent"; client: string };

/** One of the groups a filter offers: the person on the Mac, paired devices, or one agent (by client name). */
export type HistoryActorGroup = "you" | "devices" | `agent:${string}`;

/** Who made an entry, as a filter would name them. */
export function actorGroup(actor: FilteredActor): HistoryActorGroup {
	if (actor.kind === "agent") return `agent:${actor.client}`;
	return actor.via === "remote" ? "devices" : "you";
}

/** Groups in the order filters list them: you, paired devices, then agents by name. */
export function sortActorGroups(groups: Iterable<HistoryActorGroup>): HistoryActorGroup[] {
	const rank = (g: HistoryActorGroup) => (g === "you" ? 0 : g === "devices" ? 1 : 2);
	return [...new Set(groups)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export function matchesActor(actor: FilteredActor, filter: HistoryActorFilter | undefined): boolean {
	if (!filter || filter === "anyone") return true;
	if (filter === "agents") return actor.kind === "agent";
	return actorGroup(actor) === filter;
}

/** Whether an entry matches any of the filters (no filters: every entry). */
export const matchesActors = (actor: FilteredActor, filters: readonly HistoryActorFilter[] | undefined) => !filters?.length || filters.some((f) => matchesActor(actor, f));

/** Bytes as people read them: 0 B, 12 KB, 3.4 MB, 1 GB. */
export function formatBytes(n: number): string {
	if (n < 1024) return `${n} B`;
	const units = ["KB", "MB", "GB", "TB"];
	let v = n / 1024;
	let i = 0;
	while (v >= 1024 && i < units.length - 1) (v /= 1024), i++;
	return `${v >= 10 || Number.isInteger(v) ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}
