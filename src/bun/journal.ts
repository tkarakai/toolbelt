// journal/ (docs/architecture.md, "Change journal"): one entry per change made through a plugin's
// screens, whoever made it, in monthly files (`changes-<YYYY-MM>.jsonl`, after the original
// `changes.jsonl`). Append-only and hash-chained, across files too, so an edited, removed or torn
// line shows at the next start; ToolBelt never rewrites or repairs it, and only deletes whole files
// once they are a year old. Entries name what changed (plugin, surface, action or form field, row
// ids, outcome) and never what was typed, shown or returned: no text, field values, row titles or
// result data.
import { closeSync, existsSync, fstatSync, fsyncSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import { syncPath } from "./durability";
import type { Actor, EventSettled } from "./host";

export type JournalEntry = {
	/** 1 for the first entry, then one more than the entry before it. */
	seq: number;
	/** When the host sent the event (the first one, for coalesced field events). */
	at: number;
	/** The event's id (the first one, for coalesced field events). */
	event: string;
	actor: Actor;
	plugin: string;
	surface: string;
	/** The action id, `form.field` for a field event, or `toolbelt:<change>` for ToolBelt's own (`toolbelt:restore`, `toolbelt:revert`). */
	name: string;
	effect: "write" | "external" | "destructive";
	/** Ids only, at most 200. */
	rows?: string[];
	/** Agents only: how the change was allowed. */
	approval?: "none" | "grant" | "once";
	outcome: EventSettled["outcome"];
	error?: string;
	/** `toolbelt:restore` only: the snapshot the plugin's data was restored to. */
	snapshot?: string;
	/** `toolbelt:revert` only: the entry whose change was reverted, and the ids of its records ToolBelt tried to revert. */
	revert?: { seq: number; records: number[] };
	/** sha256 (hex) of the previous entry's hash and this entry's canonical form (`entryHash`). */
	hash: string;
};

/** Something wrong with a file, found at start. Lines count from 1 (a monthly file's header is line 1). */
export type JournalBreak = {
	/** The file's name in `journal/` (absent when checking a single file). */
	file?: string;
	line: number;
	/**
	 * `changed`: an entry doesn't hash to its chain (it, or the entry before it, was edited);
	 * `missing`: entries are missing before it (lines removed); `out-of-order`: its seq doesn't
	 * follow (lines moved or copied); `unreadable`: not an entry; `torn`: a write that didn't
	 * finish (the last line has no end, or an unreadable line the chain continues past). A monthly
	 * file's header that doesn't continue the file before it is `missing` (entries between them are
	 * gone) or `changed`; a monthly file without its header is `missing` at line 1.
	 */
	kind: "changed" | "missing" | "out-of-order" | "unreadable" | "torn";
	detail: string;
};

export type JournalStatus = {
	/** `journal/`. */
	dir: string;
	/** The file entries are written to now (the newest). */
	file: string;
	/** Its files' names, oldest first. */
	files: string[];
	/** Readable entries in its files (a held field entry isn't written yet). */
	entries: number;
	/** The last entry's seq (0 when there's none). */
	seq: number;
	/** What the check at start found, oldest first (at most `MAX_BREAKS`). */
	breaks: JournalBreak[];
	/** Breaks found, including those beyond `MAX_BREAKS`. */
	breakCount: number;
	/** False after a write failed, until one succeeds again. */
	writable: boolean;
	/** The latest write failure. */
	error?: string;
	/** Entries lost to write failures since start. */
	dropped: number;
};

/** The previous hash of the first entry. */
export const GENESIS = "0".repeat(64);
/** Consecutive field events this close together (ms, from the first) are one entry. */
export const COALESCE_MS = 10_000;
/** Entries are synced to disk within this long of being written (ms). */
export const SYNC_MS = 1_000;
/** Breaks kept for diagnostics; more are only counted. */
const MAX_BREAKS = 100;
const CHUNK = 256 * 1024;
/** Months a file is kept after its month ends. */
export const RETAIN_MONTHS = 12;
/** The file the journal had before monthly files: the first file, kept as it is. */
export const LEGACY_FILE = "changes.jsonl";
const MONTHLY = /^changes-(\d{4})-(\d{2})\.jsonl$/;
/** The month (UTC) a time falls in, `YYYY-MM`. */
export const monthOf = (at: number) => new Date(at).toISOString().slice(0, 7);
export const monthFile = (month: string) => `changes-${month}.jsonl`;

/**
 * The first line of every monthly file: where the chain stood at the end of the file before it
 * (`seq` 0 and `GENESIS` for a journal that starts with it). `file` names that file.
 */
export type JournalHeader = { header: 1; previous: { file?: string; seq: number; hash: string } };

const isHeader = (v: unknown): v is JournalHeader => {
	const h = v as JournalHeader;
	return !!h && typeof h === "object" && h.header === 1 && !!h.previous && Number.isSafeInteger(h.previous.seq) && h.previous.seq >= 0 && typeof h.previous.hash === "string";
};

/** The journal's files in `dir`, oldest first: `changes.jsonl` if it's there, then the months in order. */
export function journalFiles(dir: string): string[] {
	let names: string[] = [];
	try {
		names = readdirSync(dir);
	} catch {
		return [];
	}
	return [...(names.includes(LEGACY_FILE) ? [LEGACY_FILE] : []), ...names.filter((n) => MONTHLY.test(n)).sort()];
}

/**
 * The canonical form an entry's hash covers: JSON without whitespace, object keys sorted by UTF-16
 * code unit at every level, array order kept, absent fields left out. Entries hold only strings,
 * integers, arrays and plain objects, which JSON round-trips exactly, so any reader can verify.
 */
export function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (value && typeof value === "object")
		return `{${Object.keys(value)
			.filter((k) => (value as Record<string, unknown>)[k] !== undefined)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
			.join(",")}}`;
	return JSON.stringify(value);
}

/** sha256 (hex) of the previous entry's hash followed by the entry's canonical form without `hash`. */
export function entryHash(previous: string, entry: Omit<JournalEntry, "hash"> | JournalEntry): string {
	const { hash: _, ...rest } = entry as JournalEntry;
	return new Bun.CryptoHasher("sha256").update(previous + canonical(rest)).digest("hex");
}

const isEntry = (v: unknown): v is JournalEntry => {
	const e = v as JournalEntry;
	return !!e && typeof e === "object" && Number.isSafeInteger(e.seq) && typeof e.hash === "string" && typeof e.at === "number" && !!e.actor && typeof e.actor === "object";
};

/** Every complete line of a file, in order, with whatever follows the last newline (a torn line). */
function* lines(fd: number): Generator<string, string> {
	const size = fstatSync(fd).size;
	let rest = Buffer.alloc(0);
	for (let pos = 0; pos < size; ) {
		const chunk = Buffer.alloc(Math.min(CHUNK, size - pos));
		const read = readSync(fd, chunk, 0, chunk.length, pos);
		if (read <= 0) break;
		pos += read;
		let buf = rest.length ? Buffer.concat([rest, chunk.subarray(0, read)]) : chunk.subarray(0, read);
		let nl: number;
		while ((nl = buf.indexOf(10)) >= 0) {
			yield buf.subarray(0, nl).toString("utf8");
			buf = buf.subarray(nl + 1);
		}
		rest = Buffer.from(buf);
	}
	return rest.toString("utf8");
}

/**
 * Checks a journal's chain: each entry's seq follows the one before it and its hash covers the
 * previous hash and its own fields. After a break the check goes on from the entry it stopped at
 * (its stored seq and hash), so one edit reports once; an entry whose seq goes back is skipped.
 * An unreadable line followed by an entry that continues the chain from before it is a torn
 * write, as is a last line without its newline.
 * Deleting the newest entries can't be told from never having written them.
 */
export type JournalCheck = {
	entries: number;
	/** Where the chain ends: the last entry, or the header of a file without entries. */
	last: { seq: number; hash: string } | null;
	breaks: JournalBreak[];
	breakCount: number;
	endsTorn: boolean;
	/** A monthly file's header. */
	header?: JournalHeader["previous"];
	/** The newest seq of each plugin in the file. */
	plugins: Map<string, number>;
};

/**
 * `start`: where the chain stands before the file (the previous file's end; nothing for the
 * first file). A header on the first line replaces it, and is reported when it doesn't match it.
 * `monthly`: the file should start with a header.
 */
export function verifyJournal(file: string, opts: { start?: { seq: number; hash: string }; monthly?: boolean } = {}): JournalCheck {
	const breaks: JournalBreak[] = [];
	let breakCount = 0;
	const report = (b: JournalBreak) => {
		breakCount++;
		if (breaks.length < MAX_BREAKS) breaks.push(b);
	};
	const plugins = new Map<string, number>();
	let fd: number;
	try {
		fd = openSync(file, "r");
	} catch {
		return { entries: 0, last: opts.start?.seq ? opts.start : null, breaks, breakCount, endsTorn: false, plugins };
	}
	let entries = 0;
	let previous = opts.start?.hash ?? GENESIS;
	let seq = opts.start?.seq ?? 0;
	let header: JournalHeader["previous"] | undefined;
	let unreadable: number | null = null;
	let endsTorn = false;
	try {
		const it = lines(fd);
		let line = 0;
		for (let next = it.next(); ; next = it.next()) {
			if (next.done) {
				if (unreadable !== null) report({ line: unreadable, kind: "unreadable", detail: "the line isn't a journal entry" });
				if (next.value.length) {
					endsTorn = true;
					report({ line: line + 1, kind: "torn", detail: "the last line is incomplete (ToolBelt may have stopped while writing it)" });
				}
				break;
			}
			line++;
			let entry: unknown;
			try {
				entry = JSON.parse(next.value);
			} catch {}
			if (line === 1 && isHeader(entry)) {
				header = entry.previous;
				if (opts.start && (header.seq !== opts.start.seq || header.hash !== opts.start.hash))
					report(
						header.seq > opts.start.seq
							? { line, kind: "missing", detail: `entr${header.seq - opts.start.seq === 1 ? "y" : "ies"} ${opts.start.seq + 1}${header.seq - opts.start.seq > 1 ? `–${header.seq}` : ""} missing before this file` }
							: { line, kind: "changed", detail: `the header doesn't continue the file before it (entry ${header.seq}, not ${opts.start.seq})` },
					);
				previous = header.hash;
				seq = header.seq;
				continue;
			}
			if (line === 1 && opts.monthly && isEntry(entry)) report({ line, kind: "missing", detail: "the file's header is missing" });
			if (!isEntry(entry)) {
				if (unreadable !== null) report({ line: unreadable, kind: "unreadable", detail: "the line isn't a journal entry" });
				unreadable = line;
				continue;
			}
			entries++;
			const chained = entry.seq === seq + 1 && entry.hash === entryHash(previous, entry);
			if (unreadable !== null)
				report(chained ? { line: unreadable, kind: "torn", detail: "a write that didn't finish; the chain continues past it" } : { line: unreadable, kind: "unreadable", detail: "the line isn't a journal entry" });
			unreadable = null;
			if (entry.seq <= seq) {
				// A moved or copied line: the chain goes on from the entry before it.
				report({ line, kind: "out-of-order", detail: `entry ${entry.seq} follows entry ${seq}` });
				continue;
			}
			if (entry.seq > seq + 1) report({ line, kind: "missing", detail: `entr${entry.seq - seq - 1 === 1 ? "y" : "ies"} ${seq + 1}${entry.seq - seq - 1 > 1 ? `–${entry.seq - 1}` : ""} missing before entry ${entry.seq}` });
			else if (!chained) report({ line, kind: "changed", detail: `entry ${entry.seq} doesn't match the chain: it or the entry before it was changed` });
			previous = entry.hash;
			seq = entry.seq;
			if (typeof entry.plugin === "string") plugins.set(entry.plugin, entry.seq);
		}
	} finally {
		closeSync(fd);
	}
	return { entries, last: seq ? { seq, hash: previous } : null, breaks, breakCount, endsTorn, ...(header ? { header } : {}), plugins };
}

/** Checks every file of a journal in order, each from its header (or from the end of the file before it). */
export function verifyJournalFiles(dir: string, files = journalFiles(dir)) {
	const breaks: JournalBreak[] = [];
	let breakCount = 0;
	let entries = 0;
	let last: { seq: number; hash: string } | null = null;
	const plugins = new Map<string, number>();
	for (const name of files) {
		const check = verifyJournal(join(dir, name), { ...(last ? { start: last } : {}), monthly: name !== LEGACY_FILE });
		entries += check.entries;
		breakCount += check.breakCount;
		for (const b of check.breaks) if (breaks.length < MAX_BREAKS) breaks.push({ file: name, ...b });
		for (const [p, seq] of check.plugins) plugins.set(p, seq);
		if (check.last) last = check.last;
	}
	return { files, entries, last, breaks, breakCount, plugins };
}

/** A field entry waiting for more events on the same field, with the events it covers so far. */
type Held = { key: string; entry: Omit<JournalEntry, "seq" | "hash">; events: EventSettled[]; timer: ReturnType<typeof setTimeout> };

/** Called after an entry is written, with the settled events that made it (several for coalesced field events; none for ToolBelt's own). */
export type JournalWritten = (entry: JournalEntry, events: readonly EventSettled[]) => void;

/**
 * The change journal. `record` takes every settled event; those with a `change` become entries.
 * It never throws and never blocks the event: a failed write is logged, counted and reported in
 * `status`, and the next entry tries again.
 */
export class ChangeJournal {
	private fd: number | null = null;
	/** The file being written (a name in `dir`), or null before the first. */
	private current: string | null = null;
	private files: string[] = [];
	/** Each plugin's newest seq. */
	private plugins = new Map<string, number>();
	private seq = 0;
	private previous = GENESIS;
	private entries = 0;
	private breaks: JournalBreak[] = [];
	private breakCount = 0;
	/** The file may not end with a newline (a torn line, or a failed write): check before writing. */
	private checkEnd = true;
	private writable = true;
	private error?: string;
	private dropped = 0;
	private syncTimer?: ReturnType<typeof setTimeout>;
	private held?: Held;
	/**
	 * Called after each entry is written (per-record history keeps the events' records under its
	 * seq). Its failures are logged; they never fail the write.
	 */
	written?: JournalWritten;

	/**
	 * `dir`: `journal/` in the profile. Deletes files older than `RETAIN_MONTHS`, then checks the
	 * rest. `now` is for tests.
	 */
	constructor(
		readonly dir: string,
		private readonly opts: { log?: (line: string) => void; coalesceMs?: number; syncMs?: number; now?: () => number } = {},
	) {
		this.prune();
		const check = verifyJournalFiles(dir);
		this.files = check.files;
		this.current = check.files.at(-1) ?? null;
		this.plugins = check.plugins;
		this.entries = check.entries;
		this.breaks = check.breaks;
		this.breakCount = check.breakCount;
		// The chain goes on from where the check ended (the last complete entry, past any torn line).
		if (check.last) (this.seq = check.last.seq), (this.previous = check.last.hash);
		if (check.breakCount)
			this.log(`${check.breakCount} problem${check.breakCount === 1 ? "" : "s"} in ${dir}: ${check.breaks.slice(0, 5).map((b) => `${b.file} line ${b.line}: ${b.kind}, ${b.detail}`).join("; ")}${check.breakCount > 5 ? "; …" : ""}`);
	}

	/** The file the next entry goes to. */
	get file() {
		return join(this.dir, this.target());
	}

	/** This month's file, or the newest file's if that is a later month (the clock went back). */
	private target() {
		const newest = this.current && MONTHLY.exec(this.current) ? this.current.slice(8, 15) : "";
		const month = monthOf(this.now());
		return monthFile(month > newest ? month : newest);
	}

	private now() {
		return (this.opts.now ?? Date.now)();
	}

	/** The plugin's newest entry's seq (0: none), writing a held field entry of the plugin's first. */
	commit(plugin: string): number {
		if (this.held?.entry.plugin === plugin) this.release();
		return this.plugins.get(plugin) ?? 0;
	}

	/**
	 * Deletes monthly files whose month ended `RETAIN_MONTHS` or more ago, and `changes.jsonl` once
	 * it was last written that long ago; never the file being written. The next file's header
	 * keeps the rest verifiable. Returns the names deleted. At start and once a day.
	 */
	prune(): string[] {
		const cutoff = new Date(this.now());
		cutoff.setUTCMonth(cutoff.getUTCMonth() - RETAIN_MONTHS);
		const deleted: string[] = [];
		for (const name of journalFiles(this.dir)) {
			if (name === this.current) continue;
			const m = MONTHLY.exec(name);
			let ended: number;
			if (m) ended = Date.UTC(Number(m[1]), Number(m[2]), 1);
			else
				try {
					ended = statSync(join(this.dir, name)).mtimeMs;
				} catch {
					continue;
				}
			if (ended > cutoff.getTime()) continue;
			// Never the newest file: the chain goes on from it.
			if (name === journalFiles(this.dir).at(-1)) continue;
			try {
				rmSync(join(this.dir, name), { force: true });
				deleted.push(name);
			} catch (error) {
				this.log(`can't delete ${name}: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
		if (deleted.length) {
			try {
				syncPath(this.dir);
			} catch {}
			this.files = this.files.filter((f) => !deleted.includes(f));
		}
		return deleted;
	}

	status(): JournalStatus {
		return {
			dir: this.dir,
			file: this.file,
			files: [...this.files],
			entries: this.entries,
			seq: this.seq,
			breaks: this.breaks,
			breakCount: this.breakCount,
			writable: this.writable,
			...(this.error ? { error: this.error } : {}),
			dropped: this.dropped,
		};
	}

	/**
	 * Journals a settled event that may have changed data (`change`). A field event joins the held
	 * entry for the same plugin, surface, form field, row and actor when it has the same outcome and
	 * was sent within `COALESCE_MS` of that entry's first event: the entry keeps the first event's
	 * id and time and takes the latest error. Any other entry writes the held one first.
	 */
	record(e: EventSettled) {
		const c = e.change;
		if (!c) return;
		try {
			const entry: Omit<JournalEntry, "seq" | "hash"> = {
				at: c.at,
				event: e.id,
				actor: e.actor,
				plugin: e.plugin,
				surface: e.surface,
				name: c.name,
				effect: c.effect,
				...(c.rows.length ? { rows: c.rows } : {}),
				...(c.approval ? { approval: c.approval } : {}),
				outcome: e.outcome,
				...(e.error !== undefined ? { error: e.error.slice(0, 500) } : {}),
			};
			if (e.name !== "field") {
				this.release();
				this.write(entry, [e]);
				return;
			}
			const key = canonical([e.plugin, e.surface, c.name, c.rows, e.actor]);
			const held = this.held;
			const window = this.opts.coalesceMs ?? COALESCE_MS;
			if (held && held.key === key && held.entry.outcome === entry.outcome && entry.at - held.entry.at <= window) {
				if (entry.error !== undefined) held.entry.error = entry.error;
				held.events.push(e);
				return;
			}
			this.release();
			const timer = setTimeout(() => this.release(), Math.max(0, entry.at + window - Date.now()));
			timer.unref?.();
			this.held = { key, entry, events: [e], timer };
		} catch (error) {
			this.failed(error);
		}
	}

	/** Writes the held field entry and syncs the file now (before quitting). */
	flush() {
		this.release();
		this.sync();
	}

	/**
	 * Journals a change ToolBelt made itself (`toolbelt:restore`, `toolbelt:revert`), now and synced, after any held
	 * field entry. Returns the entry, or null when it couldn't be written (counted and reported as
	 * any failed write is).
	 */
	host(fields: Omit<JournalEntry, "seq" | "hash">): JournalEntry | null {
		this.release();
		const entry = this.write(fields);
		this.sync();
		return entry;
	}

	/**
	 * The newest entries, newest first (readable lines only; at most `limit`, up to 1,000), from every
	 * file. `match` keeps only the entries it accepts; `before` only those with a lower seq. `stop`
	 * ends the read at the first entry it accepts (that entry isn't returned).
	 */
	read(limit = 50, opts: { match?: (e: JournalEntry) => boolean; before?: number; stop?: (e: JournalEntry) => boolean } = {}): JournalEntry[] {
		const want = Math.max(1, Math.min(1000, Math.floor(limit)));
		const out: JournalEntry[] = [];
		const state = { done: false };
		const keep = (e: JournalEntry) => {
			if (opts.stop?.(e)) return (state.done = true), false;
			return (opts.before === undefined || e.seq < opts.before) && (opts.match?.(e) ?? true);
		};
		for (const name of journalFiles(this.dir).reverse()) {
			if (out.length >= want || state.done) break;
			readBackwards(join(this.dir, name), want, out, keep, state);
		}
		return out;
	}

	/**
	 * The plugin's entries after `seq`, oldest first (what restoring a snapshot taken at `seq`
	 * would lose), writing a held field entry of the plugin's first. At most `limit`.
	 */
	since(plugin: string, seq: number, limit = Number.MAX_SAFE_INTEGER): JournalEntry[] {
		this.commit(plugin);
		const out: JournalEntry[] = [];
		const state = { done: false };
		const keep = (e: JournalEntry) => {
			if (e.seq <= seq) return (state.done = true), false;
			return e.plugin === plugin;
		};
		for (const name of journalFiles(this.dir).reverse()) {
			if (out.length >= limit || state.done) break;
			readBackwards(join(this.dir, name), limit, out, keep, state);
		}
		return out.reverse();
	}

	/** The newest entry for an event, searching every file. */
	find(event: string): JournalEntry | undefined {
		return this.read(1, { match: (e) => e.event === event })[0];
	}

	close() {
		this.flush();
		if (this.fd !== null) closeSync(this.fd);
		this.fd = null;
	}

	/** Writes the held entry, if any. */
	private release() {
		const held = this.held;
		if (!held) return;
		this.held = undefined;
		clearTimeout(held.timer);
		this.write(held.entry, held.events);
	}

	private write(fields: Omit<JournalEntry, "seq" | "hash">, events: readonly EventSettled[] = []): JournalEntry | null {
		const unhashed = { seq: this.seq + 1, ...fields };
		const entry: JournalEntry = { ...unhashed, hash: entryHash(this.previous, unhashed) };
		let header: JournalHeader | undefined;
		try {
			const opened = this.open();
			const fd = opened.fd;
			header = opened.header;
			let line = (header ? JSON.stringify(header) + "\n" : "") + JSON.stringify(entry) + "\n";
			if (this.checkEnd && !header) {
				// End a torn line first, so this entry starts a line of its own; the torn one stays.
				const size = fstatSync(fd).size;
				const last = Buffer.alloc(1);
				if (size > 0 && readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== 10) line = "\n" + line;
			}
			this.checkEnd = false;
			const bytes = Buffer.from(line);
			let done = 0;
			while (done < bytes.length) done += writeSync(fd, bytes, done, bytes.length - done);
		} catch (error) {
			this.dropped++;
			this.failed(error);
			return null;
		}
		if (header)
			try {
				syncPath(this.dir); // the new file's name
			} catch (error) {
				this.log(`can't sync ${this.dir}: ${error instanceof Error ? error.message : String(error)}`);
			}
		this.seq = entry.seq;
		this.previous = entry.hash;
		this.plugins.set(entry.plugin, entry.seq);
		this.entries++;
		if (!this.writable) this.log(`writing ${this.file} again`);
		this.writable = true;
		this.scheduleSync();
		if (this.written && events.length)
			try {
				this.written(entry, events);
			} catch (error) {
				this.log(`after writing entry ${entry.seq}: ${error instanceof Error ? error.message : String(error)}`);
			}
		return entry;
	}

	/**
	 * The descriptor of this month's file (never an earlier month's than the newest file, if the
	 * clock goes back), opened for appending. A new file gets its header with its first entry.
	 */
	private open(): { fd: number; header?: JournalHeader } {
		const target = this.target();
		if (this.fd !== null && this.current === target) return { fd: this.fd };
		if (this.fd !== null) {
			// The month turned: sync and close the previous file.
			const old = this.fd;
			this.fd = null;
			clearTimeout(this.syncTimer);
			this.syncTimer = undefined;
			try {
				fsyncSync(old);
			} finally {
				closeSync(old);
			}
		}
		mkdirSync(this.dir, { recursive: true, mode: 0o700 });
		const path = join(this.dir, target);
		// A file that exists already (a failed write left part of one) gets no second header.
		const fresh = !existsSync(path) || statSync(path).size === 0;
		// Read access too, to see whether the file ends mid-line.
		this.fd = openSync(path, "a+", 0o600);
		const previousFile = this.files.filter((f) => f !== target).at(-1) ?? null;
		if (this.current !== target) {
			this.current = target;
			if (!this.files.includes(target)) this.files.push(target);
		}
		if (!fresh) return { fd: this.fd };
		return { fd: this.fd, header: { header: 1, previous: { ...(previousFile ? { file: previousFile } : {}), seq: this.seq, hash: this.previous } } };
	}
	private scheduleSync() {
		if (this.syncTimer) return;
		this.syncTimer = setTimeout(() => this.sync(), this.opts.syncMs ?? SYNC_MS);
		this.syncTimer.unref?.();
	}

	private sync() {
		clearTimeout(this.syncTimer);
		this.syncTimer = undefined;
		if (this.fd === null) return;
		try {
			fsyncSync(this.fd);
		} catch (error) {
			this.failed(error);
		}
	}

	/** A write or sync failed: report it, and start over with a fresh descriptor next time. */
	private failed(error: unknown) {
		const message = error instanceof Error ? error.message : String(error);
		if (this.writable || message !== this.error) this.log(`can't write ${this.file}: ${message}`);
		this.writable = false;
		this.error = message;
		this.checkEnd = true; // a partial write may have left a torn line
		if (this.fd !== null)
			try {
				closeSync(this.fd);
			} catch {}
		this.fd = null;
	}

	private log(line: string) {
		(this.opts.log ?? ((l: string) => console.error(l)))(`change journal: ${line}`);
	}
}

/**
 * Adds a file's entries, newest first, to `out` until it holds `want` (a torn last line isn't one).
 * `keep` filters them, and may set `state.done` to end the read.
 */
function readBackwards(file: string, want: number, out: JournalEntry[], keep: (e: JournalEntry) => boolean = () => true, state = { done: false }) {
	let fd: number;
	try {
		fd = openSync(file, "r");
	} catch {
		return;
	}
	try {
		let pos = fstatSync(fd).size;
		let tail = Buffer.alloc(0);
		let first = true;
		while (pos > 0 && out.length < want && !state.done) {
			const start = Math.max(0, pos - CHUNK);
			const chunk = Buffer.alloc(pos - start);
			readSync(fd, chunk, 0, chunk.length, start);
			const buf = Buffer.concat([chunk, tail]);
			const cut = start === 0 ? -1 : buf.indexOf(10);
			if (start > 0 && cut < 0) {
				tail = buf;
				pos = start;
				continue;
			}
			const parts = buf.subarray(cut + 1).toString("utf8").split("\n");
			// A torn last line (no newline) isn't an entry.
			if (first) parts.pop();
			first = false;
			for (let i = parts.length - 1; i >= 0 && out.length < want && !state.done; i--) {
				let entry: unknown;
				try {
					entry = JSON.parse(parts[i]);
				} catch {
					continue;
				}
				if (isEntry(entry) && keep(entry)) out.push(entry);
			}
			tail = buf.subarray(0, cut + 1);
			pos = start;
		}
	} finally {
		closeSync(fd);
	}
}
