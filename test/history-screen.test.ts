// How the History screen (src/ui/lib/history-names.ts) names journaled changes: the journal holds ids only,
// so labels and row titles come from the plugin's screens, and ids read as words otherwise.
import { describe, expect, test } from "bun:test";
import { humanize, rowsText, what } from "../src/ui/lib/history-names";

describe("naming changes", () => {
	test("the action's label, the field edited, else the id as words", () => {
		expect(what({ name: "add-update", label: "Add update" })).toBe("Add update");
		expect(what({ name: "task.title", field: "Name" })).toBe("Edited Name");
		expect(what({ name: "add-update" })).toBe("Add update");
		expect(what({ name: "markDone" })).toBe("Mark done");
		expect(what({ name: "task.due_date" })).toBe("Edited due date");
		expect(what({ name: "reorder" })).toBe("Moved");
		expect(what({ name: "toolbelt:restore" })).toBe("Restored a snapshot");
		expect(humanize("save")).toBe("Save");
		expect(humanize("--")).toBe("--");
	});

	test("rows by their titles where known, by id otherwise", () => {
		expect(rowsText({})).toBe("");
		expect(rowsText({ rows: ["3"] })).toBe("Row 3");
		expect(rowsText({ rows: ["3", "4"] })).toBe("Rows 3, 4");
		expect(rowsText({ rows: ["3"], titles: { "3": "Write report" } })).toBe("“Write report”");
		expect(rowsText({ rows: ["3", "7"], titles: { "3": "Write report" } })).toBe("“Write report”, row 7");
		expect(rowsText({ rows: ["1", "2", "3", "4", "5", "6", "7"], titles: { "1": "A" } })).toBe("“A”, row 2, row 3, row 4, row 5 and 2 more");
	});
});
