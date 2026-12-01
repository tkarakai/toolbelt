// The History screen and Settings' history controls (docs/architecture.md, "History"): what the
// web view asks the main process (the `history` request) and what comes back.
import type { JournalBreak, JournalEntry } from "../bun/journal";
import type { SnapshotReason } from "../bun/history-store";

/**
 * A journal entry as the History screen shows it. The journal holds ids only; `label` (an action's),
 * `field` (a form field's label) and `titles` (row id → title) are what the plugin's screens call
 * them now, or called them earlier while ToolBelt ran, when they're known.
 */
export type HistoryEntry = Omit<JournalEntry, "hash" | "event"> & { label?: string; field?: string; titles?: Record<string, string> };

/** Whose changes: everyone, the person on the Mac, paired devices, any agent, or one agent (by client name). */
export type HistoryActorFilter = "anyone" | "you" | "devices" | "agents" | `agent:${string}`;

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

export type HistoryRequest =
	| { kind: "overview" }
	/** Newest first; `plugins` and `actors` keep entries matching any of theirs; `before` pages by seq. */
	| { kind: "entries"; plugins?: string[]; actors?: HistoryActorFilter[]; before?: number; limit?: number }
	| { kind: "points"; plugin: string }
	| { kind: "preview"; plugin: string; snapshot: string }
	| { kind: "restore"; plugin: string; snapshot: string }
	| { kind: "delete"; plugin: string }
	| { kind: "cap"; bytes: number };

export type HistoryResponse = HistoryOverview | HistoryEntriesPage | RestorePoint[] | RestorePreview | RestoreResult | { ok: true };

/** Cap choices Settings offers (bytes). */
export const CAP_CHOICES = [256, 512, 1024, 2048, 5120, 10240].map((mb) => mb * 1024 ** 2);

/** Who made an entry, as a filter would name them. */
export function actorGroup(actor: HistoryEntry["actor"]): "you" | "devices" | `agent:${string}` {
	if (actor.kind === "agent") return `agent:${actor.client}`;
	return actor.via === "remote" ? "devices" : "you";
}

export function matchesActor(actor: HistoryEntry["actor"], filter: HistoryActorFilter | undefined): boolean {
	if (!filter || filter === "anyone") return true;
	if (filter === "agents") return actor.kind === "agent";
	return actorGroup(actor) === filter;
}

/** Whether an entry matches any of the filters (no filters: every entry). */
export const matchesActors = (actor: HistoryEntry["actor"], filters: readonly HistoryActorFilter[] | undefined) => !filters?.length || filters.some((f) => matchesActor(actor, f));

/** Bytes as people read them: 0 B, 12 KB, 3.4 MB, 1 GB. */
export function formatBytes(n: number): string {
	if (n < 1024) return `${n} B`;
	const units = ["KB", "MB", "GB", "TB"];
	let v = n / 1024;
	let i = 0;
	while (v >= 1024 && i < units.length - 1) (v /= 1024), i++;
	return `${v >= 10 || Number.isInteger(v) ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}
