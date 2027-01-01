// The agent interface (docs/agent-interface.md): access levels, the serializer, the core against a fake
// host, and the MCP socket and CLI end to end.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentSettings, ACTION_SOUND_DEFAULTS, NOTIFY_DEFAULTS, CHIME_DEFAULTS, declaredAccess, effectiveAccess, grantEnd } from "../src/shared/agents";
import { parseManifest, type Manifest, type Node, type ViewDeclaration, type ViewState } from "../src/shared/protocol";
import type { AgentSettings, AgentsState } from "../src/shared/agents";
import type { PluginInfo } from "../src/shared/plugin-state";
import { MASK, maskSecrets, redact, treeJson, treeText } from "../src/bun/agent/serialize";
import { fieldSpec } from "../src/bun/agent/map";
import { AgentCore, type AgentHost, type PersonDevice } from "../src/bun/agent/core";
import type { NavigationSelection } from "../src/shared/navigation";
import { AgentServer } from "../src/bun/agent/server";
import { AuditLog } from "../src/bun/agent/audit";
import { commandWarning, createAgentInterface } from "../src/bun/agent";
import { bundledSettingsFolder } from "../src/shared/variant";
import { until } from "./agent-scenarios/harness";

const manifest = (id: string, extra: Partial<Manifest> = {}): Manifest => ({
	id,
	name: id[0].toUpperCase() + id.slice(1),
	icon: "box",
	version: "1.0.0",
	protocol: 3,
	entry: "index.js",
	screens: [{ id: "main", title: "Main", default: true }, { id: "settings", title: "Settings" }],
	agent: { access: "read" },
	...extra,
});

const page = (rows: number, extra: Partial<Extract<Node, { type: "page" }>> = {}): Node => ({
	type: "page",
	summary: `${rows} things`,
	filters: [{ id: "kind", label: "Kind", options: [{ value: "a", label: "Apples" }, { value: "b", label: "Bananas" }], selected: ["a"] }],
	actions: [{ id: "refresh", label: "Refresh" }],
	children: [
		{
			type: "table",
			id: "things",
			columns: [{ key: "name", title: "Name" }, { key: "due", title: "Due" }],
			actions: [{ id: "done", label: "Done" }, { id: "gone", label: "Hidden", disabled: true }],
			sections: [{ id: "today", label: "Today" }, { id: "later", label: "Later" }],
			rows: Array.from({ length: rows }, (_, i) => ({
				id: `t${i}`,
				group: "today",
				cells: { name: `Thing ${i}`, due: { text: "", at: Date.UTC(2026, 10, 25, 12) } },
				details: [{ label: "Note", value: `note ${i}` }],
			})),
		},
		{
			type: "form",
			id: "secrets",
			title: "Secrets",
			fields: [
				{ type: "text", id: "token", label: "Token", value: "sk-123", sensitive: true },
				{ type: "environment", id: "env", label: "Env", value: [{ key: "API_KEY", value: "abc", selected: true, secret: true }, { key: "MODE", value: "dev", selected: true, secret: false }] },
			],
		},
	],
	...extra,
});

describe("access levels", () => {
	test("a declared level is the default and the most the person may allow", () => {
		expect(declaredAccess({ agent: { access: "none" } })).toBe("none");
		expect(effectiveAccess("read")).toBe("read");
		expect(effectiveAccess("read", "act")).toBe("read");
		expect(effectiveAccess("act", "none")).toBe("none");
		expect(effectiveAccess("none", "read")).toBe("none");
	});
	test("a record without a declaration (from before protocol 2) gets no access", () => {
		expect(declaredAccess({})).toBe("none");
		expect(declaredAccess({ agent: { access: "bogus" } })).toBe("none");
		expect(effectiveAccess("none", "read")).toBe("none");
	});
	test("saved settings are checked", () => {
		const grant = { client: "claude-code", granted: 1, until: 2, duration: "hour" };
		expect(agentSettings({ enabled: "yes", access: { a: "read", b: "all", c: "none" }, grants: [grant, { ...grant, duration: "forever" }, { ...grant, duration: "session" }, { client: 3 }] })).toEqual({ enabled: false, access: { a: "read", c: "none" }, grants: [grant] as never, writeGrants: [], chime: CHIME_DEFAULTS, actionSound: ACTION_SOUND_DEFAULTS, notify: NOTIFY_DEFAULTS });
		expect(agentSettings(undefined)).toEqual({ enabled: false, access: {}, grants: [], writeGrants: [], chime: CHIME_DEFAULTS, actionSound: ACTION_SOUND_DEFAULTS, notify: NOTIFY_DEFAULTS });
	});
	test("every view grant ends", () => {
		const at = new Date(2026, 10, 25, 9, 30).getTime();
		expect(grantEnd("session", at)).toBeNull();
		expect(grantEnd("hour", at)).toBe(at + 3_600_000);
		expect(grantEnd("today", at)).toBe(new Date(2026, 10, 26).getTime());
		expect(grantEnd("week", at)).toBe(at + 7 * 86_400_000);
		expect(grantEnd("month", at)).toBe(at + 30 * 86_400_000);
	});
	test("the manifest key is validated", () => {
		expect(parseManifest(manifest("x", { agent: { access: "none" } })).agent).toEqual({ access: "none" });
		expect(() => parseManifest({ ...manifest("x"), agent: { access: "write" } })).toThrow("agent.access");
		expect(() => parseManifest({ ...manifest("x"), agent: "none" })).toThrow("agent.access");
	});
});

describe("serializer", () => {
	test("masks sensitive fields and secret environment values", () => {
		const r = JSON.stringify(redact(page(1)));
		expect(r).not.toContain("sk-123");
		expect(r).not.toContain('"abc"');
		expect(r).toContain('"dev"');
		const { text } = treeText(page(1));
		expect(text).toContain(`Token: ${MASK}`);
		expect(text).toContain(`API_KEY=${MASK}`);
		expect(text).toContain("MODE=dev");
	});
	test("a pill after a title reads after it, in brackets like the one before", () => {
		const table = { type: "table", id: "t", columns: [{ key: "name", title: "Name" }], rows: [{ id: "31", cells: { name: { text: "Pay property tax", prefix: { text: "#31" }, suffix: { text: "2026", icon: "repeat" } } } }] } as const;
		expect(treeText(table as any).text).toContain("[#31] Pay property tax [2026]");
		const list = { type: "list", id: "focus", items: [{ id: "31", title: "Pay property tax", suffix: { text: "2026" } }] } as const;
		expect(treeText(list as any).text).toContain("- Pay property tax [2026]");
	});
	test("Keychain secrets say whether they're saved, never a value", () => {
		const keychain = (stored: boolean): Node => ({
			type: "form",
			id: "keys",
			fields: [
				{ type: "text", id: "key", label: "API key", value: "", secret: "openai/key", stored },
				{
					type: "environment",
					id: "env",
					label: "Env",
					secretPrefix: "env",
					value: [
						{ key: "TOKEN", value: "", selected: true, secret: true, stored },
						{ key: "REGION", value: "eu", selected: true, secret: false },
					],
				},
			],
		});
		expect(treeText(keychain(true)).text).toContain(`API key: ${MASK} (saved in Keychain)`);
		expect(treeText(keychain(true)).text).toContain(`TOKEN=${MASK}, REGION=eu`);
		expect(treeText(keychain(false)).text).toContain("API key: not set");
		expect(treeText(keychain(false)).text).toContain("TOKEN=(not set), REGION=eu");
		// JSON: a stored secret reads masked, a missing one empty; even a value a plugin slipped in is masked.
		const json = JSON.stringify(redact(keychain(true)));
		expect(json).toContain(`"secret":"openai/key","stored":true`);
		expect(json).toContain(`"value":"${MASK}"`);
		const slipped = JSON.stringify(redact({ type: "form", id: "f", fields: [{ type: "text", id: "k", label: "K", value: "sk-slipped", secret: "k" }] }));
		expect(slipped).not.toContain("sk-slipped");
		expect(JSON.stringify(redact(keychain(false)))).toContain('"key":"TOKEN","value":"","selected":true,"secret":true,"stored":false');
	});
	test("masks likely secrets in any plugin text, keeping what isn't one", () => {
		// Fake secrets are assembled at run time, so the repository's secret scan (gitleaks) doesn't flag this file.
		const fake = (...parts: string[]) => parts.join("");
		const cases: [string, string][] = [
			["node server.js --token=abc123 --port 3000", `node server.js --token=${MASK} --port 3000`],
			[fake("claude --api-key sk-ant-", "api03-", "A".repeat(24), " --resume 1234"), `claude --api-key ${MASK} --resume 1234`],
			[fake("GITHUB_TOKEN=gh", "p_", "abcdefghijklmnopqrstuvwxyz0123 gh pr list"), `GITHUB_TOKEN=${MASK} gh pr list`],
			[fake("curl -H 'Author", "ization: Bea", "rer abc.def.ghi' https://u:hunter2@example.com/x?page=1&access_token=zzz&b=2"), `curl -H 'Authorization: Bearer ${MASK}' https://u:${MASK}@example.com/x?page=1&access_token=${MASK}&b=2`],
			["psql postgres://app:s3cret@localhost/db", `psql postgres://app:${MASK}@localhost/db`],
			[fake("export AWS_SECRET_ACCESS_KEY=", "wJalrXUtn", "FEMI/K7MDENG"), `export AWS_SECRET_ACCESS_KEY=${MASK}`],
			['{"api_key": "abcd", "name": "x"}', `{"api_key": "${MASK}", "name": "x"}`],
			["password: hunter2", `password: ${MASK}`],
			[fake("key AKIA", "IOSFODNN7EXAMPLE in use"), `key ${MASK} in use`],
			// Not secrets: flags without a value, ids, settings blobs, counts and prose.
			["claude --settings '{\"permissions\":{\"allow\":[\"Bash\"]}}' --allow-dangerously-skip-permissions --session-id 1e2f", "claude --settings '{\"permissions\":{\"allow\":[\"Bash\"]}}' --allow-dangerously-skip-permissions --session-id 1e2f"],
			["--no-token-cache --verbose", "--no-token-cache --verbose"],
			["Tokens: 1200", "Tokens: 1200"],
			["Rotate your API key in Settings", "Rotate your API key in Settings"],
		];
		for (const [input, masked] of cases) expect(maskSecrets(input)).toBe(masked);
		// Applied everywhere: cells, details and JSON alike.
		const tree: Node = { type: "table", id: "p", columns: [{ key: "cmd", title: "Command" }], rows: [{ id: "1", cells: { cmd: "app --password=pw1" }, details: [{ label: "Resume with", value: "GH_TOKEN=xyz app" }] }] };
		expect(treeText(tree, { details: true }).text).not.toMatch(/pw1|xyz/);
		expect(JSON.stringify(treeJson(tree, { details: true }))).not.toMatch(/pw1|xyz/);
	});
	test("text lists sections, rows, details, enabled actions and shared view state", () => {
		const { text, viewState } = treeText(page(2), { now: Date.UTC(2026, 10, 25, 10), details: true });
		expect(text).toContain("Summary: 2 things");
		expect(text).toContain("Filter Kind: Apples");
		expect(text).toContain("Toolbar actions: Refresh");
		expect(text).toContain("Row actions: Done");
		// The disabled action "Hidden" is left out; the filter says what it hides.
		expect(text).not.toMatch(/Done, Hidden|actions: Hidden/);
		expect(text).toContain("Filter Kind: Apples (options: Apples [a], Bananas [b])");
		expect(text).toContain('Hidden by this filter: Bananas. To include them, read with view {"filters": {"kind": []}} (all) or add their values.');
		expect(text).toContain("### Today");
		expect(text).toContain("- Thing 1 · ");
		expect(text).toContain("{id: t1}");
		expect(text).toContain("Note: note 1");
		expect(text).toContain("(in 2h)");
		expect(text).toContain("Empty sections: Later");
		expect(viewState).toEqual(['filter "Kind" = Apples']);
		// Details are left out unless asked for, and the result says how to get them.
		const lean = treeText(page(2)).text;
		expect(lean).not.toContain("note 1");
		expect(lean).toContain("(rows' details left out: pass details: true to include them)");
		expect(treeText(page(2), { details: false }).text).toBe(lean);
	});
	test("rows in sub-sections sit under their parent; empty sub-sections name it", () => {
		const tree: Node = {
			type: "table",
			id: "t",
			columns: [{ key: "name", title: "Name" }],
			sections: [{ id: "up", label: "Upcoming", sections: [{ id: "week", label: "This week" }, { id: "later", label: "Later" }] }, { id: "done", label: "Done" }],
			rows: [{ id: "a", group: "week", cells: { name: "Alpha" } }],
		};
		const { text } = treeText(tree);
		expect(text).toContain("### Upcoming › This week\n- Alpha");
		expect(text).toContain("Empty sections: Upcoming › Later, Done");
	});
	test("pages long tables in text and JSON", () => {
		const first = treeText(page(250)).text;
		expect(first).toContain("Thing 49 ");
		expect(first).not.toContain("Thing 50 ");
		expect(first).toContain('(showing rows 1–50 of 250; read again with table "things" and offset 50 for more)');
		const next = treeText(page(250), { table: "things", offset: 200, maxRows: 100 }).text;
		expect(next).toContain("Thing 249 ");
		expect(next).not.toContain("Thing 199 ");
		const json = treeJson(page(250), { maxRows: 10 }) as Extract<Node, { type: "page" }>;
		const table = json.children[0] as Extract<Node, { type: "table" }> & { paging?: unknown };
		expect(table.rows).toHaveLength(10);
		expect(table.paging).toEqual({ offset: 0, total: 250, next: 10 });
	});
	test("max_rows counts child rows; top-level rows stay whole except a first one that can't fit", () => {
		const tree = (children: number, rows = 3): Node => ({
			type: "table",
			id: "procs",
			columns: [{ key: "name", title: "Name" }],
			rows: Array.from({ length: rows }, (_, i) => ({
				id: `p${i}`,
				cells: { name: `Parent ${i}` },
				children: Array.from({ length: children }, (_, j) => ({ id: `p${i}c${j}`, cells: { name: `Child ${i}.${j}` } })),
			})),
		});
		// One process tree bigger than the page: the parent and as many children as fit.
		const big = treeText(tree(48), { maxRows: 5 }).text;
		expect(big.match(/\{id: /g)).toHaveLength(5);
		expect(big).toContain("Child 0.3");
		expect(big).not.toContain("Child 0.4");
		expect(big).toContain("## Table procs: 3 rows (147 with nested rows)");
		expect(big).toContain('  (44 more rows under this one not listed; read again with table "procs", parent "p0" and offset 4 to page them)');
		expect(big).toContain('(showing rows 1–1 of 3 (offsets count top-level rows; max_rows counts nested rows too); read again with table "procs" and offset 1 for more)');
		// Smaller trees come whole: two of four rows each fit in 10.
		const whole = treeText(tree(3), { maxRows: 10 }).text;
		expect(whole).toContain("Child 1.2");
		expect(whole).not.toContain("Parent 2");
		expect(whole).not.toContain("more rows under");
		expect(whole).toContain("offset 2 for more");
		const json = treeJson(tree(48), { maxRows: 5 }) as Extract<Node, { type: "table" }> & { paging: unknown };
		expect(json.rows).toHaveLength(1);
		expect(json.rows[0]).toMatchObject({ omittedChildren: 44 });
		expect(json.rows[0].children).toHaveLength(4);
		expect(json.paging).toEqual({ offset: 0, total: 3, next: 1 });
	});
	test("a result over its size budget stops at a row boundary, names where to resume, and loses no table", () => {
		const big: Node = {
			type: "page",
			children: [
				{ type: "table", id: "procs", columns: [{ key: "name", title: "Name" }], rows: Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, cells: { name: `Proc ${i}` }, details: [{ label: "Command", value: `/usr/bin/thing --flag ${"x".repeat(400)} end${i}` }] })) },
				{ type: "table", id: "kept", columns: [{ key: "name", title: "Name" }], rows: [{ id: "k", cells: { name: "Kept one" }, details: [{ label: "Note", value: "z".repeat(1000) }] }] },
			],
		};
		const { text } = treeText(big, { budget: 4000, details: true });
		expect(text.length).toBeLessThan(4600);
		const stop = text.match(/\(showing rows 1–(\d+) of 40: the result reached its size limit; read again with table "procs" and offset (\d+), or pass details: false for shorter rows\)/);
		expect(stop).not.toBeNull();
		expect(stop![1]).toBe(stop![2]);
		const last = Number(stop![2]) - 1;
		// The last row shown is complete, details and all; the next one is absent.
		expect(text).toContain(`end${last}`);
		expect(text).not.toContain(`Proc ${last + 1} `);
		// A later table is still announced, with how to read it.
		expect(text).toContain("## Table kept: 1 row");
		expect(text).toContain('(1 row not listed: the result reached its size limit; read again with table "kept" and offset 0)');
		// Resuming continues where it stopped.
		expect(treeText(big, { budget: 4000, details: true, table: "procs", offset: last + 1 }).text).toContain(`Proc ${last + 1} `);
	});
	test("content outside tables is cut at a line boundary, saying where", () => {
		const tree: Node = { type: "markdown", text: Array.from({ length: 400 }, (_, i) => `line ${i} ${"y".repeat(30)}`).join("\n") };
		const { text } = treeText(tree, { budget: 2000 });
		expect(text.length).toBeLessThan(2200);
		const lines = text.split("\n");
		expect(lines.at(-1)).toMatch(/^\(truncated after line \d+ of \d+ at the result's size limit; read one table at a time with table and offset\)$/);
		expect(lines.slice(0, -1).every((l) => /^line \d+ y{30}$/.test(l))).toBe(true);
	});
	test("JSON is cut to its size budget at row boundaries, with where to resume", () => {
		const tree = page(500);
		const json = treeJson(tree, { maxRows: 500, budget: 20_000 }) as Extract<Node, { type: "page" }>;
		expect(JSON.stringify(json).length).toBeLessThanOrEqual(20_000);
		const table = json.children[0] as Extract<Node, { type: "table" }> & { paging: { offset: number; total: number; next: number; reason: string } };
		expect(table.rows.length).toBeGreaterThan(10);
		expect(table.paging).toEqual({ offset: 0, total: 500, next: table.rows.length, reason: "size" });
		expect(table.rows.at(-1)!.id).toBe(`t${table.rows.length - 1}`);
		// The form after the table is kept whole.
		expect(JSON.stringify(json.children[1])).toContain('"Secrets"');
	});
	test("JSON leaves out visual-only fields but never plugin data named like them", () => {
		const tree: Node = {
			type: "table",
			id: "t",
			columns: [{ key: "icon", title: "Icon", width: 40 }, { key: "width", title: "Width" }],
			actions: [{ id: "open", label: "Open", icon: "external-link", key: "o" }],
			rows: [{ id: "a", cells: { icon: "🙂", width: { text: "12 cm", strong: "12" } } }],
		};
		const json = JSON.stringify(treeJson(tree));
		expect(json).not.toContain("external-link");
		expect(json).not.toContain('"width":40');
		expect(json).not.toContain('"strong"');
		expect(json).toContain('"cells":{"icon":"🙂","width":{"text":"12 cm"}}');
		expect(json).toContain('"label":"Open"');
	});
	test("an offset past the end says so instead of calling sections empty", () => {
		const text = treeText(page(13), { table: "things", offset: 50 }).text;
		expect(text).toContain("## Table things: 13 rows");
		expect(text).toContain("(offset 50 is past the end: there are 13 rows; offsets start at 0)");
		expect(text).not.toContain("Empty sections");
		expect(text).not.toContain("Thing 0");
		// Paging part-way doesn't claim sections are empty either: rows before the offset weren't looked at.
		expect(treeText(page(13), { table: "things", offset: 5 }).text).not.toContain("Empty sections");
	});
	test("max_rows 0 gives each table's size and columns without rows", () => {
		const text = treeText(page(13), { maxRows: 0 }).text;
		expect(text).toContain("## Table things: 13 rows");
		expect(text).toContain("Columns: Name · Due");
		expect(text).toContain("(13 rows not listed: max_rows is 0)");
		expect(text).not.toContain("Thing 0");
		expect(text).not.toContain("Empty sections");
	});
	test("details: false leaves rows' details, stats and panes out of JSON too, at every depth", () => {
		const tree: Node = {
			type: "table",
			id: "t",
			columns: [{ key: "name", title: "Name" }],
			rows: [{
				id: "a",
				cells: { name: "Alpha" },
				details: [{ label: "Note", value: "secret plan" }],
				stats: [{ label: "CPU", value: "3%" }],
				pane: [{ type: "text", text: "pane body" }],
				children: [{ id: "a1", cells: { name: "Child" }, details: [{ label: "Note", value: "child note" }] }],
			}],
		};
		const lean = JSON.stringify(treeJson(tree, { details: false }));
		expect(lean).toContain('"Alpha"');
		expect(lean).toContain('"Child"');
		for (const gone of ["secret plan", "3%", "pane body", "child note"]) expect(lean).not.toContain(gone);
		expect(JSON.stringify(treeJson(tree))).toBe(lean);
		expect(JSON.stringify(treeJson(tree, { details: true }))).toContain("child note");
	});
	test("JSON times get an ISO 8601 copy", () => {
		const at = Date.UTC(2026, 10, 25, 12);
		const json = JSON.stringify(treeJson(page(1)));
		expect(json).toContain(`"at":${at},"atIso":"2026-11-25T12:00:00.000Z"`);
	});
	test("multi-line values stay on their line and indentation", () => {
		const tree: Node = {
			type: "page",
			children: [
				{
					type: "table",
					id: "t",
					columns: [{ key: "cmd", title: "Command" }],
					rows: [{
						id: "a",
						cells: { cmd: "bash -c '\nexec \"$@\"' t3" },
						pane: [{ type: "timeline", id: "updates", entries: [{ id: "e", at: Date.UTC(2026, 10, 25), text: "first line\nsecond line" }] }],
					}],
				},
				{ type: "log", id: "log", lines: [{ text: "one\ntwo" }] },
			],
		};
		const lines = treeText(tree, { details: true }).text.split("\n");
		// " ⏎ ", not "/": commands and paths are full of slashes.
		expect(lines.find((l) => l.includes("bash -c"))).toContain("bash -c ' ⏎ exec \"$@\"' t3");
		expect(lines.find((l) => l.includes("first line"))).toMatch(/^ {4}- .*first line ⏎ second line$/);
		expect(lines).toContain("  one ⏎ two");
		// No line starts a value's continuation at column 0.
		expect(lines.some((l) => /^(second line|exec|two)/.test(l))).toBe(false);
	});
	test("headings leave out the plugin's internal ids and repeated section names", () => {
		const tree: Node = {
			type: "page",
			children: [
				{
					type: "table",
					id: "tasks",
					columns: [{ key: "name", title: "Name" }],
					sections: [{ id: "progressing", label: "Progressing", sections: [{ id: "doing", label: "Progressing" }, { id: "watching", label: "Watching" }] }],
					rows: [{ id: "a", group: "doing", cells: { name: "Alpha" }, pane: [{ type: "form", id: "task", fields: [{ type: "text", id: "desc", label: "", value: "the description" }, { type: "text", id: "who", label: "Owner", value: "Ann" }] }] }],
				},
				{ type: "timeline", id: "updates", entries: [] },
			],
		};
		const text = treeText(tree, { details: true }).text;
		// The table id stays: it is what `table` pages.
		expect(text).toContain("## Table tasks: 1 row");
		expect(text).toContain("### Progressing\n- Alpha");
		expect(text).not.toContain("Progressing › Progressing");
		expect(text).toContain("Empty sections: Progressing › Watching");
		// An untitled form gets no heading.
		expect(text).toContain("{id: a}\n    - the description\n    - Owner: Ann");
		expect(text).toContain("    - Owner: Ann");
		expect(text).toContain("## Timeline: 0 entries");
		for (const id of ["Form task", "desc:", "Timeline updates"]) expect(text).not.toContain(id);
	});
	test("a field with neither label nor value, and a count beside an empty message, are left out", () => {
		const tree: Node = {
			type: "stack",
			children: [
				{ type: "form", id: "task", fields: [{ type: "text", id: "desc", label: "", value: "" }, { type: "text", id: "notes", label: "Notes", value: "" }] },
				{ type: "timeline", id: "updates", entries: [], empty: { title: "No updates yet" } },
				{ type: "list", id: "l", items: [], empty: { title: "Nothing here" } },
			],
		};
		const text = treeText(tree).text;
		expect(text).toBe("- Notes: \n\n## Timeline\n(empty: No updates yet)\n\n## List\n(empty: Nothing here)");
	});
	test("a card's pinned nodes and its description's time read like the rest of it", () => {
		const now = new Date(2026, 11, 6, 15, 0).getTime();
		const tree: Node = {
			type: "card",
			id: "updates",
			title: "Updates",
			collapsible: true,
			description: "2 updates · latest",
			descriptionAt: now - 3 * 3_600_000,
			pinned: [{ type: "text", text: "Write below" }],
			children: [{ type: "text", text: "First update" }],
		};
		expect(treeText(tree, { now }).text).toBe("## Updates — 2 updates · latest 2026-12-06 12:00 (3h ago)\nWrite below\nFirst update");
	});
	test("a long value already on the row line, or on the parent's, isn't repeated in details", () => {
		const cmd = "/Applications/T3 Code.app/Contents/MacOS/T3 Code --type=renderer --lang=en-US";
		const tree: Node = {
			type: "table",
			id: "procs",
			columns: [{ key: "name", title: "Process" }],
			rows: [{
				id: "p",
				cells: { name: cmd },
				details: [{ label: "Command", value: cmd }, { label: "PID", value: "41" }],
				children: [
					{ id: "c", cells: { name: "helper" }, details: [{ section: "Process", label: "Part of", value: cmd }, { label: "PID", value: "41" }] },
				],
			}],
		};
		const text = treeText(tree, { details: true }).text;
		expect(text.split(cmd).length - 1).toBe(1);
		// Short values are kept even when they match: "41" may be a different fact.
		expect(text.match(/PID: 41/g)).toHaveLength(2);
	});
	test("parent pages one row's children, in text and JSON", () => {
		const tree: Node = {
			type: "table",
			id: "procs",
			columns: [{ key: "name", title: "Name" }],
			rows: [
				{ id: "a", cells: { name: "Alpha" } },
				{ id: "b", cells: { name: "Beta" }, children: [{ id: "b1", cells: { name: "Beta child" }, children: Array.from({ length: 30 }, (_, i) => ({ id: `g${i}`, cells: { name: `Grandchild ${i}` } })) }] },
			],
		};
		const text = treeText(tree, { table: "procs", parent: "b1", offset: 10, maxRows: 5 }).text;
		expect(text).toContain("## Table procs, rows under b1: 30 rows");
		expect(text).toContain("Grandchild 10 ");
		expect(text).toContain("Grandchild 14 ");
		expect(text).not.toContain("Grandchild 15 ");
		expect(text).not.toContain("Alpha");
		expect(text).toContain('(showing rows 11–15 of 30; read again with table "procs", parent "b1" and offset 15 for more)');
		const json = treeJson(tree, { table: "procs", parent: "b1", offset: 28 }) as Extract<Node, { type: "table" }> & { paging: unknown };
		expect(json.rows.map((r) => r.id)).toEqual(["g28", "g29"]);
		expect(json.paging).toEqual({ offset: 28, total: 30, next: null, parent: "b1" });
	});
	test("a resource read's hints name the URI to read next", () => {
		const text = treeText(page(80), { resource: "toolbelt://screens/desk/tasks", budget: 3000, details: true }).text;
		expect(text).toMatch(/read toolbelt:\/\/screens\/desk\/tasks\?table=things&offset=\d+, or add details=false for shorter rows\)/);
		expect(text).not.toContain("read again with table");
		const lean = treeText(page(80), { resource: "toolbelt://screens/desk/tasks", budget: 3000 }).text;
		expect(lean).toContain("(rows' details left out: add details=true to include them)");
	});
	test("a row lists its own actions when it allows fewer, and details don't repeat its cells", () => {
		const tree: Node = {
			type: "table",
			id: "t",
			columns: [{ key: "name", title: "Name" }, { key: "cpu", title: "CPU" }],
			actions: [{ id: "archive", label: "Archive" }, { id: "unarchive", label: "Unarchive" }, { id: "read", label: "Mark read" }],
			rows: [
				{ id: "a", cells: { name: "Alpha", cpu: "3%" }, actions: ["archive", "read"], stats: [{ label: "CPU", value: "3%" }, { label: "Threads", value: "3%" }] },
				{ id: "b", cells: { name: "Beta", cpu: "1%" }, actions: ["archive", "unarchive", "read"] },
				{ id: "c", cells: { name: "Gamma", cpu: "0%" } },
			],
		};
		const text = treeText(tree, { details: true }).text;
		expect(text).toContain("Row actions: Archive, Unarchive, Mark read (a row that allows fewer lists its own)");
		expect(text).toContain("{id: a} (actions: Archive, Mark read)");
		expect(text).toMatch(/\{id: b\}\n/);
		expect(text).toMatch(/\{id: c\}$/);
		// The CPU stat repeats the CPU cell; Threads has the same value but is another fact.
		expect(text).not.toContain("CPU: 3%");
		expect(text).toContain("Threads: 3%");
		// Without details, a row's own actions are left out with them, and the table says so.
		const lean = treeText(tree).text;
		expect(lean).toContain("Row actions: Archive, Unarchive, Mark read (a row may allow fewer: pass details: true to list each row's own)");
		expect(lean).not.toContain("(actions:");
	});
	test("a row's drawer leaves out empty values and what the row line or its section already shows", () => {
		const keys = [{ key: "p", label: "Project" }, { key: "rel", label: "Related to" }];
		const tree: Node = {
			type: "table",
			id: "tasks",
			columns: [{ key: "name", title: "Task" }],
			sections: [{ id: "inbox", label: "Inbox" }],
			rows: [{
				id: "1",
				group: "inbox",
				cells: { name: { text: "Renew passport", sub: "Photos are in the drawer." } },
				pane: [
					{
						type: "form",
						id: "task",
						fields: [
							{ type: "text", id: "name", label: "Name", value: "Renew passport" },
							{ type: "select", id: "state", label: "Workflow", value: "inbox", options: [{ value: "inbox", label: "Inbox" }, { value: "done", label: "Done" }] },
							{ type: "datetime", id: "due", label: "Due", value: "", placeholder: "No due date" },
							{ type: "tags", id: "labels", label: "Labels", value: [{ key: "p", value: "Home" }, { key: "rel", value: "Paulo, TwoImpulse" }], keys },
							{ type: "tags", id: "related", label: "Related", value: [], keys },
							{ type: "textarea", id: "desc", label: "", value: "Photos are in the drawer." },
							{ type: "text", id: "owner", label: "Owner", value: "Ann" },
						],
					},
					{ type: "text", text: "Photos are in the drawer." },
					{ type: "card", id: "updates", title: "Updates · 2", children: [
						{ type: "composer", id: "add", action: { id: "add", label: "Add" } },
						{ type: "timeline", id: "updates", entries: [{ id: "a", at: Date.UTC(2026, 10, 24), text: "Booked a slot" }, { id: "b", at: Date.UTC(2026, 10, 23), text: "Found the form" }] },
					] },
					{ type: "card", id: "empty", title: "Notes", children: [{ type: "timeline", id: "notes", entries: [], empty: { title: "No notes yet" } }] },
					{ type: "card", id: "links", title: "Links · 1", children: [{ type: "list", id: "links", items: [{ id: "l", title: "Town hall form" }] }] },
					{ type: "list", id: "files", items: [], empty: { title: "No files" } },
				],
			}],
		};
		const text = treeText(tree, { details: true, now: Date.UTC(2026, 10, 25) }).text;
		const drawer = text.slice(text.indexOf("{id: 1}"));
		// The title, the section ("Inbox"), the subtitle and empty values aren't repeated.
		for (const gone of ["Name:", "Workflow:", "Due:", "No due date", "Related:", "none", "Notes", "No notes yet", "No files"]) expect(drawer).not.toContain(gone);
		expect(drawer.split("Photos are in the drawer.").length - 1).toBe(0);
		expect(text.split("Photos are in the drawer.").length - 1).toBe(1);
		// Everything else stays, and a timeline or list under its own heading isn't counted again.
		expect(drawer).toContain("- Labels: Project: Home, Related to: Paulo, TwoImpulse");
		expect(drawer).toContain("- Owner: Ann");
		expect(drawer).toContain("    Updates · 2\n    - 2026-11-24");
		expect(drawer).toContain("    Links · 1\n    - Town hall form");
		for (const gone of ["Timeline:", "List:"]) expect(drawer).not.toContain(gone);
		// The same nodes outside a drawer keep their empty values and messages.
		const form = treeText({ type: "stack", children: [tree.rows[0].pane![0], tree.rows[0].pane![3]] }).text;
		expect(form).toContain("- Name: Renew passport");
		expect(form).toContain("- Due: No due date");
		expect(form).toContain("## Notes\n(empty: No notes yet)");
	});
	test("JSON lists a drawer field's value labels, not the choices every row repeats, and drops more visual-only fields", () => {
		const keys = [{ key: "p", label: "Project", values: ["Home", "Work"], colors: { Home: "lime" as const }, freeform: true }];
		const field = { type: "tags" as const, id: "labels", label: "Labels", value: [{ key: "p", value: "Home, garden" }], keys };
		const select = { type: "select" as const, id: "state", label: "Workflow", value: "inbox", options: [{ value: "inbox", label: "Inbox" }, { value: "done", label: "Done" }] };
		const tree: Node = {
			type: "page",
			children: [
				{
					type: "table",
					id: "tasks",
					columns: [{ key: "name", title: "Task", priority: 1 }],
					sections: [{ id: "inbox", label: "Inbox", order: "fixed", collapsed: true }],
					actions: [{ id: "work", label: "Start", key: "p", group: "flow", inline: true }],
					paneButtons: true,
					rows: [{
						id: "1",
						group: "inbox",
						dot: { color: "green", label: "Running" },
						actions: ["work"],
						cells: { name: { text: "Renew", tags: [{ text: "Home", color: "lime", shade: 1 }] } },
						pane: [{ type: "form", id: "task", fields: [field, select, { type: "textarea", id: "desc", label: "", value: "x", rows: 6 }] }],
					}],
				},
				{ type: "form", id: "settings", fields: [select] },
			],
		};
		const lean = JSON.stringify(treeJson(tree));
		// Details (the drawer and the row's own actions) are left out by default.
		expect(lean).not.toContain('"pane"');
		expect(lean).not.toContain('"actions":["work"]');
		const json = treeJson(tree, { details: true }) as Extract<Node, { type: "page" }>;
		const table = json.children[0] as Extract<Node, { type: "table" }>;
		const row = table.rows[0];
		const fields = (row.pane![0] as Extract<Node, { type: "form" }>).fields as unknown as Record<string, unknown>[];
		expect(fields[0]).toEqual({ type: "tags", id: "labels", label: "Labels", value: [{ key: "p", value: "Home, garden" }], valueLabels: ["Project: Home, garden"] });
		expect(fields[1]).toEqual({ type: "select", id: "state", label: "Workflow", value: "inbox", valueLabel: "Inbox" });
		expect(fields[2]).toEqual({ type: "textarea", id: "desc", label: "", value: "x" });
		// A form of the screen's own keeps its choices.
		expect((json.children[1] as Extract<Node, { type: "form" }>).fields[0]).toMatchObject({ options: select.options });
		// A dot's color is its state; a tag's color, an action's keyboard key and menu group, a section's drag order and collapsing are looks.
		expect(row.dot).toEqual({ color: "green", label: "Running" });
		expect(row.cells.name).toEqual({ text: "Renew", tags: [{ text: "Home" }] });
		expect(table.actions).toEqual([{ id: "work", label: "Start" }]);
		expect(table.sections).toEqual([{ id: "inbox", label: "Inbox" }]);
		expect(table.columns).toEqual([{ key: "name", title: "Task" }]);
		expect(row.group).toBe("inbox");
		expect(row.actions).toEqual(["work"]);
		expect(JSON.stringify(json)).not.toContain("paneButtons");
	});
	test("a collapsed card's children are read like an open one's, and JSON drops its open state", () => {
		const card: Node = {
			type: "card",
			id: "guide",
			title: "Before you start",
			collapsible: true,
			open: false,
			children: [{ type: "markdown", text: "- Install the model server" }],
		};
		expect(treeText(card).text).toContain("## Before you start\n- Install the model server");
		const json = JSON.stringify(treeJson(card));
		expect(json).toContain("Install the model server");
		expect(json).not.toContain('"collapsible"');
		expect(json).not.toContain('"open"');
		// A list's `open` is an action (a link), not a visual flag: it stays.
		const list = JSON.stringify(treeJson({ type: "list", id: "l", items: [], open: { id: "go", label: "Open" } }));
		expect(list).toContain('"open"');
	});
});

/** A host with plugins whose surfaces render a tree a moment after they open (once per instance). */
function fakeHost(
	plugins: Manifest[],
	render: (plugin: string, surface: string, view?: ViewState) => Node | { rejected: string } | null = () => page(3),
	declared: Record<string, ViewDeclaration> = {},
) {
	type L = Parameters<AgentHost["subscribe"]>[0];
	const listeners = new Set<L>();
	const trees = new Map<string, { tree: Node; at: number }>();
	const errors = new Map<string, string>();
	const viewers = new Map<string, number>();
	const events: string[] = [];
	const infos: PluginInfo[] = plugins.map((m) => ({ manifest: m, state: "running", badge: null }));
	const host: AgentHost & { events: string[]; infos: PluginInfo[] } = {
		events,
		infos,
		list: () => infos,
		open(plugin, surface, instance = "person", view) {
			const key = `${plugin}\n${surface}\n${instance}`;
			viewers.set(key, (viewers.get(key) ?? 0) + 1);
			events.push(`open ${plugin} ${surface}${instance === "person" ? "" : ` ${instance}`}`);
			setTimeout(() => {
				const tree = render(plugin, surface, view);
				if (!tree) return;
				// A rejected render: the host shows its error tree, and snapshots report the reason.
				if ("rejected" in tree) {
					errors.set(key, tree.rejected);
					listeners.forEach((l) => l.tree(plugin, surface, { type: "empty", title: "This screen couldn't be shown" }, instance));
					return;
				}
				trees.set(key, { tree, at: Date.now() });
				listeners.forEach((l) => l.tree(plugin, surface, tree, instance));
			}, 10);
			return null;
		},
		close(plugin, surface, instance = "person") {
			const key = `${plugin}\n${surface}\n${instance}`;
			viewers.set(key, Math.max(0, (viewers.get(key) ?? 0) - 1));
			events.push(`close ${plugin} ${surface}${instance === "person" ? "" : ` ${instance}`}`);
		},
		declaredView: (plugin, surface) => declared[`${plugin}/${surface}`] ?? null,
		snapshot(plugin, surface, instance = "person") {
			const key = `${plugin}\n${surface}\n${instance}`;
			const t = trees.get(key);
			return { tree: t?.tree ?? null, at: t?.at ?? 0, viewers: viewers.get(key) ?? 0, ...(errors.has(key) ? { error: errors.get(key) } : {}) };
		},
		subscribe(l) {
			listeners.add(l);
			return () => listeners.delete(l);
		},
	};
	return host;
}

const tmp = () => mkdtempSync(join(tmpdir(), "tb-agent-"));

function makeCore(host: AgentHost, access: Record<string, "none" | "read" | "act"> = {}, extra: { maxAgentInstances?: number } = {}) {
	const dir = tmp();
	let settings: AgentSettings = { enabled: true, access, grants: [], writeGrants: [], chime: CHIME_DEFAULTS, actionSound: ACTION_SOUND_DEFAULTS, notify: NOTIFY_DEFAULTS };
	const core = new AgentCore({
		host,
		settings: () => settings,
		save: (next) => (settings = next),
		app: () => ({ name: "ToolBelt", version: "9.9.9", channel: "test", developmentProfile: null }),
		installed: () => host.list().map((p) => ({ id: p.manifest.id, name: p.manifest.name, version: p.manifest.version, enabled: true, declared: declaredAccess(p.manifest) })),
		auditFile: join(dir, "agent-audit.jsonl"),
		socket: join(dir, "agent.sock"),
		command: null,
		changed: () => {},
		holdMs: 80,
		renderWaitMs: 500,
		...extra,
	});
	return { core, dir, settings: () => settings };
}

describe("a field in a plugin's map", () => {
	const tags = { type: "tags" as const, id: "related", label: "Related", value: [], keys: [{ key: "parent", label: "Parent", values: ["#1 A", "#2 B"] }, { key: "~parent", label: "Child", values: ["#1 A", "#2 B"] }] };
	const kind = 'tags, set with {"<tag>": "<value>"}: Parent (#1 A, #2 B), Child [~parent] (#1 A, #2 B)';
	const declared = (fields?: Record<string, { agent?: boolean; describe?: string }>) => ({ actions: {}, forms: { draft: { effect: "view" as const, ...(fields && { fields }) } } });

	test("says what the plugin's declaration says about it, after what it takes", () => {
		expect(fieldSpec(tags, declared(), "draft")).toBe(`Related (${kind})`);
		expect(fieldSpec(tags, declared({ related: { describe: "parent makes this row a child of it.\n~parent is the other way round." } }), "draft")).toBe(`Related (${kind}. parent makes this row a child of it. ⏎ ~parent is the other way round)`);
		// Another form's declaration, or another field's, says nothing about this one.
		expect(fieldSpec(tags, { actions: {}, forms: { draft: { effect: "view" }, other: { effect: "view", fields: { related: { describe: "x" } } } } }, "draft")).toBe(`Related (${kind})`);
		expect(fieldSpec(tags, declared({ name: { describe: "x" } }), "draft")).toBe(`Related (${kind})`);
	});

	test("gives at most 400 characters of it", () => {
		const spec = fieldSpec({ type: "text", id: "name", label: "Name", value: "" }, declared({ name: { describe: "a".repeat(500) } }), "draft")!;
		expect(spec).toBe(`Name (text. ${"a".repeat(399)}…)`);
	});

	test("a field kept for the person reads as person only, with its describe", () => {
		expect(fieldSpec(tags, declared({ related: { agent: false, describe: "Use Relate." } }), "draft")).toBe("Related (person only: Use Relate.)");
	});

	test("a described field that repeats is written once and referred to", () => {
		const d = { actions: {}, forms: { draft: { effect: "view" as const, fields: { related: { describe: "parent makes this row a child of it" } } }, row: { effect: "write" as const, fields: { related: { describe: "parent makes this row a child of it" } } }, bare: { effect: "write" as const } } };
		const told = new Map<string, string>();
		expect(fieldSpec(tags, d, "draft", told)).toBe(`Related (${kind}. parent makes this row a child of it)`);
		expect(fieldSpec(tags, d, "row", told)).toBe('Related (as "Related" above)');
		// Without the describe it isn't the same field any more: it is written out.
		expect(fieldSpec(tags, d, "bare", told)).toBe(`Related (${kind})`);
	});
});

describe("agent core", () => {
	test("hides plugins that opt out and refuses them like unknown ones", async () => {
		const host = fakeHost([manifest("tasks"), manifest("secret", { agent: { access: "none" } })]);
		const { core, dir } = makeCore(host);
		const session = core.openSession("test", "interactive");
		const status = await core.call(session, "toolbelt_status");
		expect(status.text).toContain("Tasks (tasks)");
		expect(status.text).not.toContain("Secret");
		expect(status.text).toContain("1 more plugin is not available to agents");
		const screens = await core.call(session, "list_screens");
		expect(screens.text).not.toContain("secret");
		const refused = await core.call(session, "read_screen", { plugin: "secret" });
		const unknown = await core.call(session, "read_screen", { plugin: "nope" });
		expect(refused.isError).toBe(true);
		expect(refused.text.replace("secret", "X")).toBe(unknown.text.replace("nope", "X"));
		expect((await core.call(session, "list_plugins")).text).not.toContain("secret");
		expect(host.events).toEqual([]);
		const audit = readFileSync(join(dir, "agent-audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
		expect(audit.map((a) => `${a.operation}:${a.outcome}`)).toEqual(["toolbelt_status:ok", "list_screens:ok", "read_screen:denied", "read_screen:denied", "list_plugins:ok"]);
		expect(audit[0]).toMatchObject({ client: "test", mode: "interactive" });
	});

	test("a plugin keeps at most maxAgentInstances agent instances open; the longest idle closes first", async () => {
		const host = fakeHost([manifest("tasks")], () => page(3), { "tasks/screen:main": { search: true } });
		const { core } = makeCore(host, {}, { maxAgentInstances: 3 });
		const session = core.openSession("t", "interactive");
		for (const q of ["a", "b", "c", "d", "e"]) expect((await core.call(session, "read_screen", { plugin: "tasks", view: { search: q } })).isError).toBeUndefined();
		const open = new Map<string, number>();
		for (const e of host.events) {
			const [kind, , , instance] = e.split(" ");
			open.set(instance, (open.get(instance) ?? 0) + (kind === "open" ? 1 : -1));
		}
		expect([...open.values()].filter((n) => n > 0)).toHaveLength(3);
		// The first two views closed, oldest first, before the fourth and fifth opened.
		expect(host.events.filter((e) => e.startsWith("close")).length).toBe(2);
		expect(host.events.indexOf(host.events.find((e) => e.startsWith("close"))!)).toBe(3);
	});

	test("a control value outside the declared options is refused, not read as the default", async () => {
		const host = fakeHost([manifest("tasks")], () => page(3), { "tasks/screen:main": { controls: { due: "today" }, options: { controls: { due: ["today", "week"] } } } });
		const { core } = makeCore(host);
		const session = core.openSession("t", "interactive");
		const r = await core.call(session, "read_screen", { plugin: "tasks", view: { controls: { due: "someday" } } });
		expect(r.isError).toBe(true);
		expect(r.text).toContain('control "due" has no option "someday". Its options: today, week.');
	});

	test("a plugin that supports acting, capped at read by the person: status and refusals say whose choice it is", async () => {
		const host = fakeHost([manifest("tasks", { agent: { access: "act" } })]);
		const { core } = makeCore(host, { tasks: "read" });
		const session = core.openSession("t", "interactive");
		expect((await core.call(session, "toolbelt_status")).text).toContain("Access: you can read; it supports acting, but the person allows only reading");
		const r = await core.call(session, "read_screen", { plugin: "tasks", acting: true });
		expect(r.isError).toBe(true);
		expect(r.text).toContain('The person lets agents only read Tasks: it supports acting, and they can choose "Read and act" for it');
		const { core: open } = makeCore(fakeHost([manifest("tasks", { agent: { access: "act" } })]));
		expect((await open.call(open.openSession("t", "interactive"), "toolbelt_status")).text).toContain("Access: you can read and act (changes ask the person)");
	});

	test("the person's choice lowers access", async () => {
		const host = fakeHost([manifest("tasks")]);
		const { core } = makeCore(host, { tasks: "none" });
		const session = core.openSession("t", "interactive");
		expect((await core.call(session, "read_screen", { plugin: "tasks" })).isError).toBe(true);
		expect(core.state().plugins[0]).toMatchObject({ ceiling: "read", choice: "none", effective: "none" });
	});

	test("reading opens the surface, waits for its render and releases it when idle", async () => {
		const host = fakeHost([manifest("tasks")]);
		const { core } = makeCore(host);
		const session = core.openSession("t", "interactive");
		const r = await core.call(session, "read_screen", { plugin: "tasks" });
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain("# Tasks › Main");
		expect(r.text).toContain("Thing 2");
		// The agent's own instance, as the screen starts: nothing the person set applies to it.
		expect(r.text).toContain("Your view: as the screen starts");
		expect(host.events).toEqual(["open tasks screen:main agent:default"]);
		await core.call(session, "read_screen", { plugin: "tasks", screen: "main" });
		expect(host.events).toEqual(["open tasks screen:main agent:default"]);
		// The person's view, with the state they set.
		const person = await core.call(session, "read_screen", { plugin: "tasks", view: "person" });
		expect(person.text).toContain('The person\'s view, currently showing filter "Kind" = Apples');
		expect(host.events).toEqual(["open tasks screen:main agent:default", "open tasks screen:main"]);
		await Bun.sleep(150);
		expect(host.events).toEqual(["open tasks screen:main agent:default", "open tasks screen:main", "close tasks screen:main agent:default", "close tasks screen:main"]);
		expect((await core.call(session, "read_screen", { plugin: "tasks", screen: "nope" })).text).toContain("has no screen");
	});

	test("a crashed plugin is reported as unavailable (an error, not a refusal), with no stale badge", async () => {
		const host = fakeHost([manifest("tasks")]);
		host.infos[0] = { ...host.infos[0], state: "crashed", badge: 34, error: "boom\nstack" };
		const { core, dir } = makeCore(host);
		const session = core.openSession("t", "interactive");
		const r = await core.call(session, "read_screen", { plugin: "tasks" });
		expect(r).toEqual({ text: "Tasks is crashed: boom. The person can restart it in ToolBelt.", isError: true, kind: "unavailable" });
		const status = await core.call(session, "toolbelt_status", { format: "json" });
		// The stale badge (34) appears nowhere in the plugin's entry (the whole text also holds the pid).
		expect(JSON.stringify((status.data as { plugins: unknown[] }).plugins)).not.toContain("34");
		expect((status.data as { plugins: { badge: unknown; state: string }[] }).plugins[0]).toMatchObject({ state: "crashed", badge: null });
		expect((await core.call(session, "toolbelt_status")).text).toContain("Tasks (tasks) 1.0.0: crashed (can't be read until the person restarts it)");
		expect((await core.call(session, "list_screens")).text).toContain('screen "main" (default) (unavailable: Tasks is crashed)');
		const audit = readFileSync(join(dir, "agent-audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
		expect(audit[0]).toMatchObject({ operation: "read_screen", outcome: "error", detail: expect.stringContaining("crashed") });
	});

	test("a screen whose render the host rejected is unavailable; the plugin's other screens still read", async () => {
		const host = fakeHost([manifest("upkeep")], (_p, surface) => (surface === "screen:main" ? { rejected: "Protocol complexity limit: more than 50000 values" } : page(1)));
		const { core, dir } = makeCore(host);
		const session = core.openSession("t", "interactive");
		const r = await core.call(session, "read_screen", { plugin: "upkeep" });
		expect(r).toEqual({ isError: true, kind: "unavailable", text: "Upkeep › Main couldn't be shown: Protocol complexity limit: more than 50000 values" });
		expect((await core.call(session, "read_screen", { plugin: "upkeep", screen: "settings" })).text).toContain("Thing 0");
		const search = await core.call(session, "search_screens", { query: "thing" });
		expect(search.text).toContain("- Upkeep › Main: Upkeep › Main couldn't be shown");
		const audit = readFileSync(join(dir, "agent-audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
		expect(audit[0]).toMatchObject({ operation: "read_screen", outcome: "error" });
	});

	test("ids match in any case or by title, and mistakes get suggestions only among visible plugins", async () => {
		const host = fakeHost([manifest("processes"), manifest("secret", { agent: { access: "none" } })]);
		const { core } = makeCore(host);
		const session = core.openSession("t", "interactive");
		expect((await core.call(session, "list_screens", { plugin: "Processes" })).text).toContain('plugin "processes", screen "main"');
		expect((await core.call(session, "read_screen", { plugin: "PROCESSES", screen: "Settings" })).text).toContain('# Processes › Settings (plugin "processes", screen "settings")');
		const typo = await core.call(session, "read_screen", { plugin: "proceses" });
		expect(typo).toMatchObject({ isError: true, kind: "refused", text: expect.stringContaining('Did you mean "processes"?') });
		expect((await core.call(session, "read_screen", { plugin: "secre" })).text).not.toContain("secret");
		const screen = await core.call(session, "read_screen", { plugin: "processes", screen: "setings" });
		expect(screen.text).toContain('Did you mean "settings"?');
		expect(screen.text).toContain("Its screens: main (Main), settings (Settings).");
	});

	test("paging names a table that exists; offset alone pages the only table", async () => {
		const twoTables: Node = { type: "stack", children: [{ type: "table", id: "a", columns: [{ key: "n", title: "N" }], rows: [{ id: "1", cells: { n: "one" } }] }, { type: "table", id: "b", columns: [{ key: "n", title: "N" }], rows: [] }] };
		const host = fakeHost([manifest("tasks"), manifest("pair")], (plugin) => (plugin === "pair" ? twoTables : page(30)));
		const { core } = makeCore(host);
		const session = core.openSession("t", "interactive");
		const unknown = await core.call(session, "read_screen", { plugin: "tasks", table: "nosuch", offset: 50 });
		expect(unknown).toMatchObject({ isError: true, kind: "refused", text: 'Tasks › Main has no table "nosuch". Its tables: things.' });
		const paged = await core.call(session, "read_screen", { plugin: "tasks", offset: 25 });
		expect(paged.text).toContain("Thing 25 ");
		expect(paged.text).not.toContain("Thing 24 ");
		expect((await core.call(session, "read_screen", { plugin: "pair", offset: 1 })).text).toBe("offset pages one table: pass table too. Tables on this screen: a, b.");
		expect((await core.call(session, "read_screen", { plugin: "tasks", max_rows: 0 })).text).toContain("(30 rows not listed: max_rows is 0)");
		expect(await core.call(session, "read_screen", { plugin: "tasks", parent: "nope" })).toMatchObject({ isError: true, kind: "refused", text: 'Table "things" has no row "nope". Row ids are shown as {id: …}.' });
		expect((await core.call(session, "read_screen", { plugin: "tasks", parent: "t3" })).text).toContain("## Table things, rows under t3: 0 rows");
	});

	test("text results carry everything; format json returns the same facts as data", async () => {
		const host = fakeHost([manifest("tasks")]);
		const { core } = makeCore(host);
		const session = core.openSession("t", "interactive");
		const text = await core.call(session, "read_screen", { plugin: "tasks" });
		expect(text.data).toBeUndefined();
		expect(text.text).toMatch(/rendered (now|\d+m ago)/);
		const json = await core.call(session, "read_screen", { plugin: "tasks", format: "json", view: "person" });
		expect(JSON.parse(json.text)).toEqual(json.data);
		expect(json.data).toMatchObject({ plugin: "tasks", screen: "main", rendered: true, personViewing: false, view: "person", renderedAtIso: expect.stringMatching(/^\d{4}-\d\d-\d\dT/), viewState: ['filter "Kind" = Apples'] });
		for (const tool of ["toolbelt_status", "list_screens", "search_screens", "list_plugins"]) {
			const args = tool === "search_screens" ? { query: "thing" } : {};
			expect((await core.call(session, tool, args)).data).toBeUndefined();
			const r = await core.call(session, tool, { ...args, format: "json" });
			expect(JSON.parse(r.text)).toEqual(r.data);
		}
	});

	test("search finds lines across screens", async () => {
		const host = fakeHost([manifest("tasks"), manifest("notes")], (plugin, surface) =>
			surface === "screen:main" ? page(3) : { type: "text", text: `${plugin} settings: dark mode on` },
		);
		const { core } = makeCore(host);
		const r = await core.call(core.openSession("t", "interactive"), "search_screens", { query: "DARK mode", format: "json" });
		const data = r.data as { matches: { line: string }[]; screensSearched: number; failed: unknown[] };
		expect(data.matches.map((m) => m.line)).toEqual(["tasks settings: dark mode on", "notes settings: dark mode on"]);
		expect(data).toMatchObject({ screensSearched: 4, failed: [] });
	});

	test("search names rows default filters hide, and falls back to the closest lines", async () => {
		const host = fakeHost([manifest("tasks")], () => page(3));
		const { core } = makeCore(host);
		const s = core.openSession("t", "interactive");
		const exact = await core.call(s, "search_screens", { query: "note 1" });
		expect(exact.text).toContain("Thing 1");
		expect(exact.text).not.toContain("Closest lines");
		expect(exact.text).toContain('Not searched, hidden by default filters: Tasks › Main (Kind: Bananas); Tasks › Settings (Kind: Bananas). read_screen with view {"filters": {"<filter>": []}} includes them.');
		// No line has both words: the lines with one of them, word endings ignored ("things" → "thing").
		const closest = await core.call(s, "search_screens", { query: "things zebra", format: "json" });
		expect(closest.data).toMatchObject({ closest: { words: 1, of: 2 } });
		expect((closest.data as { hidden: unknown[] }).hidden[0]).toEqual({ plugin: "tasks", screen: "main", filters: [{ id: "kind", label: "Kind", options: [{ value: "b", label: "Bananas" }] }] });
		expect((await core.call(s, "search_screens", { query: "things zebra" })).text).toStartWith('No line mentions every word of "things zebra". Closest lines (1 of the 2 words, ignoring word endings):\n- Tasks › Main: Summary: 3 things\n- Tasks › Main › Today: Thing 0');
		expect((await core.call(s, "search_screens", { query: "zebra" })).text).toStartWith('Nothing on 2 screens mentions "zebra".');
	});

	test("an unknown plugin's refusal lists the ones agents can read", async () => {
		const { core } = makeCore(fakeHost([manifest("tasks"), manifest("notes")]));
		expect((await core.call(core.openSession("t", "interactive"), "read_screen", { plugin: "nope" })).text).toBe('No plugin "nope" is available to agents. Plugins agents can read: tasks (Tasks), notes (Notes).');
	});

	test("search groups a row's matches into one hit and shortens long lines", async () => {
		const command = `/usr/local/bin/node ${"--max-old-space-size=4096 ".repeat(12)}server.js --port 3000`;
		const procs: Node = {
			type: "table",
			id: "procs",
			columns: [{ key: "name", title: "Name" }, { key: "cmd", title: "Command" }],
			rows: [
				{ id: "1", cells: { name: "node", cmd: command }, details: [{ label: "Command", value: command }, { label: "Resume with", value: `cd ~/app && ${command}` }] },
				{ id: "2", cells: { name: "postgres", cmd: "postgres -D /data" }, details: [{ label: "Port", value: "5432" }] },
			],
		};
		const host = fakeHost([manifest("processes")], (_p, surface) => (surface === "screen:main" ? procs : { type: "text", text: "nothing" }));
		const { core } = makeCore(host);
		const session = core.openSession("t", "interactive");
		const r = await core.call(session, "search_screens", { query: "server.js", format: "json" });
		const data = r.data as { matches: { line: string; matched: string[]; section: string }[] };
		// One hit for the row, though its line and two details all mention server.js.
		expect(data.matches).toHaveLength(1);
		const hit = data.matches[0];
		expect(hit.section).toBe("Table procs: 2 rows");
		expect(hit.line.length).toBeLessThanOrEqual(300);
		expect(hit.line).toStartWith("node · /usr/local/bin/node");
		expect(hit.line).toEndWith("{id: 1}");
		// The detail that matched comes along, shortened, plus the part of the lines around the match;
		// the Command detail repeats the Command cell, so it isn't listed.
		expect(hit.matched.length).toBeGreaterThanOrEqual(2);
		expect(hit.matched.every((m) => m.length <= 300)).toBe(true);
		expect(hit.matched.some((m) => m.includes("server.js --port 3000"))).toBe(true);
		const text = (await core.call(session, "search_screens", { query: "server.js" })).text;
		expect(text.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(1);
		expect(text).toContain("    ↳ Resume with: cd ~/app && /usr/local/bin/node");
		expect(text).not.toContain("↳ Command:");
		// A match only in a detail still names its row.
		const port = (await core.call(session, "search_screens", { query: "5432" })).text;
		expect(port).toBe("- Processes › Main › Table procs: 2 rows: postgres · postgres -D /data  {id: 2}\n    ↳ Port: 5432");
	});

	test("search reports screens it couldn't read instead of a clean 'nothing found'", async () => {
		const host = fakeHost([manifest("tasks"), manifest("notes")], (plugin, surface) => (plugin === "tasks" && surface === "screen:settings" ? null : page(1)));
		host.infos[1] = { ...host.infos[1], state: "crashed", error: "Protocol complexity limit" };
		const { core } = makeCore(host);
		const session = core.openSession("t", "interactive");
		const r = await core.call(session, "search_screens", { query: "update" });
		expect(r.text).not.toContain("Nothing on 4 screens");
		expect(r.text).toContain('Nothing on 1 screen mentions "update".');
		expect(r.text).toContain("3 screens couldn't be searched, so matches there are unknown:");
		expect(r.text).toContain("- Tasks › Settings: it hasn't rendered yet");
		expect(r.text).toContain("- Notes › Main: Notes is crashed: Protocol complexity limit.");
		const json = await core.call(session, "search_screens", { query: "update", plugin: "notes", format: "json" });
		expect(json.data).toMatchObject({ screensSearched: 0, matches: [], failed: [{ plugin: "notes", screen: "main" }, { plugin: "notes", screen: "settings" }] });
		expect(json.isError).toBeUndefined();
	});

	test("short connections in one group continue one session; concurrent ones get their own", () => {
		const { core } = makeCore(fakeHost([manifest("tasks")]));
		const a = core.openSession("toolbelt-cli", "interactive", "ppid:42");
		core.closeSession(a);
		const b = core.openSession("toolbelt-cli", "interactive", "ppid:42");
		expect(b.id).toBe(a.id);
		const parallel = core.openSession("toolbelt-cli", "interactive", "ppid:42");
		expect(parallel.id).not.toBe(b.id);
		expect(core.state().sessions).toHaveLength(2);
		core.closeSession(b);
		core.closeSession(parallel);
		expect(core.state().sessions).toEqual([]);
		for (const other of [core.openSession("toolbelt-cli", "interactive", "ppid:7"), core.openSession("toolbelt-cli", "autonomous", "ppid:42"), core.openSession("toolbelt-cli", "interactive")])
			expect([a.id, parallel.id]).not.toContain(other.id);
	});

	test("status shows plugin updates; list_plugins uses the same words for state and access", async () => {
		const host = fakeHost([manifest("tasks"), manifest("notes")]);
		host.infos[1] = { ...host.infos[1], state: "crashed" };
		const dir = tmp();
		const core = new AgentCore({
			host,
			settings: () => ({ enabled: true, access: {}, grants: [], writeGrants: [], chime: CHIME_DEFAULTS, actionSound: ACTION_SOUND_DEFAULTS, notify: NOTIFY_DEFAULTS }),
			save: () => {},
			app: () => ({ name: "ToolBelt Dev", version: "9.9.9", channel: "dev", developmentProfile: null, location: "/w/a/build.noindex/Toolbelt-dev.app" }),
			installed: () => [
				{ id: "tasks", name: "Tasks", version: "1.0.0", repo: "me/tasks", enabled: true, phase: "ready", availableVersion: "1.1.0", availableBlocked: "Needs ToolBelt 9.0.0 or newer", declared: "read" },
				{ id: "notes", name: "Notes", version: "1.0.0", enabled: true, phase: "ready", declared: "read" },
				{ id: "old", name: "Old", version: "0.1.0", enabled: false, declared: "read" },
			],
			auditFile: join(dir, "a.jsonl"),
			socket: join(dir, "s"),
			command: null,
			changed: () => {},
		});
		const session = core.openSession("t", "interactive");
		const status = await core.call(session, "toolbelt_status");
		expect(status.text).toContain("- Tasks (tasks) 1.0.0: running; update available: 1.1.0 (Needs ToolBelt 9.0.0 or newer). Access:");
		// Which build answers: two builds of one version are told apart by where they run from.
		expect(status.text).toStartWith(`ToolBelt Dev 9.9.9 (dev), answering from /w/a/build.noindex/Toolbelt-dev.app (process ${process.pid})`);
		expect(((await core.call(session, "toolbelt_status", { format: "json" })).data as { app: unknown }).app).toMatchObject({ location: "/w/a/build.noindex/Toolbelt-dev.app", pid: process.pid });
		expect(((await core.call(session, "toolbelt_status", { format: "json" })).data as { plugins: unknown[] }).plugins[0]).toMatchObject({ id: "tasks", state: "running", access: "read", availableVersion: "1.1.0", availableBlocked: "Needs ToolBelt 9.0.0 or newer" });
		const plugins = await core.call(session, "list_plugins", { format: "json" });
		expect((plugins.data as { plugins: unknown[] }).plugins).toEqual([
			{ id: "tasks", name: "Tasks", version: "1.0.0", state: "running", enabled: true, access: "read", availableVersion: "1.1.0", availableBlocked: "Needs ToolBelt 9.0.0 or newer", repo: "me/tasks", channel: null },
			{ id: "notes", name: "Notes", version: "1.0.0", state: "crashed", enabled: true, access: "read", availableVersion: null, repo: null, channel: null },
			{ id: "old", name: "Old", version: "0.1.0", state: "disabled", enabled: false, access: "read", availableVersion: null, repo: null, channel: null },
		]);
		expect((await core.call(session, "list_plugins")).text).toContain("- Old (old) 0.1.0: disabled");
	});

	test("setAccess saves the choice and releases what the agent held", async () => {
		const host = fakeHost([manifest("tasks")]);
		const { core, settings } = makeCore(host);
		await core.call(core.openSession("t", "interactive"), "read_screen", { plugin: "tasks" });
		core.handle({ operation: "setAccess", plugin: "tasks", access: "none" }, () => {});
		expect(settings().access).toEqual({ tasks: "none" });
		expect(host.events.at(-1)).toBe("close tasks screen:main agent:default");
		core.handle({ operation: "setAccess", plugin: "tasks", access: null }, () => {});
		expect(settings().access).toEqual({});
	});

	test("setChime saves one chime for every device, and refuses a sound it doesn't have", () => {
		const { core, settings } = makeCore(fakeHost([manifest("tasks")]));
		expect((core.handle({ operation: "read" }, () => {}) as AgentsState).chime).toEqual({ enabled: true, sound: "whistle" });
		core.handle({ operation: "setChime", sound: "bell" }, () => {});
		core.handle({ operation: "setChime", enabled: false }, () => {});
		expect(settings().chime).toEqual({ enabled: false, sound: "bell" });
		expect((core.handle({ operation: "read" }, () => {}) as AgentsState).chime).toEqual({ enabled: false, sound: "bell" });
		expect(() => core.handle({ operation: "setChime", sound: "klaxon" as never }, () => {})).toThrow("Unknown sound");
		expect(settings().chime.sound).toBe("bell");
	});

	test("setNotify turns each place approvals notify on or off, both off at first", () => {
		const { core, settings } = makeCore(fakeHost([manifest("tasks")]));
		expect((core.handle({ operation: "read" }, () => {}) as AgentsState).notify).toEqual({ mac: false, devices: false, remote: false, subscribed: [] });
		core.handle({ operation: "setNotify", mac: true }, () => {});
		core.handle({ operation: "setNotify", devices: true }, () => {});
		core.handle({ operation: "setNotify", mac: false }, () => {});
		expect(settings().notify).toEqual({ mac: false, devices: true });
		expect(agentSettings({ notify: { mac: "yes", devices: true } }).notify).toEqual({ mac: false, devices: true });
		expect(agentSettings({}).notify).toEqual({ mac: false, devices: false });
	});
});

describe("rows of a series in what agents are told", () => {
	test("rows that fit the same words say their number and which of a series each is", async () => {
		const occurrence = (id: string, period: string) => ({ id, group: "today", cells: { name: { text: "Pay rent", prefix: { text: `#${id}` }, suffix: { text: period, icon: "repeat" } } } });
		const rent = (): Node => {
			const base = page(0) as Extract<Node, { type: "page" }>;
			const table = base.children[0] as Extract<Node, { type: "table" }>;
			return { ...base, children: [{ ...table, rows: [occurrence("4", "Nov 2026"), occurrence("5", "Dec 2026")] }, ...base.children.slice(1)] };
		};
		const { core } = makeCore(fakeHost([manifest("tasks", { agent: { access: "act" } })], rent), { tasks: "act" });
		const s = core.openSession("claude-code", "interactive");
		const both = await core.call(s, "run_action", { plugin: "tasks", action: "Done", row: "pay rent" });
		expect(both).toMatchObject({ isError: true, kind: "refused" });
		expect(both.text).toContain('"pay rent" fits 2 rows of Tasks › Main: "#4 Pay rent (Nov 2026)" {id: 4}, "#5 Pay rent (Dec 2026)" {id: 5}.');
	});
});

describe("agent views and the person's view", () => {
	const declared = { "tasks/screen:main": { search: true, filters: { kind: ["a"] }, sort: { things: null } } };
	/** A core whose show_screen talks to fake person screens. */
	function viewCore(o: { window?: boolean; approvalMs?: number; render?: (view?: ViewState) => Node; devices?: PersonDevice[] } = {}) {
		const host = fakeHost([manifest("tasks")], (_p, _s, view) => (o.render ? o.render(view) : page(3, view?.search ? { summary: `searched ${view.search}` } : {})), declared);
		const dir = tmp();
		let settings: AgentSettings = { enabled: true, access: {}, grants: [], writeGrants: [], chime: CHIME_DEFAULTS, actionSound: ACTION_SOUND_DEFAULTS, notify: NOTIFY_DEFAULTS };
		const person = { views: new Map<string, ViewState>(), navigated: [] as string[], selections: [] as (NavigationSelection | undefined)[], window: o.window ?? true, opened: 0 };
		let viewListener: ((plugin: string, surface: string, view: ViewState) => void) | undefined;
		const subscribe = host.subscribe;
		host.subscribe = (l) => ((viewListener = l.view), subscribe(l));
		const core = new AgentCore({
			host,
			settings: () => settings,
			save: (next) => (settings = next),
			app: () => ({ name: "ToolBelt", version: "9.9.9", channel: "test", developmentProfile: null }),
			auditFile: join(dir, "agent-audit.jsonl"),
			socket: join(dir, "agent.sock"),
			command: null,
			changed: () => {},
			holdMs: 80,
			renderWaitMs: 500,
			approvalMs: o.approvalMs ?? 2000,
			person: {
				devices: () => [{ name: "the Mac", kind: "mac", showing: person.window }, ...(o.devices ?? [])],
				openWindow: () => void ((person.window = true), person.opened++),
				navigate: (plugin, screen, selection) => void (person.navigated.push(`${plugin}/${screen}`), person.selections.push(selection)),
				view: (plugin, surface) => person.views.get(`${plugin}/${surface}`) ?? {},
				setView: (plugin, surface, view) => {
					person.views.set(`${plugin}/${surface}`, view);
					viewListener?.(plugin, surface, view);
				},
			},
		});
		const answer = async (allow: boolean, duration?: "session" | "hour") => {
			const asked = await until(() => core.state().approvals[0]);
			core.handle({ operation: "answer", id: asked.id, allow, duration }, () => {});
			return asked;
		};
		return { core, host, person, answer, settings: () => settings, dir };
	}

	test("each distinct view is its own instance; ids and options are checked", async () => {
		const { core, host } = viewCore();
		const s = core.openSession("t", "interactive");
		const a = await core.call(s, "read_screen", { plugin: "tasks", view: { search: "x" } });
		expect(a.text).toContain('Your view: search "x".');
		expect(a.text).toContain("Summary: searched x");
		await core.call(s, "read_screen", { plugin: "tasks", view: { search: "x" } });
		await core.call(s, "read_screen", { plugin: "tasks" });
		const opened = host.events.filter((e) => e.startsWith("open"));
		expect(opened).toHaveLength(2);
		expect(opened[1]).toBe("open tasks screen:main agent:default");
		expect((await core.call(s, "read_screen", { plugin: "tasks", view: { filters: { kind: ["pears"] } } })).text).toBe('Filter Kind has no option "pears". Its options: Apples [a], Bananas [b].');
		// Labels work too, and the header says how they were read; a filter the agent chose isn't said to hide rows.
		const named = await core.call(s, "read_screen", { plugin: "tasks", view: { filters: { KIND: ["bananas"] } } });
		expect(named.text).toContain('Your view: Kind: Bananas.\nNames read as: filters {"kind": ["b"]}.');
		expect(named.text).not.toContain("Hidden by this filter");
		expect((await core.call(s, "read_screen", { plugin: "tasks" })).text).toContain("Hidden by this filter: Bananas.");
		const bad = await core.call(s, "read_screen", { plugin: "tasks", view: { controls: { mode: "x" } } });
		expect(bad).toMatchObject({ isError: true, kind: "invalid", text: "This screen has no control \"mode\". Its controls: none." });
		expect((await core.call(s, "read_screen", { plugin: "tasks", view: { sort: { things: "-colour" } } })).text).toContain('Table "things" can\'t be sorted by "colour"');
		const schema = await core.call(s, "list_screens", { format: "json" });
		expect((schema.data as { screens: { view: unknown }[] }).screens[0].view).toEqual({
			search: true,
			filters: [{ id: "kind", label: "Kind", default: ["a"], options: [{ value: "a", label: "Apples" }, { value: "b", label: "Bananas" }] }],
			sort: [{ table: "things", default: null, keys: [] }],
			controls: [],
		});
	});

	test("sort: { table: null } returns a table to unsorted, whatever it starts with", async () => {
		const seen: (ViewState | undefined)[] = [];
		const { core } = viewCore({ render: (view) => (seen.push(view), page(3)) });
		const s = core.openSession("t", "interactive");
		const r = await core.call(s, "read_screen", { plugin: "tasks", view: { sort: { things: null } } });
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain("Your view: things unsorted.");
		expect(seen.at(-1)).toEqual({ sort: { things: null } });
		expect((await core.call(s, "read_screen", { plugin: "tasks", view: { sort: { things: 3 } } })).text).toBe('view.sort.things must be a column key, with "-" in front for descending ("-due"), or null for unsorted.');
	});

	test("show_screen asks once, then uses the grant until it's revoked", async () => {
		const { core, person, answer, settings } = viewCore();
		const s = core.openSession("claude-code", "interactive");
		const shown = core.call(s, "show_screen", { plugin: "tasks", view: { search: "budget" } });
		const asked = await answer(true, "hour");
		expect(asked).toMatchObject({ client: "claude-code", what: 'Tasks › Main, search "budget"' });
		const r = await shown;
		expect(r.text).toContain('Showing Tasks › Main, search "budget" on the Mac.');
		expect(person.navigated).toEqual(["tasks/main"]);
		expect(person.views.get("tasks/screen:main")).toEqual({ search: "budget" });
		expect(settings().grants).toEqual([expect.objectContaining({ client: "claude-code", duration: "hour" })]);
		expect(core.state().shown).toEqual([expect.objectContaining({ plugin: "tasks", surface: "screen:main", client: "claude-code" })]);
		// No question while the grant lasts.
		expect((await core.call(s, "show_screen", { plugin: "tasks" })).isError).toBeUndefined();
		expect(core.state().approvals).toEqual([]);
		// The person changing the view themselves ends the notice; Restore isn't offered any more.
		person.views.set("tasks/screen:main", { search: "mine" });
		(core as unknown as { personViewChanged(p: string, s: string, v: ViewState): void }).personViewChanged("tasks", "screen:main", { search: "mine" });
		expect(core.state().shown).toEqual([]);
		core.handle({ operation: "revokeGrant", client: "claude-code" }, () => {});
		expect(settings().grants).toEqual([]);
	});

	test("Restore puts back the view from before the agent's first change", async () => {
		const { core, person, answer } = viewCore();
		person.views.set("tasks/screen:main", { filters: { kind: ["b"] } });
		const s = core.openSession("claude-code", "interactive");
		const first = core.call(s, "show_screen", { plugin: "tasks", view: { search: "a" } });
		await answer(true, "session");
		await first;
		await core.call(s, "show_screen", { plugin: "tasks", view: { search: "b" } });
		core.handle({ operation: "restoreView", plugin: "tasks", surface: "screen:main" }, () => {});
		expect(person.views.get("tasks/screen:main")).toEqual({ filters: { kind: ["b"] } });
		expect(core.state().shown).toEqual([]);
	});

	test("a this-session grant ends with the session; an unanswered question times out", async () => {
		const { core, answer } = viewCore({ approvalMs: 150 });
		const s = core.openSession("claude-code", "interactive");
		const first = core.call(s, "show_screen", { plugin: "tasks" });
		await answer(true, "session");
		await first;
		expect(core.state().grants).toEqual([expect.objectContaining({ client: "claude-code", duration: "session", session: s.id })]);
		core.closeSession(s);
		expect(core.state().grants).toEqual([]);
		const next = core.openSession("claude-code", "interactive");
		const r = await core.call(next, "show_screen", { plugin: "tasks" });
		expect(r).toMatchObject({ isError: true, text: expect.stringContaining("didn't answer within 0 seconds") });
		expect(core.state().approvals).toEqual([]);
	});

	test("nobody to ask: refused unless the agent may open the window", async () => {
		const { core, person, answer } = viewCore({ window: false });
		const s = core.openSession("claude-code", "interactive");
		const refused = await core.call(s, "show_screen", { plugin: "tasks" });
		expect(refused.text).toContain("Nobody can approve this: ToolBelt's window is closed on the Mac and no paired device has ToolBelt open.");
		expect(person.opened).toBe(0);
		const shown = core.call(s, "show_screen", { plugin: "tasks", open_window: true });
		await answer(true, "hour");
		expect((await shown).text).toContain("Showing Tasks › Main on the Mac.");
		expect(person.opened).toBe(1);
	});

	/** Apples t0–t2 and a Banana b0, filtered by Kind (default Apples) and searched by name, like a plugin would. */
	const fruit = (view?: ViewState): Node => {
		const kinds = view?.filters?.kind ?? ["a"];
		const base = page(3) as Extract<Node, { type: "page" }>;
		const table = base.children[0] as Extract<Node, { type: "table" }>;
		const rows = [...table.rows.map((r) => ({ ...r, kind: "a" })), { id: "b0", group: "later", cells: { name: "Banana bread" }, pane: [{ type: "text", text: "Recipe" }] as Node[], kind: "b" }]
			.filter((r) => !kinds.length || kinds.includes(r.kind))
			.filter((r) => !view?.search || String(r.cells.name).toLowerCase().includes(view.search.toLowerCase()))
			.map(({ kind: _k, ...r }) => r);
		const columns = table.columns.map((c) => ({ ...c, sortable: true }));
		return { ...base, filters: [{ ...base.filters![0], selected: kinds }], children: [{ ...table, columns, rows }, ...base.children.slice(1)] };
	};

	test("show_screen selects a row with its details open, after the person allows it", async () => {
		const { core, person, answer } = viewCore({ render: fruit });
		const s = core.openSession("claude-code", "interactive");
		const shown = core.call(s, "show_screen", { plugin: "tasks", row: "t1" });
		expect((await answer(true, "hour")).what).toBe('Tasks › Main, with "Thing 1" selected');
		const r = await shown;
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain('"Thing 1" is selected and scrolled into view with its details open');
		expect(person.navigated).toEqual(["tasks/main"]);
		expect(person.selections).toEqual([{ item: "t1", collection: "table:things", details: true }]);
		// With a view: the row is looked for in that view, and the view is set too.
		const both = await core.call(s, "show_screen", { plugin: "tasks", view: { filters: { kind: [] } }, row: "b0", format: "json" });
		expect(both.data).toMatchObject({ shown: 'Tasks › Main, Kind: all, with "Banana bread" selected', row: { id: "b0", table: "things", label: "Banana bread", details: true } });
		expect(person.views.get("tasks/screen:main")).toEqual({ filters: { kind: [] } });
		expect(person.selections.at(-1)).toEqual({ item: "b0", collection: "table:things", details: true });
	});

	test("show_screen refuses a row that isn't there, before asking anyone", async () => {
		const { core, person, dir } = viewCore({ render: fruit });
		const s = core.openSession("claude-code", "interactive");
		const unknown = await core.call(s, "show_screen", { plugin: "tasks", row: "t12" });
		expect(unknown).toMatchObject({ isError: true, kind: "refused" });
		expect(unknown.text).toContain('Tasks › Main has no row "t12", even with its search and filters cleared. Did you mean "t1"?');
		expect(unknown.text).toContain("Nothing changed.");
		expect((await core.call(s, "show_screen", { plugin: "tasks", row: "" })).text).toBe("row must be a row id, as read_screen shows it in {id: …}.");
		expect(core.state().approvals).toEqual([]);
		expect(person.navigated).toEqual([]);
		const audit = readFileSync(join(dir, "agent-audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
		expect(audit.filter((e) => e.operation === "show_screen").map((e) => e.outcome)).toEqual(["denied", "denied"]);
	});

	test("a row the view hides: the refusal names what hides it and the view that shows it", async () => {
		const { core, person, answer } = viewCore({ render: fruit });
		const s = core.openSession("claude-code", "interactive");
		// The person's view (Kind's default, Apples) hides the Banana.
		const hidden = await core.call(s, "show_screen", { plugin: "tasks", row: "b0" });
		expect(hidden).toMatchObject({ isError: true, kind: "refused" });
		expect(hidden.text).toBe('Row "b0" isn\'t on Tasks › Main as the person sees it: filter "Kind" (Apples) hides it. Nothing changed. To show it, call show_screen again with row "b0" and view {"filters":{"kind":[]}}.');
		// An agent's search hides it too: clearing one part isn't enough, so both are named.
		const searched = await core.call(s, "show_screen", { plugin: "tasks", view: { search: "thing" }, row: "b0" });
		expect(searched.text).toContain('isn\'t on Tasks › Main with that view: the search "thing" and filter "Kind" (Apples) hide it.');
		expect(searched.text).toContain('view {"filters":{"kind":[]}}');
		// Only the search hides an Apple: clearing it alone is suggested, keeping the rest of the view.
		const apple = await core.call(s, "show_screen", { plugin: "tasks", view: { search: "zzz", sort: { things: "-name" } }, row: "t2" });
		expect(apple.text).toContain('the search "zzz" hides it.');
		expect(apple.text).toContain('view {"sort":{"things":"-name"}}');
		expect(person.navigated).toEqual([]);
		// The suggested view shows it.
		const shown = core.call(s, "show_screen", { plugin: "tasks", row: "b0", view: { filters: { kind: [] } } });
		await answer(true, "hour");
		expect((await shown).text).toContain('"Banana bread" is selected');
		expect(person.selections).toEqual([{ item: "b0", collection: "table:things", details: true }]);
	});

	test("a shown row reaches open devices; ones without ToolBelt open are named", async () => {
		const noDetails = (view?: ViewState) => {
			const tree = fruit(view) as Extract<Node, { type: "page" }>;
			const table = tree.children[0] as Extract<Node, { type: "table" }>;
			return { ...tree, children: [{ ...table, rows: table.rows.map(({ details: _d, pane: _p, ...r }) => r) }] };
		};
		const { core, person, answer } = viewCore({ render: noDetails, devices: [{ name: "Phone", kind: "device", showing: false }] });
		const s = core.openSession("claude-code", "interactive");
		const shown = core.call(s, "show_screen", { plugin: "tasks", row: "t0" });
		await answer(true, "hour");
		const r = await shown;
		expect(r.text).toContain('"Thing 0" is selected and scrolled into view; it has no details to open.');
		expect(r.text).toContain("Not showing on Phone (ToolBelt not open).");
		expect(person.selections).toEqual([{ item: "t0", collection: "table:things" }]);
	});

	test("without the person's screens, show_screen is unavailable", async () => {
		const { core } = makeCore(fakeHost([manifest("tasks")]));
		const r = await core.call(core.openSession("t", "interactive"), "show_screen", { plugin: "tasks" });
		expect(r).toMatchObject({ isError: true, kind: "unavailable" });
	});
});

describe("agent socket", () => {
	let server: AgentServer | undefined;
	afterEach(() => server?.stop());

	async function client(path: string) {
		const lines: any[] = [];
		const decoder = new TextDecoder();
		let buffer = "";
		const socket = await Bun.connect({
			unix: path,
			socket: {
				data(_s, chunk) {
					buffer += decoder.decode(chunk);
					let i: number;
					while ((i = buffer.indexOf("\n")) >= 0) {
						lines.push(JSON.parse(buffer.slice(0, i)));
						buffer = buffer.slice(i + 1);
					}
				},
			},
		});
		const send = (m: unknown) => socket.write(JSON.stringify(m) + "\n");
		const reply = async (id: number) => {
			const end = Date.now() + 3000;
			while (Date.now() < end) {
				const m = lines.find((l) => l.id === id);
				if (m) return m;
				await Bun.sleep(10);
			}
			throw new Error(`no reply ${id}`);
		};
		return { socket, send, reply, lines };
	}

	test("speaks MCP after a hello line, only to this user", async () => {
		const host = fakeHost([manifest("tasks")]);
		const { core, dir } = makeCore(host);
		server = new AgentServer(core, join(dir, "agent.sock"));
		await server.start();
		expect(core.state().running).toBe(true);
		expect(statSync(server.path).mode & 0o777).toBe(0o600);
		const c = await client(server.path);
		c.send({ toolbelt: 1, client: "probe", mode: "autonomous" });
		c.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" }, capabilities: {} } });
		const init = await c.reply(1);
		expect(init.result.protocolVersion).toBe("2025-06-18");
		expect(init.result.serverInfo.name).toBe("toolbelt");
		c.send({ jsonrpc: "2.0", method: "notifications/initialized" });
		c.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
		const tools = (await c.reply(2)).result.tools;
		// A fixed list in a fixed order.
		expect(tools.map((t: { name: string }) => t.name)).toEqual(["toolbelt_status", "read_map", "read_screen", "search_screens", "show_screen", "read_history", "change"]);
		expect(tools.filter((t: { annotations: { readOnlyHint: boolean } }) => !t.annotations.readOnlyHint).map((t: { name: string }) => t.name)).toEqual(["show_screen", "change"]);
		c.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read_screen", arguments: { plugin: "tasks" } } });
		const read = (await c.reply(3)).result;
		expect(read.content[0].text).toContain("Thing 0");
		// Text results have no structuredContent: clients that prefer it would show no screen.
		expect(read.structuredContent).toBeUndefined();
		c.send({ jsonrpc: "2.0", id: 31, method: "tools/call", params: { name: "read_screen", arguments: { plugin: "tasks", format: "json" } } });
		const json = (await c.reply(31)).result;
		expect(json.structuredContent).toMatchObject({ plugin: "tasks", tree: { type: "page" } });
		expect(JSON.parse(json.content[0].text)).toEqual(json.structuredContent);
		c.send({ jsonrpc: "2.0", id: 4, method: "resources/list" });
		expect((await c.reply(4)).result.resources.map((r: { uri: string }) => r.uri)).toEqual(["toolbelt://screens/tasks/main", "toolbelt://screens/tasks/settings"]);
		c.send({ jsonrpc: "2.0", id: 5, method: "resources/read", params: { uri: "toolbelt://screens/tasks/main" } });
		expect((await c.reply(5)).result.contents[0].text).toContain("Thing 1");
		c.send({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "delete_everything", arguments: {} } });
		expect((await c.reply(6)).error.code).toBe(-32602);
		c.send({ jsonrpc: "2.0", id: 7, method: "nope" });
		expect((await c.reply(7)).error.code).toBe(-32601);
		expect(core.state().sessions).toMatchObject([{ client: "claude-code", mode: "autonomous" }]);
		c.socket.end();
		await Bun.sleep(50);
		expect(core.state().sessions).toEqual([]);
		const audit = readFileSync(join(dir, "agent-audit.jsonl"), "utf8");
		expect(audit).toContain('"client":"claude-code","mode":"autonomous","operation":"read_screen"');
	});

	test("a crashed plugin's screens leave resources/list, and reading one is a server error, not 'not found'", async () => {
		const host = fakeHost([manifest("tasks"), manifest("notes")]);
		host.infos[1] = { ...host.infos[1], state: "crashed", error: "boom" };
		const { core, dir } = makeCore(host);
		server = new AgentServer(core, join(dir, "agent.sock"));
		await server.start();
		const c = await client(server.path);
		c.send({ toolbelt: 1, client: "probe" });
		c.send({ jsonrpc: "2.0", id: 1, method: "resources/list" });
		expect((await c.reply(1)).result.resources.map((r: { uri: string }) => r.uri)).toEqual(["toolbelt://screens/tasks/main", "toolbelt://screens/tasks/settings"]);
		c.send({ jsonrpc: "2.0", id: 2, method: "resources/read", params: { uri: "toolbelt://screens/notes/main" } });
		expect((await c.reply(2)).error).toEqual({ code: -32603, message: "Notes is crashed: boom. The person can restart it in ToolBelt." });
		c.send({ jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: "toolbelt://screens/nope/main" } });
		expect((await c.reply(3)).error.code).toBe(-32002);
		c.socket.end();
	});

	test("refuses a connection without a hello and replaces a stale socket file", async () => {
		const host = fakeHost([manifest("tasks")]);
		const { core, dir } = makeCore(host);
		const path = join(dir, "agent.sock");
		await Bun.write(path, "stale");
		server = new AgentServer(core, path);
		await server.start();
		expect(server.listening).toBe(true);
		const c = await client(path);
		c.send({ jsonrpc: "2.0", id: 1, method: "initialize" });
		await Bun.sleep(50);
		expect(c.lines).toEqual([]);
		expect(core.state().sessions).toEqual([]);
		// A second server on the same path refuses rather than stealing it.
		const other = new AgentServer(makeCore(host).core, path);
		await other.start();
		expect(other.listening).toBe(false);
	});

	test("the CLI reads through the socket; the factory starts only when enabled", { timeout: 20_000 }, async () => {
		const host = fakeHost([manifest("tasks")]);
		const dir = tmp();
		let settings: AgentSettings = { enabled: false, access: {}, grants: [], writeGrants: [], chime: CHIME_DEFAULTS, actionSound: ACTION_SOUND_DEFAULTS, notify: NOTIFY_DEFAULTS };
		const agents = createAgentInterface({
			host,
			settings: () => settings,
			save: (next) => (settings = next),
			app: () => ({ name: "ToolBelt", version: "9.9.9", channel: "test", developmentProfile: null }),
			configRoot: dir,
			profileRoot: dir,
			bun: process.execPath,
			cliScript: join(import.meta.dir, "../src/cli/toolbelt.ts"),
			changed: () => {},
		});
		await agents.start();
		expect(agents.server.listening).toBe(false);
		const state = agents.handle({ operation: "setEnabled", enabled: true }) as { command: string[]; commandWarning: string | null };
		expect(settings.enabled).toBe(true);
		expect(state.command.slice(-2)).toEqual(["--socket", join(dir, "agent.sock")]);
		await Bun.sleep(50);
		expect(agents.server.listening).toBe(true);
		// Async: the server runs in this process.
		const cli = async (...args: string[]) => {
			const p = Bun.spawn([process.execPath, join(import.meta.dir, "../src/cli/toolbelt.ts"), "--socket", join(dir, "agent.sock"), ...args], { stdout: "pipe", stderr: "pipe" });
			const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
			return { code, out, err };
		};
		const status = await cli("status");
		expect(status.code).toBe(0);
		expect(status.out).toContain("Tasks (tasks) 1.0.0: running");
		const read = await cli("read", "tasks", "main", "--max-rows", "1", "--no-details");
		expect(read.out).toContain("Thing 0");
		expect(read.out).not.toContain("note 0");
		expect(read.out).toContain('offset 1 for more');
		expect(JSON.parse((await cli("screens", "--json")).out).screens).toHaveLength(2);
		expect((await cli("read", "nope")).code).toBe(2);
		// Mistakes in the command line are refused, not ignored.
		const bogus = await cli("read", "tasks", "--bogus");
		expect(bogus).toMatchObject({ code: 2, out: "" });
		expect(bogus.err).toContain("Unknown option for toolbelt read: --bogus");
		expect((await cli("status", "--max-rows", "3")).code).toBe(2);
		expect((await cli("read", "tasks", "--table")).err).toContain("--table needs a value");
		expect((await cli("read", "tasks", "main", "--table", "things", "--parent", "t0")).out).toContain("## Table things, rows under t0: 0 rows");
		expect(JSON.parse((await cli("read", "tasks", "--json")).out)).toMatchObject({ plugin: "tasks", tree: { type: "page" } });
		// Calls from one parent process (this test) are one session in the audit log.
		await Bun.sleep(80);
		const sessions = new Set(readFileSync(join(dir, "agent-audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.client === "toolbelt-cli").map((e) => e.session));
		expect(sessions.size).toBe(1);
		// A valued option followed by another option has no value; switches take true or false.
		expect((await cli("read", "tasks", "--row", "--json")).err).toContain("--row needs a value");
		expect((await cli("read", "tasks", "main", "--max-rows", "1", "--details=false")).out).not.toContain("note 0");
		expect((await cli("read", "tasks", "main", "--max-rows", "1", "--details=true")).out).toContain("note 0");
		expect((await cli("read", "tasks", "--details=maybe")).err).toContain("--details is a switch");
		// --client, else TOOLBELT_CLIENT, names the session: its grants and audit entries are its own.
		await cli("status", "--client", "Claude Code · repo");
		const named = Bun.spawn([process.execPath, join(import.meta.dir, "../src/cli/toolbelt.ts"), "--socket", join(dir, "agent.sock"), "status"], { stdout: "pipe", stderr: "pipe", env: { ...process.env, TOOLBELT_CLIENT: "Codex" } });
		expect(await named.exited).toBe(0);
		await Bun.sleep(80);
		const clients = new Set(readFileSync(join(dir, "agent-audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).client));
		expect(clients).toEqual(new Set(["toolbelt-cli", "Claude Code · repo", "Codex"]));
		expect(state.commandWarning).toContain("ToolBelt's source at");
		expect((await cli("skill")).out).toContain("name: toolbelt");
		agents.stop();
		const off = await cli("status");
		expect(off.code).toBe(1);
		expect(off.err).toContain("Settings → Agent Access");
		server = undefined;
	});
});

describe("where the CLI and its setup commands point", () => {
	test("the CLI in an app bundle uses that app's folder: ToolBelt Dev's talks to ToolBelt Dev", () => {
		const files: Record<string, string> = {
			"/A/Toolbelt-dev.app/Contents/Resources/version.json": JSON.stringify({ channel: "dev" }),
			"/B/Toolbelt.app/Contents/Resources/version.json": JSON.stringify({ channel: "stable" }),
		};
		const read = (path: string) => {
			const normal = path.replace(/\/app\/cli\/\.\.\/\.\./, "");
			if (!(normal in files)) throw new Error("ENOENT");
			return files[normal];
		};
		expect(bundledSettingsFolder("/A/Toolbelt-dev.app/Contents/Resources/app/cli", read)).toBe("Toolbelt Dev");
		expect(bundledSettingsFolder("/B/Toolbelt.app/Contents/Resources/app/cli/", read)).toBe("Toolbelt");
		expect(bundledSettingsFolder("/src/cli", read)).toBeNull();
	});
	test("setup commands that point into a build or source folder carry a warning", () => {
		expect(commandWarning("/Applications/Toolbelt.app/Contents/Resources/app/cli/toolbelt.js")).toBeNull();
		expect(commandWarning("/Users/me/Applications/Toolbelt.app/Contents/Resources/app/cli/toolbelt.js")).toBeNull();
		const dev = commandWarning("/Users/me/worktrees/tb/build.noindex/dev-macos-arm64/Toolbelt-dev.app/Contents/Resources/app/cli/toolbelt.js")!;
		expect(dev).toContain("the ToolBelt build at /Users/me/worktrees/tb/build.noindex/dev-macos-arm64/Toolbelt-dev.app");
		expect(dev).toContain("when a worktree is removed");
		expect(commandWarning("/Users/me/dev/toolbelt/src/cli/toolbelt.ts")).toContain("ToolBelt's source at /Users/me/dev/toolbelt/src/cli/toolbelt.ts");
	});
});

describe("Settings → Agent Access commands", () => {
	test("each agent gets add and remove commands; removing doesn't need ToolBelt", async () => {
		const { connectCommands } = await import("../src/ui/lib/agent-commands");
		const command = ["/Applications/Tool Belt.app/bun", "/app/cli/toolbelt.js", "--socket", "/x/agent.sock"];
		const byTitle = Object.fromEntries(connectCommands(command).map((c) => [c.title, Object.fromEntries(c.tabs.map((t) => [t.id, t.text]))]));
		expect(byTitle["Claude Code"].add).toBe("claude mcp add --scope user toolbelt -- '/Applications/Tool Belt.app/bun' /app/cli/toolbelt.js --socket /x/agent.sock mcp");
		expect(byTitle["Claude Code"].remove).toBe("claude mcp remove --scope user toolbelt");
		expect(byTitle.Codex).toEqual({ add: "codex mcp add toolbelt -- '/Applications/Tool Belt.app/bun' /app/cli/toolbelt.js --socket /x/agent.sock mcp", remove: "codex mcp remove toolbelt" });
		expect(JSON.parse(byTitle["Claude Desktop and other MCP clients"].json).mcpServers.toolbelt).toEqual({ command: command[0], args: [...command.slice(1), "mcp"] });
		for (const c of connectCommands(command)) if (c.tabs.some((t) => t.id === "remove")) expect(c.tabs.find((t) => t.id === "remove")!.text).not.toContain("toolbelt.js");
	});
});

describe("audit log", () => {
	const entry = (i: number) => ({
		at: 1_000_000 + i * 1000,
		session: "s",
		client: i % 3 === 0 ? "claude-code" : "codex",
		mode: (i % 5 === 0 ? "autonomous" : "interactive") as "autonomous" | "interactive",
		operation: i % 2 ? "read_screen" : "search_screens",
		plugin: i % 4 === 0 ? "tasks" : "updates",
		outcome: (i % 7 === 0 ? "denied" : i % 11 === 0 ? "error" : "ok") as "ok" | "denied" | "error",
		detail: `entry ${i} tag${i}z ${"x".repeat(150)}`,
	});
	function log(n: number, budget?: number) {
		const l = new AuditLog(join(tmp(), "agent-audit.jsonl"), budget);
		for (let i = 0; i < n; i++) l.append(entry(i));
		return l;
	}

	test("pages newest first across chunk boundaries, each entry once", () => {
		const l = log(3000); // ~600 KB: several 256 KB chunks
		const seen: number[] = [];
		let next: number | null | undefined;
		do {
			const page = l.query({ limit: 400, before: next ?? undefined });
			seen.push(...page.entries.map((e) => Number(e.detail!.split(" ")[1])));
			next = page.next;
		} while (next !== null);
		expect(seen).toEqual(Array.from({ length: 3000 }, (_, i) => 2999 - i));
	});

	test("filters by words, plugin, result, mode and time, and fetches what's newer", () => {
		const l = log(300);
		const page = l.query({ limit: 500, filter: { plugins: ["tasks"], outcomes: ["denied"], modes: ["interactive"], since: 1_000_000 + 100_000 } });
		expect(page.entries.length).toBeGreaterThan(0);
		expect(page.entries.every((e) => e.plugin === "tasks" && e.outcome === "denied" && e.mode === "interactive" && e.at >= 1_100_000)).toBe(true);
		// Labels match too: "Read a screen" is read_screen.
		expect(l.query({ limit: 500, filter: { query: "READ a screen claude" } }).entries.every((e) => e.operation === "read_screen" && e.client === "claude-code")).toBe(true);
		const top = l.query({ limit: 1 }).entries[0];
		l.append(entry(300));
		l.append(entry(301));
		const newer = l.query({ after: top.id });
		expect(newer.entries.map((e) => e.detail!.split(" ")[1])).toEqual(["301", "300"]);
		expect(newer.next).toBeNull();
		expect(l.query({ after: newer.entries[0].id }).entries).toEqual([]);
	});

	test("a list matches any of its values", () => {
		const l = log(100);
		const both = l.query({ limit: 500, filter: { outcomes: ["denied", "error"] } }).entries;
		expect(new Set(both.map((e) => e.outcome))).toEqual(new Set(["denied", "error"]));
		expect(l.query({ limit: 500, filter: { plugins: ["tasks", "updates"] } }).entries).toHaveLength(100);
	});

	test("a past time range is found without scanning the whole log, and is exact", () => {
		// Entries every second; the range is 20 seconds a third of the way into a ~600 KB log.
		const l = log(3000, 300 * 1024);
		const since = 1_000_000 + 1000 * 1000;
		const until = since + 19_000;
		const page = l.query({ limit: 100, filter: { since, until } });
		expect(page.entries.map((e) => e.at)).toEqual(Array.from({ length: 20 }, (_, i) => until - i * 1000));
		// Past the start it stops: no cursor into older entries.
		expect(page.next).toBeNull();
		// Pages within the range continue from the cursor.
		const first = l.query({ limit: 8, filter: { since, until } });
		const second = l.query({ limit: 100, before: first.next!, filter: { since, until } });
		expect([...first.entries, ...second.entries].map((e) => e.at)).toEqual(page.entries.map((e) => e.at));
	});

	test("a search stops at its scan budget and continues from the cursor", () => {
		const l = log(3000, 300 * 1024);
		const rare = { query: "tag5z" };
		const first = l.query({ limit: 10, filter: rare });
		expect(first.entries).toEqual([]);
		expect(first.next).not.toBeNull();
		let next = first.next;
		let found: string[] = [];
		while (next !== null && !found.length) {
			const page = l.query({ limit: 10, before: next, filter: rare });
			found = page.entries.map((e) => e.detail!.split(" ")[1]);
			next = page.next;
		}
		expect(found).toEqual(["5"]);
	});

	test("a missing log is an empty page", () => {
		expect(new AuditLog(join(tmp(), "none.jsonl")).query()).toEqual({ entries: [], next: null });
	});
});

describe("Activity time ranges", () => {
	test("bounds and labels", async () => {
		const { rangeBounds, rangeLabel, localTime } = await import("../src/ui/lib/time-range");
		const now = new Date(2026, 10, 25, 15, 30).getTime();
		expect(rangeBounds({ preset: "1h" }, now)).toEqual({ since: now - 3_600_000 });
		expect(rangeBounds({ preset: "today" }, now)).toEqual({ since: new Date(2026, 10, 25).getTime() });
		expect(rangeBounds({ preset: "yesterday" }, now)).toEqual({ since: new Date(2026, 10, 24).getTime(), until: new Date(2026, 10, 25).getTime() - 1 });
		// A date alone covers the whole day; a time covers its whole minute.
		expect(rangeBounds({ from: "2026-11-20", to: "2026-11-20" })).toEqual({ since: new Date(2026, 10, 20).getTime(), until: new Date(2026, 10, 21).getTime() - 1 });
		expect(rangeBounds({ from: "2026-11-20T09:00", to: "" })).toEqual({ since: new Date(2026, 10, 20, 9).getTime(), until: undefined });
		expect(localTime("2026-11-20T11:00", true)).toBe(new Date(2026, 10, 20, 11, 1).getTime() - 1);
		expect(rangeLabel(null)).toBeNull();
		expect(rangeLabel({ preset: "7d" })).toBe("Last 7 days");
		expect(rangeLabel({ from: "2026-11-20T09:00", to: "2026-11-20T11:00" })).toMatch(/^Nov 20, .*9.*00.* – .*11.*00/);
		// The year shows once it isn't this one.
		expect(rangeLabel({ from: `${new Date().getFullYear()}-11-20`, to: "" })).toBe("Since Nov 20");
	});
});
