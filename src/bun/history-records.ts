// history/<id>/records.sqlite (docs/architecture.md, "History"): per-record history, the journal
// with values. Each record belongs to one journal entry (`seq`) and says which row and field a
// change touched, from what to what (display text), and whether it can be reverted. Plugins report
// records with an event's result (`ctx.recorded`); the host records form fields itself. Records are
// kept 90 days under a 100 MB cap per plugin, outside the plugin's data folder, so a restore never
// rewrites them, and they go with the plugin's history. Sensitive values are stored masked, with
// the raw value only in the revert payload, which reads never return; secret fields are never
// recorded. A database that can't be written (damaged, locked) is logged and skipped: the journal
// and the event never wait on it.
import { Database } from "bun:sqlite";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Actor, EventSettled, FieldChange } from "./host";
import type { JournalEntry } from "./journal";
import { actorGroup, matchesActors, sortActorGroups, type HistoryActorCount, type HistoryActorFilter, type HistoryActorGroup } from "../shared/history";

export const RECORDS_FILE = "records.sqlite";
/** Records are kept this long (ms)… */
export const RECORD_AGE_MS = 90 * 24 * 3_600_000;
/** …under this many bytes per plugin; the oldest go first. */
export const RECORDS_CAP = 100 * 1024 ** 2;
/** What sensitive values read as. */
export const MASK = "••••••";
/** Records one page of a read returns, at most. */
const MAX_PAGE = 500;
/** Records read at a time while looking for those of the actors a filter names. */
const SCAN_CHUNK = 200;

/**
 * `field`: the host recorded a form field's change itself (its revert payload is the field's raw
 * values, `FieldRevert`); `plugin`: the plugin reported it (`RecordChange`).
 */
export type RecordSource = "field" | "plugin";

/** A record as reads return it: sensitive values masked, never the revert payload. */
export type HistoryRecord = {
	id: number;
	/** The journal entry it belongs to. */
	seq: number;
	at: number;
	actor: Actor;
	surface: string;
	/** The action id or `form.field` whose change it records (what reverts it). */
	name: string;
	source: RecordSource;
	/** The row's id (`""` for a form outside a row's drawer). */
	row: string;
	/** What the plugin calls the row where no screen names it (`RecordChange.rowTitle`). */
	rowTitle?: string;
	kind: "change" | "add" | "remove";
	field?: string;
	from?: string;
	to?: string;
	sensitive: boolean;
	revertible: boolean;
	/** The `toolbelt:revert` entry that put this record's change back. */
	revertedBy?: number;
	/** A revert's record: the journal entry whose change it put back. */
	reverts?: number;
};

/** A host field record's revert payload: the form and field, and their raw values before and after. */
export type FieldRevert = { form: string; field: string; from: unknown; to: unknown };

/** A record with its revert payload: only the revert path reads these. */
export type StoredRecord = HistoryRecord & { revert?: unknown };

/** A record to store: what the journal entry adds (seq, time, actor) comes separately. */
export type NewRecord = Omit<StoredRecord, "id" | "seq" | "at" | "actor" | "revertedBy">;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS records (
	id INTEGER PRIMARY KEY,
	seq INTEGER NOT NULL,
	at INTEGER NOT NULL,
	actor TEXT NOT NULL,
	surface TEXT NOT NULL,
	name TEXT NOT NULL,
	source TEXT NOT NULL,
	row TEXT NOT NULL,
	kind TEXT NOT NULL,
	field TEXT,
	"from" TEXT,
	"to" TEXT,
	sensitive INTEGER NOT NULL,
	revert TEXT,
	revertible INTEGER NOT NULL,
	reverted_by INTEGER,
	reverts INTEGER,
	row_title TEXT
);
CREATE INDEX IF NOT EXISTS records_row ON records (row, id);
CREATE INDEX IF NOT EXISTS records_at ON records (at);
CREATE INDEX IF NOT EXISTS records_seq ON records (seq);
`;

type Row = {
	id: number;
	seq: number;
	at: number;
	actor: string;
	surface: string;
	name: string;
	source: string;
	row: string;
	kind: string;
	field: string | null;
	from: string | null;
	to: string | null;
	sensitive: number;
	revert: string | null;
	revertible: number;
	reverted_by: number | null;
	reverts: number | null;
	row_title: string | null;
};

const recordOf = (r: Row, withRevert: boolean): StoredRecord => ({
	id: r.id,
	seq: r.seq,
	at: r.at,
	actor: JSON.parse(r.actor) as Actor,
	surface: r.surface,
	name: r.name,
	source: r.source as RecordSource,
	row: r.row,
	...(r.row_title !== null && r.row_title !== undefined ? { rowTitle: r.row_title } : {}),
	kind: r.kind as HistoryRecord["kind"],
	...(r.field !== null ? { field: r.field } : {}),
	...(r.from !== null ? { from: r.from } : {}),
	...(r.to !== null ? { to: r.to } : {}),
	sensitive: !!r.sensitive,
	revertible: !!r.revertible,
	...(r.reverted_by !== null ? { revertedBy: r.reverted_by } : {}),
	...(r.reverts !== null ? { reverts: r.reverts } : {}),
	...(withRevert && r.revert !== null ? { revert: JSON.parse(r.revert) } : {}),
});

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const code = (error: unknown) => (error as { code?: unknown })?.code;
/** SQLite says the file is damaged or isn't a database: it's set aside and a new one started. */
const damaged = (error: unknown) => code(error) === "SQLITE_CORRUPT" || code(error) === "SQLITE_NOTADB";

/** One plugin's records. Every method catches its own failures: they're logged once each and the call does nothing. */
export class RecordStore {
	private db: Database | null = null;
	/** The latest failure, until an operation succeeds again. */
	error?: string;
	failures = 0;

	constructor(
		readonly dir: string,
		private readonly log: (line: string) => void,
	) {}

	get file() {
		return join(this.dir, RECORDS_FILE);
	}

	private open(): Database {
		if (this.db) return this.db;
		mkdirSync(this.dir, { recursive: true, mode: 0o700 });
		// Created 0600 before SQLite opens it; its WAL and shared-memory files take the same mode.
		if (!existsSync(this.file)) closeSync(openSync(this.file, "a", 0o600));
		const db = new Database(this.file, { create: true, strict: true });
		try {
			// An outside reader holding a lock makes a write wait this long at most, then it's skipped.
			db.exec("PRAGMA busy_timeout = 200");
			// Before the first table: deleted records give their pages back (`incremental_vacuum`).
			db.exec("PRAGMA auto_vacuum = INCREMENTAL");
			db.exec("PRAGMA journal_mode = WAL");
			db.exec("PRAGMA synchronous = NORMAL");
			// The WAL is cut back to 1 MB after each checkpoint, so the file's size follows the records'.
			db.exec("PRAGMA journal_size_limit = 1048576");
			db.exec(SCHEMA);
			// Databases made before reverts were linked to what they put back.
			const columns = new Set(db.query<{ name: string }, []>("PRAGMA table_info(records)").all().map((c) => c.name));
			if (!columns.has("reverted_by")) db.exec("ALTER TABLE records ADD COLUMN reverted_by INTEGER");
			if (!columns.has("reverts")) db.exec("ALTER TABLE records ADD COLUMN reverts INTEGER");
			// …and before records could name a row no screen shows (`rowTitle`).
			if (!columns.has("row_title")) db.exec("ALTER TABLE records ADD COLUMN row_title TEXT");
		} catch (error) {
			db.close();
			throw error;
		}
		this.db = db;
		return db;
	}

	/** Runs `work` against the database; on failure logs it, records nothing and returns `fallback`. */
	private guard<T>(what: string, fallback: T, work: (db: Database) => T): T {
		try {
			const out = work(this.open());
			if (this.error) this.log(`${this.file} works again`);
			this.error = undefined;
			return out;
		} catch (error) {
			this.failed(what, error);
			return fallback;
		}
	}

	private failed(what: string, error: unknown) {
		this.failures++;
		const text = message(error);
		if (this.error !== text) this.log(`can't ${what} ${this.file}: ${text}`);
		this.error = text;
		this.close();
		if (damaged(error)) this.setAside();
	}

	/** A damaged database is renamed `records.damaged-<time>.sqlite` (the previous such copy goes) and the next write starts afresh. */
	private setAside() {
		try {
			for (const name of readdirSync(this.dir)) if (/^records\.damaged-\d+\.sqlite$/.test(name)) rmSync(join(this.dir, name), { force: true });
			const aside = join(this.dir, `records.damaged-${Date.now()}.sqlite`);
			if (existsSync(this.file)) renameSync(this.file, aside);
			for (const suffix of ["-wal", "-shm"]) rmSync(this.file + suffix, { force: true });
			this.log(`set ${this.file} aside as ${aside}; records start afresh`);
		} catch (error) {
			this.log(`can't set ${this.file} aside: ${message(error)}`);
		}
	}

	/** Adds a journal entry's records. Returns their ids (none when the database can't be written). */
	insert(seq: number, at: number, actor: Actor, records: NewRecord[]): number[] {
		if (!records.length) return [];
		return this.guard("write", [] as number[], (db) => {
			const add = db.query<{ id: number }, Record<string, string | number | null>>(
				`INSERT INTO records (seq, at, actor, surface, name, source, row, row_title, kind, field, "from", "to", sensitive, revert, revertible, reverts)
				 VALUES ($seq, $at, $actor, $surface, $name, $source, $row, $rowTitle, $kind, $field, $from, $to, $sensitive, $revert, $revertible, $reverts) RETURNING id`,
			);
			const json = JSON.stringify(actor);
			return db.transaction(() =>
				records.map(
					(r) =>
						add.get({
							seq,
							at,
							actor: json,
							surface: r.surface,
							name: r.name,
							source: r.source,
							row: r.row,
							rowTitle: r.rowTitle ?? null,
							kind: r.kind,
							field: r.field ?? null,
							// Sensitive text is kept masked (empty stays empty): only the revert payload has the value.
							from: r.from === undefined ? null : r.sensitive && r.from ? MASK : r.from,
							to: r.to === undefined ? null : r.sensitive && r.to ? MASK : r.to,
							sensitive: r.sensitive ? 1 : 0,
							revert: r.revert !== undefined ? JSON.stringify(r.revert) : null,
							revertible: r.revertible ? 1 : 0,
							reverts: r.reverts ?? null,
						})!.id,
				),
			)();
		});
	}

	/** A row's records, newest first; `before` pages by record id. `actors`: only those any of the filters match. */
	byRow(row: string, opts: { before?: number; limit?: number; actors?: readonly HistoryActorFilter[] } = {}): { records: HistoryRecord[]; more: boolean } {
		const limit = Math.max(1, Math.min(MAX_PAGE, Math.floor(opts.limit ?? 20)));
		return this.guard("read", { records: [], more: false }, (db) => {
			const query = db.query<Row, Record<string, string | number>>(`SELECT * FROM records WHERE row = $row AND id < $before ORDER BY id DESC LIMIT $limit`);
			if (!opts.actors?.length) {
				const rows = query.all({ row, before: opts.before ?? Number.MAX_SAFE_INTEGER, limit: limit + 1 });
				return { records: rows.slice(0, limit).map((r) => recordOf(r, false)), more: rows.length > limit };
			}
			// Who made a record is JSON in its row, so matching reads the row's records in chunks
			// until a page (and one more, for `more`) is found or they run out.
			const found: HistoryRecord[] = [];
			let before = opts.before ?? Number.MAX_SAFE_INTEGER;
			while (found.length <= limit) {
				const rows = query.all({ row, before, limit: SCAN_CHUNK });
				for (const r of rows) {
					const record = recordOf(r, false);
					if (matchesActors(record.actor, opts.actors) && found.push(record) > limit) break;
				}
				if (rows.length < SCAN_CHUNK) break;
				before = rows.at(-1)!.id;
			}
			return { records: found.slice(0, limit), more: found.length > limit };
		});
	}

	/** Who made the row's records, as filters name them (`actorGroup`: you, paired devices, each agent), with how many each made. */
	rowActors(row: string): HistoryActorCount[] {
		return this.guard("read", [], (db) => {
			const counts = new Map<HistoryActorGroup, number>();
			for (const r of db.query<{ actor: string; n: number }, { row: string }>(`SELECT actor, COUNT(*) AS n FROM records WHERE row = $row GROUP BY actor`).all({ row })) {
				const group = actorGroup(JSON.parse(r.actor) as Actor);
				counts.set(group, (counts.get(group) ?? 0) + r.n);
			}
			return sortActorGroups(counts.keys()).map((group) => ({ group, count: counts.get(group)! }));
		});
	}

	/** Every record, newest first; `before` pages by record id. */
	newest(opts: { before?: number; limit?: number } = {}): { records: HistoryRecord[]; more: boolean } {
		const limit = Math.max(1, Math.min(MAX_PAGE, Math.floor(opts.limit ?? 20)));
		return this.guard("read", { records: [], more: false }, (db) => {
			const rows = db
				.query<Row, Record<string, number>>(`SELECT * FROM records WHERE id < $before ORDER BY id DESC LIMIT $limit`)
				.all({ before: opts.before ?? Number.MAX_SAFE_INTEGER, limit: limit + 1 });
			return { records: rows.slice(0, limit).map((r) => recordOf(r, false)), more: rows.length > limit };
		});
	}

	/** A journal entry's records, in the order they were made. `withRevert`: the revert path's read. */
	bySeq(seq: number, withRevert = false): StoredRecord[] {
		return this.guard("read", [] as StoredRecord[], (db) =>
			db
				.query<Row, Record<string, number>>(`SELECT * FROM records WHERE seq = $seq ORDER BY id`)
				.all({ seq })
				.map((r) => recordOf(r, withRevert)),
		);
	}

	/** Marks records as put back by the `toolbelt:revert` entry `by`: they can't be reverted again. */
	markReverted(ids: readonly number[], by: number) {
		if (!ids.length) return;
		this.guard("write", undefined, (db) => {
			const mark = db.query("UPDATE records SET reverted_by = $by WHERE id = $id");
			db.transaction(() => ids.forEach((id) => mark.run({ by, id })))();
		});
	}

	/** Per journal entry among `seqs`: how many records it has, how many can still be reverted, and how many were. */
	summaries(seqs: readonly number[]): Map<number, RecordSummary> {
		const out = new Map<number, RecordSummary>();
		if (!seqs.length) return out;
		return this.guard("read", out, (db) => {
			// One query per 500 seqs, well under SQLite's variable limit.
			for (let i = 0; i < seqs.length; i += 500) {
				const chunk = seqs.slice(i, i + 500);
				const rows = db
					.query<{ seq: number; n: number; r: number; d: number }, number[]>(
						`SELECT seq, count(*) AS n, sum(revertible AND reverted_by IS NULL) AS r, sum(reverted_by IS NOT NULL) AS d FROM records WHERE seq IN (${chunk.map(() => "?").join(",")}) GROUP BY seq`,
					)
					.all(...chunk);
				for (const row of rows) out.set(row.seq, { records: row.n, revertible: row.r ?? 0, reverted: row.d ?? 0, rows: [], titles: {} });
				// The rows each change's records name, in the order they were recorded, with what the
				// plugin called a row no screen names (its newest `rowTitle` in the change).
				const named = db
					.query<{ seq: number; row: string; title: string | null }, number[]>(
						`SELECT seq, row, (SELECT r2.row_title FROM records r2 WHERE r2.seq = records.seq AND r2.row = records.row AND r2.row_title IS NOT NULL ORDER BY r2.id DESC LIMIT 1) AS title FROM records WHERE seq IN (${chunk.map(() => "?").join(",")}) AND row <> '' GROUP BY seq, row ORDER BY seq, min(id)`,
					)
					.all(...chunk);
				for (const { seq, row, title } of named) {
					const s = out.get(seq);
					if (!s || s.rows.length >= SUMMARY_ROWS) continue;
					s.rows.push(row);
					if (title) s.titles[row] = title;
				}
			}
			return out;
		});
	}

	/** How many records there are. */
	count(): number {
		return this.guard("read", 0, (db) => db.query<{ n: number }, []>("SELECT count(*) AS n FROM records").get()!.n);
	}

	/** The database's files on disk (bytes). */
	size(): number {
		let total = 0;
		for (const f of [this.file, `${this.file}-wal`])
			try {
				total += statSync(f).size;
			} catch {}
		return total;
	}

	/**
	 * Deletes records older than `RECORD_AGE_MS`, then the oldest until the pages in use fit `cap`,
	 * and gives the freed pages back to the file system. Returns how many went.
	 */
	prune(now: number, cap = RECORDS_CAP): number {
		if (!existsSync(this.file)) return 0;
		return this.guard("prune", 0, (db) => {
			let deleted = db.query("DELETE FROM records WHERE at < $cutoff").run({ cutoff: now - RECORD_AGE_MS }).changes;
			const used = () =>
				db
					.query<{ n: number }, []>("SELECT ((SELECT page_count FROM pragma_page_count()) - (SELECT freelist_count FROM pragma_freelist_count())) * (SELECT page_size FROM pragma_page_size()) AS n")
					.get()!.n;
			while (used() > cap) {
				const total = db.query<{ n: number }, []>("SELECT count(*) AS n FROM records").get()!.n;
				if (!total) break;
				// A tenth at a time: the oldest records' pages aren't freed one by one.
				const n = db.query("DELETE FROM records WHERE id IN (SELECT id FROM records ORDER BY id LIMIT $n)").run({ n: Math.max(1, Math.ceil(total / 10)) }).changes;
				deleted += n;
				if (!n) break;
			}
			if (deleted) {
				db.exec("PRAGMA incremental_vacuum");
				db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
			}
			return deleted;
		});
	}

	close() {
		try {
			this.db?.close();
		} catch {}
		this.db = null;
	}
}

/** At most this many of a change's rows come with its summary. */
const SUMMARY_ROWS = 200;

/** How many records a change has, how many can still be reverted and have been, the rows they name, and the plugin's titles for rows (`rowTitle`). */
export type RecordSummary = { records: number; revertible: number; reverted: number; rows: string[]; titles: Record<string, string> };

/**
 * The records a journal entry gets from the events that made it (one, or several coalesced field
 * events), all with the same outcome. Records the plugin reported (only for a handled event:
 * outcome `ok` or `error`) win; otherwise a field event of a `write` form that went through
 * (`ok`) gets the host's own record, from the first event's value to the last one's (none when
 * they're the same); a field that only adds gets one `add` record for each event. `name`: what reverts them (the action id, or `form.field`).
 */
export function recordsOf(entry: Pick<JournalEntry, "name" | "effect" | "surface">, events: readonly EventSettled[]): NewRecord[] {
	const handled = events.filter((e) => e.outcome === "ok" || e.outcome === "error");
	const reported = handled.flatMap((e) => (e.records ?? []).map((r) => ({ r, revertible: e.revertible === true })));
	if (reported.length)
		return reported.map(({ r, revertible }) => ({
			surface: entry.surface,
			name: entry.name,
			source: "plugin",
			row: r.row,
			...(r.rowTitle !== undefined ? { rowTitle: r.rowTitle } : {}),
			kind: r.kind ?? "change",
			...(r.field !== undefined ? { field: r.field } : {}),
			...(r.from !== undefined ? { from: r.from } : {}),
			...(r.to !== undefined ? { to: r.to } : {}),
			sensitive: r.sensitive === true,
			...(r.revert !== undefined ? { revert: r.revert } : {}),
			revertible: revertible && r.revert !== undefined && entry.effect !== "external",
		}));
	const fields = events.filter((e) => e.outcome === "ok" && e.field).map((e) => e.field!);
	if (!fields.length) return [];
	// A field that only adds: each event added what it sent. Nothing to revert it with.
	if (fields[0].adds)
		return fields.map((f) => ({ surface: entry.surface, name: `${f.form}.${f.field}`, source: "field", row: f.row ?? "", kind: "add", field: f.label, to: f.to.text, sensitive: false, revertible: false }));
	const first = fields[0];
	const last = fields.at(-1)!;
	if (JSON.stringify(first.from.value) === JSON.stringify(last.to.value)) return [];
	return [fieldRecord(entry.surface, first, last)];
}

/** The host's record of a form field's change, from `first`'s value before to `last`'s after. */
export function fieldRecord(surface: string, first: FieldChange, last: FieldChange = first): NewRecord {
	const revert: FieldRevert = { form: first.form, field: first.field, from: first.from.value, to: last.to.value };
	return {
		surface,
		name: `${first.form}.${first.field}`,
		source: "field",
		row: first.row ?? "",
		kind: "change",
		field: first.label,
		from: first.from.text,
		to: last.to.text,
		sensitive: first.sensitive,
		revert,
		revertible: true,
	};
}
