// Capability `ui.lazy-panes`: row drawers sent only for the rows someone may look at.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PANE_ROWS, PluginHost } from "../src/bun/host";
import { PERSON } from "../src/shared/protocol";
import { AgentCore } from "../src/bun/agent/core";
import { ACTION_SOUND_DEFAULTS, NOTIFY_DEFAULTS, CHIME_DEFAULTS, declaredAccess, type AgentSettings } from "../src/shared/agents";
import { lazyPane, type Node, type Row } from "../src/sdk";
import { fakeHost } from "../src/sdk/testing";
import { CAPABILITIES } from "../src/shared/package";
import { validateTree } from "../src/shared/validation";
import { checkEvent, undeclared } from "../src/shared/actions";
import { treeText } from "../src/bun/agent/serialize";

type Table = Extract<Node, { type: "table" }>;
const rowsOf = (tree: Node | undefined): Row[] => ((tree as { children?: Node[] })?.children?.[0] as Table).rows;
const drawer = (id: string): Node[] => [{ type: "text", text: `about ${id}` }];

function plugin(opts: { built?: string[]; reuse?: boolean; failing?: string } = {}) {
	let cached: Row[] | null = null;
	const rows = () =>
		["1", "2", "3"].map(
			(id): Row => ({
				id,
				cells: { name: `Task ${id}` },
				pane: lazyPane(() => {
					if (id === opts.failing) throw new Error("no drawer today");
					opts.built?.push(id);
					return drawer(id);
				}),
				...(id === "1" && { children: [{ id: "1a", cells: { name: "Sub" }, pane: lazyPane(() => (opts.built?.push("1a"), drawer("1a"))) }] }),
			}),
		);
	return fakeHost({
		render: {
			"screen:main": () => ({
				type: "page",
				children: [{ type: "table", id: "tasks", columns: [{ key: "name", title: "Name" }], rows: opts.reuse ? (cached ??= rows()) : rows() }],
			}),
		},
	});
}

test("rows go without their drawers until the host asks; then just those come", async () => {
	const built: string[] = [];
	const host = plugin({ built });
	await host.hello();
	await host.open("screen:main");
	expect(built).toEqual([]);
	expect(rowsOf(host.tree("screen:main")).map((r) => ({ id: r.id, lazy: r.lazyPane, pane: r.pane }))).toEqual([
		{ id: "1", lazy: true, pane: undefined },
		{ id: "2", lazy: true, pane: undefined },
		{ id: "3", lazy: true, pane: undefined },
	]);
	expect(rowsOf(host.tree("screen:main"))[0].children?.[0]).toMatchObject({ id: "1a", lazyPane: true });
	expect("pane" in rowsOf(host.tree("screen:main"))[1]).toBe(false);

	await host.panes("screen:main", { tasks: ["2", "1a"] });
	expect(built.sort()).toEqual(["1a", "2"]);
	const rows = rowsOf(host.tree("screen:main"));
	expect(rows[1]).toMatchObject({ id: "2", lazyPane: true, pane: drawer("2") });
	expect(rows[0].children?.[0].pane).toEqual(drawer("1a"));
	expect(rows[0].pane).toBeUndefined();
	expect(() => validateTree(host.tree("screen:main"))).not.toThrow();
	expect(host.invalid).toEqual([]);

	// Each ask replaces the last; another table's ids don't count.
	await host.panes("screen:main", { other: ["3"] });
	expect(rowsOf(host.tree("screen:main")).every((r) => r.pane === undefined)).toBe(true);
	host.close();
});

test("each instance has its own ask, forgotten when it closes", async () => {
	const host = plugin();
	await host.hello();
	await host.open("screen:main");
	await host.open("screen:main", "agent:a:main");
	await host.panes("screen:main", { tasks: ["3"] }, "agent:a:main");
	expect(rowsOf(host.tree("screen:main", "agent:a:main"))[2].pane).toEqual(drawer("3"));
	expect(rowsOf(host.tree("screen:main"))[2].pane).toBeUndefined();
	await host.closeInstance("screen:main", "agent:a:main");
	await host.open("screen:main", "agent:a:main");
	expect(rowsOf(host.tree("screen:main", "agent:a:main"))[2].pane).toBeUndefined();
	host.close();
});

test("a plugin that reuses its rows keeps their drawers across renders", async () => {
	const host = plugin({ reuse: true });
	await host.hello();
	await host.open("screen:main");
	await host.panes("screen:main", { tasks: ["1"] });
	expect(rowsOf(host.tree("screen:main"))[0].pane).toEqual(drawer("1"));
	await host.panes("screen:main", { tasks: ["2"] });
	expect(rowsOf(host.tree("screen:main"))[0].pane).toBeUndefined();
	expect(rowsOf(host.tree("screen:main"))[1].pane).toEqual(drawer("2"));
	host.close();
});

test("a drawer that fails shows why in its place, and the rest of the screen renders", async () => {
	const host = plugin({ failing: "2" });
	await host.hello();
	await host.open("screen:main");
	await host.panes("screen:main", { tasks: ["2"] });
	const rows = rowsOf(host.tree("screen:main"));
	expect(rows[1].pane?.[0]).toMatchObject({ type: "empty", title: "These details failed to render", description: "no drawer today" });
	expect(rows).toHaveLength(3);
	host.close();
});

test("a host without the capability gets every drawer, as with a plain pane", async () => {
	const built: string[] = [];
	const host = plugin({ built });
	await host.hello(CAPABILITIES.filter((c) => c !== "ui.lazy-panes"));
	await host.open("screen:main");
	const rows = rowsOf(host.tree("screen:main"));
	expect(rows.map((r) => r.pane)).toEqual([drawer("1"), drawer("2"), drawer("3")]);
	expect(rows.some((r) => "lazyPane" in r)).toBe(false);
	expect(rows[0].children?.[0].pane).toEqual(drawer("1a"));
	expect(built.sort()).toEqual(["1", "1a", "2", "3"]);
	host.close();
});

test("validation takes lazyPane as a boolean only", () => {
	const tree = (lazyPane: unknown) => ({ type: "table", id: "t", columns: [{ key: "a", title: "A" }], rows: [{ id: "1", cells: { a: "x" }, lazyPane }] });
	expect(() => validateTree(tree(true))).not.toThrow();
	expect(() => validateTree(tree("yes"))).toThrow();
});

describe("the host asks for the union of every screen's and agent's rows (the lazy fixture)", () => {
	const data = mkdtempSync(join(tmpdir(), "toolbelt-lazy-"));
	let host: PluginHost | undefined;
	afterEach(async () => {
		if (host) await host.stopPlugin("lazy");
		host = undefined;
	});
	const drawers = (instance?: string) => (JSON.stringify(host!.snapshot("lazy", "screen:main", instance)?.tree ?? null).match(/drawer of r\d+/g) ?? []).map((t) => t.slice(10)).sort();
	async function until<T>(check: () => T | undefined | false, ms = 5000): Promise<T> {
		const end = Date.now() + ms;
		while (Date.now() < end) {
			const v = check();
			if (v) return v;
			await Bun.sleep(20);
		}
		throw new Error("timed out");
	}

	test("screens' asks add up; one dropping its ask keeps the others'; a restart asks again", async () => {
		const sent: unknown[] = [];
		host = new PluginHost({ dirs: [join(import.meta.dir, "fixtures", "lazy-panes", "lazy")], bun: process.execPath, host: { name: "test", version: "0" }, data, diagnostic: (_p, kind, msg) => kind === "host-message" && (msg as { type?: string })?.type === "panes" && sent.push(msg) });
		host.subscribe({ plugins: () => {}, tree: () => {}, toast: () => {} });
		host.start();
		await until(() => host!.list()[0]?.state === "running");
		host.open("lazy", "screen:main");
		await until(() => host!.snapshot("lazy", "screen:main")?.tree);
		expect(drawers()).toEqual([]);
		host.setPanes("lazy", "screen:main", PERSON, "view:1", { items: ["r1", "r2"] });
		host.setPanes("lazy", "screen:main", PERSON, "view:2", { items: ["r2", "r150"] });
		await until(() => drawers().length === 3);
		expect(drawers()).toEqual(["r1", "r150", "r2"]);
		host.setPanes("lazy", "screen:main", PERSON, "view:1", null);
		await until(() => drawers().length === 2);
		expect(drawers()).toEqual(["r150", "r2"]);
		// The same union again sends nothing.
		const before = sent.length;
		host.setPanes("lazy", "screen:main", PERSON, "view:2", { items: ["r150", "r2"] });
		expect(sent.length).toBe(before);
		await host.restart("lazy");
		await until(() => drawers().length === 2);
		expect(drawers()).toEqual(["r150", "r2"]);
	});

	test("an agent instance asks on its own, and a closed one forgets", async () => {
		host = new PluginHost({ dirs: [join(import.meta.dir, "fixtures", "lazy-panes", "lazy")], bun: process.execPath, host: { name: "test", version: "0" }, data });
		host.subscribe({ plugins: () => {}, tree: () => {}, toast: () => {} });
		host.start();
		await until(() => host!.list()[0]?.state === "running");
		host.open("lazy", "screen:main");
		host.open("lazy", "screen:main", "agent:x:main", {});
		await until(() => host!.snapshot("lazy", "screen:main", "agent:x:main")?.tree);
		host.setPanes("lazy", "screen:main", "agent:x:main", "agent", { items: ["r7"] });
		await until(() => drawers("agent:x:main").length === 1);
		expect(drawers()).toEqual([]);
		// At most PANE_ROWS of one table.
		host.setPanes("lazy", "screen:main", PERSON, "view:1", { items: Array.from({ length: 100 }, (_, i) => `r${i}`) });
		await until(() => drawers().length === PANE_ROWS);
		host.close("lazy", "screen:main", "agent:x:main");
		host.open("lazy", "screen:main", "agent:x:main", {});
		await Bun.sleep(150);
		expect(drawers("agent:x:main")).toEqual([]);
	});
});

test("agents read a row's drawer, and the first rows' with details, by asking for them", async () => {
	const data = mkdtempSync(join(tmpdir(), "toolbelt-lazy-agent-"));
	const host = new PluginHost({ dirs: [join(import.meta.dir, "fixtures", "lazy-panes", "lazy")], bun: process.execPath, host: { name: "test", version: "0" }, data });
	host.subscribe({ plugins: () => {}, tree: () => {}, toast: () => {} });
	host.start();
	try {
		for (let i = 0; i < 250 && host.list()[0]?.state !== "running"; i++) await Bun.sleep(20);
		let settings: AgentSettings = { enabled: true, access: {}, grants: [], writeGrants: [], chime: CHIME_DEFAULTS, actionSound: ACTION_SOUND_DEFAULTS, notify: NOTIFY_DEFAULTS };
		const core = new AgentCore({
			host,
			settings: () => settings,
			save: (next) => (settings = next),
			app: () => ({ name: "ToolBelt", version: "9.9.9", channel: "test", developmentProfile: null }),
			installed: () => host.list().map((p) => ({ id: p.manifest.id, name: p.manifest.name, version: p.manifest.version, enabled: true, declared: declaredAccess(p.manifest) })),
			auditFile: join(data, "agent-audit.jsonl"),
			socket: join(data, "agent.sock"),
			command: null,
			changed: () => {},
			holdMs: 200,
			renderWaitMs: 2000,
		});
		const session = core.openSession("test", "interactive");
		const one = await core.call(session, "read_screen", { plugin: "lazy", row: "r42" });
		expect(one.isError).toBeFalsy();
		expect(one.text).toContain("drawer of r42");
		const plain = await core.call(session, "read_screen", { plugin: "lazy" });
		expect(plain.text).not.toContain("drawer of");
		const details = await core.call(session, "read_screen", { plugin: "lazy", details: true });
		expect(details.text).toContain("drawer of r0");
		expect(details.text).toContain("drawer of r9");
		expect(details.text).not.toContain("drawer of r10");
		expect(details.text).toContain('read this row with row "r10" for them');
	} finally {
		await host.stopPlugin("lazy");
	}
});

describe("a section's more (ui.section-more)", () => {
	const tree = {
		type: "page",
		children: [
			{
				type: "table",
				id: "tasks",
				columns: [{ key: "name", title: "Name" }],
				sections: [{ id: "settled", label: "Settled" }, { id: "older", label: "Older", empty: "312 older tasks", more: { id: "show-older", label: "Show 100 more" } }],
				rows: [{ id: "1", group: "settled", cells: { name: "One" } }],
			},
		],
	} as unknown as Node;

	test("validates, and is offered with its table and section", () => {
		expect(() => validateTree(tree)).not.toThrow();
		expect(checkEvent(tree, "show-older", { table: "tasks", section: "older" })).not.toHaveProperty("refused");
		expect(checkEvent(tree, "show-older", { table: "tasks", section: "settled" })).toHaveProperty("refused");
		expect(undeclared(tree, { actions: {} })).toContain("show-older");
	});

	test("agents read what it shows and how to run it", () => {
		const text = treeText(tree).text;
		expect(text).toContain('Section Older (312 older tasks): "Show 100 more" shows more of its rows (action "show-older" with table "tasks")');
	});
});

test("a batch filling forms in several rows' drawers keeps every drawer until it runs", async () => {
	const data = mkdtempSync(join(tmpdir(), "toolbelt-lazy-batch-"));
	const host = new PluginHost({ dirs: [join(import.meta.dir, "fixtures", "lazy-panes", "notes")], bun: process.execPath, host: { name: "test", version: "0" }, data });
	host.subscribe({ plugins: () => {}, tree: () => {}, toast: () => {} });
	host.start();
	try {
		for (let i = 0; i < 250 && host.list()[0]?.state !== "running"; i++) await Bun.sleep(20);
		let settings: AgentSettings = { enabled: true, access: {}, grants: [], writeGrants: [], chime: CHIME_DEFAULTS, actionSound: ACTION_SOUND_DEFAULTS, notify: NOTIFY_DEFAULTS };
		const core = new AgentCore({
			host,
			settings: () => settings,
			save: (next) => (settings = next),
			app: () => ({ name: "ToolBelt", version: "9.9.9", channel: "test", developmentProfile: null }),
			installed: () => host.list().map((p) => ({ id: p.manifest.id, name: p.manifest.name, version: p.manifest.version, enabled: true, declared: declaredAccess(p.manifest) })),
			auditFile: join(data, "agent-audit.jsonl"),
			socket: join(data, "agent.sock"),
			command: null,
			changed: () => {},
			holdMs: 200,
			renderWaitMs: 2000,
			person: { devices: () => [{ name: "Mac", kind: "mac", showing: true }], openWindow() {}, navigate() {}, view: () => ({}), setView() {} },
		});
		const session = core.openSession("test", "interactive");
		const pending = core.call(session, "run_batch", { plugin: "notes", steps: ["a", "b", "c"].map((row) => ({ row, values: { Note: `note ${row}` } })) });
		let asked = core.state().approvals.find((a) => a.change);
		for (let i = 0; i < 200 && !asked; i++) await Bun.sleep(20), (asked = core.state().approvals.find((a) => a.change));
		expect(asked?.change?.steps).toHaveLength(3);
		core.handle({ operation: "answer", id: asked!.id, allow: true, scope: "once" }, () => {});
		const result = await pending;
		expect(result.isError).toBeFalsy();
		expect(result.text).toContain("Done: all 3 steps ran in Notes.");
		const read = await core.call(session, "read_screen", { plugin: "notes", acting: true, details: true });
		for (const row of ["a", "b", "c"]) expect(read.text).toContain(`note ${row}`);
	} finally {
		await host.stopPlugin("notes");
	}
});
