// Plugin data snapshots (src/bun/history-store.ts, src/bun/history.ts): cutting, the piece store,
// rebuilding, retention and the cap, crash leftovers, and when the host takes snapshots, against a
// real plugin process (the notes fixture) for events, holds and starts.
import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PluginHost, type EventSettled } from "../src/bun/host";
import { History, historyRoute } from "../src/bun/history";
import { ChangeJournal } from "../src/bun/journal";
import { cloneData, cutBuffer, DAY, differs, HOUR, INLINE_PIECES, PIECE, PieceStore, prune, retained, SQLITE_PIECE, sqlitePageSize, type Snapshot } from "../src/bun/history-store";
import { PackageManager } from "../src/bun/packages";

const temps: string[] = [];
const temp = (prefix: string) => {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	temps.push(dir);
	return dir;
};
afterEach(() => {
	for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function until<T>(check: () => T | undefined | false | null, ms = 8000): Promise<T> {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		const v = check();
		if (v) return v;
		await Bun.sleep(20);
	}
	throw new Error("timed out");
}

/** A store and a history over a scratch data folder, with a fake host. */
function scratch(opts: { cap?: number; now?: () => number } = {}) {
	const root = temp("toolbelt-history-");
	const data = join(root, "data");
	mkdirSync(join(data, "p"), { recursive: true });
	const logs: string[] = [];
	const history = new History(join(root, "history"), { data, log: (l) => logs.push(l), ...(opts.cap ? { cap: () => opts.cap! } : {}), ...(opts.now ? { now: opts.now } : {}) });
	const info = { version: "1.0.0", schema: 1 as number | null, history: undefined as { exclude?: string[]; snapshots?: false } | undefined };
	history.attach({ hold: (_p, work) => work(), info: () => info });
	return { root, data, dir: join(data, "p"), history, store: history.store("p"), info, logs };
}

const hashes = (pieces: Uint8Array[]) => pieces.map((p) => new Bun.CryptoHasher("sha256").update(p).digest("hex"));

describe("cutting", () => {
	test("an insertion in the middle changes only the pieces around it", () => {
		const base = randomBytes(8 * 1024 * 1024);
		const mid = base.length / 2;
		const changed = Buffer.concat([base.subarray(0, mid), Buffer.from("an inserted note, somewhere in the middle"), base.subarray(mid)]);
		const a = hashes(cutBuffer(base));
		const b = hashes(cutBuffer(changed));
		const known = new Set(a);
		const fresh = b.filter((h) => !known.has(h));
		expect(a.length).toBeGreaterThan(60);
		expect(fresh.length).toBeLessThanOrEqual(2);
		expect(Buffer.concat(cutBuffer(changed))).toEqual(changed);
	});

	test("pieces are 16 KB to 256 KB, about 64 KB on average; a file under 16 KB is one piece", () => {
		const pieces = cutBuffer(randomBytes(16 * 1024 * 1024));
		const sizes = pieces.map((p) => p.length);
		for (const s of sizes.slice(0, -1)) {
			expect(s).toBeGreaterThanOrEqual(PIECE.min);
			expect(s).toBeLessThanOrEqual(PIECE.max);
		}
		const avg = sizes.reduce((a, b) => a + b) / sizes.length;
		expect(avg).toBeGreaterThan(48 * 1024);
		expect(avg).toBeLessThan(96 * 1024);
		expect(cutBuffer(randomBytes(PIECE.min - 1))).toHaveLength(1);
		// Without a cut point (all zeros), pieces are the largest size.
		expect(cutBuffer(new Uint8Array(PIECE.max * 2 + 5)).map((p) => p.length)).toEqual([PIECE.max, PIECE.max, 5]);
	});

	test("a SQLite header's page size, and what isn't one", () => {
		const header = (raw: number) => Buffer.concat([Buffer.from("SQLite format 3\0", "latin1"), Buffer.from([raw >> 8, raw & 255])]);
		expect(sqlitePageSize(header(4096))).toBe(4096);
		expect(sqlitePageSize(header(1))).toBe(65536);
		expect(sqlitePageSize(header(3000))).toBeNull();
		expect(sqlitePageSize(header(256))).toBeNull();
		expect(sqlitePageSize(Buffer.from("SQLite format 2\0\x10\x00", "latin1"))).toBeNull();
	});
});

describe("the piece store", () => {
	test("SQLite files are cut into 64 KB pieces on page boundaries; one changed row costs one or two pieces", async () => {
		const { dir, history, store } = scratch();
		const path = join(dir, "db.sqlite");
		const db = new Database(path);
		db.run("PRAGMA page_size = 4096");
		db.run("PRAGMA journal_mode = DELETE");
		db.run("CREATE TABLE t (id INTEGER PRIMARY KEY, title TEXT)");
		const insert = db.prepare("INSERT INTO t (title) VALUES (?)");
		db.transaction(() => {
			for (let i = 0; i < 40_000; i++) insert.run(`Task ${i} ${"x".repeat(60)}`);
		})();
		db.close();
		const first = (await history.snapshotNow("p"))!;
		const entry = first.snapshot.files.find((f) => f.path === "db.sqlite")!;
		expect(entry.method).toBe("sqlite-pages-1");
		const pieces = store.piecesOf(entry);
		expect(pieces.length).toBe(Math.ceil(statSync(path).size / SQLITE_PIECE));
		for (const h of pieces.slice(0, -1)) expect(store.readPiece(h).length).toBe(SQLITE_PIECE);
		const again = new Database(path);
		again.run("UPDATE t SET title = 'Pay invoice' WHERE id = 20000");
		again.close();
		const second = (await history.snapshotNow("p"))!;
		// The changed page, and the header page (its change counter).
		expect(second.stats.written).toBeLessThanOrEqual(3);
		expect(second.stats.written).toBeGreaterThanOrEqual(1);
	});

	test("snapshots share pieces: a changed file costs its changed pieces, an unchanged one isn't read", async () => {
		const { dir, history } = scratch();
		const big = randomBytes(4 * 1024 * 1024);
		writeFileSync(join(dir, "big.bin"), big);
		writeFileSync(join(dir, "copy.bin"), big); // the same bytes in another file: stored once
		writeFileSync(join(dir, "small.json"), '{"a":1}');
		const first = (await history.snapshotNow("p"))!;
		expect(first.stats.written).toBe((first.stats.pieces - 1) / 2 + 1);
		big[2_000_000] ^= 0xff;
		writeFileSync(join(dir, "big.bin"), big);
		const second = (await history.snapshotNow("p"))!;
		expect(second.stats).toMatchObject({ files: 3, read: 1, reused: 2 });
		expect(second.stats.written).toBeLessThanOrEqual(2);
		const third = (await history.snapshotNow("p"))!;
		expect(third.stats).toMatchObject({ read: 0, reused: 3, written: 0 });
	});

	test("rebuilding a snapshot gives back every byte, folder, permission, modification time and link", async () => {
		const { dir, root, history, store } = scratch();
		mkdirSync(join(dir, "nested/deeper"), { recursive: true });
		mkdirSync(join(dir, "empty"));
		writeFileSync(join(dir, "empty.txt"), "");
		writeFileSync(join(dir, "small.txt"), "hello");
		writeFileSync(join(dir, "nested/deeper/unicode-é.json"), JSON.stringify({ title: "Größe ✓" }));
		// More pieces than fit inline: its list of pieces is stored as pieces.
		writeFileSync(join(dir, "nested/large.bin"), randomBytes(12 * 1024 * 1024));
		writeFileSync(join(dir, "script.sh"), "#!/bin/sh\necho hi\n");
		chmodSync(join(dir, "script.sh"), 0o750);
		chmodSync(join(dir, "empty"), 0o700);
		utimesSync(join(dir, "small.txt"), 1_700_000_000, 1_700_000_000.25);
		symlinkSync("small.txt", join(dir, "link"));
		const { snapshot } = (await history.snapshotNow("p"))!;
		const large = snapshot.files.find((f) => f.path === "nested/large.bin")!;
		expect(large.list).toBeDefined();
		expect(store.piecesOf(large).length).toBeGreaterThan(INLINE_PIECES);
		const out = join(root, "rebuilt");
		store.rebuild(snapshot.id, out);
		const files = (base: string, rel = ""): string[] =>
			readdirSync(join(base, rel)).flatMap((n) => {
				const path = rel ? `${rel}/${n}` : n;
				const st = lstatSync(join(base, path));
				return st.isDirectory() ? [`${path}/`, ...files(base, path)] : [path];
			});
		expect(files(out).sort()).toEqual(files(dir).sort());
		for (const f of files(dir).filter((p) => !p.endsWith("/"))) {
			const a = lstatSync(join(dir, f)), b = lstatSync(join(out, f));
			if (a.isSymbolicLink()) {
				expect(readlinkSync(join(out, f))).toBe(readlinkSync(join(dir, f)));
				continue;
			}
			expect(readFileSync(join(out, f))).toEqual(readFileSync(join(dir, f)));
			expect(b.mode & 0o7777).toBe(a.mode & 0o7777);
			expect(Math.abs(b.mtimeMs - a.mtimeMs)).toBeLessThan(1);
		}
		expect(statSync(join(out, "empty")).mode & 0o777).toBe(0o700);
	});

	test("a damaged piece is refused when rebuilding", async () => {
		const { dir, root, history, store } = scratch();
		writeFileSync(join(dir, "a.txt"), "the original");
		const { snapshot } = (await history.snapshotNow("p"))!;
		const piece = store.piecePath(snapshot.files[0].pieces![0]);
		writeFileSync(piece, Buffer.concat([Buffer.from([0]), Buffer.from("tampered")]));
		expect(() => store.rebuild(snapshot.id, join(root, "out"))).toThrow(/damaged/);
	});

	test("the store is private: history/<id>/ and pieces are the owner's only", async () => {
		const { dir, history, store } = scratch();
		writeFileSync(join(dir, "a.txt"), "x".repeat(100));
		const { snapshot } = (await history.snapshotNow("p"))!;
		expect(statSync(store.dir).mode & 0o777).toBe(0o700);
		expect(statSync(store.piecePath(snapshot.files[0].pieces![0])).mode & 0o777).toBe(0o600);
	});

	test("excluded folders are never snapshotted", async () => {
		const { dir, history, info } = scratch();
		info.history = { exclude: ["cache", "media/thumbs"] };
		mkdirSync(join(dir, "cache"), { recursive: true });
		mkdirSync(join(dir, "media/thumbs"), { recursive: true });
		writeFileSync(join(dir, "cache/x.bin"), "rebuilt");
		writeFileSync(join(dir, "media/thumbs/t.png"), "thumb");
		writeFileSync(join(dir, "media/photo.png"), "photo");
		writeFileSync(join(dir, "cache-not.txt"), "kept");
		const { snapshot } = (await history.snapshotNow("p"))!;
		expect(snapshot.exclude).toEqual(["cache", "media/thumbs"]);
		expect(snapshot.files.map((f) => f.path).sort()).toEqual(["cache-not.txt", "media/photo.png"]);
		expect(snapshot.dirs.map((d) => d.path)).toEqual(["media"]);
		// Changes inside them don't count as changes at start either.
		writeFileSync(join(dir, "cache/x.bin"), "rebuilt again");
		expect(differs(dir, snapshot, snapshot.exclude)).toBe(false);
		writeFileSync(join(dir, "media/photo.png"), "photo 2");
		expect(differs(dir, snapshot, snapshot.exclude)).toBe(true);
	});

	test("a snapshot's list records what it was taken for", async () => {
		const { dir, history, store } = scratch();
		writeFileSync(join(dir, "a.txt"), "a");
		const { snapshot } = (await history.snapshotNow("p", "start"))!;
		const saved = JSON.parse(readFileSync(join(store.snapshotsDir, `${snapshot.id}.json`), "utf8")) as Snapshot;
		expect(saved).toMatchObject({ format: 1, reason: "start", seq: 0, version: "1.0.0", schema: 1, exclude: [], bytes: 1 });
		expect(saved.files[0]).toMatchObject({ path: "a.txt", size: 1, method: "pieces-1", mode: statSync(join(dir, "a.txt")).mode & 0o7777 });
		expect(saved.files[0].mtime).toBe(statSync(join(dir, "a.txt")).mtimeMs);
		expect(snapshot.id).toMatch(/^\d{8}T\d{9}Z-1$/);
	});
});

describe("retention and the cap", () => {
	const at = (now: number, ms: number) => now - ms;

	test("every snapshot from the last 24 hours, the newest per hour for 7 days and per day for 30 days", () => {
		// Noon local time, so hour and day boundaries are predictable.
		const d = new Date();
		d.setHours(12, 0, 0, 0);
		const now = d.getTime();
		const snaps = [
			{ id: "old", at: at(now, 40 * DAY) },
			{ id: "d20-a", at: at(now, 20 * DAY + 3 * HOUR) },
			{ id: "d20-b", at: at(now, 20 * DAY + 1 * HOUR) },
			{ id: "h-a", at: at(now, 3 * DAY + 110 * 60_000) }, // 10:10 three days ago
			{ id: "h-b", at: at(now, 3 * DAY + 30 * 60_000) }, // 11:30, another hour
			{ id: "h-c", at: at(now, 3 * DAY + 10 * 60_000) }, // 11:50, the same hour as h-b
			{ id: "recent-a", at: at(now, 5 * HOUR) },
			{ id: "recent-b", at: at(now, 5 * HOUR - 1000) },
			{ id: "newest", at: at(now, 1000) },
		].sort((a, b) => a.at - b.at);
		expect([...retained(snaps, now)].sort()).toEqual(["d20-b", "h-a", "h-c", "newest", "recent-a", "recent-b"].sort());
		// The newest is kept however old it is; protected ones too.
		expect([...retained([{ id: "only", at: at(now, 90 * DAY) }], now)]).toEqual(["only"]);
		expect(retained(snaps, now, new Set(["old"])).has("old")).toBe(true);
	});

	test("pruning deletes old snapshots and the pieces only they used", async () => {
		let now = Date.now() - 40 * DAY;
		const { dir, history, store } = scratch({ now: () => now });
		writeFileSync(join(dir, "a.bin"), randomBytes(200_000));
		await history.snapshotNow("p");
		const oldPieces = store.pieceSizes().size;
		now += 39 * DAY;
		writeFileSync(join(dir, "a.bin"), randomBytes(200_000));
		await history.snapshotNow("p"); // pruning after it deletes the 40-day-old one
		expect(history.list("p")).toHaveLength(1);
		expect(store.pieceSizes().size).toBeLessThan(oldPieces + 3);
		for (const h of store.referenced(history.list("p")[0])) expect(existsSync(store.piecePath(h))).toBe(true);
	});

	test("over the cap, the oldest snapshots go first, never the newest", async () => {
		const { dir, history, store } = scratch({ cap: 1_000_000 });
		for (let i = 0; i < 5; i++) {
			writeFileSync(join(dir, "a.bin"), randomBytes(300_000)); // incompressible, nothing shared
			await history.snapshotNow("p");
		}
		const left = history.list("p");
		expect(left.length).toBeLessThan(5);
		expect(left.length).toBeGreaterThanOrEqual(2);
		expect(store.size()).toBeLessThanOrEqual(1_000_000);
		// The newest is kept even when it alone is over the cap.
		writeFileSync(join(dir, "a.bin"), randomBytes(1_500_000));
		const newest = (await history.snapshotNow("p"))!.snapshot;
		expect(history.list("p").map((s) => s.id)).toEqual([newest.id]);
	});

	test("lists go before pieces: an interrupted prune leaves only unused pieces, which the next run deletes", async () => {
		const { dir, history, store } = scratch();
		writeFileSync(join(dir, "a.bin"), randomBytes(100_000));
		const first = (await history.snapshotNow("p"))!.snapshot;
		writeFileSync(join(dir, "a.bin"), randomBytes(100_000));
		await history.snapshotNow("p");
		// Interrupted after the list went, before its pieces did.
		store.deleteSnapshots([first.id]);
		const orphans = [...store.referenced(first)];
		expect(orphans.every((h) => existsSync(store.piecePath(h)))).toBe(true);
		const r = prune(new PieceStore(store.dir), { now: Date.now(), cap: 1024 ** 3 });
		expect(r.deletedPieces).toBe(orphans.length);
		expect(orphans.some((h) => existsSync(store.piecePath(h)))).toBe(false);
	});
});

describe("crash and interruption recovery", () => {
	test("startup removes temporary files, staging and pieces no list uses", async () => {
		const { dir, history, store } = scratch();
		writeFileSync(join(dir, "a.txt"), "kept");
		const { snapshot } = (await history.snapshotNow("p"))!;
		// What a crash mid-snapshot leaves: a temporary piece, a piece written before the list, a
		// temporary list and a staging clone.
		mkdirSync(join(store.piecesDir, "ff"), { recursive: true });
		writeFileSync(join(store.piecesDir, "ff", ".tmp-1234"), "partial");
		const orphan = "ab" + "0".repeat(62);
		mkdirSync(join(store.piecesDir, "ab"), { recursive: true });
		writeFileSync(store.piecePath(orphan), "never listed");
		writeFileSync(join(store.snapshotsDir, ".tmp-5678"), '{"format":1,');
		mkdirSync(join(store.stagingDir, "x"), { recursive: true });
		writeFileSync(join(store.stagingDir, "x", "a.txt"), "clone");
		// A fresh start: a new History over the same folder.
		const restarted = new History(history.root, { data: join(dir, ".."), log: () => {} });
		await restarted.pruneAll();
		expect(existsSync(join(store.piecesDir, "ff", ".tmp-1234"))).toBe(false);
		expect(existsSync(store.piecePath(orphan))).toBe(false);
		expect(existsSync(join(store.snapshotsDir, ".tmp-5678"))).toBe(false);
		expect(existsSync(store.stagingDir)).toBe(false);
		expect(restarted.list("p").map((s) => s.id)).toEqual([snapshot.id]);
		expect(readFileSync(store.piecePath(snapshot.files[0].pieces![0])).length).toBeGreaterThan(0);
	});

	test("a snapshot that fails while storing pieces writes no list, and the next one works", async () => {
		const { dir, history, store, logs } = scratch();
		writeFileSync(join(dir, "a.bin"), randomBytes(500_000));
		const original = store.putPiece.bind(store);
		let calls = 0;
		store.putPiece = (bytes, dirty) => {
			if (++calls === 3) throw new Error("disk full");
			return original(bytes, dirty);
		};
		await expect(history.snapshotNow("p")).rejects.toThrow("disk full");
		expect(history.list("p")).toEqual([]);
		expect(history.status().plugins.p).toMatchObject({ error: "disk full", failures: 1, snapshots: 0 });
		expect(logs.filter((l) => l.includes("disk full"))).toHaveLength(1);
		store.putPiece = original;
		await history.snapshotNow("p");
		expect(history.list("p")).toHaveLength(1);
		expect(history.status().plugins.p.error).toBeUndefined();
		// The pieces the failed one stored are reused or collected; none is left unreferenced.
		const used = store.referenced(history.list("p")[0]);
		expect([...store.pieceSizes().keys()].every((h) => used.has(h))).toBe(true);
	});

	test("an unreadable list is reported and ignored", async () => {
		const { dir, history, store } = scratch();
		writeFileSync(join(dir, "a.txt"), "a");
		await history.snapshotNow("p");
		writeFileSync(join(store.snapshotsDir, "20200101T000000000Z-1.json"), "{ not json");
		const fresh = new PieceStore(store.dir);
		expect(fresh.snapshots()).toHaveLength(1);
		expect(fresh.problems).toEqual([{ file: "20200101T000000000Z-1.json", error: expect.any(String) }]);
	});

	test("a clone taken while a file is being replaced has the old or the new file, never a torn one", async () => {
		const { dir, root } = scratch();
		const a = "A".repeat(2_000_000), b = "B".repeat(2_000_000);
		writeFileSync(join(dir, "doc.json"), a);
		let stop = false;
		const writer = (async () => {
			for (let i = 0; !stop; i++) {
				writeFileSync(join(dir, "doc.json.tmp"), i % 2 ? a : b);
				// write-then-rename, as OnTrack saves
				require("node:fs").renameSync(join(dir, "doc.json.tmp"), join(dir, "doc.json"));
				await Bun.sleep(0);
			}
		})();
		for (let i = 0; i < 20; i++) {
			const staged = await cloneData(dir, join(root, `clone-${i}`), []);
			const text = readFileSync(join(staged.root, "doc.json"), "utf8");
			expect(text === a || text === b).toBe(true);
		}
		stop = true;
		await writer;
	});
});

describe("when the host snapshots (the notes fixture)", () => {
	const fixture = join(import.meta.dir, "fixtures/history");
	let host: PluginHost | undefined;
	afterEach(async () => {
		if (host) {
			host.stop();
			await host.stopPlugin("notes");
		}
		host = undefined;
	});

	async function start(opts: { env?: Record<string, string>; quietMs?: number; maxWaitMs?: number; profile?: string; historyRoot?: string } = {}) {
		const profile = opts.profile ?? temp("toolbelt-history-host-");
		const journal = new ChangeJournal(join(profile, "journal"), { log: () => {} });
		const logs: string[] = [];
		const history = new History(opts.historyRoot ?? join(profile, "history"), { data: join(profile, "data"), seq: (p) => journal.commit(p), log: (l) => logs.push(l), quietMs: opts.quietMs ?? 150, maxWaitMs: opts.maxWaitMs ?? 2000 });
		const settled: EventSettled[] = [];
		host = new PluginHost({ dirs: [fixture], bun: process.execPath, env: opts.env, host: { name: "test", version: "0" }, data: join(profile, "data"), journal, history });
		host.subscribe({ plugins: () => {}, tree: () => {}, toast: () => {}, settled: (e) => settled.push(e) });
		host.start();
		await until(() => host!.list()[0]?.state === "running");
		host.open("notes", "screen:main");
		await until(() => host!.snapshot("notes", "screen:main")?.tree);
		const send = async (name: string) => {
			const id = host!.event("notes", "screen:main", name, {});
			expect(id).not.toBeNull();
			return until(() => settled.find((e) => e.id === id));
		};
		const notes = (): { notes: string[]; received: string[] } => {
			const file = join(profile, "data/notes/notes.json");
			return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { notes: [], received: [] };
		};
		return { profile, journal, history, settled, send, notes, logs };
	}

	test("a start snapshot, then one per burst of changes once the plugin is quiet, with the journal's seq", async () => {
		const { history, send, journal } = await start();
		// The fixture wrote its cache at start: a start snapshot, without the excluded cache.
		const first = await until(() => history.list("notes")[0]);
		expect(first).toMatchObject({ reason: "start", seq: 0, exclude: ["cache"] });
		expect(first.files.map((f) => f.path)).toEqual([]);
		await send("add");
		await send("add");
		await send("add");
		await history.idle();
		const change = await until(() => history.list("notes").find((s) => s.reason === "change"));
		await Bun.sleep(300);
		await history.idle();
		// Three changes, one snapshot, covering all of them.
		expect(history.list("notes").filter((s) => s.reason === "change")).toHaveLength(1);
		expect(change.seq).toBe(3);
		expect(journal.commit("notes")).toBe(3);
		const store = history.store("notes");
		const json = JSON.parse(Buffer.concat(store.piecesOf(change.files.find((f) => f.path === "notes.json")!).map((h) => store.readPiece(h))).toString());
		expect(json.notes).toEqual(["note 1", "note 2", "note 3"]);
	});

	test("not-handled events take no snapshot; failed ones do", async () => {
		const { history, send } = await start();
		await until(() => history.list("notes")[0]);
		await send("skip");
		await Bun.sleep(400);
		await history.idle();
		expect(history.list("notes").filter((s) => s.reason === "change")).toHaveLength(0);
		await send("fail");
		await until(() => history.list("notes").find((s) => s.reason === "change"));
	});

	test("a steady stream of changes is snapshotted at most 60 s (here 600 ms) after the first", async () => {
		const { history, send } = await start({ quietMs: 400, maxWaitMs: 600 });
		await until(() => history.list("notes")[0]);
		const began = Date.now();
		while (!history.list("notes").some((s) => s.reason === "change")) {
			expect(Date.now() - began).toBeLessThan(3000);
			await send("add");
			await Bun.sleep(100);
		}
		expect(Date.now() - began).toBeLessThan(1500);
	});

	test("a restart without changes takes no start snapshot; changes made while it was stopped do", async () => {
		const { profile, history } = await start();
		await until(() => history.list("notes")[0]);
		await history.idle();
		host!.stop();
		await host!.stopPlugin("notes");
		host = undefined;
		// The fixture rewrites only its excluded cache at start: nothing to snapshot.
		const again = await start({ profile });
		await Bun.sleep(300);
		await again.history.idle();
		expect(again.history.list("notes")).toHaveLength(1);
		host!.stop();
		await host!.stopPlugin("notes");
		host = undefined;
		writeFileSync(join(profile, "data/notes/edited-elsewhere.txt"), "changed while ToolBelt was quit");
		const third = await start({ profile });
		const fresh = await until(() => third.history.list("notes")[1]);
		expect(fresh.reason).toBe("start");
		expect(fresh.files.map((f) => f.path)).toContain("edited-elsewhere.txt");
	});

	test("snapshots: false takes no snapshots", async () => {
		const { history, send } = await start({ env: { TOOLBELT_TEST_HISTORY: "off" } });
		await send("add");
		await Bun.sleep(400);
		await history.idle();
		expect(history.list("notes")).toEqual([]);
		expect(await history.snapshotNow("notes")).toBeNull();
	});

	test("events wait while the data folder is cloned, then arrive in order", async () => {
		const { history, send, settled, notes } = await start();
		await until(() => history.list("notes")[0]);
		await history.idle();
		// A slow clone: hold the plugin's events for 300 ms from inside the source's hold.
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const holding = host!.holdEvents("notes", () => gate);
		const ids = ["add", "skip", "add"].map((name) => host!.event("notes", "screen:main", name, {})!);
		await Bun.sleep(300);
		expect(settled.filter((e) => ids.includes(e.id))).toEqual([]);
		expect(notes().received).toEqual([]);
		release();
		await holding;
		await until(() => ids.every((id) => settled.some((e) => e.id === id)));
		expect(notes().received).toEqual(["add", "skip", "add"]);
		// A snapshot while events flow: every event is answered.
		const snapping = history.snapshotNow("notes");
		const outcomes = await Promise.all([send("add"), send("add"), send("skip")]);
		await snapping;
		expect(outcomes.map((o) => o.outcome)).toEqual(["ok", "ok", "not-handled"]);
	});

	test("a history that can't be written never holds up or fails an event", async () => {
		const profile = temp("toolbelt-history-ro-");
		writeFileSync(join(profile, "history"), "a file where the folder should be");
		const { send, history, logs } = await start({ profile });
		for (let i = 0; i < 3; i++) expect((await send("add")).outcome).toBe("ok");
		await Bun.sleep(400);
		await history.idle();
		expect(history.status().plugins.notes).toMatchObject({ snapshots: 0 });
		expect(history.status().plugins.notes.failures).toBeGreaterThanOrEqual(1);
		expect(history.status().plugins.notes.error).toBeString();
		// Logged once, however often it fails.
		expect(logs.filter((l) => l.includes("can't snapshot notes"))).toHaveLength(1);
	});

	test("the debug routes list, take and measure snapshots", async () => {
		const { history, send } = await start();
		await until(() => history.list("notes")[0]);
		await send("add");
		const post = await historyRoute(history, new Request("http://x/history/snapshot?plugin=notes", { method: "POST" }), new URL("http://x/history/snapshot?plugin=notes"));
		const taken = await post!.json();
		expect(taken).toMatchObject({ plugin: "notes", taken: true, snapshot: { reason: "change", files: 1 } });
		expect(taken.cloneMs).toBeNumber();
		const list = await (await historyRoute(history, new Request("http://x"), new URL("http://x/history/snapshots?plugin=notes")))!.json();
		expect(list.snapshots.length).toBeGreaterThanOrEqual(2);
		const size = await (await historyRoute(history, new Request("http://x"), new URL("http://x/history/size?plugin=notes")))!.json();
		expect(size.bytes).toBeGreaterThan(0);
		expect((await historyRoute(history, new Request("http://x"), new URL("http://x/history/size")))!.status).toBe(400);
		expect(await historyRoute(history, new Request("http://x"), new URL("http://x/other"))).toBeUndefined();
	});
});

describe("upgrades and deleting data", () => {
	async function packaged(version: string) {
		const source = temp("toolbelt-history-package-");
		const manifest = {
			formatVersion: 1, id: "fixture", name: "Fixture", version, repo: "test/fixture", entry: "index.js", protocol: 3, agent: { access: "read" }, icon: "box",
			screens: [{ id: "main", title: "Main" }], requires: { host: ">=0.1.0", bun: ">=1.3.0", platforms: ["portable"] }, capabilities: { required: ["ui.core"], optional: [] }, data: { schema: 1 },
		};
		writeFileSync(join(source, "toolbelt.json"), JSON.stringify(manifest));
		writeFileSync(join(source, "index.js"), "");
		const tar = Bun.spawn(["tar", "--format", "ustar", "-czf", join(source, "package.tgz"), "-C", source, "toolbelt.json", "index.js"]);
		expect(await tar.exited).toBe(0);
		const bytes = new Uint8Array(await Bun.file(join(source, "package.tgz")).arrayBuffer());
		return { bytes, hash: new Bun.CryptoHasher("sha256").update(bytes).digest("hex") };
	}

	test("an upgrade snapshots the data as the old version left it, before the upgrade changes it", async () => {
		const root = temp("toolbelt-history-upgrade-");
		const history = new History(join(root, "history"), { data: join(root, "data"), log: () => {} });
		history.attach({ hold: (_p, w) => w(), info: () => ({ version: "1.0.0", schema: 1, history: { exclude: ["cache"] } }) });
		const order: string[] = [];
		const manager = new PackageManager(
			root,
			{
				prepare: async () => {},
				stop: async () => void order.push("stop"),
				probe: async (_c, staged) => void order.push(`probe:${existsSync(join(staged, "state.txt")) ? readFileSync(join(staged, "state.txt"), "utf8") : ""}`),
				activate: async () => {},
				remove: () => {},
				snapshot: async (p) => {
					order.push("snapshot");
					await history.beforeUpgrade(p.id, { version: p.version, schema: p.dataSchema ?? p.manifest.data.schema });
				},
				deleteHistory: (id) => history.delete(id),
			},
			"0.1.0",
		);
		const v1 = await packaged("1.0.0");
		await manager.install(await manager.stage(v1.bytes, v1.hash, "test/fixture"), true);
		mkdirSync(join(root, "data/fixture/cache"), { recursive: true });
		writeFileSync(join(root, "data/fixture/state.txt"), "made by 1.0.0");
		writeFileSync(join(root, "data/fixture/cache/c"), "cache");
		const v2 = await packaged("1.1.0");
		await manager.install(await manager.stage(v2.bytes, v2.hash, "test/fixture"), true);
		await history.idle();
		expect(order.indexOf("snapshot")).toBeGreaterThan(order.lastIndexOf("stop") - 1);
		expect(order.indexOf("snapshot")).toBeLessThan(order.indexOf("probe:made by 1.0.0"));
		const [snap] = history.list("fixture");
		expect(snap).toMatchObject({ reason: "upgrade", version: "1.0.0", schema: 1, exclude: ["cache"] });
		expect(snap.files.map((f) => f.path)).toEqual(["state.txt"]);
		// Removing the plugin with its data deletes its history too.
		await manager.remove("fixture", true);
		expect(existsSync(join(root, "history/fixture"))).toBe(false);
	});
});
