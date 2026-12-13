// Per-record history (docs/architecture.md, "History"): records plugins report and the host's own
// form-field records, kept under their journal entry's seq in history/<id>/records.sqlite (real
// plugin processes: the tasks fixture, and the ledger fixture as a plugin that reports none);
// reverting form fields and actions, refusals, bulk reverts and the `toolbelt:revert` entry;
// pruning, deletion, restores, and a damaged or locked database.
import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChangeJournal, verifyJournalFiles } from "../src/bun/journal";
import { fieldChangeOf, PluginHost, type Actor, type EventSettled } from "../src/bun/host";
import { History } from "../src/bun/history";
import { HistoryService, HISTORY_SURFACE, RevertRefusal } from "../src/bun/history-service";
import { MASK, RECORD_AGE_MS, RecordStore, recordsOf, type NewRecord } from "../src/bun/history-records";
import { MemorySecretBackend, SecretStore } from "../src/bun/secrets";
import type { PackageManager } from "../src/bun/packages";
import type { Node } from "../src/shared/protocol";
import { packaged, PLUGIN, rig } from "./fixtures/restore/rig";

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
		await Bun.sleep(15);
	}
	throw new Error("timed out");
}

const YOU: Actor = { kind: "person", via: "window" };
const AGENT: Actor = { kind: "agent", client: "claude-code", session: "s1", mode: "interactive" };
const PHONE: Actor = { kind: "person", via: "remote", device: "iPhone" };
const fixtures = join(import.meta.dir, "fixtures");

let host: PluginHost | undefined;
afterEach(async () => {
	if (host) {
		host.stop();
		for (const p of host.list()) await host.stopPlugin(p.manifest.id);
	}
	host = undefined;
});

/** A plugin host with a journal, history and history service on a scratch profile, the plugin running and its screen open. */
async function start(opts: { fixture?: string; plugin?: string; coalesceMs?: number } = {}) {
	const plugin = opts.plugin ?? "tasks";
	const profile = temp("toolbelt-records-");
	const journal = new ChangeJournal(join(profile, "journal"), { log: () => {}, coalesceMs: opts.coalesceMs ?? 10_000 });
	const logs: string[] = [];
	const history = new History(join(profile, "history"), { data: join(profile, "data"), seq: (p) => journal.commit(p), log: (l) => logs.push(l), quietMs: 60_000, maxWaitMs: 120_000 });
	journal.written = (entry, events) => history.keep(entry, events);
	const settled: EventSettled[] = [];
	host = new PluginHost({
		dirs: [opts.fixture ?? join(fixtures, "records/tasks")],
		bun: process.execPath,
		host: { name: "test", version: "0" },
		data: join(profile, "data"),
		journal,
		history,
		secrets: new SecretStore(new MemorySecretBackend(), "test", () => {}),
	});
	const h = host;
	h.subscribe({ plugins: () => {}, tree: () => {}, toast: () => {}, settled: (e) => settled.push(e) });
	h.start();
	await until(() => h.list()[0]?.state === "running");
	h.open(plugin, "screen:main");
	await until(() => h.snapshot(plugin, "screen:main")?.tree);
	// Installed as far as the service is concerned (the registry has it).
	const packages = { registry: () => ({ plugins: { [plugin]: { id: plugin, manifest: { name: plugin }, removed: false } } }) } as unknown as PackageManager;
	const service = new HistoryService({ history, journal, packages, cap: () => 1024 ** 3, setCap: () => {}, names: (p) => h.screenNames(p), host: h, revertRenderMs: 3000 });
	const send = async (name: string, payload: unknown = {}, actor?: Actor) => {
		const id = h.event(plugin, "screen:main", name, payload, actor as never);
		expect(id).not.toBeNull();
		return until(() => settled.find((e) => e.id === id));
	};
	/** Writes held field entries; returns the newest entry. */
	const newest = () => {
		journal.flush();
		return journal.read(1)[0]!;
	};
	const tree = () => h.snapshot(plugin, "screen:main")!.tree!;
	/** A drawer field's value in the person's tree. */
	const value = (row: string, field: string) => {
		const table = (tree() as Extract<Node, { type: "page" }>).children.find((c) => c.type === "table") as Extract<Node, { type: "table" }>;
		const form = table.rows.find((r) => r.id === row)?.pane?.find((n) => n.type === "form") as Extract<Node, { type: "form" }> | undefined;
		return form?.fields.find((f) => f.id === field)?.value;
	};
	const heard = () => String(((tree() as Extract<Node, { type: "page" }>).children.find((c) => c.type === "text") as { text: string } | undefined)?.text ?? "");
	return { plugin, profile, journal, history, service, settled, send, newest, tree, value, heard, logs, host: h };
}

describe("records plugins report", () => {
	test("are kept under the journal entry's seq, revertible when the action declares revert and the change stayed inside", async () => {
		const t = await start();
		await t.send("snooze", { rowId: "12" });
		const snooze = t.newest();
		await t.send("label", { rowId: "12" });
		const label = t.newest();
		await t.send("ping", { rowId: "12" });
		const ping = t.newest();
		expect(t.service.records("tasks", { seq: snooze.seq }).records).toEqual([
			{ id: 1, seq: snooze.seq, at: snooze.at, actor: YOU, surface: "screen:main", name: "snooze", source: "plugin", row: "12", kind: "change", field: "Snoozed", from: "No", to: "Yes", sensitive: false, revertible: true },
		]);
		// No revert declaration, and a change that reached outside: kept, not revertible.
		expect(t.service.records("tasks", { seq: label.seq }).records).toMatchObject([{ name: "label", field: "Label", to: "Urgent", revertible: false }]);
		expect(t.service.records("tasks", { seq: ping.seq }).records).toMatchObject([{ name: "ping", revertible: false }]);
		// Reads never carry the revert payload; the revert path's read does.
		expect(JSON.stringify(t.service.records("tasks"))).not.toContain("snoozed");
		expect(t.history.records("tasks").bySeq(snooze.seq, true)[0].revert).toEqual({ snoozed: false });
		// A row's records, newest first, paged.
		const page = t.service.records("tasks", { row: "12", limit: 2 });
		expect(page.records.map((r) => r.name)).toEqual(["ping", "label"]);
		expect(page.more).toBe(true);
		expect(t.service.records("tasks", { row: "12", before: page.records[1].id }).records.map((r) => r.name)).toEqual(["snooze"]);
	});

	test("records of events that aren't journaled are ignored, and records for a secret field are refused", async () => {
		const t = await start();
		await t.send("peek");
		expect(t.service.records("tasks").records).toEqual([]);
		await t.send("leak");
		const leak = t.newest();
		expect(t.service.records("tasks", { seq: leak.seq }).records.map((r) => r.field)).toEqual(["Title"]);
		// The secret field itself: journaled, never recorded, its value never stored.
		await t.send("field", { form: "prefs", field: "key", value: "sk-live-123" });
		const key = t.newest();
		expect(key.name).toBe("prefs.key");
		expect(t.service.records("tasks", { seq: key.seq }).records).toEqual([]);
		t.history.closeRecords();
		expect(Buffer.from(await Bun.file(join(t.profile, "history/tasks/records.sqlite")).arrayBuffer()).includes("sk-live-123")).toBe(false);
	});

	test("an older plugin that reports none still gets the host's form-field records; its actions get none", async () => {
		const t = await start({ fixture: join(fixtures, "journal/ledger"), plugin: "ledger" });
		await t.send("done", { rowId: "r1" });
		const done = t.newest();
		await t.send("field", { form: "pane", field: "note", value: "call back", rowId: "r1" });
		const note = t.newest();
		expect(t.service.records("ledger", { seq: done.seq }).records).toEqual([]);
		expect(t.service.records("ledger", { seq: note.seq }).records).toMatchObject([{ source: "field", name: "pane.note", row: "r1", field: "Note", from: "", to: "call back", revertible: true }]);
	});
});

describe("the host's form-field records", () => {
	test("name the drawer row and the field's label, with option labels, the value before from the checked tree, and coalesce", async () => {
		const t = await start();
		await t.send("field", { form: "task", field: "status", value: "done", rowId: "12" });
		const status = t.newest();
		// Three edits of the title within the coalescing window: one entry, one record, first to last.
		for (const v of ["Pay", "Pay inv", "Pay invoice"]) await t.send("field", { form: "task", field: "title", value: v, rowId: "12" });
		const title = t.newest();
		expect(title.seq).toBe(status.seq + 1);
		await t.send("field", { form: "prefs", field: "theme", value: "dark" });
		const theme = t.newest();
		const all = t.service.records("tasks").records;
		expect(all).toHaveLength(3);
		expect(t.service.records("tasks", { seq: status.seq }).records).toMatchObject([{ seq: status.seq, source: "field", name: "task.status", row: "12", field: "Status", from: "Open", to: "Done", revertible: true }]);
		expect(t.service.records("tasks", { seq: title.seq }).records).toMatchObject([{ seq: title.seq, name: "task.title", field: "Title", from: "Pay invoice #4411", to: "Pay invoice" }]);
		// A form outside a drawer: row "".
		expect(t.service.records("tasks", { seq: theme.seq }).records).toMatchObject([{ row: "", field: "Theme", from: "Light", to: "Dark" }]);
		// The raw values, for reverting.
		expect(t.history.records("tasks").bySeq(status.seq, true)[0].revert).toEqual({ form: "task", field: "status", from: "open", to: "done" });
	});

	test("sensitive values read masked; only the revert payload keeps them; edits back to the start record nothing", async () => {
		const t = await start();
		await t.send("field", { form: "task", field: "token", value: "tok-123", rowId: "13" });
		const token = t.newest();
		expect(t.service.records("tasks", { seq: token.seq }).records).toMatchObject([{ field: "Token", from: "", to: MASK, sensitive: true }]);
		expect(t.history.records("tasks").bySeq(token.seq, true)[0].revert).toEqual({ form: "task", field: "token", from: "", to: "tok-123" });
		for (const v of ["x", "open"]) await t.send("field", { form: "task", field: "status", value: v === "x" ? "done" : v, rowId: "13" });
		const back = t.newest();
		expect(back.name).toBe("task.status");
		expect(t.service.records("tasks", { seq: back.seq }).records).toEqual([]);
	});

	test("fieldChangeOf never describes a secret field or a page control", () => {
		const tree: Node = {
			type: "page",
			controls: [{ type: "segmented", id: "mode", value: "a", options: [{ value: "a", label: "A" }] }],
			children: [{ type: "form", id: "f", fields: [{ type: "text", id: "key", label: "Key", value: "", secret: "k" }, { type: "text", id: "name", label: "Name", value: "Ann" }] }],
		};
		expect(fieldChangeOf(tree, { form: "f", field: "key", value: "x" })).toBeUndefined();
		expect(fieldChangeOf(tree, { form: "mode", field: "mode", value: "a" })).toBeUndefined();
		expect(fieldChangeOf(tree, { form: "f", field: "name", value: "Bo" })).toEqual({ form: "f", field: "name", label: "Name", sensitive: false, from: { value: "Ann", text: "Ann" }, to: { value: "Bo", text: "Bo" } });
	});
});

describe("reverting a form field", () => {
	test("sets the field back as the person in the host's own instance, journals toolbelt:revert with its own record", async () => {
		const t = await start();
		await t.send("field", { form: "task", field: "status", value: "done", rowId: "12" });
		const edit = t.newest();
		const [record] = t.service.records("tasks", { seq: edit.seq }).records;
		const result = await t.service.revert("tasks", edit.seq);
		expect(result).toEqual({ ok: true, seq: edit.seq + 1, reverted: [record.id], failed: [] });
		await until(() => t.value("12", "status") === "open");
		const entry = t.journal.read(1)[0];
		expect(entry).toMatchObject({ seq: edit.seq + 1, actor: YOU, plugin: "tasks", surface: HISTORY_SURFACE, name: "toolbelt:revert", effect: "write", rows: ["12"], outcome: "ok", revert: { seq: edit.seq, records: [record.id] } });
		expect(t.service.records("tasks", { seq: entry.seq }).records).toMatchObject([{ source: "field", name: "task.status", field: "Status", from: "Done", to: "Open", revertible: true }]);
		// The revert's field event isn't journaled on its own, and the host's instance is closed again.
		expect(t.journal.read(10).filter((e) => e.name === "task.status")).toHaveLength(1);
		expect(t.host.snapshot("tasks", "screen:main")!.viewers).toBe(1);
		expect(verifyJournalFiles(join(t.profile, "journal")).breakCount).toBe(0);
		expect(new ChangeJournal(join(t.profile, "journal"), { log: () => {} }).status()).toMatchObject({ entries: 2, breakCount: 0 });
		// A revert is a change like any other: it can be reverted too.
		expect(await t.service.revert("tasks", entry.seq)).toMatchObject({ ok: true });
		await until(() => t.value("12", "status") === "done");
	});

	test("refuses when the field changed again since, or when the field or its row is gone", async () => {
		const t = await start();
		await t.send("field", { form: "task", field: "title", value: "Pay it", rowId: "12" });
		const title = t.newest();
		await t.send("retitle");
		expect(await t.service.revert("tasks", title.seq)).toMatchObject({ ok: false, reverted: [], failed: [{ error: `"Retitled elsewhere"'s Title changed again since` }] });
		expect(t.value("12", "title")).toBe("Retitled elsewhere");
		// Nothing was sent: no revert entry.
		expect(t.journal.read(1)[0].name).toBe("retitle");
		await t.send("field", { form: "task", field: "status", value: "done", rowId: "12" });
		const status = t.newest();
		await t.send("archive", { rowId: "12" });
		expect(await t.service.revert("tasks", status.seq)).toMatchObject({ ok: false, failed: [{ error: `"Retitled elsewhere"'s Status is no longer there` }] });
		await t.send("field", { form: "task", field: "status", value: "done", rowId: "13" });
		const gone = t.newest();
		await t.send("delete", { rowId: "13" });
		const refused = await t.service.revert("tasks", gone.seq);
		expect(refused).toMatchObject({ ok: false, failed: [{ error: expect.stringContaining("#13 is gone") }] });
	});
});

describe("reverting an action", () => {
	test("the plugin puts it back (onRevert) and reports what it put back", async () => {
		const t = await start();
		await t.send("snooze", { rowId: "12" });
		const snooze = t.newest();
		const result = await t.service.revert("tasks", snooze.seq);
		expect(result).toMatchObject({ ok: true, seq: snooze.seq + 1, failed: [] });
		const heard = await until(() => t.heard().includes(`"revert":`) && t.heard());
		expect(heard).toContain(`"revert":{"row":"12","kind":"change","field":"Snoozed","from":"No","to":"Yes","revert":{"snoozed":false}`);
		expect(heard).toContain(`"seq":${snooze.seq},"name":"snooze","surface":"screen:main"`);
		expect(t.service.records("tasks", { seq: snooze.seq + 1 }).records).toMatchObject([{ source: "plugin", name: "snooze", field: "Snoozed", from: "Yes", to: "No", revertible: true }]);
	});

	test("refusals: InvalidInput's message, an undeclared action, a change that reached outside, nothing to revert", async () => {
		const t = await start();
		await t.send("snooze", { rowId: "12" });
		const snooze = t.newest();
		await t.send("unsnooze", { rowId: "12" });
		expect(await t.service.revert("tasks", snooze.seq)).toMatchObject({ ok: false, reverted: [], failed: [{ error: "#12 moved again since." }] });
		// The plugin refused: nothing changed, nothing journaled.
		expect(t.journal.read(1)[0].name).toBe("unsnooze");
		await t.send("label", { rowId: "12" });
		const label = t.newest();
		expect(await t.service.revert("tasks", label.seq)).toMatchObject({ ok: false, failed: [{ error: expect.stringContaining("can't be reverted: the plugin didn't say how to put it back") }] });
		await t.send("ping", { rowId: "12" });
		const ping = t.newest();
		expect(await t.service.revert("tasks", ping.seq)).toMatchObject({ ok: false, failed: [{ error: expect.stringContaining("reached outside the plugin") }] });
		const unsnooze = t.journal.read(10).find((e) => e.name === "unsnooze")!;
		expect(await t.service.revert("tasks", unsnooze.seq)).toMatchObject({ ok: false, failed: [{ error: expect.stringContaining("can't be reverted: the plugin didn't say how to put it back") }] });
		await t.send("archive", { rowId: "13" });
		const archive = t.newest();
		await expect(t.service.revert("tasks", archive.seq)).rejects.toThrow(`Change ${archive.seq} has no records to revert.`);
		await expect(t.service.revert("tasks", 999)).rejects.toThrow("tasks has no change 999.");
	});

	test("a bulk entry reverts as a whole and reports the records it couldn't revert", async () => {
		const t = await start();
		await t.send("snooze-all", { rowIds: ["12", "13"] });
		const bulk = t.newest();
		const [r12, r13] = t.service.records("tasks", { seq: bulk.seq }).records.sort((a, b) => a.id - b.id);
		await t.send("unsnooze", { rowId: "13" });
		const result = await t.service.revert("tasks", bulk.seq);
		expect(result).toEqual({ ok: false, seq: bulk.seq + 2, reverted: [r12.id], failed: [{ record: r13.id, error: "#13 moved again since." }] });
		expect(t.journal.read(1)[0]).toMatchObject({ name: "toolbelt:revert", rows: ["12"], outcome: "error", error: "1 of 2 not reverted: #13 moved again since.", revert: { seq: bulk.seq, records: [r12.id] } });
		// One record alone.
		await t.send("snooze", { rowId: "13" });
		const again = t.newest();
		const [only] = t.service.records("tasks", { seq: again.seq }).records;
		expect(await t.service.revert("tasks", again.seq, YOU, only.id)).toMatchObject({ ok: true, reverted: [only.id] });
	});
});

describe("who may revert", () => {
	test("only the person, on the Mac or a paired device: agents are refused by the host", async () => {
		const t = await start();
		await t.send("snooze", { rowId: "13" });
		const fromPhone = t.newest();
		await expect(t.service.revert("tasks", fromPhone.seq, PHONE)).resolves.toMatchObject({ ok: true });
		expect(t.journal.read(1)[0]).toMatchObject({ name: "toolbelt:revert", actor: PHONE });
		await t.send("snooze", { rowId: "12" });
		const snooze = t.newest();
		await expect(t.service.revert("tasks", snooze.seq, AGENT)).rejects.toBeInstanceOf(RevertRefusal);
		await expect(t.service.revert("tasks", snooze.seq, AGENT)).rejects.toThrow("Only the person reverts changes");
		expect(t.journal.read(1)[0].name).toBe("snooze");
		// The debug route reverts as the person in the window, and reads records.
		const read = await t.service.route(new Request("http://x/history/records"), new URL(`http://x/history/records?plugin=tasks&seq=${snooze.seq}`));
		expect((await read!.json()).records).toHaveLength(1);
		const res = await t.service.route(new Request("http://x/history/revert", { method: "POST" }), new URL(`http://x/history/revert?plugin=tasks&seq=${snooze.seq}`));
		expect(await res!.json()).toMatchObject({ plugin: "tasks", ok: true, seq: snooze.seq + 1 });
	});
});

/** A store on a scratch folder with `n` records of `text` (one journal entry each), made `age` ms ago. */
function filled(n: number, opts: { text?: string; at?: number } = {}) {
	const dir = temp("toolbelt-records-store-");
	const logs: string[] = [];
	const store = new RecordStore(dir, (l) => logs.push(l));
	const record = (i: number): NewRecord => ({ surface: "screen:main", name: "edit", source: "plugin", row: String(i), kind: "change", field: "Notes", from: "", to: opts.text ?? "x", sensitive: false, revertible: false });
	for (let i = 1; i <= n; i++) store.insert(i, opts.at ?? Date.now(), YOU, [record(i)]);
	return { dir, store, logs };
}

describe("storage", () => {
	test("records.sqlite is mode 0600 in history/<id>/, beside the snapshots", () => {
		const { dir, store } = filled(1);
		expect(statSync(store.file).mode & 0o777).toBe(0o600);
		expect(store.file).toBe(join(dir, "records.sqlite"));
		expect(store.count()).toBe(1);
	});

	test("a records.sqlite made before rowTitle gains the column: old records read without one, new ones keep theirs", () => {
		const dir = temp("toolbelt-records-old-");
		const old = new Database(join(dir, "records.sqlite"), { create: true });
		old.exec(`CREATE TABLE records (id INTEGER PRIMARY KEY, seq INTEGER NOT NULL, at INTEGER NOT NULL, actor TEXT NOT NULL, surface TEXT NOT NULL, name TEXT NOT NULL, source TEXT NOT NULL, row TEXT NOT NULL, kind TEXT NOT NULL, field TEXT, "from" TEXT, "to" TEXT, sensitive INTEGER NOT NULL, revert TEXT, revertible INTEGER NOT NULL, reverted_by INTEGER, reverts INTEGER)`);
		old.query(`INSERT INTO records (seq, at, actor, surface, name, source, row, kind, field, "from", "to", sensitive, revertible) VALUES (1, ?, ?, 's', 'e', 'plugin', 'settings', 'change', 'Auto', 'Off', 'On', 0, 0)`).run(Date.now(), JSON.stringify(YOU));
		old.close();
		const store = new RecordStore(dir, () => {});
		store.insert(2, Date.now(), YOU, [{ surface: "s", name: "e", source: "plugin", row: "settings", rowTitle: "Upkeep settings", kind: "change", field: "Auto", from: "On", to: "Off", sensitive: false, revertible: false }]);
		const [newer, older] = store.byRow("settings").records;
		expect(newer!.rowTitle).toBe("Upkeep settings");
		expect(older!.rowTitle).toBeUndefined();
		expect(older!.field).toBe("Auto");
		expect(store.summaries([1, 2]).get(1)!.titles).toEqual({});
		expect(store.summaries([1, 2]).get(2)!.titles).toEqual({ settings: "Upkeep settings" });
		store.close();
	});

	test("pruning deletes records older than 90 days, then the oldest until they fit the cap", async () => {
		const now = Date.now();
		const { store } = filled(5, { at: now - RECORD_AGE_MS - 1 });
		for (let i = 6; i <= 8; i++) store.insert(i, now, YOU, [{ surface: "s", name: "e", source: "plugin", row: String(i), kind: "change", sensitive: false, revertible: false }]);
		expect(store.prune(now)).toBe(5);
		expect(store.newest().records.map((r) => r.row)).toEqual(["8", "7", "6"]);
		const big = filled(400, { text: "y".repeat(450) });
		const before = big.store.count();
		big.store.prune(Date.now(), 64 * 1024);
		const after = big.store.count();
		expect(after).toBeLessThan(before);
		expect(after).toBeGreaterThan(0);
		// The newest stay.
		expect(big.store.newest({ limit: 1 }).records[0].row).toBe("400");
		expect(big.store.size()).toBeLessThan(statSync(big.store.file).size + 1);
	});

	test("the history's pruning runs prune records too, with the plugin's records cap", async () => {
		const root = temp("toolbelt-records-history-");
		const history = new History(join(root, "history"), { data: join(root, "data"), log: () => {}, recordsCap: () => 32 * 1024, now: () => Date.now() });
		const many: NewRecord[] = Array.from({ length: 300 }, (_, i) => ({ surface: "s", name: "e", source: "plugin", row: String(i), kind: "change", to: "z".repeat(400), sensitive: false, revertible: false }));
		history.keepRecords({ plugin: "p", seq: 1, at: Date.now(), actor: YOU }, many);
		expect(history.records("p").count()).toBe(300);
		await history.pruneAll();
		expect(history.records("p").count()).toBeLessThan(300);
		expect(history.status().plugins.p.records?.bytes).toBeGreaterThan(0);
	});

	test("Delete history and removing a plugin with its data delete its records", async () => {
		const r = rig(temp("toolbelt-records-rig-"));
		const v1 = await packaged("1.0.0");
		temps.push(v1.source);
		await r.manager.install(await r.manager.stage(v1.bytes, v1.hash, "test/fixture"), true);
		r.history.keepRecords({ plugin: PLUGIN, seq: 1, at: Date.now(), actor: YOU }, [{ surface: "s", name: "e", source: "plugin", row: "1", kind: "change", sensitive: false, revertible: false }]);
		const file = join(r.root, "history", PLUGIN, "records.sqlite");
		expect(existsSync(file)).toBe(true);
		expect(r.service.overview().plugins[0].recordBytes).toBeGreaterThan(0);
		await r.service.delete(PLUGIN);
		expect(existsSync(file)).toBe(false);
		// Records made after Delete history start a new database.
		r.history.keepRecords({ plugin: PLUGIN, seq: 2, at: Date.now(), actor: YOU }, [{ surface: "s", name: "e", source: "plugin", row: "1", kind: "change", sensitive: false, revertible: false }]);
		expect(r.history.records(PLUGIN).count()).toBe(1);
		await r.manager.remove(PLUGIN, true);
		expect(existsSync(join(r.root, "history", PLUGIN))).toBe(false);
	});

	test("a restore doesn't rewrite records, and makes none itself", async () => {
		const r = rig(temp("toolbelt-records-restore-"));
		const v1 = await packaged("1.0.0");
		temps.push(v1.source);
		await r.manager.install(await r.manager.stage(v1.bytes, v1.hash, "test/fixture"), true);
		mkdirSync(r.data, { recursive: true });
		writeFileSync(join(r.data, "state.txt"), "first");
		const first = (await r.history.snapshotNow(PLUGIN))!.snapshot;
		r.journal.record({ id: "e1", plugin: PLUGIN, surface: "s", name: "e", actor: YOU, outcome: "ok", change: { name: "e", effect: "write", rows: ["1"], at: Date.now() } });
		r.history.keepRecords({ plugin: PLUGIN, seq: 1, at: Date.now(), actor: YOU }, [{ surface: "s", name: "e", source: "plugin", row: "1", kind: "change", from: "first", to: "second", sensitive: false, revertible: false }]);
		writeFileSync(join(r.data, "state.txt"), "second");
		await r.service.restore(PLUGIN, first.id);
		const restore = r.journal.read(1)[0];
		expect(restore.name).toBe("toolbelt:restore");
		expect(r.service.records(PLUGIN).records).toMatchObject([{ seq: 1, from: "first", to: "second" }]);
		expect(r.service.records(PLUGIN, { seq: restore.seq }).records).toEqual([]);
	});

	test("a damaged database is logged and set aside; the journal entry is written; records start afresh", async () => {
		const profile = temp("toolbelt-records-damaged-");
		const journal = new ChangeJournal(join(profile, "journal"), { log: () => {} });
		const logs: string[] = [];
		const history = new History(join(profile, "history"), { data: join(profile, "data"), log: (l) => logs.push(l) });
		journal.written = (entry, events) => history.keep(entry, events);
		mkdirSync(join(profile, "history/p"), { recursive: true });
		writeFileSync(join(profile, "history/p/records.sqlite"), "not a database ".repeat(500));
		const event = (n: number): EventSettled => ({
			id: `e${n}`,
			plugin: "p",
			surface: "screen:main",
			name: "snooze",
			actor: YOU,
			outcome: "ok",
			change: { name: "snooze", effect: "write", rows: ["12"], at: Date.now() },
			records: [{ row: "12", field: "Snoozed", from: "No", to: "Yes" }],
		});
		journal.record(event(1));
		expect(journal.status()).toMatchObject({ entries: 1, writable: true });
		expect(logs.some((l) => l.includes("can't write") && l.includes("file is not a database"))).toBe(true);
		expect(readdirSync(join(profile, "history/p")).some((n) => /^records\.damaged-\d+\.sqlite$/.test(n))).toBe(true);
		journal.record(event(2));
		expect(journal.status().entries).toBe(2);
		expect(history.records("p").bySeq(2)).toMatchObject([{ seq: 2, field: "Snoozed" }]);
		expect(history.status().plugins.p.records?.error).toBeUndefined();
	});

	test("a locked database skips the records, never the journal, and works once the lock goes", () => {
		const profile = temp("toolbelt-records-locked-");
		const journal = new ChangeJournal(join(profile, "journal"), { log: () => {} });
		const logs: string[] = [];
		const history = new History(join(profile, "history"), { data: join(profile, "data"), log: (l) => logs.push(l) });
		journal.written = (entry, events) => history.keep(entry, events);
		history.keepRecords({ plugin: "p", seq: 1, at: Date.now(), actor: YOU }, [{ surface: "s", name: "e", source: "plugin", row: "0", kind: "change", sensitive: false, revertible: false }]);
		const other = new Database(join(profile, "history/p/records.sqlite"));
		other.exec("PRAGMA busy_timeout = 0");
		other.exec("BEGIN EXCLUSIVE");
		const event = (n: number): EventSettled => ({ id: `e${n}`, plugin: "p", surface: "s", name: "go", actor: YOU, outcome: "ok", change: { name: "go", effect: "write", rows: [], at: Date.now() }, records: [{ row: String(n) }] });
		journal.record(event(1));
		expect(journal.status().entries).toBe(1);
		expect(logs.some((l) => l.includes("database is locked"))).toBe(true);
		expect(history.status().plugins.p.records?.error).toContain("locked");
		other.exec("ROLLBACK");
		other.close();
		journal.record(event(2));
		expect(history.records("p").newest().records.map((r) => r.row)).toEqual(["2", "0"]);
	});
});

describe("recordsOf", () => {
	const field = (from: string, to: string) => ({ form: "f", field: "t", label: "Title", row: "1", sensitive: false, from: { value: from, text: from }, to: { value: to, text: to } });
	const settled = (extra: Partial<EventSettled>): EventSettled => ({ id: "e", plugin: "p", surface: "s", name: "field", actor: YOU, outcome: "ok", ...extra });
	const entry = { name: "f.t", effect: "write" as const, surface: "s" };

	test("plugin records win over the host's; only handled events count; no-answer and failed field events record nothing", () => {
		expect(recordsOf(entry, [settled({ field: field("a", "b"), records: [{ row: "1", field: "Better" }] })])).toMatchObject([{ source: "plugin", field: "Better", revertible: false }]);
		expect(recordsOf(entry, [settled({ field: field("a", "b"), outcome: "no-answer" })])).toEqual([]);
		expect(recordsOf(entry, [settled({ field: field("a", "b"), outcome: "error" })])).toEqual([]);
		expect(recordsOf(entry, [settled({ field: field("a", "b") }), settled({ field: field("b", "c") })])).toMatchObject([{ source: "field", from: "a", to: "c", revert: { from: "a", to: "c" } }]);
		expect(recordsOf({ ...entry, effect: "external" }, [settled({ revertible: true, records: [{ row: "1", revert: {} }] })])).toMatchObject([{ revertible: false }]);
		expect(recordsOf(entry, [settled({ revertible: true, records: [{ row: "1", revert: {} }, { row: "2" }] })]).map((r) => r.revertible)).toEqual([true, false]);
	});
});
