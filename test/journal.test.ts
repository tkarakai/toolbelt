// The change journal (src/bun/journal.ts): what the host records for each change made through a
// plugin's screens, against a real plugin process (the ledger fixture), and the hash chain's checks.
import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PluginHost, type Actor, type EventSettled } from "../src/bun/host";
import { ChangeJournal, GENESIS, LEGACY_FILE, canonical, entryHash, journalFiles, monthFile, monthOf, verifyJournal, verifyJournalFiles, type JournalEntry } from "../src/bun/journal";
import { PackageManager } from "../src/bun/packages";

const fixture = join(import.meta.dir, "fixtures/journal/ledger");
const temps: string[] = [];
const temp = (prefix: string) => {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	temps.push(dir);
	return dir;
};
afterEach(() => {
	for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function until<T>(check: () => T | undefined | false | null, ms = 5000): Promise<T> {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		const v = check();
		if (v) return v;
		await Bun.sleep(20);
	}
	throw new Error("timed out");
}

/** A file's entries (a monthly file's header isn't one). */
const lines = (file: string): JournalEntry[] =>
	existsSync(file)
		? readFileSync(file, "utf8")
				.split("\n")
				.filter(Boolean)
				.map((l) => JSON.parse(l))
				.filter((e) => e.header === undefined)
		: [];
/** This month's file in a journal folder. */
const thisMonth = (dir: string) => join(dir, monthFile(monthOf(Date.now())));

describe("the host journals changes made through plugin screens (the ledger fixture)", () => {
	let host: PluginHost | undefined;
	afterEach(async () => {
		if (host) await host.stopPlugin("ledger");
		host = undefined;
	});

	async function start(dir?: string) {
		const profile = temp("toolbelt-journal-");
		const journalDir = dir ?? join(profile, "journal");
		const journalFile = thisMonth(journalDir);
		const journal = new ChangeJournal(journalDir, { log: () => {} });
		const settled: EventSettled[] = [];
		host = new PluginHost({ dirs: [fixture], bun: process.execPath, host: { name: "test", version: "0" }, data: join(profile, "data"), journal });
		host.subscribe({ plugins: () => {}, tree: () => {}, toast: () => {}, settled: (e) => settled.push(e) });
		host.start();
		await until(() => host!.list()[0]?.state === "running");
		host.open("ledger", "screen:main");
		await until(() => host!.snapshot("ledger", "screen:main")?.tree);
		/** Sends a person's event and waits for it to settle. */
		const send = async (name: string, payload: unknown, actor?: Parameters<PluginHost["event"]>[4], surface = "screen:main") => {
			const id = host!.event("ledger", surface, name, payload, actor);
			expect(id).not.toBeNull();
			return until(() => settled.find((e) => e.id === id));
		};
		return { profile, journal, journalFile, settled, send };
	}

	test("one entry per change from the window, the popover and a paired device", async () => {
		const { journal, journalFile, send } = await start();
		const window = await send("done", { rowId: "r1" });
		await send("done-all", { rowIds: ["r1", "r2"] }, { kind: "person", via: "popover" });
		const remote = await send("purge", { rowId: "r2" }, { kind: "person", via: "remote", device: "Phone" });
		await send("open-link", {});
		// The toast's Undo is a write action too.
		await send("undo", null, undefined, "toast");
		journal.flush();
		const entries = lines(journalFile);
		expect(entries.map(({ hash: _, at: __, event: ___, ...e }) => e)).toEqual([
			{ seq: 1, actor: { kind: "person", via: "window" }, plugin: "ledger", surface: "screen:main", name: "done", effect: "write", rows: ["r1"], outcome: "ok" },
			{ seq: 2, actor: { kind: "person", via: "popover" }, plugin: "ledger", surface: "screen:main", name: "done-all", effect: "write", rows: ["r1", "r2"], outcome: "ok" },
			{ seq: 3, actor: { kind: "person", via: "remote", device: "Phone" }, plugin: "ledger", surface: "screen:main", name: "purge", effect: "destructive", rows: ["r2"], outcome: "ok" },
			{ seq: 4, actor: { kind: "person", via: "window" }, plugin: "ledger", surface: "screen:main", name: "open-link", effect: "external", outcome: "ok" },
			{ seq: 5, actor: { kind: "person", via: "window" }, plugin: "ledger", surface: "toast", name: "undo", effect: "write", outcome: "ok" },
		]);
		expect(entries[0].event).toBe(window.id);
		expect(entries[2].event).toBe(remote.id);
		expect(entries[0].at).toBeLessThanOrEqual(Date.now());
		expect(window.change).toMatchObject({ name: "done", effect: "write", rows: ["r1"] });
		expect(verifyJournal(journalFile)).toMatchObject({ entries: 5, breakCount: 0, last: { seq: 5, hash: entries[4].hash } });
		expect(journal.read(2).map((e) => e.seq)).toEqual([5, 4]);
	});

	test("moving a row (reorder) is journaled as a write", async () => {
		const { journal, journalFile, send } = await start();
		await send("reorder", { table: "tasks", rowId: "r2", section: "", before: "r1" });
		journal.flush();
		expect(lines(journalFile).map(({ name, effect, rows, outcome }) => ({ name, effect, rows, outcome }))).toEqual([{ name: "reorder", effect: "write", rows: ["r2"], outcome: "ok" }]);
	});

	test("view events, view actions, view forms and select change nothing and aren't journaled", async () => {
		const { journal, journalFile, settled, send } = await start();
		await send("search", { query: "secret" });
		await send("select", { table: "tasks", rowId: "r1" });
		await send("new", {}); // opens the dialog
		await until(() => JSON.stringify(host!.snapshot("ledger", "screen:main")?.tree).includes('"draft"'));
		await send("field", { form: "draft", field: "name", value: "TYPED-DRAFT" });
		await send("dialog-close", { dialog: "draft" });
		journal.flush();
		expect(settled.every((e) => e.change === undefined)).toBe(true);
		expect(lines(journalFile)).toEqual([]);
		// The action that saves the draft is journaled.
		await send("new", {});
		await until(() => JSON.stringify(host!.snapshot("ledger", "screen:main")?.tree).includes('"draft"'));
		await send("create", { dialog: "draft" });
		journal.flush();
		expect(lines(journalFile).map((e) => e.name)).toEqual(["create"]);
	});

	test("field events on a write form coalesce per field, row and actor", async () => {
		const { journal, journalFile, send } = await start();
		const first = await send("field", { form: "pane", field: "note", value: "TYPED-1", rowId: "r1" });
		await send("field", { form: "pane", field: "note", value: "TYPED-2", rowId: "r1" });
		await send("field", { form: "pane", field: "note", value: "TYPED-3", rowId: "r1" });
		// Another row, then another actor: entries of their own.
		await send("field", { form: "pane", field: "note", value: "TYPED-4", rowId: "r2" });
		await send("field", { form: "pane", field: "note", value: "TYPED-5", rowId: "r2" }, { kind: "person", via: "remote", device: "Phone" });
		// A page form with no row.
		await send("field", { form: "prefs", field: "theme", value: "TYPED-6" });
		journal.flush();
		const entries = lines(journalFile);
		expect(entries.map((e) => [e.name, e.rows ?? [], e.actor.kind === "person" ? e.actor.via : "agent"])).toEqual([
			["pane.note", ["r1"], "window"],
			["pane.note", ["r2"], "window"],
			["pane.note", ["r2"], "remote"],
			["prefs.theme", [], "window"],
		]);
		// The entry keeps the first event's id and time.
		expect(entries[0]).toMatchObject({ event: first.id, at: first.change!.at, effect: "write", outcome: "ok" });
		expect(verifyJournal(journalFile).breakCount).toBe(0);
	});

	test("outcomes: ok, not handled, error and no answer", async () => {
		const { journal, journalFile, settled, send } = await start();
		for (const name of ["open-link", "skip", "fail"]) await send(name, {});
		const id = host!.event("ledger", "screen:main", "stall", {});
		await Bun.sleep(100);
		// The plugin stops before answering: no answer.
		await host!.stopPlugin("ledger");
		await until(() => settled.find((e) => e.id === id));
		journal.flush();
		expect(lines(journalFile).map((e) => [e.name, e.outcome, e.error])).toEqual([
			["open-link", "ok", undefined],
			["skip", "not-handled", undefined],
			["fail", "error", "it broke"],
			["stall", "no-answer", "the plugin stopped before answering"],
		]);
	});

	test("entries never hold text, field values, row titles or result data", async () => {
		const { journal, journalFile, send } = await start();
		const done = await send("done", { rowId: "r1" });
		expect(done.data).toEqual({ token: "PLUGIN-DATA-PRIVATE" });
		await send("field", { form: "pane", field: "note", value: "TYPED-VALUE-PRIVATE", rowId: "r1" });
		await send("field", { form: "prefs", field: "theme", value: "TYPED-THEME-PRIVATE" });
		await send("search", { query: "SEARCH-PRIVATE" });
		journal.flush();
		const text = readFileSync(journalFile, "utf8");
		expect(lines(journalFile)).toHaveLength(3);
		for (const secret of ["PLUGIN-DATA-PRIVATE", "TYPED-VALUE-PRIVATE", "TYPED-THEME-PRIVATE", "SEARCH-PRIVATE", "Secret title one", "Private title two", "value", "data", "title"])
			expect(text).not.toContain(secret);
	});

	test("a journal that can't be written never holds up an event", async () => {
		const profile = temp("toolbelt-journal-ro-");
		// Its folder is a file: nothing can be created under it.
		writeFileSync(join(profile, "journal"), "");
		const { journal, send } = await start(join(profile, "journal"));
		const done = await send("done", { rowId: "r1" });
		expect(done).toMatchObject({ outcome: "ok", data: { token: "PLUGIN-DATA-PRIVATE" } });
		expect((await send("purge", { rowId: "r2" })).outcome).toBe("ok");
		expect(journal.status()).toMatchObject({ writable: false, dropped: 2, entries: 0 });
		expect(journal.status().error).toBeString();
		// The plugin keeps working.
		expect((await send("open-link", {})).outcome).toBe("ok");
	});

	test("removing a plugin keeps its entries", async () => {
		const { profile, journal, journalFile, send } = await start();
		await send("done", { rowId: "r1" });
		await host!.stopPlugin("ledger");
		host!.remove("ledger");
		rmSync(join(profile, "data/ledger"), { recursive: true, force: true });
		host = undefined;
		journal.flush();
		expect(lines(journalFile).map((e) => [e.plugin, e.name])).toEqual([["ledger", "done"]]);
		expect(verifyJournal(journalFile).breakCount).toBe(0);
	});
});

test("the package manager removing a plugin and its data leaves the journal alone", async () => {
	const root = temp("toolbelt-journal-remove-");
	const source = temp("toolbelt-journal-package-");
	const manifest = {
		formatVersion: 1, id: "fixture", name: "Fixture", version: "1.0.0", repo: "test/fixture", entry: "index.js", protocol: 3, agent: { access: "read" }, icon: "box",
		screens: [{ id: "main", title: "Main" }], requires: { host: ">=0.1.0", bun: ">=1.3.0", platforms: ["portable"] }, capabilities: { required: ["ui.core"], optional: [] }, data: { schema: 1 },
	};
	writeFileSync(join(source, "toolbelt.json"), JSON.stringify(manifest));
	writeFileSync(join(source, "index.js"), "");
	const tar = Bun.spawn(["tar", "--format", "ustar", "-czf", join(source, "package.tgz"), "-C", source, "toolbelt.json", "index.js"]);
	expect(await tar.exited).toBe(0);
	const bytes = new Uint8Array(await Bun.file(join(source, "package.tgz")).arrayBuffer());
	const hash = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
	const manager = new PackageManager(root, { prepare: async () => {}, stop: async () => {}, probe: async () => {}, activate: async () => {}, remove: () => {} }, "0.1.0");
	await manager.install(await manager.stage(bytes, hash, "test/fixture"), true);
	const journal = new ChangeJournal(join(root, "journal"), { log: () => {} });
	const file = thisMonth(join(root, "journal"));
	journal.record(settledEvent({ plugin: "fixture" }));
	journal.flush();
	const before = readFileSync(file, "utf8");
	await manager.remove("fixture", true);
	expect(existsSync(join(root, "data/fixture"))).toBe(false);
	expect(readFileSync(file, "utf8")).toBe(before);
	expect(verifyJournal(file)).toMatchObject({ entries: 1, breakCount: 0 });
});

const WINDOW: Actor = { kind: "person", via: "window" };
let nextId = 0;
/** A settled event as the host reports it. */
function settledEvent(o: { plugin?: string; name?: string; field?: string; rows?: string[]; actor?: Actor; outcome?: EventSettled["outcome"]; error?: string; at?: number; approval?: "none" | "grant" | "once" } = {}): EventSettled {
	const field = o.field !== undefined;
	return {
		id: `e${++nextId}`,
		plugin: o.plugin ?? "p",
		surface: "screen:main",
		name: field ? "field" : (o.name ?? "done"),
		actor: o.actor ?? WINDOW,
		outcome: o.outcome ?? "ok",
		...(o.error ? { error: o.error } : {}),
		change: { name: field ? o.field! : (o.name ?? "done"), effect: "write", rows: o.rows ?? [], at: o.at ?? Date.now(), ...(o.approval ? { approval: o.approval } : {}) },
	};
}

describe("coalescing field entries", () => {
	const journalWith = () => {
		const dir = join(temp("toolbelt-journal-unit-"), "journal");
		return { file: thisMonth(dir), journal: new ChangeJournal(dir, { log: () => {} }) };
	};

	test("the first event's id and time, the latest error; a different outcome starts a new entry", () => {
		const { file, journal } = journalWith();
		const t = Date.now();
		const a = settledEvent({ field: "f.x", rows: ["r"], at: t, outcome: "error", error: "first" });
		journal.record(a);
		journal.record(settledEvent({ field: "f.x", rows: ["r"], at: t + 3000, outcome: "error", error: "latest" }));
		journal.record(settledEvent({ field: "f.x", rows: ["r"], at: t + 4000 }));
		journal.flush();
		expect(lines(file).map((e) => [e.event, e.at, e.outcome, e.error])).toEqual([
			[a.id, t, "error", "latest"],
			[`e${nextId}`, t + 4000, "ok", undefined],
		]);
	});

	test("10 s from the entry's first event, another entry in between, or another field ends it", () => {
		const { file, journal } = journalWith();
		const t = Date.now();
		journal.record(settledEvent({ field: "f.x", at: t }));
		journal.record(settledEvent({ field: "f.x", at: t + 10_000 })); // joins: within 10 s
		journal.record(settledEvent({ field: "f.x", at: t + 10_001 })); // too late
		journal.record(settledEvent({ name: "done" }));
		journal.record(settledEvent({ field: "f.x", at: t + 10_002 })); // an entry came between
		journal.record(settledEvent({ field: "f.y", at: t + 10_003 }));
		journal.record(settledEvent({ field: "f.y", at: t + 10_004, actor: { kind: "person", via: "popover" } }));
		journal.flush();
		expect(lines(file).map((e) => e.name)).toEqual(["f.x", "f.x", "done", "f.x", "f.y", "f.y"]);
	});

	test("a held entry is written once its window closes", async () => {
		const dir = join(temp("toolbelt-journal-unit-"), "journal");
		const file = thisMonth(dir);
		const journal = new ChangeJournal(dir, { log: () => {}, coalesceMs: 50, syncMs: 10 });
		journal.record(settledEvent({ field: "f.x" }));
		expect(lines(file)).toEqual([]);
		await until(() => lines(file).length === 1, 2000);
	});

	test("an agent's entry carries its session, mode and approval", () => {
		const { file, journal } = journalWith();
		journal.record(settledEvent({ actor: { kind: "agent", client: "claude", session: "s1", mode: "interactive" }, approval: "once" }));
		journal.flush();
		expect(lines(file)[0]).toMatchObject({ actor: { kind: "agent", client: "claude", session: "s1", mode: "interactive" }, approval: "once" });
	});
});

describe("the hash chain", () => {
	/** A journal of `n` entries, written by ChangeJournal. */
	/** A journal of `n` entries in this month's file, written by ChangeJournal. */
	function written(n: number) {
		const dir = join(temp("toolbelt-journal-chain-"), "journal");
		const journal = new ChangeJournal(dir, { log: () => {} });
		for (let i = 0; i < n; i++) journal.record(settledEvent({ name: `a${i}`, rows: [`r${i}`] }));
		journal.close();
		return thisMonth(dir);
	}
	/** Rewrites a monthly file's entry lines (its header, line 1, stays). */
	const rewrite = (file: string, change: (lines: string[]) => string[]) => {
		const [header, ...rest] = readFileSync(file, "utf8").split("\n").filter(Boolean);
		writeFileSync(file, [header, ...change(rest)].join("\n") + "\n");
	};
	const dirOf = (file: string) => join(file, "..");

	test("canonical form and hashes are deterministic", () => {
		expect(canonical({ b: 1, a: ["x", { d: "y", c: undefined, b: true }] })).toBe('{"a":["x",{"b":true,"d":"y"}],"b":1}');
		const file = written(2);
		const [one, two] = lines(file);
		const { hash, ...rest } = one;
		expect(hash).toBe(new Bun.CryptoHasher("sha256").update(GENESIS + canonical(rest)).digest("hex"));
		expect(two.hash).toBe(entryHash(one.hash, two));
		expect(verifyJournal(file)).toMatchObject({ entries: 2, last: { seq: 2, hash: two.hash }, breaks: [], breakCount: 0, endsTorn: false, header: { seq: 0, hash: GENESIS } });
	});

	test("an edited entry is reported, and the chain goes on after it", () => {
		const file = written(4);
		rewrite(file, (l) => l.map((line, i) => (i === 1 ? line.replace('"r1"', '"r9"') : line)));
		const logs: string[] = [];
		const journal = new ChangeJournal(dirOf(file), { log: (l) => logs.push(l) });
		expect(journal.status()).toMatchObject({ entries: 4, seq: 4, breakCount: 1, breaks: [{ file: monthFile(monthOf(Date.now())), line: 3, kind: "changed" }] });
		expect(logs[0]).toContain("line 3: changed");
		// The file isn't touched, and new entries keep chaining.
		journal.record(settledEvent());
		journal.flush();
		expect(verifyJournal(file)).toMatchObject({ entries: 5, breakCount: 1, last: { seq: 5 } });
	});

	test("an edit that recomputes the entry's hash shows at the next entry", () => {
		const file = written(3);
		rewrite(file, (l) =>
			l.map((line, i) => {
				if (i !== 1) return line;
				const e = JSON.parse(line);
				e.name = "other";
				return JSON.stringify({ ...e, hash: entryHash(JSON.parse(l[0]).hash, e) });
			}),
		);
		expect(verifyJournal(file).breaks).toEqual([{ line: 4, kind: "changed", detail: "entry 3 doesn't match the chain: it or the entry before it was changed" }]);
	});

	test("removed and moved lines are reported", () => {
		const removed = written(5);
		rewrite(removed, (l) => l.filter((_, i) => i !== 1 && i !== 2));
		expect(verifyJournal(removed).breaks).toEqual([{ line: 3, kind: "missing", detail: "entries 2–3 missing before entry 4" }]);
		const moved = written(4);
		rewrite(moved, (l) => [l[0], l[2], l[1], l[3]]);
		expect(verifyJournal(moved).breaks.map((b) => [b.line, b.kind])).toEqual([
			[3, "missing"],
			[4, "out-of-order"],
		]);
		const inserted = written(2);
		rewrite(inserted, (l) => [l[0], "not json", l[1]]);
		expect(verifyJournal(inserted).breaks.map((b) => [b.line, b.kind])).toEqual([[3, "torn"]]);
		const garbage = written(2);
		rewrite(garbage, (l) => [l[0], "not json", l[1].replace('"a1"', '"zz"')]);
		expect(verifyJournal(garbage).breaks.map((b) => [b.line, b.kind])).toEqual([
			[3, "unreadable"],
			[4, "changed"],
		]);
	});

	test("a torn last line is reported, kept, and the chain continues past it", () => {
		const file = written(3);
		const torn = lines(file)[2];
		// ToolBelt stopped halfway through writing a fourth entry.
		appendFileSync(file, JSON.stringify({ ...torn, seq: 4 }).slice(0, 40));
		const journal = new ChangeJournal(dirOf(file), { log: () => {} });
		expect(journal.status()).toMatchObject({ entries: 3, seq: 3, breaks: [{ line: 5, kind: "torn", detail: "the last line is incomplete (ToolBelt may have stopped while writing it)" }] });
		journal.record(settledEvent({ name: "after" }));
		journal.flush();
		const text = readFileSync(file, "utf8").split("\n");
		expect(text[4]).toBe(JSON.stringify({ ...torn, seq: 4 }).slice(0, 40)); // never repaired
		expect(JSON.parse(text[5])).toMatchObject({ seq: 4, name: "after" });
		// The next start sees a write that didn't finish, followed by an unbroken chain.
		expect(verifyJournal(file)).toMatchObject({ entries: 4, breakCount: 1, breaks: [{ line: 5, kind: "torn", detail: "a write that didn't finish; the chain continues past it" }], endsTorn: false });
		expect(new ChangeJournal(dirOf(file), { log: () => {} }).read(10).map((e) => e.seq)).toEqual([4, 3, 2, 1]);
	});

	test("a missing journal is an empty one", () => {
		const dir = join(temp("toolbelt-journal-none-"), "journal");
		expect(new ChangeJournal(dir).status()).toMatchObject({ entries: 0, seq: 0, breakCount: 0, writable: true, dropped: 0, files: [] });
		expect(new ChangeJournal(dir).read()).toEqual([]);
	});
});

describe("monthly files", () => {
	const DAY = 86_400_000;
	/** A journal whose clock the test moves. */
	function clocked(dir: string, at: { now: number }) {
		return new ChangeJournal(dir, { log: () => {}, now: () => at.now });
	}
	const raw = (file: string) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

	test("each month gets its own file, whose header continues the chain from the month before", () => {
		const dir = join(temp("toolbelt-journal-months-"), "journal");
		const at = { now: Date.UTC(2026, 9, 30, 12) }; // 30 October
		const journal = clocked(dir, at);
		journal.record(settledEvent({ name: "oct-1" }));
		journal.record(settledEvent({ name: "oct-2" }));
		at.now = Date.UTC(2026, 10, 2, 12); // November
		journal.record(settledEvent({ name: "nov-1" }));
		journal.close();
		expect(journalFiles(dir)).toEqual(["changes-2026-10.jsonl", "changes-2026-11.jsonl"]);
		const [octHeader, , oct2] = raw(join(dir, "changes-2026-10.jsonl"));
		expect(octHeader).toEqual({ header: 1, previous: { seq: 0, hash: GENESIS } });
		const [novHeader, nov1] = raw(join(dir, "changes-2026-11.jsonl"));
		expect(novHeader).toEqual({ header: 1, previous: { file: "changes-2026-10.jsonl", seq: 2, hash: oct2.hash } });
		expect(nov1).toMatchObject({ seq: 3, name: "nov-1" });
		expect(nov1.hash).toBe(entryHash(oct2.hash, nov1));
		expect(verifyJournalFiles(dir)).toMatchObject({ entries: 3, breakCount: 0, last: { seq: 3, hash: nov1.hash } });
		// A restart goes on from the newest file, reading entries across files.
		const again = clocked(dir, at);
		expect(again.status()).toMatchObject({ entries: 3, seq: 3, breakCount: 0, files: ["changes-2026-10.jsonl", "changes-2026-11.jsonl"] });
		expect(again.read(10).map((e) => e.name)).toEqual(["nov-1", "oct-2", "oct-1"]);
	});

	test("the old changes.jsonl becomes the first file unchanged, and the next file continues its chain", () => {
		const dir = join(temp("toolbelt-journal-legacy-"), "journal");
		// The journal before monthly files: entries in changes.jsonl, from the genesis hash.
		mkdirSync(dir, { recursive: true });
		let previous = GENESIS;
		const old: JournalEntry[] = [];
		for (let seq = 1; seq <= 3; seq++) {
			const { change: _, id, ...e } = settledEvent({ name: `old-${seq}` });
			const unhashed = { seq, at: Date.now(), event: id, actor: e.actor, plugin: e.plugin, surface: e.surface, name: `old-${seq}`, effect: "write" as const, outcome: "ok" as const };
			const entry = { ...unhashed, hash: entryHash(previous, unhashed) };
			previous = entry.hash;
			old.push(entry);
		}
		const legacy = join(dir, LEGACY_FILE);
		writeFileSync(legacy, old.map((e) => JSON.stringify(e)).join("\n") + "\n");
		const before = readFileSync(legacy, "utf8");
		const journal = new ChangeJournal(dir, { log: () => {} });
		expect(journal.status()).toMatchObject({ entries: 3, seq: 3, breakCount: 0, files: [LEGACY_FILE] });
		expect(journal.commit("p")).toBe(3);
		journal.record(settledEvent({ name: "new" }));
		journal.close();
		expect(readFileSync(legacy, "utf8")).toBe(before);
		const [header, entry] = raw(thisMonth(dir));
		expect(header).toEqual({ header: 1, previous: { file: LEGACY_FILE, seq: 3, hash: old[2].hash } });
		expect(entry).toMatchObject({ seq: 4, name: "new", hash: entryHash(old[2].hash, entry) });
		expect(verifyJournalFiles(dir)).toMatchObject({ files: [LEGACY_FILE, monthFile(monthOf(Date.now()))], entries: 4, breakCount: 0 });
	});

	test("a header that doesn't continue the file before it, or a missing header, is reported", () => {
		const dir = join(temp("toolbelt-journal-headers-"), "journal");
		const at = { now: Date.UTC(2026, 8, 15) };
		const journal = clocked(dir, at);
		journal.record(settledEvent({ name: "sep" }));
		at.now = Date.UTC(2026, 9, 15);
		journal.record(settledEvent({ name: "oct" }));
		at.now = Date.UTC(2026, 10, 15);
		journal.record(settledEvent({ name: "nov" }));
		journal.close();
		const oct = join(dir, "changes-2026-10.jsonl");
		const nov = join(dir, "changes-2026-11.jsonl");
		const octLines = readFileSync(oct, "utf8").split("\n").filter(Boolean);
		// October's header edited to claim it follows entry 5.
		const header = JSON.parse(octLines[0]);
		writeFileSync(oct, [JSON.stringify({ ...header, previous: { ...header.previous, seq: 5 } }), ...octLines.slice(1)].join("\n") + "\n");
		expect(verifyJournalFiles(dir).breaks).toEqual([
			{ file: "changes-2026-10.jsonl", line: 1, kind: "missing", detail: "entries 2–5 missing before this file" },
			{ file: "changes-2026-10.jsonl", line: 2, kind: "out-of-order", detail: "entry 2 follows entry 5" },
			{ file: "changes-2026-11.jsonl", line: 1, kind: "changed", detail: "the header doesn't continue the file before it (entry 2, not 5)" },
		]);
		// November's header removed.
		writeFileSync(oct, octLines.join("\n") + "\n");
		writeFileSync(nov, readFileSync(nov, "utf8").split("\n").filter(Boolean).slice(1).join("\n") + "\n");
		expect(verifyJournalFiles(dir).breaks).toEqual([{ file: "changes-2026-11.jsonl", line: 1, kind: "missing", detail: "the file's header is missing" }]);
	});

	test("files older than 12 months are deleted at start and on prune, and the rest stays verifiable", () => {
		const dir = join(temp("toolbelt-journal-retention-"), "journal");
		const at = { now: Date.UTC(2025, 8, 10) }; // September 2025
		const journal = clocked(dir, at);
		for (const [y, m] of [[2025, 8], [2025, 9], [2025, 10], [2026, 9]]) {
			at.now = Date.UTC(y, m, 10);
			journal.record(settledEvent({ name: `${y}-${m + 1}` }));
		}
		journal.close();
		expect(journalFiles(dir)).toEqual(["changes-2025-09.jsonl", "changes-2025-10.jsonl", "changes-2025-11.jsonl", "changes-2026-10.jsonl"]);
		// 20 October 2026: September 2025 ended more than 12 months ago, October 2025 didn't (until 1 November).
		at.now = Date.UTC(2026, 9, 20);
		const restarted = clocked(dir, at);
		expect(journalFiles(dir)).toEqual(["changes-2025-10.jsonl", "changes-2025-11.jsonl", "changes-2026-10.jsonl"]);
		expect(restarted.status()).toMatchObject({ breakCount: 0, entries: 3, seq: 4 });
		at.now = Date.UTC(2026, 10, 1) + DAY;
		expect(restarted.prune()).toEqual(["changes-2025-10.jsonl"]);
		expect(verifyJournalFiles(dir)).toMatchObject({ breakCount: 0, entries: 2, last: { seq: 4 } });
		// The file being written is never deleted, however old.
		at.now = Date.UTC(2028, 0, 1);
		restarted.prune();
		expect(journalFiles(dir)).toEqual(["changes-2026-10.jsonl"]);
	});

	test("a clock that goes back never writes to an earlier month than the newest file", () => {
		const dir = join(temp("toolbelt-journal-clock-"), "journal");
		const at = { now: Date.UTC(2026, 11, 1, 0, 30) };
		const journal = clocked(dir, at);
		journal.record(settledEvent({ name: "dec" }));
		at.now = Date.UTC(2026, 10, 30, 23, 0);
		journal.record(settledEvent({ name: "back in nov" }));
		journal.close();
		expect(journalFiles(dir)).toEqual(["changes-2026-12.jsonl"]);
		expect(verifyJournalFiles(dir)).toMatchObject({ breakCount: 0, entries: 2 });
	});

	test("commit writes the plugin's held field entry and gives its newest seq", () => {
		const dir = join(temp("toolbelt-journal-commit-"), "journal");
		const journal = new ChangeJournal(dir, { log: () => {} });
		journal.record(settledEvent({ plugin: "a", name: "x" }));
		journal.record(settledEvent({ plugin: "b", field: "f.x" }));
		expect(journal.commit("a")).toBe(1);
		expect(journal.status().entries).toBe(1); // b's field entry is still held
		expect(journal.commit("b")).toBe(2);
		expect(journal.commit("nobody")).toBe(0);
	});
});
