import { describe, expect, test } from "bun:test";
import { SHORTCUTS, SHORTCUT_GROUPS, searchShortcuts } from "../src/ui/lib/shortcut-reference";

const labels = (q: string) => searchShortcuts(q).map((s) => s.label);

describe("shortcut reference", () => {
	test("every entry belongs to a group, and labels are unique within a group", () => {
		const groups = new Set(SHORTCUT_GROUPS.map((g) => g.id));
		for (const s of SHORTCUTS) expect(groups.has(s.group)).toBe(true);
		const seen = new Set(SHORTCUTS.map((s) => `${s.group}/${s.label}`));
		expect(seen.size).toBe(SHORTCUTS.length);
		for (const g of SHORTCUT_GROUPS) expect(SHORTCUTS.some((s) => s.group === g.id)).toBe(true);
	});

	test("an empty query lists everything", () => {
		expect(searchShortcuts("")).toHaveLength(SHORTCUTS.length);
		expect(searchShortcuts("   ")).toHaveLength(SHORTCUTS.length);
	});

	test("finds by words, hints and synonyms", () => {
		expect(labels("drawer")).toContain("Show or hide the details drawer");
		expect(labels("hide")).toEqual(expect.arrayContaining(["Collapse or expand the sidebar", "Show or hide the details drawer", "Close the window"]));
		expect(labels("search")).toContain("Filter");
		expect(labels("SIDEBAR panels")).toContain("Collapse or expand the sidebar");
	});

	test("finds by key symbols and key names", () => {
		expect(labels("⌥⌘B")).toEqual(["Show or hide the details drawer"]);
		expect(labels("⌘+B")).toEqual(expect.arrayContaining(["Collapse or expand the sidebar", "Show or hide the details drawer"]));
		expect(labels("cmd b")).toEqual(expect.arrayContaining(["Collapse or expand the sidebar", "Show or hide the details drawer"]));
		expect(labels("escape")).toEqual(expect.arrayContaining(["Back to the rows", "Cancel a dialog", "Deselect the row"]));
		expect(labels("⌘3")).toEqual(["Switch tool"]);
		expect(labels("⌘B")).toEqual(["Collapse or expand the sidebar"]);
		expect(labels("⌘⌥B")).toEqual(["Show or hide the details drawer"]);
		expect(labels("/")).toEqual(["Filter"]);
	});

	test("words match from the start of a word", () => {
		expect(labels("row")).toContain("Move through rows");
		expect(labels("row")).not.toContain("Move within tools, tabs, choices and menus");
		expect(labels("draw")).toContain("Show or hide the details drawer");
		expect(labels("rawer")).toEqual([]);
	});

	test("a single character matches a whole key, not part of a word", () => {
		expect(labels("b")).not.toContain("Next tab");
		expect(labels("b")).toContain("Collapse or expand the sidebar");
	});

	test("nothing matches nonsense", () => {
		expect(searchShortcuts("zzqx")).toEqual([]);
	});
});
