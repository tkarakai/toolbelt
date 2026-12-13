// Per-record history in the SDK (docs/plugins.md, "History"), through the fake host: `ctx.recorded`
// collects records while an event is handled and sends them with its result (only when handled,
// checked as the host checks them), `revertible: true` declarations (and the older `revert: true`), `onRevert` answering a host
// `revert` with a result (records for what it put back, `InvalidInput` refusing, other errors
// failing), and the protocol's tolerance: hosts that don't know the new keys ignore them.
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { InvalidInput, RECORD_LIMITS, type PluginDefinition, type RevertRecord } from "../src/sdk";
import { fakeHost } from "../src/sdk/testing";
import { checkRecords, validateDeclarations, validateMessage } from "../src/shared/validation";
import { isRevertible } from "../src/shared/protocol";

const hosts: ReturnType<typeof fakeHost>[] = [];
afterEach(() => {
	for (const h of hosts.splice(0)) h.close();
});

/** A one-task plugin: Snooze reports a revertible record and `onRevert` wakes the task. */
function plugin(extra: Partial<PluginDefinition> = {}) {
	const state = { snoozed: false, reverts: [] as RevertRecord[] };
	const def: PluginDefinition = {
		actions: { snooze: { effect: "write", revertible: true }, rename: { effect: "write" } },
		render: { "screen:main": () => ({ type: "table", id: "tasks", columns: [{ key: "title", title: "Task" }], actions: [{ id: "snooze", label: "Snooze" }], rows: [{ id: "12", cells: { title: "Buy milk" } }] }) },
		onEvent(_s, name, payload, ctx) {
			if (name === "snooze") {
				ctx.recorded({ row: payload.rowId, field: "Snoozed", from: "No", to: "Yes", revert: { snoozed: false } });
				state.snoozed = true;
			}
			if (name === "skip") {
				ctx.recorded({ row: "12", field: "Ignored" });
				return false;
			}
			if (name === "fail") {
				ctx.recorded({ row: "12", field: "Half done", from: "a", to: "b" });
				throw new Error("disk full");
			}
		},
		onRevert(record, ctx) {
			state.reverts.push(record);
			if (!state.snoozed) throw new InvalidInput(`#${record.row} moved again since.`);
			state.snoozed = false;
			ctx.recorded({ row: record.row, field: "Snoozed", from: "Yes", to: "No", revert: { snoozed: true } });
			ctx.toast("Woke it up");
		},
		...extra,
	};
	const host = fakeHost(def);
	hosts.push(host);
	return { host, state };
}

describe("ctx.recorded", () => {
	test("records made while handling an event ride with its result", async () => {
		const { host } = plugin();
		await host.hello();
		const r = await host.event("screen:main", "snooze", { rowId: "12" });
		expect(r).toMatchObject({ handled: true, records: [{ row: "12", field: "Snoozed", from: "No", to: "Yes", revert: { snoozed: false } }] });
		const sent = host.messages.find((m) => m.type === "result");
		expect(sent).toMatchObject({ type: "result", handled: true, records: [{ row: "12", field: "Snoozed" }] });
		expect(host.invalid).toEqual([]);
		// The next event starts with none.
		const next = await host.event("screen:main", "rename", { rowId: "12" });
		expect(next.records).toEqual([]);
		expect(host.messages.filter((m) => m.type === "result").at(-1)).not.toHaveProperty("records");
	});

	test("a failed event keeps its records; one that isn't handled sends none", async () => {
		const { host } = plugin();
		await host.hello();
		expect(await host.event("screen:main", "fail", {})).toMatchObject({ handled: true, error: "disk full", records: [{ row: "12", field: "Half done" }] });
		const skipped = await host.event("screen:main", "skip", {});
		expect(skipped).toMatchObject({ handled: false, records: [] });
		expect(host.messages.filter((m) => m.type === "result").at(-1)).not.toHaveProperty("records");
	});

	test("records are checked as the host checks them: cut text, at most 200, the rest dropped and logged", async () => {
		const errors = spyOn(console, "error").mockImplementation(() => {});
		try {
			const { host } = plugin({
				onEvent(_s, _n, _p, ctx) {
					ctx.recorded({ row: "1", field: "Notes", from: "x".repeat(600), to: "short", sensitive: true });
					ctx.recorded({ row: "", field: "No row" });
					ctx.recorded({ row: "2", revert: { blob: "y".repeat(RECORD_LIMITS.revertBytes) } });
					ctx.recorded({ row: "3", kind: "moved" as never });
					for (let i = 0; i < 205; i++) ctx.recorded({ row: `r${i}`, kind: "add" });
				},
			});
			await host.hello();
			const r = await host.event("screen:main", "anything", {});
			expect(r.records[0]).toEqual({ row: "1", field: "Notes", from: `${"x".repeat(499)}…`, to: "short", sensitive: true });
			expect(r.records).toHaveLength(RECORD_LIMITS.records - 3);
			expect(r.records.at(-1)).toEqual({ row: `r${RECORD_LIMITS.records - 5}`, kind: "add" });
			const logged = errors.mock.calls.map((c) => String(c[0])).join("\n");
			expect(logged).toContain("needs a row");
			expect(logged).toContain("revert is larger than 16 KiB");
			expect(logged).toContain("has a kind other than change, add or remove");
			expect(logged).toContain("more than 200 records");
			expect(host.invalid).toEqual([]);
		} finally {
			errors.mockRestore();
		}
	});

	test("ignored outside an event handler and in onPreview (logged once)", async () => {
		const errors = spyOn(console, "error").mockImplementation(() => {});
		try {
			const { host } = plugin({
				actions: { snooze: { effect: "write", revertible: true, preview: true } },
				start(ctx) {
					ctx.recorded({ row: "1" });
					ctx.recorded({ row: "2" });
				},
				onPreview(_s, _n, _p, ctx) {
					ctx.recorded({ row: "3" });
					return { text: "Snoozes it" };
				},
			});
			await host.hello();
			expect(await host.preview("screen:main", "snooze", { rowId: "12" })).toEqual({ text: "Snoozes it" });
			const r = await host.event("screen:main", "rename", {});
			expect(r.records).toEqual([]);
			const logged = errors.mock.calls.map((c) => String(c[0]));
			expect(logged.filter((l) => l.includes("recorded() ignored: call it while handling an event"))).toHaveLength(1);
			expect(logged.filter((l) => l.includes("recorded ignored: onPreview must not change anything"))).toHaveLength(1);
		} finally {
			errors.mockRestore();
		}
	});
});

describe("onRevert", () => {
	test("revertible: true rides in the declarations as both spellings, as the host validates them", async () => {
		const { host } = plugin();
		await host.hello();
		// Hosts that know only `revert` still offer reverting.
		expect(host.declarations.actions.snooze).toEqual({ effect: "write", revertible: true, revert: true });
		expect(host.revertible("snooze")).toBe(true);
		expect(host.revertible("rename")).toBe(false);
		expect(() => validateDeclarations({ views: {}, actions: { a: { effect: "write", revertible: "yes" } }, forms: {} })).toThrow("declarations.actions.a.revertible");
		expect(() => validateDeclarations({ views: {}, actions: { a: { effect: "write", revert: "yes" } }, forms: {} })).toThrow("declarations.actions.a.revert");
		// Both spellings may be given, but not differently.
		expect(() => validateDeclarations({ views: {}, actions: { a: { effect: "write", revertible: true, revert: true } }, forms: {} })).not.toThrow();
		expect(() => validateDeclarations({ views: {}, actions: { a: { effect: "write", revertible: false, revert: true } }, forms: {} })).toThrow("declarations.actions.a.revertible");
	});

	test("the older revert: true still declares an action revertible", async () => {
		const { host } = plugin({ actions: { snooze: { effect: "write", revert: true }, rename: { effect: "write" } } });
		await host.hello();
		expect(host.declarations.actions.snooze).toEqual({ effect: "write", revertible: true, revert: true });
		expect(host.revertible("snooze")).toBe(true);
		// A host reading what an older SDK sent (only `revert`) treats it the same.
		expect(isRevertible({ effect: "write", revert: true })).toBe(true);
		expect(isRevertible({ effect: "write", revertible: true })).toBe(true);
		expect(isRevertible({ effect: "write", revertible: false })).toBe(false);
		expect(isRevertible({ effect: "write" })).toBe(false);
		expect(isRevertible(undefined)).toBe(false);
	});

	test("puts a record back and reports what changed, with toasts tagged by the revert", async () => {
		const { host, state } = plugin();
		await host.hello();
		const done = await host.event("screen:main", "snooze", { rowId: "12" });
		const back = await host.revert({ row: "12", name: "snooze", field: "Snoozed", from: "No", to: "Yes", revert: done.records[0].revert, seq: 7, at: 1 });
		expect(back).toMatchObject({ handled: true, records: [{ row: "12", field: "Snoozed", from: "Yes", to: "No", revert: { snoozed: true } }] });
		expect(back.toasts.map((t) => t.text)).toEqual(["Woke it up"]);
		expect(state.snoozed).toBe(false);
		expect(state.reverts[0]).toEqual({ kind: "change", surface: "screen:main", seq: 7, at: 1, row: "12", name: "snooze", field: "Snoozed", from: "No", to: "Yes", revert: { snoozed: false } });
		expect(host.invalid).toEqual([]);
	});

	test("InvalidInput refuses (not handled, with its message); other errors fail; false and no handler refuse", async () => {
		const { host } = plugin();
		await host.hello();
		expect(await host.revert({ row: "12", name: "snooze", revert: { snoozed: false } })).toMatchObject({ handled: false, error: "#12 moved again since.", records: [] });
		const failing = plugin({
			onRevert(_r, ctx) {
				ctx.recorded({ row: "12", field: "Half" });
				throw new Error("disk full");
			},
		});
		await failing.host.hello();
		expect(await failing.host.revert({ row: "12", name: "snooze", revert: {} })).toMatchObject({ handled: true, error: "disk full", records: [{ row: "12", field: "Half" }] });
		const declining = plugin({ onRevert: () => false });
		await declining.host.hello();
		expect(await declining.host.revert({ row: "12", name: "snooze", revert: {} })).toMatchObject({ handled: false, records: [] });
		const none = plugin({ onRevert: undefined });
		await none.host.hello();
		expect(await none.host.revert({ row: "12", name: "snooze", revert: {} })).toMatchObject({ handled: false, error: "this plugin can't revert changes" });
	});
});

describe("the protocol's additions", () => {
	test("a result's records never cost the result: malformed ones are dropped by checkRecords", () => {
		expect(() => validateMessage({ type: "result", id: "e1", handled: true, records: "not a list" })).not.toThrow();
		expect(checkRecords("not a list")).toEqual({ records: [], problems: ["records isn't a list"] });
		expect(checkRecords([{ row: "1", extra: true, sensitive: false }])).toEqual({ records: [{ row: "1" }], problems: [] });
		expect(checkRecords([{ row: "1", revert: { at: 1, list: [1, "a"] } }]).records[0].revert).toEqual({ at: 1, list: [1, "a"] });
		// rowTitle: text on one line, cut like from and to; empty or not text drops the record.
		expect(checkRecords([{ row: "settings", rowTitle: "  Upkeep\n settings " }]).records).toEqual([{ row: "settings", rowTitle: "Upkeep settings" }]);
		expect(checkRecords([{ row: "1", rowTitle: "x".repeat(RECORD_LIMITS.text + 10) }]).records[0].rowTitle).toHaveLength(RECORD_LIMITS.text);
		expect(checkRecords([{ row: "1", rowTitle: " " }, { row: "2", rowTitle: 3 }])).toEqual({ records: [], problems: ["records[0] has a rowTitle that isn't text", "records[1] has a rowTitle that isn't text"] });
		expect(checkRecords([{ row: "x".repeat(257) }]).problems).toEqual(["records[0] needs a row of 1–256 characters"]);
		expect(checkRecords([{ row: "1", from: 3 }]).problems).toEqual(["records[0] has a from or to that isn't text"]);
	});

	test("keys a host doesn't know are ignored: an older host's schemas take results and declarations with them", () => {
		// The validators ignore unknown keys, as protocol 3 hosts before per-record history did.
		expect(() => validateMessage({ type: "result", id: "e1", handled: true, records: [{ row: "1" }], somethingNewer: { x: 1 } })).not.toThrow();
		expect(() => validateDeclarations({ views: {}, actions: { a: { effect: "write", revertible: true, revert: true, newer: 1 } }, forms: {} })).not.toThrow();
	});

	test("the host's revert message is validated JSON the SDK reads in order with events", async () => {
		const order: string[] = [];
		const { host } = plugin({
			onEvent(_s, name) {
				order.push(name);
			},
			onRevert(record) {
				order.push(`revert:${record.row}`);
			},
		});
		await host.hello();
		await Promise.all([host.event("screen:main", "a", {}), host.revert({ row: "12", name: "snooze", revert: null }), host.event("screen:main", "b", {})]);
		expect(order).toEqual(["a", "revert:12", "b"]);
	});
});
