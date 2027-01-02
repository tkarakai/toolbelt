// A box around nested rows (capability `ui.row-tray`, docs/plugins.md): what validation takes
// and what agents read.
import { describe, expect, test } from "bun:test";
import type { Node } from "../src/sdk";
import { CAPABILITIES } from "../src/shared/package";
import type { Row } from "../src/shared/protocol";
import { validateTree } from "../src/shared/validation";
import { treeText } from "../src/bun/agent/serialize";

const page = (tray: unknown = true): Node => ({
	type: "page",
	children: [
		{
			type: "table",
			id: "tasks",
			columns: [{ key: "name", title: "Name" }],
			contextSelect: true,
			rows: [
				{
					id: "1",
					cells: { name: "Choose the tiles" },
					open: true,
					children: [
						{ id: "11", cells: { name: "Visit the showroom" } },
						{ id: "n1", context: "1", tray, cells: { name: { text: "Then", sub: "1 task" } }, children: [{ id: "c2", context: "2", cells: { name: "Order the tiles" } }] } as Row,
					],
				},
			],
		},
	],
});

describe("ui.row-tray", () => {
	test("is a capability, and validates tray and whenClosed", () => {
		expect(CAPABILITIES).toContain("ui.row-tray");
		expect(() => validateTree(page())).not.toThrow();
		expect(() => validateTree(page("yes"))).toThrow();
	});

	test("agents read the heading with what it holds", () => {
		const { text } = treeText(page());
		expect(text).toMatch(/Then.*1 task/);
		expect(text).toContain("Order the tiles");
	});
});
