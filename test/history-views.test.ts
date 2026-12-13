// Per-record history's views (docs/architecture.md, "History"; docs/plugins.md, "The history
// element"): the host filling `history` nodes for every destination (the window, paired devices,
// agents), Revert only on the Mac and masking everywhere, refills when records change, "Show more"
// paging, Revert as a host action (and its refusals), `ui.history` negotiation and validation,
// the History screen's entries (record counts, what a revert reverted, an agent's event), the
// preview's actor split, the naming helpers, `read_history`'s `since` and the CLI's usage checks.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChangeJournal } from "../src/bun/journal";
import { fieldChangeOf, PluginHost, type Actor, type EventSettled } from "../src/bun/host";
import { History } from "../src/bun/history";
import { HistoryService } from "../src/bun/history-service";
import { fillHistory, hasHistory, historyNodes, HISTORY_PAGE, nodeRecord } from "../src/bun/history-node";
import { MemorySecretBackend, SecretStore } from "../src/bun/secrets";
import { isDevice, previewActor } from "../src/bun/preview-actor";
import { treeJson, treeText } from "../src/bun/agent/serialize";
import { parseSince } from "../src/bun/agent/core";
import type { PackageManager } from "../src/bun/packages";
import type { FilledHistory, Node } from "../src/shared/protocol";
import type { HistoryActorFilter } from "../src/shared/history";
import { validateMessage } from "../src/shared/validation";
import { CAPABILITIES } from "../src/shared/package";
import { fakeHost } from "../src/sdk/testing";
import { byWho, mergeRecords, recordText, revertOutcome, revertText, what } from "../src/ui/lib/history-names";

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

const PHONE: Actor = { kind: "person", via: "remote", device: "iPhone" };
const AGENT: Actor = { kind: "agent", client: "claude-code", session: "s1", mode: "interactive" };

let host: PluginHost | undefined;
afterEach(async () => {
	if (host) {
		host.stop();
		for (const p of host.list()) await host.stopPlugin(p.manifest.id);
	}
	host = undefined;
});

/** The tasks fixture on a scratch profile with a journal, history and history service, its screen open. */
async function start() {
	const profile = temp("toolbelt-views-");
	const journal = new ChangeJournal(join(profile, "journal"), { log: () => {}, coalesceMs: 10_000 });
	const history = new History(join(profile, "history"), { data: join(profile, "data"), seq: (p) => journal.commit(p), log: () => {}, quietMs: 60_000, maxWaitMs: 120_000 });
	journal.written = (entry, events) => history.keep(entry, events);
	const settled: EventSettled[] = [];
	const trees: { surface: string; instance: string; tree: Node }[] = [];
	host = new PluginHost({
		dirs: [join(import.meta.dir, "fixtures/records/tasks")],
		bun: process.execPath,
		host: { name: "test", version: "0" },
		data: join(profile, "data"),
		journal,
		history,
		secrets: new SecretStore(new MemorySecretBackend(), "test", () => {}),
	});
	const h = host;
	h.subscribe({ plugins: () => {}, tree: (_p, surface, tree, instance) => void trees.push({ surface, instance, tree }), toast: () => {}, settled: (e) => settled.push(e) });
	h.start();
	await until(() => h.list()[0]?.state === "running");
	h.open("tasks", "screen:main");
	await until(() => h.snapshot("tasks", "screen:main")?.tree);
	const packages = { registry: () => ({ plugins: { tasks: { id: "tasks", manifest: { name: "Tasks" }, removed: false } } }) } as unknown as PackageManager;
	const service = new HistoryService({ history, journal, packages, cap: () => 1024 ** 3, setCap: () => {}, names: (p) => h.screenNames(p), host: h, revertRenderMs: 3000 });
	const send = async (name: string, payload: unknown = {}, actor?: Actor) => {
		const id = h.event("tasks", "screen:main", name, payload, actor as never);
		expect(id).not.toBeNull();
		return until(() => settled.find((e) => e.id === id));
	};
	const newest = () => (journal.flush(), journal.read(1)[0]!);
	const tree = (instance?: string) => h.snapshot("tasks", "screen:main", instance)!.tree!;
	/** A row's filled `history` node in a tree. */
	const node = (row: string, t: Node = tree()) => historyNodes(t).find((n) => n.row === row) as FilledHistory | undefined;
	return { profile, journal, history, service, send, newest, tree, node, trees, host: h };
}

describe("the host fills history nodes", () => {
	test("with the row's records, newest first, before the tree reaches the window, devices or agents", async () => {
		const t = await start();
		// Before any change: an empty timeline, filled all the same.
		expect(t.node("12")).toEqual({ type: "history", row: "12", records: [], more: false });
		await t.send("snooze", { rowId: "12" });
		const snooze = t.newest();
		await t.send("field", { form: "task", field: "status", value: "done", rowId: "12" }, PHONE);
		t.newest();
		const filled = await until(() => (t.node("12")?.records.length === 2 ? t.node("12") : null));
		expect(filled.records).toEqual([
			{ id: 2, seq: snooze.seq + 1, at: expect.any(Number), by: { kind: "person", via: "remote", device: "iPhone" }, kind: "change", field: "Status", from: "Open", to: "Done", revertible: true },
			{ id: 1, seq: snooze.seq, at: snooze.at, by: { kind: "person", via: "window" }, kind: "change", field: "Snoozed", from: "No", to: "Yes", revertible: true },
		]);
		expect(t.node("13")!.records).toEqual([]);
		expect(hasHistory(t.tree())).toBe(true);
		// Every person's screen gets this tree, paired devices included: Revert shows everywhere.
		expect(t.node("12")!.records.every((r) => r.revertible)).toBe(true);
		// An agent's instance is filled too, and reads it as text and JSON.
		t.host.open("tasks", "screen:main", "agent:test", {});
		const agentTree = await until(() => t.host.snapshot("tasks", "screen:main", "agent:test")?.tree);
		expect(t.node("12", agentTree)!.records).toHaveLength(2);
		const text = treeText(agentTree, { details: true }).text;
		expect(text).toContain("the person on iPhone: Status: \"Open\" → \"Done\"");
		expect(text).toContain("the person: Snoozed: \"No\" → \"Yes\"");
		expect(JSON.stringify(treeJson(agentTree, { details: true }))).toContain('"field":"Snoozed"');
	});

	test("sensitive values are masked everywhere; secret fields never show", async () => {
		const t = await start();
		await t.send("field", { form: "task", field: "token", value: "tok-live-9999", rowId: "13" });
		t.newest();
		const filled = await until(() => t.node("13")?.records[0]);
		expect(filled).toMatchObject({ field: "Token", from: "", to: "••••••", sensitive: true, revertible: true });
		// (The plugin's own form shows its value, as it does without history; the record never does.)
		expect(JSON.stringify(t.node("13"))).not.toContain("tok-live-9999");
		expect(treeText(t.tree(), { details: true }).text).toContain('Token: (empty) → "••••••"');
		// The secret field's event is journaled but never recorded.
		await t.send("field", { form: "prefs", field: "key", value: "sk-live-123" });
		t.newest();
		expect(historyNodes(t.tree()).map((n) => JSON.stringify(n)).join()).not.toContain("sk-live-123");
	});

	test("the Who filter pages a row's records by who made them, past records of others", async () => {
		const t = await start();
		const record = (i: number) => ({ surface: "screen:main", name: "label", source: "plugin" as const, row: "12", kind: "change" as const, field: "Label", from: `${i - 1}`, to: `${i}`, sensitive: false, revertible: false });
		const DEVICE: Actor = { kind: "person", via: "remote", device: "iPhone" };
		const OTHER: Actor = { kind: "agent", client: "codex", session: "s2", mode: "interactive" };
		// Two of yours, then far more of an agent's than a page holds, one from a phone, then three of another agent's.
		const by = (i: number): Actor => (i <= 2 ? { kind: "person", via: i === 1 ? "window" : "popover" } : i === 250 ? DEVICE : i > 250 ? OTHER : AGENT);
		for (let i = 1; i <= 253; i++) t.history.keepRecords({ plugin: "tasks", seq: i, at: Date.now(), actor: by(i) }, [record(i)]);
		await until(() => t.node("12")?.records[0]?.to === "253");
		const ask = (actors: HistoryActorFilter[], before?: number) => t.host.rowHistory("tasks", "screen:main", "12", before, actors);
		// Yours are older than every page of the agent's: the filter finds them from the top.
		const yours = ask(["you"]);
		expect(yours.records.map((r) => r.to)).toEqual(["2", "1"]);
		expect(yours.more).toBe(false);
		expect(yours.actors).toEqual([
			{ group: "you", count: 2 },
			{ group: "devices", count: 1 },
			{ group: "agent:claude-code", count: 247 },
			{ group: "agent:codex", count: 3 },
		]);
		expect(ask(["devices"]).records.map((r) => r.by)).toEqual([{ kind: "person", via: "remote", device: "iPhone" }]);
		// Several: any of them. Pages follow by record id.
		const mixed = ask(["agent:codex", "you"]);
		expect(mixed.records.map((r) => r.to)).toEqual(["253", "252", "251", "2", "1"]);
		const first = ask(["agent:claude-code"]);
		expect(first.records).toHaveLength(HISTORY_PAGE);
		expect(first.records[0]!.to).toBe("249");
		expect(first.more).toBe(true);
		const second = ask(["agent:claude-code"], first.records.at(-1)!.id);
		expect(second.records[0]!.to).toBe(String(249 - HISTORY_PAGE));
		// Any agent, as History → Changes names them: the phone's record (250) isn't among them.
		expect(ask(["agents"], ask(["agents"]).records.at(-1)!.id).records[0]!.to).toBe(String(253 - HISTORY_PAGE - 1));
		expect(ask(["agent:codex"]).more).toBe(false);
		// No filter (or an empty one) is everyone.
		expect(ask([]).records[0]!.to).toBe("253");
		expect(ask(["agent:nobody"])).toMatchObject({ records: [], more: false });
	});

	test("records change: trees refill without a render, and a deleted history empties them", async () => {
		const t = await start();
		await t.send("snooze", { rowId: "13" });
		t.newest();
		await until(() => t.node("13")?.records.length === 1);
		const before = t.trees.length;
		// Records kept for an entry (as a revert's are) redraw the screens that show the row.
		t.history.keepRecords({ plugin: "tasks", seq: 99, at: Date.now(), actor: AGENT }, [{ surface: "screen:main", name: "snooze", source: "plugin", row: "13", kind: "change", field: "Snoozed", from: "Yes", to: "No", sensitive: false, revertible: false }]);
		const redrawn = t.trees.slice(before).find((x) => x.instance === "person");
		expect(t.node("13", redrawn?.tree)!.records.map((r) => r.by)).toEqual([{ kind: "agent", client: "claude-code" }, { kind: "person", via: "window" }]);
		await t.history.delete("tasks");
		expect(t.node("13")!.records).toEqual([]);
	});

	test("show more pages a row's older records, only for rows the screen shows history for", async () => {
		const t = await start();
		const record = (i: number) => ({ surface: "screen:main", name: "label", source: "plugin" as const, row: "12", kind: "change" as const, field: "Label", from: `${i - 1}`, to: `${i}`, sensitive: false, revertible: i % 2 === 0 });
		for (let i = 1; i <= HISTORY_PAGE + 5; i++) t.history.keepRecords({ plugin: "tasks", seq: i, at: Date.now(), actor: AGENT }, [record(i)]);
		const node = await until(() => (t.node("12")?.records.length === HISTORY_PAGE ? t.node("12") : null));
		expect(node.more).toBe(true);
		expect(node.records[0]!.to).toBe(String(HISTORY_PAGE + 5));
		const older = t.host.rowHistory("tasks", "screen:main", "12", node.records.at(-1)!.id);
		expect(older.records.map((r) => r.to)).toEqual(["5", "4", "3", "2", "1"]);
		expect(older.more).toBe(false);
		expect(older.records.filter((r) => r.revertible).map((r) => r.to)).toEqual(["4", "2"]);
		// A row the screen shows no history node for isn't readable this way.
		expect(() => t.host.rowHistory("tasks", "screen:main", "99", undefined)).toThrow("shows no history");
		expect(() => t.host.rowHistory("tasks", "screen:other", "12", undefined)).toThrow("shows no history");
		// Every page says who changed the row, for the timeline's Who filter.
		expect(older.actors).toEqual([{ group: "agent:claude-code", count: HISTORY_PAGE + 5 }]);
		// The renderer merges pages by id, newest first.
		expect(mergeRecords(node.records.slice(0, 2), older.records.slice(0, 2)).map((r) => r.to)).toEqual([String(HISTORY_PAGE + 5), String(HISTORY_PAGE + 4), "5", "4"]);
	});

	test("a plugin can't supply records: filling keeps only its own keys", () => {
		const forged = { type: "page", children: [{ type: "history", row: "1", title: "History", records: [{ id: 1, seq: 1, at: 0, by: { kind: "person", via: "window" }, kind: "change", to: "forged" }], more: true }] } as unknown as Node;
		const filled = fillHistory(forged, () => ({ records: [], more: false }));
		expect(filled).toEqual({ type: "page", children: [{ type: "history", row: "1", title: "History", records: [], more: false }] } as unknown as Node);
		// `created` is the plugin's own key: it stays.
		const made = { type: "history", row: "1", created: 1000 } as unknown as Node;
		expect(fillHistory(made, () => ({ records: [], more: false }))).toEqual({ type: "history", row: "1", created: 1000, records: [], more: false } as unknown as Node);
		// A tree without history nodes is the same object, and isn't marked.
		const plain = { type: "text", text: "hi" } as Node;
		expect(fillHistory(plain, () => ({ records: [], more: false }))).toBe(plain);
		expect(hasHistory(plain)).toBe(false);
	});
});

describe("revert from a history node", () => {
	test("is a host action by the person, on the Mac or a paired device; refusals say why, and agents can't", async () => {
		const t = await start();
		await t.send("snooze", { rowId: "12" });
		t.newest();
		await t.send("pin", { rowId: "13" });
		t.newest();
		const snoozed = await until(() => t.node("12")?.records[0]);
		expect(snoozed.revertible).toBe(true);
		// What the drawer's Revert asks for: the record's entry and id.
		expect(await t.service.handle({ kind: "revert", plugin: "tasks", seq: snoozed.seq, record: snoozed.id }, { kind: "person", via: "popover" })).toMatchObject({ ok: true, reverted: [snoozed.id], failed: [] });
		const revert = t.newest();
		expect(revert).toMatchObject({ name: "toolbelt:revert", revert: { seq: snoozed.seq, records: [snoozed.id] }, actor: { kind: "person", via: "popover" } });
		// The timeline shows the revert as a change of its own.
		const after = await until(() => (t.node("12")?.records.length === 2 ? t.node("12") : null));
		expect(after.records[0]).toMatchObject({ seq: revert.seq, field: "Snoozed", from: "Yes", to: "No" });
		// The plugin refuses: its reason comes back, nothing is put back.
		const pinned = t.node("13")!.records[0]!;
		const refused = await t.service.handle({ kind: "revert", plugin: "tasks", seq: pinned.seq, record: pinned.id }, { kind: "person", via: "window" });
		// (Before toMatchObject, which replaces matched values in what it's given.)
		expect(revertOutcome(refused as never).text).toBe("Not reverted: #13 stays pinned: unpin it from its menu instead.");
		expect(refused).toMatchObject({ ok: false, reverted: [], failed: [{ record: pinned.id, error: expect.stringContaining("#13 stays pinned") }] });
		// Agents are refused by the service itself.
		expect(await t.service.handle({ kind: "revert", plugin: "tasks", seq: pinned.seq, record: pinned.id }, AGENT as never)).toMatchObject({ ok: false, error: expect.stringContaining("Only the person reverts") });
		// A paired device reverts as itself: the revert is journaled and shown as the phone's.
		await t.send("snooze", { rowId: "13" });
		const phoneSnooze = t.newest();
		const record = (await until(() => t.node("13")?.records.find((r) => r.seq === phoneSnooze.seq)))!;
		expect(await t.service.handle({ kind: "revert", plugin: "tasks", seq: record.seq, record: record.id }, PHONE as never)).toMatchObject({ ok: true, reverted: [record.id] });
		expect(t.newest()).toMatchObject({ name: "toolbelt:revert", actor: PHONE });
		const shown = await until(() => t.node("13")?.records.find((r) => r.reverts));
		expect(shown!.by).toEqual({ kind: "person", via: "remote", device: "iPhone" });
	});
});

describe("the History screen's entries", () => {
	test("carry record counts, a revert's original change and an agent's event", async () => {
		const t = await start();
		await t.send("snooze-all", { rowIds: ["12", "13"] });
		const bulk = t.newest();
		await t.send("label", { rowId: "12" }, AGENT);
		const label = t.newest();
		await t.service.revert("tasks", bulk.seq);
		const page = t.service.entries({ plugins: ["tasks"] });
		const [revert, agent, original] = page.entries;
		// Both records were put back: none can be reverted again.
		expect(original).toMatchObject({ seq: bulk.seq, records: 2, revertedRecords: 2 });
		expect(original!.revertible).toBeUndefined();
		expect(original!.event).toBeUndefined();
		expect(agent).toMatchObject({ seq: label.seq, records: 1, event: label.event });
		expect(agent!.revertible).toBeUndefined();
		expect(revert).toMatchObject({ name: "toolbelt:revert", reverted: { seq: bulk.seq, name: "snooze-all", label: "Snooze" }, records: 2, revertible: 2 });
		expect(what(revert!)).toBe("Reverted “Snooze”");
		// Records link the change and its revert, and the timeline shows both.
		const records = t.service.records("tasks", { seq: bulk.seq }).records;
		expect(records.map((r) => r.revertedBy)).toEqual([revert!.seq, revert!.seq]);
		const back = t.service.records("tasks", { seq: revert!.seq }).records;
		expect(back.map((r) => r.reverts)).toEqual([bulk.seq, bulk.seq]);
		const node = nodeRecord(records[0]!);
		expect(node).toMatchObject({ reverted: true });
		expect(node.revertible).toBeUndefined();
		expect(nodeRecord(back[0]!)).toMatchObject({ reverts: true, revertible: true });
		// Reverting it again is refused; a single record says so too.
		await expect(t.service.revert("tasks", bulk.seq)).rejects.toThrow(`Change ${bulk.seq} was already reverted.`);
		expect(await t.service.revert("tasks", bulk.seq, undefined, records[0]!.id)).toMatchObject({ ok: false, failed: [{ error: expect.stringContaining("was already reverted") }] });
	});

	test("a change whose event names no row is named by its records' rows", async () => {
		const t = await start();
		await t.send("save", {});
		const save = t.newest();
		expect(save.rows ?? []).toEqual([]);
		const entry = t.service.entries({ plugins: ["tasks"] }).entries.find((e) => e.seq === save.seq)!;
		expect(entry.rows).toEqual(["13"]);
		expect(entry.titles?.["13"]).toBeString();
	});

	test("a row no screen shows is named by its records' rowTitle; the screens' own titles win", async () => {
		const t = await start();
		await t.send("tidy", {});
		const tidy = t.newest();
		const entry = t.service.entries({ plugins: ["tasks"] }).entries.find((e) => e.seq === tidy.seq)!;
		expect(entry.rows).toEqual(["settings", "12"]);
		// Whitespace in the plugin's title is folded to one line.
		expect(entry.titles?.settings).toBe("Task settings");
		expect(entry.titles?.["12"]).toBe("Pay invoice #4411");
		// The title is kept with each record (newest first).
		const records = t.service.records("tasks", { seq: tidy.seq }).records;
		expect(records.map((r) => r.rowTitle)).toEqual(["Not what the screen calls it", "Task settings"]);
		// ToolBelt's own refusals name it the same way.
		const settings = records.find((r) => r.row === "settings")!;
		expect(await t.service.revert("tasks", tidy.seq, undefined, settings.id)).toMatchObject({ ok: false, failed: [{ error: expect.stringContaining(`"Task settings"'s Tidy up`) }] });
	});

	test("an event the plugin didn't handle isn't listed as a change", async () => {
		const t = await start();
		await t.send("snooze", { rowId: "13" });
		const settled = await t.send("noop", {});
		expect(settled.outcome).toBe("not-handled");
		const noop = t.newest();
		expect(noop.name).toBe("noop");
		expect(t.service.entries({ plugins: ["tasks"] }).entries.map((e) => e.name)).toEqual(["snooze"]);
		expect(t.service.agentEntries("tasks").entries.map((e) => e.name)).toEqual(["snooze"]);
	});

	test("a partly put back entry reverts only what's left", async () => {
		const t = await start();
		await t.send("snooze-all", { rowIds: ["12", "13"] });
		const bulk = t.newest();
		const [r12] = t.service.records("tasks", { seq: bulk.seq }).records.sort((a, b) => a.id - b.id);
		expect(await t.service.revert("tasks", bulk.seq, undefined, r12!.id)).toMatchObject({ ok: true, reverted: [r12!.id] });
		const entry = t.service.entries({ plugins: ["tasks"] }).entries.find((e) => e.seq === bulk.seq)!;
		expect([entry.records, entry.revertible, entry.revertedRecords]).toEqual([2, 1, 1]);
		const rest = await t.service.revert("tasks", bulk.seq);
		expect(rest.ok).toBe(true);
		expect(rest.reverted).not.toContain(r12!.id);
		expect(rest.reverted.length).toBe(1);
	});
});

describe("ui.history", () => {
	test("is offered by this host, and plugins leave the node out on hosts without it", async () => {
		expect(CAPABILITIES).toContain("ui.history");
		for (const offered of [true, false]) {
			const fake = fakeHost({ render: { "screen:main": (ctx) => ({ type: "stack", children: ctx.capabilities.has("ui.history") ? [{ type: "history", row: "1" }] : [{ type: "text", text: "no history here" }] }) } });
			await fake.hello(offered ? [...CAPABILITIES] : CAPABILITIES.filter((c) => c !== "ui.history"));
			await fake.open("screen:main");
			const tree = await until(() => fake.tree("screen:main"));
			expect(historyNodes(tree).length).toBe(offered ? 1 : 0);
			fake.close();
		}
	});

	test("validation: a history node needs a row; host-filled keys from a plugin are replaced, not trusted", () => {
		const render = (node: unknown) => ({ type: "render", surface: "screen:main", instance: "person", tree: { type: "stack", children: [node] } });
		expect(() => validateMessage(render({ type: "history", row: "12", title: "History", empty: "Nothing yet" }))).not.toThrow();
		expect(() => validateMessage(render({ type: "history" }))).toThrow();
		expect(() => validateMessage(render({ type: "history", row: 12 }))).toThrow();
	});
});

describe("the preview's actor", () => {
	test("its own tabs are the Mac's window; paired connections are devices, whatever they send", () => {
		expect(previewActor({ device: null, ip: null })).toEqual({ kind: "person", via: "window" });
		expect(previewActor({ device: { id: "d1", name: "iPhone" }, ip: null })).toEqual({ kind: "person", via: "remote", device: "iPhone" });
		expect(previewActor({ device: null, ip: "100.64.0.7" })).toEqual({ kind: "person", via: "remote" });
		expect(isDevice({ device: { id: "d1", name: "Mac" }, ip: null })).toBe(true);
		// A device named like the window is still a device.
		expect(previewActor({ device: { id: "d2", name: "window" }, ip: null }).via).toBe("remote");
	});
});

describe("naming helpers", () => {
	test("a field without a label is recorded under its id as words", () => {
		const tree = { type: "form", id: "task", effect: "write", fields: [{ type: "textarea", id: "description", label: "", value: "Old" }, { type: "text", id: "dueDate", label: "", value: "" }] } as unknown as Node;
		expect(fieldChangeOf(tree, { form: "task", field: "description", value: "New" })?.label).toBe("Description");
		expect(fieldChangeOf(tree, { form: "task", field: "dueDate", value: "Friday" })?.label).toBe("Due date");
	});


	test("reverts, records, who and outcomes", () => {
		expect(what({ name: "toolbelt:revert", reverted: { seq: 3, name: "snooze", label: "Snooze" } })).toBe("Reverted “Snooze”");
		expect(what({ name: "toolbelt:revert", reverted: { seq: 3, name: "task.title", field: "Title" } })).toBe("Reverted “Edited Title”");
		expect(what({ name: "toolbelt:revert", reverted: { seq: 4, name: "toolbelt:revert", reverted: { seq: 3, name: "snooze", label: "Snooze" } } })).toBe("Reverted “Reverted “Snooze””");
		expect(what({ name: "toolbelt:revert", reverted: { seq: 3, name: "" } })).toBe("Reverted a change");
		expect(what({ name: "toolbelt:revert" })).toBe("Reverted a change");
		expect(what({ name: "toolbelt:restore" })).toBe("Restored a snapshot");
		expect(recordText({ kind: "change", field: "Title", from: "a", to: "" })).toBe("Title: a → (empty)");
		expect(recordText({ kind: "add", field: "Label", to: "Urgent" })).toBe("Added Label: Urgent");
		expect(recordText({ kind: "remove" })).toBe("Removed");
		expect(revertText({ kind: "change", field: "Title", from: "a", to: "b" })).toContain("Sets Title back to “a”");
		expect(revertText({ kind: "change", field: "Token", from: "••••••", to: "••••••", sensitive: true })).not.toContain("••••••");
		expect(byWho({ kind: "person", via: "window" })).toBe("You");
		expect(byWho({ kind: "person", via: "popover" })).toBe("You");
		expect(byWho({ kind: "person", via: "remote", device: "iPhone" })).toBe("iPhone");
		expect(byWho({ kind: "person", via: "remote" })).toBe("A paired device");
		expect(byWho({ kind: "agent", client: "Claude Code" })).toBe("Claude Code");
		expect(revertOutcome({ ok: true, seq: 9, reverted: [1, 2], failed: [] })).toEqual({ ok: true, text: "Reverted 2 changes." });
		expect(revertOutcome({ ok: false, seq: 9, reverted: [1], failed: [{ record: 2, error: "#12 moved again since" }] })).toEqual({ ok: false, text: "Reverted 1 of 2. Not reverted: #12 moved again since." });
		expect(revertOutcome({ ok: false, error: "Reverting isn't available here.", reverted: [], failed: [] })).toEqual({ ok: false, text: "Reverting isn't available here." });
	});
});

describe("read_history's since", () => {
	test("takes ISO times, spans back from now and epoch milliseconds", () => {
		const now = Date.UTC(2026, 10, 30, 12);
		expect(parseSince(undefined, now)).toBeUndefined();
		expect(parseSince("24h", now)).toBe(now - 86_400_000);
		expect(parseSince("90m", now)).toBe(now - 90 * 60_000);
		expect(parseSince("2w", now)).toBe(now - 14 * 86_400_000);
		expect(parseSince("2026-11-30T09:00:00Z", now)).toBe(Date.UTC(2026, 10, 30, 9));
		expect(parseSince("1764460800000", now)).toBe(1764460800000);
		expect(parseSince(1764460800000, now)).toBe(1764460800000);
		expect(() => parseSince("yesterday", now)).toThrow("since must be a time");
		expect(() => parseSince(-1, now)).toThrow("since must be a time");
	});
});

describe("toolbelt history", () => {
	test("checks its options before connecting", async () => {
		const run = async (...args: string[]) => {
			const p = Bun.spawn([process.execPath, join(import.meta.dir, "../src/cli/toolbelt.ts"), ...args, "--socket", join(tmpdir(), "no-such-toolbelt.sock")], { stdout: "pipe", stderr: "pipe" });
			return { code: await p.exited, err: await new Response(p.stderr).text() };
		};
		expect(await run("history")).toMatchObject({ code: 2, err: expect.stringContaining("Usage: toolbelt history <plugin>") });
		expect(await run("history", "tasks", "--by", "someone")).toMatchObject({ code: 2, err: expect.stringContaining("--by needs me, person, agents or anyone") });
		expect(await run("history", "tasks", "--limit", "0")).toMatchObject({ code: 2 });
		expect(await run("history", "tasks", "--search", "x")).toMatchObject({ code: 2, err: expect.stringContaining("Unknown option") });
		// Valid options reach for the socket: unreachable is exit code 1.
		expect(await run("history", "tasks", "--row", "12", "--since", "7d", "--by", "me", "--limit", "5")).toMatchObject({ code: 1, err: expect.stringContaining("isn't reachable") });
		const help = Bun.spawnSync([process.execPath, join(import.meta.dir, "../src/cli/toolbelt.ts"), "help"]).stdout.toString();
		expect(help).toContain("toolbelt history <plugin>");
	});
});
