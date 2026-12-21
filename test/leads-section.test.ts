import { describe, expect, test } from "bun:test";
import { leadsSection } from "../src/ui/renderer/pure";
import type { Node } from "../src/shared/formatted";

const button = (label = "", addOnly = true): Node => ({ type: "form", id: "related-form", appearance: "inline", fields: [{ type: "tags", id: "related", label, value: [], keys: [], addOnly, add: { label: "Add relationship", primary: true } }] });
const card = (focus?: string): Node => ({ type: "card", id: "blocks", title: "Blocks", collapsible: true, actions: [{ id: "add", label: "Add to Blocks…", ...(focus ? { focus } : {}) }], children: [] });

describe("leadsSection", () => {
	test("an Add button before a section whose action focuses it leads that section", () => {
		expect(leadsSection(button(), card("related"))).toBe(true);
	});
	test("a section that doesn't add through the button, or nothing after it, keeps the rule below", () => {
		expect(leadsSection(button(), card())).toBe(false);
		expect(leadsSection(button(), card("other"))).toBe(false);
		expect(leadsSection(button(), undefined)).toBe(false);
	});
	test("only a lone label-less add-only field counts", () => {
		expect(leadsSection(button("Related"), card("related"))).toBe(false);
		expect(leadsSection(button("", false), card("related"))).toBe(false);
	});
});
