// An agent's field change made from a value it read (capability `agent.field-expect`): the SDK
// checks the event's `expect` against a fresh render before onEvent, answers a conflict without
// calling it when the field changed, and keeps a tags field's other tags as they are now.
import { expect, test } from "bun:test";
import { lazyPane } from "../src/sdk";
import { fakeHost } from "../src/sdk/testing";
import { checkExpect, sameFieldValue } from "../src/shared/expect";
import type { TagValue } from "../src/shared/protocol";

type Task = { id: string; note: string; labels: TagValue[] };

test("a field that still holds what the change was made from is changed; one that changed is a conflict", async () => {
	const tasks: Task[] = [{ id: "1", note: "draft", labels: [] }];
	const seen: unknown[] = [];
	const h = fakeHost({
		forms: { details: { effect: "write" } },
		render: {
			"screen:main": () => ({
				type: "table",
				id: "tasks",
				columns: [{ key: "title", title: "Task" }],
				rows: tasks.map((t) => ({ id: t.id, cells: { title: t.id }, pane: lazyPane(() => [{ type: "form", id: "details", fields: [{ type: "text", id: "note", label: "Note", value: t.note }] }]) })),
			}),
		},
		onEvent(_s, name, payload) {
			seen.push(payload);
			const p = payload as { rowId: string; value: string };
			if (name === "field") tasks.find((t) => t.id === p.rowId)!.note = p.value;
		},
	});
	await h.hello();
	await h.open("screen:main", "agent:a");
	const field = (value: string, old: string) => h.event("screen:main", "field", { form: "details", field: "note", rowId: "1", value }, { instance: "agent:a", origin: "agent", expect: { value: old } });
	expect(await field("first", "draft")).toMatchObject({ handled: true });
	expect(tasks[0].note).toBe("first");
	// Someone changed it to "first" since; a change made from "draft" is refused and says what it holds now.
	const refused = await field("second", "draft");
	expect(refused).toMatchObject({ handled: false, error: expect.stringContaining("conflict"), conflict: { value: "first" } });
	expect(tasks[0].note).toBe("first");
	expect(seen).toHaveLength(1);
	// A row that isn't there anymore: a conflict without a value.
	expect(await h.event("screen:main", "field", { form: "details", field: "note", rowId: "9", value: "x" }, { instance: "agent:a", origin: "agent", expect: { value: "" } })).toMatchObject({ handled: false, conflict: {} });
	// Without expect, as before.
	expect(await h.event("screen:main", "field", { form: "details", field: "note", rowId: "1", value: "third" }, { instance: "agent:a", origin: "agent" })).toMatchObject({ handled: true });
	expect(tasks[0].note).toBe("third");
	h.close();
});

test("a tags change checks only its own tags and keeps the others as they are now", async () => {
	const tasks: Task[] = [{ id: "1", note: "", labels: [{ key: "priority", value: "Low" }] }];
	const seen: unknown[] = [];
	const keys = [
		{ key: "assignee", label: "Assignee", values: ["Claude Code", "Codex"], freeform: true },
		{ key: "priority", label: "Priority", values: ["Low", "High"] },
	];
	const h = fakeHost({
		forms: { details: { effect: "write" } },
		render: {
			"screen:main": () => ({
				type: "table",
				id: "tasks",
				columns: [{ key: "title", title: "Task" }],
				rows: tasks.map((t) => ({ id: t.id, cells: { title: t.id }, pane: lazyPane(() => [{ type: "form", id: "details", fields: [{ type: "tags", id: "labels", label: "Labels", value: t.labels, keys }] }]) })),
			}),
		},
		onEvent(_s, name, payload) {
			seen.push(payload);
			const p = payload as { rowId: string; value: TagValue[] };
			if (name === "field") tasks.find((t) => t.id === p.rowId)!.labels = p.value;
		},
	});
	await h.hello();
	await h.open("screen:main", "agent:a");
	// The agent read Priority: Low and no Assignee; meanwhile the person made it High.
	const read: TagValue[] = [{ key: "priority", value: "Low" }];
	tasks[0].labels = [{ key: "priority", value: "High" }];
	const claim = (from: TagValue[], to: TagValue[], keys?: string[]) =>
		h.event("screen:main", "field", { form: "details", field: "labels", rowId: "1", value: to }, { instance: "agent:a", origin: "agent", expect: { value: from, ...(keys ? { keys } : {}) } });
	// Its claim of Assignee only: Priority stays High, as the person set it.
	expect(await claim(read, [...read, { key: "assignee", value: "Codex" }], ["assignee"])).toMatchObject({ handled: true });
	expect(tasks[0].labels).toEqual([{ key: "priority", value: "High" }, { key: "assignee", value: "Codex" }]);
	// Another agent read no Assignee: its claim is a conflict, and the plugin isn't called.
	const before = seen.length;
	const second = await claim(read, [...read, { key: "assignee", value: "Claude Code" }], ["assignee"]);
	expect(second).toMatchObject({ handled: false, conflict: { value: [{ key: "priority", value: "High" }, { key: "assignee", value: "Codex" }] } });
	expect(seen).toHaveLength(before);
	// Set whole, any change is a conflict.
	expect(await claim(read, [{ key: "priority", value: "High" }])).toMatchObject({ handled: false });
	h.close();
});

test("values compare as the person reads them: tags as sets, empty alike, text trimmed", () => {
	const tags = { type: "tags" as const };
	expect(sameFieldValue(tags, [{ key: "a", value: "x" }, { key: "b" }], [{ key: "b" }, { key: "a", value: "x" }])).toBe(true);
	expect(sameFieldValue(tags, [{ key: "a", value: "x" }], [{ key: "a", value: "x" }, { key: "b" }], ["a"])).toBe(true);
	expect(sameFieldValue(tags, [{ key: "a", value: "x" }], [{ key: "a", value: "y" }, { key: "b" }], ["a"])).toBe(false);
	expect(sameFieldValue({ type: "text" }, "", undefined)).toBe(true);
	expect(sameFieldValue({ type: "text" }, " a ", "a")).toBe(true);
	expect(sameFieldValue({ type: "select" }, "a", "b")).toBe(false);
	expect(checkExpect(tags, { value: [], keys: ["a"] }, [{ key: "a", value: "x" }], [{ key: "b" }])).toEqual({ value: [{ key: "b" }, { key: "a", value: "x" }] });
	expect(checkExpect(tags, { value: [], keys: ["a"] }, [{ key: "a", value: "x" }], [{ key: "a", value: "y" }])).toEqual({ conflict: true });
});
