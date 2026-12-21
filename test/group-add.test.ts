// Adding a row to a group from its header (capability `ui.group-add`, docs/plugins.md, "Adding to
// a group"): what validation takes, which headers offer it and the path each sends, how the host
// checks the event, the declared place and what agents read.
import { describe, expect, test } from "bun:test";
import { declarePlugin, renderProblem, type Node } from "../src/sdk";
import { checkEvent, undeclared } from "../src/shared/actions";
import { tableGroups } from "../src/shared/sections";
import { CAPABILITIES } from "../src/shared/package";
import { validateTree } from "../src/shared/validation";
import { treeJson } from "../src/bun/agent/serialize";
import type { Action, Declarations, Section } from "../src/shared/protocol";

type Table = Extract<Node, { type: "table" }>;

const sections: Section[] = [
	{ id: "todo", label: "To do", sections: [{ id: "todo/l1=Home", label: "Home" }, { id: "todo/l1=Work", label: "Work" }] },
	{ id: "settled", label: "Settled", add: false, sections: [{ id: "settled/l1=Home", label: "Home" }] },
];

const table = (extra: Partial<Table> = {}): Table => ({
	type: "table",
	id: "tasks",
	columns: [{ key: "name", title: "Name" }],
	sections,
	groupAdd: { id: "new-in", label: "New task", icon: "plus", key: "n" },
	rows: [
		{ id: "1", group: "todo/l1=Home", cells: { name: "Mop" } },
		{ id: "2", group: ["todo/l1=Work", { id: "p", label: "Project" }], cells: { name: "Ship" } },
		{ id: "3", group: ["todo/l1=Work", { id: "q", label: "Quiet", add: false }], cells: { name: "Wait" } },
		{ id: "4", group: "settled/l1=Home", cells: { name: "Done" } },
		{ id: "5", group: [{ id: "kind:7", label: "People" }], cells: { name: "Ann" } },
		{ id: "6", group: [{ id: "ended", label: "Ended", add: false }], cells: { name: "Old" } },
	],
	...extra,
});
const page = (t: Table): Node => ({ type: "page", children: [t] });

describe("ui.group-add", () => {
	test("is a capability, and validates groupAdd and add: false", () => {
		expect(CAPABILITIES).toContain("ui.group-add");
		expect(() => validateTree(page(table()))).not.toThrow();
		expect(() => validateTree(page(table({ groupAdd: { id: "new-in" } as Action })))).toThrow();
		expect(() => validateTree(page(table({ sections: [{ id: "a", label: "A", add: true as unknown as false }] })))).toThrow();
		expect(() => validateTree(page(table({ rows: [{ id: "1", group: [{ label: "A", add: true as unknown as false }], cells: {} }] })))).toThrow();
	});

	test("lists every header with its path, and add: false reaches the groups inside", () => {
		const groups = tableGroups(table().sections, table().rows);
		const by = (path: string[]) => groups.find((g) => g.path.join("/") === path.join("/"));
		expect(by(["todo"])).toEqual({ path: ["todo"], label: "To do", add: true });
		expect(by(["todo", "todo/l1=Home"])?.add).toBe(true);
		expect(by(["todo", "todo/l1=Work", "p"])).toEqual({ path: ["todo", "todo/l1=Work", "p"], label: "Project", add: true });
		expect(by(["todo", "todo/l1=Work", "q"])?.add).toBe(false);
		expect(by(["settled"])?.add).toBe(false);
		expect(by(["settled", "settled/l1=Home"])?.add).toBe(false);
		expect(by(["kind:7"])).toEqual({ path: ["kind:7"], label: "People", add: true });
		expect(by(["ended"])?.add).toBe(false);
		// Declared sections first, in order, then the rows' groups as they appear.
		expect(groups.map((g) => g.path.at(-1))).toEqual(["todo", "todo/l1=Home", "todo/l1=Work", "settled", "settled/l1=Home", "p", "q", "kind:7", "ended"]);
	});

	test("the host takes the event for a header that offers it, with its whole path", () => {
		const tree = page(table());
		for (const groups of [["todo"], ["todo", "todo/l1=Home"], ["todo", "todo/l1=Work", "p"], ["kind:7"]]) expect(checkEvent(tree, "new-in", { table: "tasks", groups })).not.toHaveProperty("refused");
		for (const groups of [["settled"], ["settled", "settled/l1=Home"], ["todo", "todo/l1=Work", "q"], ["ended"], ["todo/l1=Home"], ["nowhere"]]) expect(checkEvent(tree, "new-in", { table: "tasks", groups })).toHaveProperty("refused");
		expect(checkEvent(tree, "new-in", { table: "tasks", groups: ["todo"], extra: 1 })).toHaveProperty("refused");
		expect(checkEvent(tree, "new-in", { table: "other", groups: ["todo"] })).toHaveProperty("refused");
		expect(checkEvent(page(table({ groupAdd: undefined })), "new-in", { table: "tasks", groups: ["todo"] })).toHaveProperty("refused");
		expect(checkEvent(page(table({ groupAdd: { id: "new-in", label: "New task", disabled: true } })), "new-in", { table: "tasks", groups: ["todo"] })).toHaveProperty("refused");
		expect(undeclared(tree, { actions: {} })).toContain("new-in");
	});

	test("in declared mode it is declared on the screen's page", () => {
		const declaration = (on: string) =>
			declarePlugin({
				purpose: "Tasks.",
				surfaces: { "screen:tasks": { purpose: "Every task.", tables: { tasks: { row: "A task." } } } },
				actions: { "new-in": { effect: "view", label: "New task", on } },
			});
		const check = (on: string) => {
			const ui = declaration(on);
			const d: Declarations = { views: {}, ...ui.declarations };
			return renderProblem(page(table({ groupAdd: ui.action("new-in") })), "screen:tasks", d, ui.vocabularies());
		};
		expect(check("page:tasks")).toBeNull();
		expect(check("rows:tasks")).toContain(`isn't declared on page:tasks`);
	});

	test("agents don't read the opt-outs, nor a groupAdd kept from them", () => {
		const json = JSON.stringify(treeJson(page(table()), { declared: { actions: { "new-in": { effect: "view", agent: false } } } as never }));
		expect(json).not.toContain('"add"');
		expect(json).not.toContain("new-in");
		expect(JSON.stringify(treeJson(page(table())))).toContain("new-in");
	});
});
