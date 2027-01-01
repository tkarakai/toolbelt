// Pills in a table's cells as links (capability `ui.cell-tag-open`, docs/plugins.md): what
// validation takes, which pills the host takes the event for, the declared place, what agents read.
import { describe, expect, test } from "bun:test";
import { declarePlugin, renderProblem, type Node } from "../src/sdk";
import { checkEvent, undeclared } from "../src/shared/actions";
import { CAPABILITIES } from "../src/shared/package";
import { validateTree } from "../src/shared/validation";
import { treeJson, treeText } from "../src/bun/agent/serialize";
import type { Action, Declarations } from "../src/shared/protocol";

type Table = Extract<Node, { type: "table" }>;
const table = (extra: Partial<Table> = {}): Table => ({
	type: "table",
	id: "tasks",
	columns: [{ key: "name", title: "Name" }],
	contextSelect: true,
	tagOpen: { id: "go", label: "Go to it" },
	rows: [
		{ id: "1", cells: { name: "Choose" }, children: [{ id: "c2@1", context: "2", cells: { name: { text: "Order", tags: [{ text: "Needs #1" }, { text: "#8", value: "8", lead: "also needs" }] } } }] },
		{ id: "8", cells: { name: "Bank" } },
	],
	...extra,
});
const page = (t: Table): Node => ({ type: "page", children: [t] });
const event = { table: "tasks", rowId: "2", tag: "8" };

describe("ui.cell-tag-open", () => {
	test("is a capability, and validates tagOpen, value and lead", () => {
		expect(CAPABILITIES).toContain("ui.cell-tag-open");
		expect(() => validateTree(page(table()))).not.toThrow();
		expect(() => validateTree(page(table({ tagOpen: { id: "go" } as Action })))).toThrow();
		expect(() => validateTree(page(table({ rows: [{ id: "1", cells: { name: { text: "A", tags: [{ text: "B", value: 8 as unknown as string }] } } }] })))).toThrow();
	});

	test("the host takes the event for a pill with that value on that row, a context row as the one it stands for", () => {
		expect(checkEvent(page(table()), "go", event)).not.toHaveProperty("refused");
		for (const bad of [{ ...event, tag: "1" }, { ...event, rowId: "8" }, { ...event, rowId: "c2@1" }, { ...event, table: "other" }, { ...event, extra: 1 }, { table: "tasks", rowId: "2" }]) expect(checkEvent(page(table()), "go", bad)).toHaveProperty("refused");
		expect(checkEvent(page(table({ tagOpen: { id: "go", label: "Go to it", disabled: true } })), "go", event)).toHaveProperty("refused");
		expect(checkEvent(page(table({ tagOpen: undefined })), "go", event)).toHaveProperty("refused");
	});

	test("it is declared on the screen's page, also while no pill offers it", () => {
		expect(undeclared(page(table({ rows: [] })), { actions: {} })).toContain("go");
		const check = (on: string) => {
			const ui = declarePlugin({ purpose: "Tasks.", surfaces: { "screen:tasks": { purpose: "Every task.", tables: { tasks: { row: "A task." } } } }, actions: { go: { effect: "view", label: "Go to it", on } } });
			const d: Declarations = { views: {}, ...ui.declarations };
			return renderProblem(page(table({ tagOpen: ui.action("go") })), "screen:tasks", d, ui.vocabularies());
		};
		expect(check("page:tasks")).toBeNull();
		expect(check("rows:tasks")).toContain("isn't declared on page:tasks");
	});

	test("agents read a pill with its lead, and not an action kept from them", () => {
		expect(treeText(page(table())).text).toContain("[Needs #1, also needs #8]");
		const declared = { actions: { go: { effect: "view", agent: false } } } as never;
		expect(JSON.stringify(treeJson(page(table()), { declared }))).not.toContain("Go to it");
	});
});
