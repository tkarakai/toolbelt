// Restoring a plugin's data from a snapshot (docs/architecture.md, "History"): round trips with
// excluded folders kept, a busy plugin's refusal, failures that keep the current data, migrations
// from an older schema, newer schemas never offered, crash recovery at each boundary, the
// snapshot before the latest restore kept across restarts, the journal entry, and the preview.
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChangeJournal, verifyJournalFiles } from "../src/bun/journal";
import type { Actor, EventSettled } from "../src/bun/host";
import { History } from "../src/bun/history";
import { HISTORY_SURFACE } from "../src/bun/history-service";
import type { HistoryEntriesPage } from "../src/shared/history";
import type { ScreenNames } from "../src/shared/actions";
import { packaged, PLUGIN, PREFIXING_MIGRATION, rig, type Rig } from "./fixtures/restore/rig";

const temps: string[] = [];
const temp = (prefix: string) => {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	temps.push(dir);
	return dir;
};
afterEach(() => {
	for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);

/** A rig with version 1.0.0 installed, and data: `state.txt`, `notes/a.txt` and an excluded `cache/c`. */
async function installed(opts: Parameters<typeof rig>[1] = {}, schema = 1, migrate?: string) {
	const r = rig(temp("toolbelt-restore-"), opts);
	const v1 = await packaged("1.0.0", schema, migrate);
	temps.push(v1.source);
	await r.manager.install(await r.manager.stage(v1.bytes, v1.hash, "test/fixture"), true);
	r.info.schema = schema;
	mkdirSync(join(r.data, "notes"), { recursive: true });
	mkdirSync(join(r.data, "cache"), { recursive: true });
	writeFileSync(join(r.data, "state.txt"), "first");
	writeFileSync(join(r.data, "notes/a.txt"), "note a");
	writeFileSync(join(r.data, "cache/c"), "cache 1");
	r.calls.length = 0;
	return r;
}

async function snapshot(r: Rig) {
	const taken = await r.history.snapshotNow(PLUGIN);
	if (!taken) throw new Error("no snapshot");
	return taken.snapshot;
}

/** Changes after the first snapshot: `state.txt` rewritten, a note added, the cache rewritten. */
function change(r: Rig) {
	writeFileSync(join(r.data, "state.txt"), "second");
	writeFileSync(join(r.data, "notes/b.txt"), "note b");
	writeFileSync(join(r.data, "cache/c"), "cache 2");
}

const settledEvent = (n: number, actor: Actor, opts: { plugin?: string; effect?: "write" | "external" | "destructive"; outcome?: EventSettled["outcome"]; name?: string } = {}): EventSettled => ({
	id: `e${n}`,
	plugin: opts.plugin ?? PLUGIN,
	surface: "screen:main",
	name: opts.name ?? "act",
	actor,
	outcome: opts.outcome ?? "ok",
	change: { name: opts.name ?? "act", effect: opts.effect ?? "write", rows: [], at: Date.now() },
});
const YOU: Actor = { kind: "person", via: "window" };

describe("restoring a snapshot", () => {
	test("puts the snapshot's files back, keeps excluded folders as they are, and can itself be undone", async () => {
		const r = await installed();
		const first = await snapshot(r);
		change(r);
		const result = await r.manager.restoreData(PLUGIN, r.history.restoreSource(PLUGIN, first.id));
		expect(result.migrated).toBe(false);
		expect(read(join(r.data, "state.txt"))).toBe("first");
		expect(read(join(r.data, "notes/a.txt"))).toBe("note a");
		expect(existsSync(join(r.data, "notes/b.txt"))).toBe(false);
		// The excluded cache isn't in snapshots: the current one stays.
		expect(read(join(r.data, "cache/c"))).toBe("cache 2");
		// Prepare (reason restore), stop, a probe on the restored data, then the active start.
		expect(r.calls).toEqual(["prepare:restore", "stop", "probe:first", "activate"]);
		// A restore snapshot of the data as it was, recorded as the one before the latest restore.
		const before = r.history.list(PLUGIN).find((s) => s.reason === "restore")!;
		expect(before).toBeDefined();
		expect(r.history.store(PLUGIN).restoreMark()).toEqual({ format: 1, latest: { at: expect.any(Number), restored: first.id, before: before.id } });
		// No transaction or recovery backup is left behind.
		expect(readdirSync(join(r.root, "plugins/transactions"))).toEqual([]);
		expect(existsSync(join(r.root, "backups", PLUGIN)) ? readdirSync(join(r.root, "backups", PLUGIN)) : []).toEqual([]);
		// Undo: restoring the restore snapshot brings the changes back.
		await r.manager.restoreData(PLUGIN, r.history.restoreSource(PLUGIN, before.id));
		expect(read(join(r.data, "state.txt"))).toBe("second");
		expect(read(join(r.data, "notes/b.txt"))).toBe("note b");
	});

	test("a busy plugin's refusal leaves it running, its data untouched, and says why", async () => {
		const r = await installed();
		const first = await snapshot(r);
		change(r);
		r.fail.prepare = "Syncing 3 tasks; try again in a minute";
		await expect(r.service.restore(PLUGIN, first.id)).rejects.toThrow("Syncing 3 tasks; try again in a minute");
		expect(r.calls).toEqual(["prepare:restore"]);
		expect(read(join(r.data, "state.txt"))).toBe("second");
		expect(r.history.list(PLUGIN).map((s) => s.reason)).toEqual(["change"]);
		expect(readdirSync(join(r.root, "plugins/transactions"))).toEqual([]);
		// The History screen's request reports it as a failed restore with the plugin's reason.
		expect(await r.service.handle({ kind: "restore", plugin: PLUGIN, snapshot: first.id })).toEqual({ ok: false, error: "Syncing 3 tasks; try again in a minute" });
		expect(r.journal.read(10).filter((e) => e.name === "toolbelt:restore")).toEqual([]);
	});

	test("a failure keeps the current data and starts the plugin again", async () => {
		const r = await installed();
		const first = await snapshot(r);
		change(r);
		r.fail.probe = "can't read the data";
		await expect(r.manager.restoreData(PLUGIN, r.history.restoreSource(PLUGIN, first.id))).rejects.toThrow("can't read the data");
		expect(r.calls).toEqual(["prepare:restore", "stop", "probe:first", "stop", "activate"]);
		expect(read(join(r.data, "state.txt"))).toBe("second");
		expect(read(join(r.data, "notes/b.txt"))).toBe("note b");
		expect(r.journal.read(10).filter((e) => e.name === "toolbelt:restore")).toEqual([]);
		// After the swap too: a failed active start puts the current data back.
		r.fail.probe = undefined;
		r.fail.activate = "crashed at start";
		r.calls.length = 0;
		await expect(r.manager.restoreData(PLUGIN, r.history.restoreSource(PLUGIN, first.id))).rejects.toThrow("crashed at start");
		expect(read(join(r.data, "state.txt"))).toBe("second");
		expect(readdirSync(join(r.root, "plugins/transactions"))).toEqual([]);
	});

	test("journals the restore as the person's write, naming the snapshot, in the hash chain", async () => {
		const r = await installed();
		r.journal.record(settledEvent(1, YOU));
		const first = await snapshot(r);
		change(r);
		const { tx } = await r.service.restore(PLUGIN, first.id);
		const [entry] = r.journal.read(1);
		expect(entry).toMatchObject({ seq: 2, event: tx, actor: { kind: "person", via: "window" }, plugin: PLUGIN, surface: HISTORY_SURFACE, name: "toolbelt:restore", effect: "write", outcome: "ok", snapshot: first.id });
		expect(Object.keys(entry!).sort()).toEqual(["actor", "at", "effect", "event", "hash", "name", "outcome", "plugin", "seq", "snapshot", "surface"]);
		expect(verifyJournalFiles(join(r.root, "journal")).breakCount).toBe(0);
		// A restart's check reads it like any entry.
		expect(new ChangeJournal(join(r.root, "journal"), { log: () => {} }).status()).toMatchObject({ entries: 2, breakCount: 0 });
	});

	test("a restore that fails leaves the latest restore's undo point protected", async () => {
		const r = await installed({ cap: 1 });
		const first = await snapshot(r);
		change(r);
		await r.service.restore(PLUGIN, first.id);
		const latest = r.history.store(PLUGIN).restoreMark()!.latest!;
		writeFileSync(join(r.data, "state.txt"), "third");
		const third = await snapshot(r);
		writeFileSync(join(r.data, "state.txt"), "fourth");
		r.fail.probe = "can't read the data";
		await expect(r.service.restore(PLUGIN, third.id)).rejects.toThrow("can't read the data");
		// The failed restore's pending mark is gone; the one that stood still protects its snapshot.
		expect(r.history.store(PLUGIN).restoreMark()).toEqual({ format: 1, latest });
		await r.history.prune(PLUGIN);
		expect(r.history.list(PLUGIN).map((s) => s.id)).toContain(latest.before!);
		expect(r.service.overview().plugins[0]!.restore).toEqual(latest);
	});

	test("a restore queued behind Delete history is refused and doesn't bring the history back", async () => {
		const r = await installed();
		const first = await snapshot(r);
		const source = r.history.restoreSource(PLUGIN, first.id);
		const deleting = r.history.delete(PLUGIN);
		await expect(r.manager.restoreData(PLUGIN, source)).rejects.toThrow("no longer kept");
		await deleting;
		expect(existsSync(join(r.root, "history", PLUGIN))).toBe(false);
		expect(r.calls).toEqual([]);
	});

	test("a disabled plugin is restored, with its pre-restore snapshot, and stays stopped", async () => {
		const r = await installed();
		const first = await snapshot(r);
		change(r);
		await r.manager.enabled(PLUGIN, false);
		r.host.known = false;
		r.calls.length = 0;
		await r.service.restore(PLUGIN, first.id);
		expect(read(join(r.data, "state.txt"))).toBe("first");
		expect(r.calls).toEqual(["prepare:restore", "stop", "probe:first"]);
		const before = r.history.list(PLUGIN).find((s) => s.reason === "restore");
		expect(before).toMatchObject({ version: "1.0.0", schema: 1, exclude: ["cache"] });
		expect(r.history.store(PLUGIN).restoreMark()?.latest?.before).toBe(before!.id);
	});

	test("refuses while command-line helpers hold the plugin's package", async () => {
		const r = await installed();
		const first = await snapshot(r);
		const installedRecord = r.manager.registry().plugins[PLUGIN]!;
		mkdirSync(join(r.root, "plugins/leases", PLUGIN), { recursive: true });
		writeFileSync(join(r.root, "plugins/leases", PLUGIN, "lease.json"), JSON.stringify({ pid: process.pid, packageRoot: installedRecord.packageRoot }));
		await expect(r.manager.restoreData(PLUGIN, r.history.restoreSource(PLUGIN, first.id))).rejects.toThrow("command-line helpers");
		expect(r.calls).toEqual([]);
	});
});

describe("schemas", () => {
	test("a snapshot from an older schema is migrated by the plugin's migration", async () => {
		const r = await installed();
		const old = await snapshot(r);
		const v2 = await packaged("2.0.0", 2, PREFIXING_MIGRATION);
		temps.push(v2.source);
		await r.manager.install(await r.manager.stage(v2.bytes, v2.hash, "test/fixture"), true);
		r.info.schema = 2;
		expect(read(join(r.data, "state.txt"))).toBe("migrated:first");
		writeFileSync(join(r.data, "state.txt"), "schema two");
		expect(r.service.points(PLUGIN).find((p) => p.id === old.id)).toMatchObject({ schema: 1, migrate: true });
		const result = await r.service.restore(PLUGIN, old.id);
		expect(result.migrated).toBe(true);
		expect(read(join(r.data, "state.txt"))).toBe("migrated:first");
		expect(r.manager.registry().plugins[PLUGIN]!.dataSchema).toBe(2);
	});

	test("a snapshot from a newer schema is never offered, and refused if asked for", async () => {
		const r = await installed();
		r.info.schema = 5; // as if a later version had written it
		const newer = await snapshot(r);
		r.info.schema = 1;
		const current = await snapshot(r);
		expect(r.service.points(PLUGIN).map((p) => p.id)).toEqual([current.id]);
		expect(() => r.service.preview(PLUGIN, newer.id)).toThrow("can't be restored");
		await expect(r.service.restore(PLUGIN, newer.id)).rejects.toThrow("can't be restored");
		await expect(r.manager.restoreData(PLUGIN, r.history.restoreSource(PLUGIN, newer.id))).rejects.toThrow("newer");
		expect(r.calls).toEqual([]);
	});

	test("an older schema the plugin can't read or migrate isn't offered", async () => {
		const r = await installed({}, 2);
		r.info.schema = 1;
		const old = await snapshot(r);
		expect(r.service.points(PLUGIN)).toEqual([]);
		await expect(r.manager.restoreData(PLUGIN, r.history.restoreSource(PLUGIN, old.id))).rejects.toThrow("no migration");
	});

	test("unreadable snapshot lists are never restore points", async () => {
		const r = await installed();
		const good = await snapshot(r);
		writeFileSync(join(r.root, "history", PLUGIN, "snapshots", "20260101T000000000Z-1.json"), "{ not a list");
		r.history.store(PLUGIN).deleteSnapshots([]); // nothing deleted; the next read sees the new file
		const fresh = new History(join(r.root, "history"), { data: join(r.root, "data") });
		expect(fresh.list(PLUGIN).map((s) => s.id)).toEqual([good.id]);
		expect(fresh.store(PLUGIN).problems).toHaveLength(1);
	});
});

describe("pruning around restores", () => {
	test("a restore's own snapshot never prunes the snapshot it restores", async () => {
		// A cap so small every prune deletes all but the newest snapshot and protected ones.
		const r = await installed({ cap: 1 });
		const first = await snapshot(r);
		change(r);
		// The pre-restore snapshot makes `first` old, and prunes, before `first` is rebuilt.
		await r.service.restore(PLUGIN, first.id);
		expect(read(join(r.data, "state.txt"))).toBe("first");
	});

	test("the snapshot before the latest restore is kept across restarts, until the next restore", async () => {
		const r = await installed({ cap: 1 });
		const first = await snapshot(r);
		change(r);
		await r.service.restore(PLUGIN, first.id);
		const before = r.history.store(PLUGIN).restoreMark()!.latest!.before!;
		// `first` stays until the next prune (the restored plugin's start snapshot, in the app).
		expect(r.history.list(PLUGIN).map((s) => s.reason)).toEqual(["change", "restore"]);
		// A restart, then more snapshots and prunes over the cap, and in 40 days: still kept.
		const later = Date.now() + 40 * 24 * 3_600_000;
		const restarted = new History(join(r.root, "history"), { data: join(r.root, "data"), cap: () => 1, now: () => later, log: () => {} });
		restarted.attach({ hold: (_p, w) => w(), info: () => r.info });
		writeFileSync(join(r.data, "state.txt"), "after the restore");
		await restarted.snapshotNow(PLUGIN);
		writeFileSync(join(r.data, "state.txt"), "and again");
		const newest = (await restarted.snapshotNow(PLUGIN))!.snapshot;
		await restarted.pruneAll();
		expect(restarted.list(PLUGIN).map((s) => s.id)).toEqual([before, newest.id]);
		// Without the mark it would go: the next restore replaces it.
		expect(restarted.status().plugins[PLUGIN]!.restore).toMatchObject({ restored: first.id, before });
	});
});

describe("crash recovery", () => {
	const crash = join(import.meta.dir, "fixtures/restore/crash.ts");
	// Before the swap is committed, the current data comes back; after, the restore stands and is journaled once.
	for (const [point, stands] of [
		["snapshot-synced", false],
		["candidate-synced", false],
		["previous-renamed", false],
		["candidate-promoted", false],
		["journal-committed", true],
		["restore-journaled", true],
	] as const)
		test(`a SIGKILL at ${point} recovers at the next start`, async () => {
			const r = await installed();
			r.journal.record(settledEvent(1, YOU));
			const first = await snapshot(r);
			change(r);
			r.journal.close();
			const child = Bun.spawn([process.execPath, crash, r.root, first.id, point], { stdout: "ignore", stderr: "pipe" });
			expect(await child.exited).not.toBe(0);
			expect(child.signalCode).toBe("SIGKILL");
			// The next start: a fresh journal, history and package manager, then recovery.
			const next = rig(r.root);
			await next.manager.recover();
			expect(read(join(next.data, "state.txt"))).toBe(stands ? "first" : "second");
			expect(existsSync(join(next.data, "notes/b.txt"))).toBe(!stands);
			expect(read(join(next.data, "cache/c"))).toBe("cache 2");
			expect(readdirSync(join(r.root, "plugins/transactions"))).toEqual([]);
			expect(existsSync(join(r.root, "backups", PLUGIN)) ? readdirSync(join(r.root, "backups", PLUGIN)) : []).toEqual([]);
			const restores = next.journal.read(10).filter((e) => e.name === "toolbelt:restore");
			expect(restores).toHaveLength(stands ? 1 : 0);
			if (stands) expect(restores[0]).toMatchObject({ snapshot: first.id, actor: YOU });
			// The restore that stood is the latest one; one that didn't stays pending (still protected).
			const mark = next.history.store(PLUGIN).restoreMark()!;
			if (stands) expect(mark.latest).toMatchObject({ restored: first.id });
			else expect(mark).toMatchObject({ pending: { restored: first.id } });
			expect(mark.latest?.before ?? mark.pending?.before).toBeTruthy();
			expect(next.journal.status().breakCount).toBe(0);
			expect(next.manager.registry().plugins[PLUGIN]?.version).toBe("1.0.0");
		});

	test("a malformed restore journal is quarantined without touching data", async () => {
		const r = await installed();
		const tx = join(r.root, "plugins/transactions", "00000000-0000-0000-0000-000000000000");
		mkdirSync(tx, { recursive: true });
		const record = r.manager.registry().plugins[PLUGIN];
		writeFileSync(
			join(tx, "journal.json"),
			JSON.stringify({ id: PLUGIN, kind: "restore", old: record, next: record, data: join(r.root, "data", PLUGIN), backup: join(r.root, "backups", PLUGIN, "00000000-0000-0000-0000-000000000000"), staged: join(tx, "data"), previous: join(tx, "previous"), hadData: true, phase: "promoting", snapshot: "../../etc", actor: YOU, at: Date.now() }),
		);
		await r.manager.recover();
		expect(read(join(r.data, "state.txt"))).toBe("first");
		expect(existsSync(join(r.root, "plugins/quarantine-transactions/00000000-0000-0000-0000-000000000000"))).toBe(true);
	});
});

describe("the restore preview", () => {
	test("counts the plugin's changes since the snapshot by who made them, and lists those that reached outside", async () => {
		const r = await installed();
		r.journal.record(settledEvent(1, YOU)); // before the snapshot: not lost
		const first = await snapshot(r);
		const claude: Actor = { kind: "agent", client: "Claude Code", session: "s1", mode: "act" as never };
		const codex: Actor = { kind: "agent", client: "Codex", session: "s2", mode: "act" as never };
		const events = [
			settledEvent(2, YOU),
			settledEvent(3, { kind: "person", via: "popover" }),
			settledEvent(4, { kind: "person", via: "remote", device: "iPhone" }),
			settledEvent(5, claude),
			settledEvent(6, claude, { effect: "external", name: "send-invoice" }),
			settledEvent(7, codex),
			settledEvent(8, YOU, { outcome: "not-handled" }), // changed nothing
			settledEvent(9, YOU, { outcome: "error" }), // failed: changed nothing it reported
			settledEvent(10, YOU, { plugin: "other" }), // another plugin's
			settledEvent(11, codex, { effect: "external", name: "send-reminder", outcome: "error" }), // failed: didn't reach outside
			settledEvent(12, YOU, { outcome: "no-answer" }), // may have changed something
		];
		for (const e of events) r.journal.record(e);
		const preview = r.service.preview(PLUGIN, first.id);
		expect(preview.point.id).toBe(first.id);
		expect(preview.lost).toEqual({ total: 7, you: 3, devices: 1, agents: [{ name: "Claude Code", count: 2 }, { name: "Codex", count: 1 }] });
		expect(preview.external).toEqual([{ name: "send-invoice", at: expect.any(Number), surface: "screen:main" }]);
		// The newest snapshot loses nothing.
		const now = await snapshot(r);
		expect(r.service.preview(PLUGIN, now.id).lost.total).toBe(0);
	});

	test("the debug routes list restore points, preview and restore (by id or time), and delete history", async () => {
		const r = await installed();
		const first = await snapshot(r);
		change(r);
		const get = (path: string, method = "GET") => r.service.route(new Request(`http://x${path}`, { method }), new URL(`http://x${path}`));
		expect(await (await get(`/history/points?plugin=${PLUGIN}`))!.json()).toMatchObject({ plugin: PLUGIN, points: [{ id: first.id, reason: "change", migrate: false }] });
		expect(await (await get(`/history/preview?plugin=${PLUGIN}&at=${first.at + 1}`))!.json()).toMatchObject({ point: { id: first.id }, lost: { total: 0 } });
		expect((await get(`/history/restore?plugin=${PLUGIN}&snapshot=${first.id}`))!.status).toBe(405);
		expect(await (await get(`/history/restore?plugin=${PLUGIN}&at=${first.at}`, "POST"))!.json()).toMatchObject({ restored: true, snapshot: first.id });
		expect(read(join(r.data, "state.txt"))).toBe("first");
		expect((await get(`/history/preview?plugin=${PLUGIN}&at=1`))!.status).toBe(409);
		expect(await get("/history/snapshots?plugin=x")).toBeUndefined();
		expect(await (await get(`/history/delete?plugin=${PLUGIN}`, "POST"))!.json()).toMatchObject({ deleted: true });
		expect(r.history.list(PLUGIN)).toEqual([]);
		// Deleting history keeps the journal.
		expect(r.journal.read(10).some((e) => e.name === "toolbelt:restore")).toBe(true);
	});

	test("the overview has each plugin's size and restore points, the cap and journal breaks", async () => {
		const r = await installed();
		await snapshot(r);
		const o = r.service.overview();
		expect(o.capBytes).toBe(1024 ** 3);
		expect(o.plugins).toEqual([expect.objectContaining({ id: PLUGIN, name: "Fixture", installed: true, snapshots: 1, restorable: 1, optedOut: false })]);
		expect(o.plugins[0]!.bytes).toBeGreaterThan(0);
		expect(o.journal).toMatchObject({ breakCount: 0, writable: true });
		await r.service.handle({ kind: "cap", bytes: 512 * 1024 ** 2 });
		expect(r.service.overview().capBytes).toBe(512 * 1024 ** 2);
		await expect(r.service.handle({ kind: "cap", bytes: 10 })).rejects.toThrow("at least 1 MB");
	});

	test("journal entries, newest first, filter by plugin and by who, and page", async () => {
		const r = await installed();
		const claude: Actor = { kind: "agent", client: "Claude Code", session: "s1", mode: "act" as never };
		r.journal.record(settledEvent(1, YOU));
		r.journal.record(settledEvent(2, claude));
		r.journal.record(settledEvent(3, YOU, { plugin: "other" }));
		r.journal.record(settledEvent(4, { kind: "person", via: "remote" }));
		expect(r.service.entries().entries.map((e) => e.seq)).toEqual([4, 3, 2, 1]);
		expect(r.service.entries({ plugins: [PLUGIN] }).entries.map((e) => e.seq)).toEqual([4, 2, 1]);
		expect(r.service.entries({ actors: ["agents"] }).entries.map((e) => e.seq)).toEqual([2]);
		expect(r.service.entries({ actors: ["agent:Claude Code"] }).entries.map((e) => e.seq)).toEqual([2]);
		expect(r.service.entries({ actors: ["devices"] }).entries.map((e) => e.seq)).toEqual([4]);
		expect(r.service.entries({ actors: ["you"] }).entries.map((e) => e.seq)).toEqual([3, 1]);
		expect(r.service.entries({ actors: ["you", "devices"], plugins: [PLUGIN] }).entries.map((e) => e.seq)).toEqual([4, 1]);
		const page = r.service.entries({ limit: 2 });
		expect(page).toMatchObject({ more: true });
		expect(r.service.entries({ limit: 2, before: page.entries.at(-1)!.seq }).entries.map((e) => e.seq)).toEqual([2, 1]);
		expect(r.service.overview().agents).toEqual(["Claude Code"]);
		// No hash or event id goes to the screen.
		expect(Object.keys(page.entries[0]!)).not.toContain("hash");
	});

	test("journal entries filter by result, kind, time and words, through the request too", async () => {
		const r = await installed({ names: () => ({ actions: new Map([["archive", "Archive task"]]), fields: new Map(), rows: new Map() }) });
		const claude: Actor = { kind: "agent", client: "Claude Code", session: "s1", mode: "act" as never };
		r.journal.record(settledEvent(1, YOU, { name: "archive", effect: "destructive" }));
		r.journal.record(settledEvent(2, claude, { outcome: "error", effect: "external", name: "send" }));
		r.journal.record(settledEvent(3, { kind: "person", via: "remote", device: "Phone" }, { plugin: "other", outcome: "no-answer" }));
		r.journal.record(settledEvent(4, YOU, { outcome: "not-handled" }));
		const seqs = (f: Parameters<typeof r.service.entries>[0]) => r.service.entries(f).entries.map((e) => e.seq);
		expect(seqs({ outcomes: ["error", "no-answer"] })).toEqual([3, 2]);
		expect(seqs({ kinds: ["destructive", "external"] })).toEqual([2, 1]);
		expect(seqs({ kinds: ["restore"] })).toEqual([]);
		// Words match what the screens call a change, the plugin's name, who and the effect.
		expect(seqs({ query: "archive TASK" })).toEqual([1]);
		expect(seqs({ query: "fixture claude" })).toEqual([2]);
		expect(seqs({ query: "phone" })).toEqual([3]);
		expect(seqs({ query: "external" })).toEqual([2]);
		expect(seqs({ query: "failed" })).toEqual([2]);
		expect(seqs({ query: "archive nothing" })).toEqual([]);
		expect(seqs({ since: Date.now() + 60_000 })).toEqual([]);
		expect(seqs({ until: Date.now() - 3_600_000 })).toEqual([]);
		expect(seqs({ since: Date.now() - 60_000, until: Date.now() + 60_000 })).toEqual([3, 2, 1]);
		const page = (await r.service.handle({ kind: "entries", query: "claude", outcomes: ["error", "bogus" as never], kinds: ["external"], since: Date.now() - 60_000 })) as HistoryEntriesPage;
		expect(page.entries.map((e) => e.seq)).toEqual([2]);
	});

	test("entries carry the labels and row titles the plugin's screens give them, remembered after they're gone", async () => {
		let shown: ScreenNames = {
			actions: new Map([["add-update", "Add update"]]),
			fields: new Map([["task.title", "Name"]]),
			rows: new Map([["r1", "Write report"]]),
		};
		const r = await installed({ names: () => shown });
		const record = (n: number, name: string, rows: string[], plugin = PLUGIN) =>
			r.journal.record({ ...settledEvent(n, YOU, { name, plugin }), change: { name, effect: "write", rows, at: Date.now() } });
		record(1, "add-update", ["r1", "r2"]);
		record(2, "task.title", ["r1"]);
		record(3, "archive", []);
		const [archive, field, update] = r.service.entries().entries;
		expect(update).toMatchObject({ label: "Add update", titles: { r1: "Write report" } });
		expect(update!.titles).not.toHaveProperty("r2");
		expect(field).toMatchObject({ field: "Name", titles: { r1: "Write report" } });
		expect(field).not.toHaveProperty("label");
		expect(archive).not.toHaveProperty("label");
		expect(archive).not.toHaveProperty("titles");
		// The row and action leave the screens (deleted, filtered out): their names stay; new names win.
		shown = { actions: new Map(), fields: new Map(), rows: new Map([["r2", "Plan launch"]]) };
		expect(r.service.entries().entries.at(-1)).toMatchObject({ label: "Add update", titles: { r1: "Write report", r2: "Plan launch" } });
		shown = { actions: new Map(), fields: new Map(), rows: new Map([["r1", "Write the report"]]) };
		expect(r.service.entries().entries.at(-1)!.titles!.r1).toBe("Write the report");
		// ToolBelt's own entries are named by the screen; only their rows take the plugin's titles.
		r.journal.host({ at: Date.now(), event: "tx", actor: YOU, plugin: PLUGIN, surface: HISTORY_SURFACE, name: "toolbelt:restore", effect: "write", outcome: "ok", rows: ["r1"] });
		const own = r.service.entries({ limit: 1 }).entries[0]!;
		expect(own).not.toHaveProperty("label");
		expect(own).not.toHaveProperty("field");
		expect(own.titles).toEqual({ r1: "Write the report" });
	});
});
