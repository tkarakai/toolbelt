// history/<id>/ (docs/architecture.md, "History"): a plugin's data folder kept as snapshots in a
// store of pieces. Files are cut into pieces by their content (or SQLite files at their pages),
// each piece is compressed and stored once under the sha256 of its bytes, and a snapshot is a list
// of files and their pieces, complete on its own. This module is the store: cutting, writing,
// listing, rebuilding and pruning. `src/bun/history.ts` decides when snapshots are taken.
import { chmodSync, closeSync, existsSync, fchmodSync, fsyncSync, futimesSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeSync } from "node:fs";
import { copyFile, lstat, mkdir, readdir, readlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { syncPath } from "./durability";

/** Content-defined pieces: at least, about and at most this many bytes. Files under `min` are one piece. */
export const PIECE = { min: 16 * 1024, avg: 64 * 1024, max: 256 * 1024 } as const;
/** SQLite files are cut into pieces of this size, a multiple of every SQLite page size. */
export const SQLITE_PIECE = 64 * 1024;
/** A file with more pieces than this keeps its list of pieces in pieces of its own. */
export const INLINE_PIECES = 128;
const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "latin1");
const READ = 1024 * 1024;
const HEX = /^[0-9a-f]{64}$/;

/** How a file was cut. Recorded per file, so better methods can come later without converting old snapshots. */
export type CutMethod = "pieces-1" | "sqlite-pages-1";
export type SnapshotReason = "change" | "start" | "restore" | "upgrade";

export type FileEntry = {
	/** Relative to the data folder, `/`-separated. */
	path: string;
	size: number;
	/** Permission bits. */
	mode: number;
	/** Modification time (ms) when it was cloned. */
	mtime: number;
	method: CutMethod;
	/** Its pieces in order, or `list`: the pieces of its list of pieces (one hash per line). */
	pieces?: string[];
	list?: string[];
};

export type Snapshot = {
	format: 1;
	/** `<UTC time>-<n>`, also the file name in `snapshots/`. */
	id: string;
	at: number;
	reason: SnapshotReason;
	/** The plugin's newest change journal seq when it was taken (0: none). */
	seq: number;
	version: string;
	/** The data schema (null when the plugin has none, as test fixtures). */
	schema: number | null;
	/** The folders left out (`history.exclude`). */
	exclude: string[];
	/** Folders, so empty ones and their permissions come back too. */
	dirs: { path: string; mode: number }[];
	files: FileEntry[];
	links: { path: string; target: string }[];
	/** The files' total size (bytes). */
	bytes: number;
};

/** A restore: the snapshot restored and the one taken just before it (so it can be undone). */
export type RestoreRecordMark = { at: number; restored: string; before: string | null };
/**
 * `restore.json`. `latest`: the latest restore that stood; its `before` snapshot is never pruned
 * until another restore stands. `pending`: a restore in progress (or one interrupted before it
 * stood); its `before` is kept too, until the next restore replaces it.
 */
export type RestoreMark = { format: 1; latest?: RestoreRecordMark; pending?: RestoreRecordMark };

/** What a snapshot of one file costs and finds (for status and measurements). */
export type CutStats = { files: number; read: number; reused: number; pieces: number; written: number; writtenBytes: number };

// ── cutting ───────────────────────────────────────────────────────────────────

/**
 * The gear table of `pieces-1`: 256 fixed pseudo-random words (the first 4 bytes of
 * sha256("toolbelt-gear-<i>")). Changing it changes every cut, so `pieces-1` keeps it forever.
 */
const GEAR = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) table[i] = Buffer.from(new Bun.CryptoHasher("sha256").update(`toolbelt-gear-${i}`).digest()).readUInt32BE(0);
	return table;
})();
/** Before the average size a cut needs 17 zero bits (rarer), after it 13 (likelier): FastCDC's normalized chunking. */
const MASK_HARD = 0xffff8000 >>> 0;
const MASK_EASY = 0xfff80000 >>> 0;

/**
 * Where the next piece of `buf[start, end)` ends, as a length: the first place after `PIECE.min`
 * where the rolling gear hash has the mask's bits zero, else `PIECE.max` (or what's left).
 */
export function cutPoint(buf: Uint8Array, start: number, end: number): number {
	let n = end - start;
	if (n <= PIECE.min) return n;
	if (n > PIECE.max) n = PIECE.max;
	const normal = Math.min(n, PIECE.avg);
	let fp = 0;
	let i = PIECE.min;
	for (; i < normal; i++) {
		fp = ((fp << 1) + GEAR[buf[start + i]]) >>> 0;
		if ((fp & MASK_HARD) === 0) return i + 1;
	}
	for (; i < n; i++) {
		fp = ((fp << 1) + GEAR[buf[start + i]]) >>> 0;
		if ((fp & MASK_EASY) === 0) return i + 1;
	}
	return n;
}

/** Content-defined pieces of a whole buffer (for lists and tests). */
export function cutBuffer(buf: Uint8Array): Uint8Array[] {
	const out: Uint8Array[] = [];
	for (let off = 0; off < buf.length; ) {
		const len = cutPoint(buf, off, buf.length);
		out.push(buf.subarray(off, off + len));
		off += len;
	}
	return out;
}

/** The page size of a file that starts with SQLite's header, or null (not SQLite, or a page size it can't have). */
export function sqlitePageSize(head: Uint8Array): number | null {
	if (head.length < 18 || !SQLITE_HEADER.equals(head.subarray(0, 16))) return null;
	const raw = (head[16] << 8) | head[17];
	const size = raw === 1 ? 65536 : raw;
	return size >= 512 && size <= 65536 && (size & (size - 1)) === 0 ? size : null;
}

/** Pieces of a file, read a megabyte at a time; yields to the event loop between reads. */
async function* filePieces(path: string): AsyncGenerator<Uint8Array, CutMethod> {
	const fd = openSync(path, "r");
	try {
		const head = Buffer.alloc(18);
		const headRead = readSync(fd, head, 0, 18, 0);
		const sqlite = sqlitePageSize(head.subarray(0, headRead)) !== null;
		let buf = Buffer.alloc(0);
		let off = 0;
		let pos = 0;
		let eof = false;
		const fill = async () => {
			if (off > 0) {
				buf = Buffer.from(buf.subarray(off));
				off = 0;
			}
			const chunk = Buffer.alloc(READ);
			const n = readSync(fd, chunk, 0, READ, pos);
			if (n <= 0) eof = true;
			else {
				pos += n;
				buf = buf.length ? Buffer.concat([buf, chunk.subarray(0, n)]) : chunk.subarray(0, n);
			}
			await new Promise<void>((r) => setImmediate(r));
		};
		const want = sqlite ? SQLITE_PIECE : PIECE.max;
		while (true) {
			while (!eof && buf.length - off < want) await fill();
			if (buf.length - off === 0) break;
			const len = sqlite ? Math.min(SQLITE_PIECE, buf.length - off) : cutPoint(buf, off, buf.length);
			yield buf.subarray(off, off + len);
			off += len;
		}
		return sqlite ? "sqlite-pages-1" : "pieces-1";
	} finally {
		closeSync(fd);
	}
}

// ── pieces on disk ────────────────────────────────────────────────────────────

const zstd = (Bun as unknown as { zstdCompressSync?: (b: Uint8Array) => Uint8Array; zstdDecompressSync?: (b: Uint8Array) => Uint8Array });
/** A piece file is one codec byte (0 stored, 1 zstd, 2 deflate) and the bytes. */
function encode(bytes: Uint8Array): Uint8Array {
	const packed = zstd.zstdCompressSync ? zstd.zstdCompressSync(bytes) : Bun.deflateSync(bytes as Uint8Array<ArrayBuffer>);
	const codec = zstd.zstdCompressSync ? 1 : 2;
	const out = packed.length < bytes.length ? packed : bytes;
	const file = new Uint8Array(out.length + 1);
	file[0] = out === bytes ? 0 : codec;
	file.set(out, 1);
	return file;
}
function decode(file: Uint8Array): Uint8Array {
	const body = file.subarray(1);
	if (file[0] === 0) return body;
	if (file[0] === 1) {
		if (!zstd.zstdDecompressSync) throw new Error("this Bun can't read zstd pieces");
		return zstd.zstdDecompressSync(body);
	}
	if (file[0] === 2) return Bun.inflateSync(body as Uint8Array<ArrayBuffer>);
	throw new Error(`unknown piece codec ${file[0]}`);
}
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes as Uint8Array<ArrayBuffer>).digest("hex");

/** A file under a temporary name, synced, then renamed into place. */
function writeDurably(path: string, bytes: Uint8Array) {
	const temp = join(dirname(path), `.tmp-${randomUUID()}`);
	const fd = openSync(temp, "wx", 0o600);
	try {
		let done = 0;
		while (done < bytes.length) done += writeSync(fd, bytes, done, bytes.length - done);
		fsyncSync(fd);
	} catch (error) {
		closeSync(fd);
		rmSync(temp, { force: true });
		throw error;
	}
	closeSync(fd);
	renameSync(temp, path);
}

const snapshotFile = /^(\d{8}T\d{9}Z)-(\d+)\.json$/;
const compactTime = (at: number) => new Date(at).toISOString().replace(/[-:.]/g, "");

/** One plugin's store, `history/<id>/`. Not safe for concurrent use: `History` serializes work per plugin. */
export class PieceStore {
	private cache: Snapshot[] | null = null;
	/** Lists that couldn't be read, by file name, with why (they're ignored). */
	problems: { file: string; error: string }[] = [];

	constructor(readonly dir: string) {}

	get piecesDir() {
		return join(this.dir, "pieces");
	}
	get snapshotsDir() {
		return join(this.dir, "snapshots");
	}
	get stagingDir() {
		return join(this.dir, "staging");
	}
	get markFile() {
		return join(this.dir, "restore.json");
	}

	/** `restore.json`, or null: none, or a file that can't be read. */
	restoreMark(): RestoreMark | null {
		try {
			const m = JSON.parse(readFileSync(this.markFile, "utf8")) as RestoreMark;
			const id = (v: unknown) => typeof v === "string" && snapshotFile.test(`${v}.json`);
			const valid = (r: RestoreRecordMark | undefined) => r === undefined || (!!r && Number.isFinite(r.at) && id(r.restored) && (r.before === null || id(r.before)));
			return m?.format === 1 && valid(m.latest) && valid(m.pending) ? m : null;
		} catch {
			return null;
		}
	}

	/** Writes `restore.json` durably (it protects snapshots across restarts). */
	markRestore(mark: Omit<RestoreMark, "format">) {
		this.ensure();
		writeDurably(this.markFile, Buffer.from(JSON.stringify({ format: 1, ...mark })));
		syncPath(this.dir);
	}

	private ensure() {
		for (const d of [dirname(this.dir), this.dir, this.piecesDir, this.snapshotsDir, this.stagingDir]) mkdirSync(d, { recursive: true, mode: 0o700 });
	}

	piecePath(hash: string) {
		return join(this.piecesDir, hash.slice(0, 2), hash);
	}

	/** The piece's bytes, checked against its name. */
	readPiece(hash: string): Uint8Array {
		const bytes = decode(readFileSync(this.piecePath(hash)));
		if (sha256(bytes) !== hash) throw new Error(`piece ${hash.slice(0, 12)}… is damaged`);
		return bytes;
	}

	/** Stores a piece unless it's there already; returns its hash and whether it was written. */
	putPiece(bytes: Uint8Array, dirty: Set<string>): { hash: string; written: number } {
		const hash = sha256(bytes);
		const path = this.piecePath(hash);
		if (existsSync(path)) return { hash, written: 0 };
		const sub = dirname(path);
		if (!existsSync(sub)) {
			mkdirSync(sub, { mode: 0o700 });
			dirty.add(this.piecesDir);
		}
		const file = encode(bytes);
		writeDurably(path, file);
		dirty.add(sub);
		return { hash, written: file.length };
	}

	/** Every readable snapshot, oldest first. */
	snapshots(): Snapshot[] {
		if (this.cache) return this.cache;
		const out: Snapshot[] = [];
		this.problems = [];
		let names: string[] = [];
		try {
			names = readdirSync(this.snapshotsDir);
		} catch {}
		for (const name of names.filter((n) => snapshotFile.test(n)).sort(compareIds)) {
			try {
				const s = JSON.parse(readFileSync(join(this.snapshotsDir, name), "utf8")) as Snapshot;
				if (s?.format !== 1 || `${s.id}.json` !== name || !Array.isArray(s.files)) throw new Error("not a snapshot list");
				out.push(s);
			} catch (error) {
				this.problems.push({ file: name, error: error instanceof Error ? error.message : String(error) });
			}
		}
		this.cache = out;
		return out;
	}

	newest(): Snapshot | undefined {
		return this.snapshots().at(-1);
	}

	get(id: string): Snapshot | undefined {
		return this.snapshots().find((s) => s.id === id);
	}

	/** A new snapshot id at `at`. */
	private nextId(at: number) {
		const time = compactTime(at);
		let n = 1;
		while (existsSync(join(this.snapshotsDir, `${time}-${n}.json`))) n++;
		return `${time}-${n}`;
	}

	/**
	 * Cuts a staged copy of the data folder (`clone`) into pieces and writes the snapshot's list once
	 * every piece is on disk. A file with the size and mtime it had in the newest snapshot keeps
	 * that snapshot's entry without being read.
	 */
	async write(clone: Staged, meta: Pick<Snapshot, "at" | "reason" | "seq" | "version" | "schema" | "exclude">): Promise<{ snapshot: Snapshot; stats: CutStats }> {
		this.ensure();
		const previous = new Map((this.newest()?.files ?? []).map((f) => [f.path, f]));
		const dirty = new Set<string>();
		const stats: CutStats = { files: 0, read: 0, reused: 0, pieces: 0, written: 0, writtenBytes: 0 };
		const put = (bytes: Uint8Array) => {
			const r = this.putPiece(bytes, dirty);
			stats.pieces++;
			if (r.written) (stats.written++, (stats.writtenBytes += r.written));
			return r.hash;
		};
		const files: FileEntry[] = [];
		let bytes = 0;
		for (const f of clone.files) {
			stats.files++;
			const old = previous.get(f.path);
			if (old && f.stable && old.size === f.size && old.mtime === f.mtime) {
				files.push({ ...old, mode: f.mode });
				stats.reused++;
				bytes += old.size;
				continue;
			}
			const hashes: string[] = [];
			let size = 0;
			const it = filePieces(join(clone.root, f.path));
			let next = await it.next();
			for (; !next.done; next = await it.next()) {
				size += next.value.length;
				hashes.push(put(next.value));
			}
			stats.read++;
			bytes += size;
			const entry: FileEntry = { path: f.path, size, mode: f.mode, mtime: f.mtime, method: next.value };
			if (hashes.length > INLINE_PIECES) entry.list = cutBuffer(Buffer.from(hashes.join("\n") + "\n")).map(put);
			else entry.pieces = hashes;
			files.push(entry);
		}
		for (const d of dirty) syncPath(d);
		const snapshot: Snapshot = { format: 1, id: this.nextId(meta.at), ...meta, dirs: clone.dirs, files, links: clone.links, bytes };
		writeDurably(join(this.snapshotsDir, `${snapshot.id}.json`), Buffer.from(JSON.stringify(snapshot)));
		syncPath(this.snapshotsDir);
		this.cache = [...this.snapshots(), snapshot].sort((a, b) => compareIds(`${a.id}.json`, `${b.id}.json`));
		return { snapshot, stats };
	}

	/** A file entry's pieces, reading its list when it keeps one. */
	piecesOf(entry: FileEntry): string[] {
		if (entry.pieces) return entry.pieces;
		const text = Buffer.concat((entry.list ?? []).map((h) => this.readPiece(h))).toString("latin1");
		const hashes = text.split("\n").filter(Boolean);
		if (!hashes.every((h) => HEX.test(h))) throw new Error(`the list of ${entry.path} is damaged`);
		return hashes;
	}

	/** Every piece a snapshot uses, its lists' pieces included. */
	referenced(s: Snapshot): Set<string> {
		const out = new Set<string>();
		for (const f of s.files) {
			for (const h of f.list ?? []) out.add(h);
			for (const h of this.piecesOf(f)) out.add(h);
		}
		return out;
	}

	/**
	 * Rebuilds a snapshot's files into `target` (created; it must not exist or be empty): folders,
	 * files with their bytes, permissions and modification times, and symbolic links. Every piece
	 * is checked against its hash.
	 */
	rebuild(id: string, target: string) {
		const s = this.get(id);
		if (!s) throw new Error(`no snapshot ${id}`);
		mkdirSync(target, { recursive: true, mode: 0o700 });
		const dirs = [...s.dirs].sort((a, b) => a.path.split("/").length - b.path.split("/").length);
		for (const d of dirs) mkdirSync(join(target, d.path), { recursive: true, mode: 0o700 });
		for (const f of s.files) {
			const path = join(target, f.path);
			mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
			const fd = openSync(path, "w", 0o600);
			try {
				let size = 0;
				for (const h of this.piecesOf(f)) {
					const bytes = this.readPiece(h);
					let done = 0;
					while (done < bytes.length) done += writeSync(fd, bytes, done, bytes.length - done);
					size += bytes.length;
				}
				if (size !== f.size) throw new Error(`${f.path} rebuilt to ${size} bytes, not ${f.size}`);
				fchmodSync(fd, f.mode & 0o7777);
				futimesSync(fd, f.mtime / 1000, f.mtime / 1000);
				fsyncSync(fd);
			} finally {
				closeSync(fd);
			}
		}
		for (const l of s.links) {
			mkdirSync(dirname(join(target, l.path)), { recursive: true, mode: 0o700 });
			symlinkSync(l.target, join(target, l.path));
		}
		// Folder permissions last: a read-only folder would refuse the files above.
		for (const d of dirs.reverse()) chmodSync(join(target, d.path), d.mode & 0o7777);
	}

	/** Deletes snapshot lists (synced), then nothing else: pieces go in `collect`. */
	deleteSnapshots(ids: string[]) {
		if (!ids.length) return;
		for (const id of ids) rmSync(join(this.snapshotsDir, `${id}.json`), { force: true });
		syncPath(this.snapshotsDir);
		const gone = new Set(ids);
		this.cache = this.snapshots().filter((s) => !gone.has(s.id));
	}

	/** Every piece file with its size. */
	pieceSizes(): Map<string, number> {
		const out = new Map<string, number>();
		let subs: string[] = [];
		try {
			subs = readdirSync(this.piecesDir);
		} catch {
			return out;
		}
		for (const sub of subs) {
			let names: string[] = [];
			try {
				names = readdirSync(join(this.piecesDir, sub));
			} catch {
				continue;
			}
			for (const name of names)
				if (HEX.test(name))
					try {
						out.set(name, statSync(join(this.piecesDir, sub, name)).size);
					} catch {}
		}
		return out;
	}

	/**
	 * Deletes what no snapshot uses: pieces outside `keep`, temporary files left by an interrupted
	 * write and staging folders. Returns the pieces deleted.
	 */
	collect(keep: Set<string>, sizes = this.pieceSizes()): number {
		let deleted = 0;
		const dirty = new Set<string>();
		for (const hash of sizes.keys())
			if (!keep.has(hash)) {
				rmSync(this.piecePath(hash), { force: true });
				dirty.add(dirname(this.piecePath(hash)));
				deleted++;
			}
		this.removeTemporary();
		for (const d of dirty) if (existsSync(d)) syncPath(d);
		return deleted;
	}

	/** Temporary files from interrupted writes, and staging folders. */
	removeTemporary() {
		for (const dir of [this.dir, this.snapshotsDir, ...this.pieceDirs()])
			try {
				for (const name of readdirSync(dir)) if (name.startsWith(".tmp-")) unlinkSync(join(dir, name));
			} catch {}
		rmSync(this.stagingDir, { recursive: true, force: true });
	}

	private pieceDirs() {
		try {
			return readdirSync(this.piecesDir).map((s) => join(this.piecesDir, s));
		} catch {
			return [];
		}
	}

	/** Bytes the store takes on disk: pieces and lists. */
	size(): number {
		let total = 0;
		for (const n of this.pieceSizes().values()) total += n;
		try {
			for (const name of readdirSync(this.snapshotsDir)) if (snapshotFile.test(name)) total += statSync(join(this.snapshotsDir, name)).size;
		} catch {}
		return total;
	}
}

/** Sorts list file names by time, then by their number. */
function compareIds(a: string, b: string) {
	const ma = snapshotFile.exec(a)!, mb = snapshotFile.exec(b)!;
	return ma[1] < mb[1] ? -1 : ma[1] > mb[1] ? 1 : Number(ma[2]) - Number(mb[2]);
}

// ── staging ───────────────────────────────────────────────────────────────────

/** A data folder cloned into staging. `stable`: the file didn't change while it was cloned. */
export type Staged = {
	root: string;
	dirs: { path: string; mode: number }[];
	files: { path: string; size: number; mode: number; mtime: number; stable: boolean }[];
	links: { path: string; target: string }[];
};

/** Whether a relative path is in an excluded folder. */
export const excluded = (path: string, exclude: readonly string[]) => exclude.some((e) => path === e || path.startsWith(`${e}/`));

/**
 * Clones a data folder into `target`, leaving out `exclude`d folders: APFS clones where the
 * volume has them (Bun's copyFile clones on APFS), copies elsewhere. Each file's size, mode and
 * mtime are taken before its clone and checked after it. Files that vanish meanwhile are left
 * out; sockets and other special files are skipped.
 */
export async function cloneData(source: string, target: string, exclude: readonly string[]): Promise<Staged> {
	const staged: Staged = { root: target, dirs: [], files: [], links: [] };
	await mkdir(target, { recursive: true, mode: 0o700 });
	const walk = async (rel: string) => {
		let entries: import("node:fs").Dirent[];
		try {
			entries = await readdir(join(source, rel), { withFileTypes: true });
		} catch (error) {
			if (rel && (error as NodeJS.ErrnoException).code === "ENOENT") return;
			throw error;
		}
		entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
		for (const e of entries) {
			const path = rel ? `${rel}/${e.name}` : e.name;
			if (excluded(path, exclude)) continue;
			const from = join(source, path);
			try {
				const before = await lstat(from);
				if (before.isDirectory()) {
					await mkdir(join(target, path), { mode: 0o700 });
					staged.dirs.push({ path, mode: before.mode & 0o7777 });
					await walk(path);
				} else if (before.isFile()) {
					await copyFile(from, join(target, path));
					const after = await lstat(from);
					staged.files.push({ path, size: before.size, mode: before.mode & 0o7777, mtime: before.mtimeMs, stable: after.size === before.size && after.mtimeMs === before.mtimeMs && after.ino === before.ino });
				} else if (before.isSymbolicLink()) staged.links.push({ path, target: await readlink(from) });
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			}
		}
	};
	await walk("");
	return staged;
}

/** Whether the data folder's files differ from a snapshot's (paths, sizes, modification times). */
export function differs(source: string, snapshot: Snapshot | undefined, exclude: readonly string[]): boolean {
	if (!snapshot) return true;
	const want = new Map(snapshot.files.map((f) => [f.path, f]));
	let seen = 0;
	let differ = false;
	const walk = (rel: string) => {
		let names: string[];
		try {
			names = readdirSync(join(source, rel));
		} catch {
			return;
		}
		for (const name of names) {
			if (differ) return;
			const path = rel ? `${rel}/${name}` : name;
			if (excluded(path, exclude)) continue;
			let st: import("node:fs").Stats;
			try {
				st = lstatSync(join(source, path));
			} catch {
				continue;
			}
			if (st.isDirectory()) walk(path);
			else if (st.isFile()) {
				const f = want.get(path);
				if (!f || f.size !== st.size || f.mtime !== st.mtimeMs) differ = true;
				else seen++;
			}
		}
	};
	walk("");
	return differ || seen !== want.size;
}

// ── retention ─────────────────────────────────────────────────────────────────

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/**
 * The snapshots retention keeps (ids): every one from the last 24 hours, the newest of each hour
 * for 7 days, the newest of each day for 30 days (hours and days in local time), the newest
 * snapshot always, and `protect`ed ones.
 */
export function retained(snapshots: readonly { id: string; at: number }[], now: number, protect: ReadonlySet<string> = new Set()): Set<string> {
	const keep = new Set<string>(protect);
	const newest = snapshots.at(-1);
	if (newest) keep.add(newest.id);
	const buckets = new Map<string, { id: string; at: number }>();
	for (const s of snapshots) {
		const age = now - s.at;
		if (age <= DAY) {
			keep.add(s.id);
			continue;
		}
		const d = new Date(s.at);
		const day = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
		const bucket = age <= 7 * DAY ? `h:${day}-${d.getHours()}` : age <= 30 * DAY ? `d:${day}` : null;
		if (!bucket) continue;
		const held = buckets.get(bucket);
		if (!held || s.at >= held.at) buckets.set(bucket, s);
	}
	for (const s of buckets.values()) keep.add(s.id);
	return keep;
}

export type PruneResult = { deletedSnapshots: number; deletedPieces: number; size: number; snapshots: number };

/**
 * Prunes a store: retention tiers, then the oldest snapshots until the store fits `cap` bytes
 * (never the newest or a protected one), then pieces no remaining snapshot uses. Lists are
 * deleted before pieces, so an interruption leaves only unused pieces for the next run.
 */
export function prune(store: PieceStore, opts: { now: number; cap: number; protect?: ReadonlySet<string> }): PruneResult {
	const all = store.snapshots();
	const protect = opts.protect ?? new Set<string>();
	const keep = retained(all, opts.now, protect);
	let kept = all.filter((s) => keep.has(s.id));
	const sizes = store.pieceSizes();
	const refs = new Map<string, number>();
	const used = new Map<string, Set<string>>();
	for (const s of kept) {
		let pieces: Set<string>;
		try {
			pieces = store.referenced(s);
		} catch {
			// A damaged list: its pieces stay while it does.
			pieces = new Set(s.files.flatMap((f) => [...(f.pieces ?? []), ...(f.list ?? [])]));
		}
		used.set(s.id, pieces);
		for (const h of pieces) refs.set(h, (refs.get(h) ?? 0) + 1);
	}
	const listSize = (s: Snapshot) => {
		try {
			return statSync(join(store.snapshotsDir, `${s.id}.json`)).size;
		} catch {
			return 0;
		}
	};
	let size = 0;
	for (const h of refs.keys()) size += sizes.get(h) ?? 0;
	for (const s of kept) size += listSize(s);
	const newest = kept.at(-1)?.id;
	for (let i = 0; size > opts.cap && i < kept.length; ) {
		const s = kept[i];
		if (s.id === newest || protect.has(s.id)) {
			i++;
			continue;
		}
		for (const h of used.get(s.id)!) {
			const n = refs.get(h)! - 1;
			if (n) refs.set(h, n);
			else (refs.delete(h), (size -= sizes.get(h) ?? 0));
		}
		size -= listSize(s);
		kept.splice(i, 1);
	}
	const gone = all.filter((s) => !kept.some((k) => k.id === s.id)).map((s) => s.id);
	store.deleteSnapshots(gone);
	const deletedPieces = store.collect(new Set(refs.keys()), sizes);
	kept = store.snapshots();
	return { deletedSnapshots: gone.length, deletedPieces, size, snapshots: kept.length };
}

