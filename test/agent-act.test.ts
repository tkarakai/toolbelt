// Agents act (docs/agent-interface.md, "Acting"; B1.3): choosing the action or form an agent names,
// values in each field's shape, what changed between renders, reads that say what can be done, write
// grants, routing, limits and the host's own checks on agents' events.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { changes, coerce, pickAction, pickForm, pickNamed, sameWord, CHANGE_LINES } from "../src/bun/agent/act";
import { fieldKind, treeJson, treeText, type Declared } from "../src/bun/agent/serialize";
import { personRouting } from "../src/bun/agent";
import { agentSettings, effectiveAccess } from "../src/shared/agents";
import { offerings } from "../src/shared/actions";
import type { Field, Node } from "../src/shared/protocol";
import { createWorld, until, type World } from "./agent-scenarios/harness";

const declared: Declared = {
	actions: {
		new: { effect: "view" },
		save: { effect: "write" },
		done: { effect: "write" },
		"done-all": { effect: "write" },
		snooze: { effect: "write" },
		purge: { effect: "destructive" },
		open: { effect: "external" },
		secret: { effect: "write", agent: false },
		reply: { effect: "write" },
		star: { effect: "write" },
		refresh: { effect: "view" },
	},
	forms: { draft: { effect: "view" }, pane: { effect: "write" }, hidden: { effect: "write", agent: false } },
};

const tree = (dialog = false): Node => ({
	type: "page",
	actions: [{ id: "new", label: "New" }, { id: "refresh", label: "Refresh" }, { id: "secret", label: "Secret thing" }],
	children: [
		{ type: "card", id: "c1", title: "Inbox", actions: [{ id: "refresh", label: "Refresh" }], children: [] },
		{
			type: "table",
			id: "tasks",
			columns: [{ key: "title", title: "Title" }],
			actions: [{ id: "done", label: "Done" }, { id: "snooze", label: "Snooze", menu: [{ id: "star", label: "Star" }] }, { id: "purge", label: "Purge", confirm: "Purge it?" }, { id: "secret", label: "Secret thing" }],
			bulkActions: [{ id: "done-all", label: "Done" }],
			rows: [
				{ id: "t1", cells: { title: "Write report" }, targets: { snooze: [{ id: "tomorrow", label: "Tomorrow" }] }, pane: [{ type: "composer", id: "comments", action: { id: "reply", label: "Reply" } }, { type: "form", id: "pane", fields: [{ type: "select", id: "status", label: "Status", value: "todo", options: [{ value: "todo", label: "To do" }, { value: "done", label: "Done" }] }, { type: "text", id: "pin", label: "PIN", value: "", sensitive: true }] }] },
				{ id: "t2", cells: { title: "Call Ann" }, actions: ["done"] },
			],
		},
	],
	dialog: dialog
		? { id: "d", title: "New task", children: [{ type: "form", id: "draft", fields: [{ type: "text", id: "title", label: "Title", value: "Plan" }, { type: "switch", id: "urgent", label: "Urgent", value: false }] }], actions: [{ id: "save", label: "Save", primary: true }] }
		: undefined,
});

describe("which action an agent names", () => {
	test("offerings name every place with its kind and payload", () => {
		const kinds = offerings(tree(true)).actions.map((o) => `${o.kind}:${o.name}`);
		for (const k of ["toolbar:new", "card:refresh", "row:done", "row:star", "bulk:done-all", "composer:reply", "dialog:save"]) expect(kinds).toContain(k);
		expect(offerings(tree()).actions.find((o) => o.kind === "composer")!.payload).toEqual({ composer: "comments", rowId: "t1" });
	});
	test("by id or label; a shared label is read by the address, else refused with the ids", () => {
		const t = tree();
		const ok = pickAction(t, declared, { action: "SNOOZE", row: "t1", target: "tomorrow" });
		expect(ok).toMatchObject({ offering: { name: "snooze" }, payload: { rowId: "t1", target: "tomorrow" }, notes: [] });
		expect(pickAction(t, declared, { action: "Postpone", row: "t1" })).toMatchObject({ reason: "unknown action", refused: 'Row "t1" offers no action "Postpone". Nothing was done. Actions on this row: Done, Snooze, Star, Purge, Reply.' });
		// Without a row, the screen's actions.
		expect(pickAction(t, declared, { action: "Postpone" })).toMatchObject({ reason: "unknown action", refused: expect.stringContaining("Actions here: New, Refresh, Done, Snooze, Star, Purge, Reply") });
		// A label a row action and a bulk action share: the address picks (row: the row's; rows: the bulk one).
		expect(pickAction(t, declared, { action: "Done", row: "t1" })).toMatchObject({ offering: { name: "done" } });
		expect(pickAction(t, declared, { action: "Done", rows: ["t1", "t2"] })).toMatchObject({ offering: { name: "done-all" } });
		expect(pickAction(t, declared, { action: "Done", rows: ["t1"] })).toMatchObject({ offering: { name: "done-all" } });
		expect(pickAction(t, declared, { action: "star", row: "t1" })).toMatchObject({ offering: { name: "star" } });
	});
	test("rows address bulk actions; one row takes a bulk action too", () => {
		expect(pickAction(tree(), declared, { action: "done-all", rows: ["t1", "t2"] })).toMatchObject({ payload: { rowIds: ["t1", "t2"] }, rows: [{ id: "t1", title: "Write report" }, { id: "t2", title: "Call Ann" }] });
		expect(pickAction(tree(), declared, { action: "done-all", row: "t2" })).toMatchObject({ payload: { rowIds: ["t2"] } });
		expect(pickAction(tree(), declared, { action: "done-all", rows: ["t1", "nope"] })).toEqual({ missingRow: "nope" });
	});
	test("a row's own actions; a missing row is for the caller to explain", () => {
		expect(pickAction(tree(), declared, { action: "snooze", row: "t2" })).toMatchObject({ refused: expect.stringContaining("Its actions: Done") });
		expect(pickAction(tree(), declared, { action: "done", row: "t9" })).toEqual({ missingRow: "t9" });
		expect(pickAction(tree(), declared, { action: "done" })).toMatchObject({ reason: "needs a row" });
	});
	test("without rows: an open dialog first, then the page; several places are refused", () => {
		expect(pickAction(tree(true), declared, { action: "save" })).toMatchObject({ offering: { kind: "dialog", dialog: "d" }, payload: { dialog: "d" } });
		expect(pickAction(tree(), declared, { action: "refresh" })).toMatchObject({ reason: "offered in several places", refused: expect.stringContaining('card "Inbox"') });
		expect(pickAction(tree(true), declared, { action: "save", dialog: "other" })).toMatchObject({ reason: "dialog not open" });
	});
	test("an id a row's menu and its drawer's composer share: passing text picks the composer", () => {
		const t = tree() as Extract<Node, { type: "page" }>;
		const table = t.children[1] as Extract<Node, { type: "table" }>;
		table.actions = [...(table.actions ?? []), { id: "reply", label: "Reply" }];
		expect(pickAction(t, declared, { action: "reply", row: "t1", text: "On it" })).toMatchObject({ offering: { kind: "composer" }, payload: { composer: "comments", rowId: "t1", text: "On it" } });
		expect(pickAction(t, declared, { action: "reply", row: "t1" })).toMatchObject({ offering: { kind: "row" }, payload: { rowId: "t1" } });
	});
	test("a tags field's create: passing text picks the place that takes the typed search", () => {
		const t: Node = { type: "form", id: "draft", fields: [{ type: "tags", id: "related", label: "Related", value: [], keys: [{ key: "blocks", label: "Blocks" }], create: { id: "new-related", label: "New task" } }] };
		expect(pickAction(t, declared, { action: "new-related", text: "Fix login" })).toMatchObject({ offering: { kind: "tag" }, payload: { form: "draft", field: "related", key: "blocks", text: "Fix login" } });
		expect(pickAction(t, declared, { action: "new-related" })).toMatchObject({ payload: { form: "draft", field: "related", key: "blocks" } });
	});
	test("text, targets, confirm and actions kept from agents", () => {
		expect(pickAction(tree(), declared, { action: "reply", row: "t1" })).toMatchObject({ reason: "needs text" });
		expect(pickAction(tree(), declared, { action: "reply", row: "t1", text: "On it" })).toMatchObject({ payload: { composer: "comments", rowId: "t1", text: "On it" } });
		expect(pickAction(tree(), declared, { action: "snooze", row: "t1", target: "never" })).toMatchObject({ reason: "unknown target" });
		expect(pickAction(tree(), declared, { action: "purge", row: "t1" })).toMatchObject({ offering: { action: { confirm: "Purge it?" } } });
		expect(pickAction(tree(), declared, { action: "Secret thing", row: "t1" })).toMatchObject({ reason: "not offered to agents" });
		expect(pickAction(tree(), declared, { action: "secret" })).toMatchObject({ reason: "not offered to agents" });
	});
});

describe("which form and values", () => {
	test("forms and fields by id or label, options by label, values in their field's shape", () => {
		const draft = pickForm(tree(true), declared, { form: "new task", values: { Title: "Ship", urgent: "yes" } }, 0);
		expect(draft).toMatchObject({ form: "draft", title: "New task", dialog: "d", entries: [{ payload: { form: "draft", field: "title", value: "Ship" } }, { payload: { form: "draft", field: "urgent", value: true } }] });
		const pane = pickForm(tree(), declared, { form: "pane", row: "t1", values: { Status: "Done" } }, 0);
		expect(pane).toMatchObject({ row: { id: "t1", title: "Write report" }, entries: [{ value: "done", shown: "Done", payload: { rowId: "t1" } }] });
	});
	test("refusals: a drawer form without its row, a sensitive field, a value that doesn't fit", () => {
		expect(pickForm(tree(), declared, { form: "pane", values: { status: "done" } }, 0)).toMatchObject({ reason: "needs a row" });
		expect(pickForm(tree(), declared, { form: "pane", row: "t1", values: { PIN: "1234" } }, 0)).toMatchObject({ reason: "secret field" });
		expect(pickForm(tree(), declared, { form: "pane", row: "t1", values: { status: "later" } }, 0)).toMatchObject({ reason: "value doesn't fit" });
		expect(pickForm(tree(), declared, { form: "pane", row: "t7", values: { status: "done" } }, 0)).toEqual({ missingRow: "t7" });
		expect(pickForm(tree(true), declared, { form: "draft", values: {} }, 0)).toMatchObject({ reason: "no values" });
	});
	test("a tag given in another tags field of the form is set on the field that has it", () => {
		const two = (): Node => ({
			type: "form",
			id: "draft",
			fields: [
				{ type: "text", id: "title", label: "Title", value: "" },
				{ type: "tags", id: "labels", label: "Labels", value: [], keys: [{ key: "priority", label: "Priority", values: ["High", "Low"] }] },
				{ type: "tags", id: "related", label: "Related", value: [], keys: [{ key: "parent", label: "Parent", values: ["#10 Launch the website", "#12 Switch DNS"] }, { key: "blocks", label: "Blocks", values: ["#10 Launch the website", "#12 Switch DNS"], multiple: true }] },
			],
		});
		const entry = (picked: unknown, field: string) => (picked as { entries: { payload: { field: string; value: unknown } }[] }).entries.find((e) => e.payload.field === field)?.payload.value;
		// Parent is Related's tag: it goes there, and Labels keeps its own.
		const moved = pickForm(two(), declared, { values: { Title: "FAQ", Labels: { Priority: "High", Parent: "website launch" } } }, 0);
		expect(entry(moved, "labels")).toEqual([{ key: "priority", value: "High" }]);
		expect(entry(moved, "related")).toEqual([{ key: "parent", value: "#10 Launch the website" }]);
		expect((moved as { notes: string[] }).notes).toContain('tag "Parent" of field "related", not of "labels"');
		// Beside the tags the call gives Related itself; a field left with no tag of its own isn't set.
		const beside = pickForm(two(), declared, { values: { Labels: { Parent: "launch" }, Related: { Blocks: "DNS" } } }, 0);
		expect(entry(beside, "labels")).toBeUndefined();
		expect(entry(beside, "related")).toEqual([{ key: "blocks", value: "#12 Switch DNS" }, { key: "parent", value: "#10 Launch the website" }]);
		// A tag no field has, and one the call sets in its own field too, are refused as before.
		expect(pickForm(two(), declared, { values: { Labels: { Colour: "red" } } }, 0)).toMatchObject({ refused: expect.stringContaining('Labels has no tag "Colour". Its tags: Priority.'), reason: "value doesn't fit" });
		expect(pickForm(two(), declared, { values: { Labels: { Parent: "launch" }, Related: { Parent: "DNS" } } }, 0)).toMatchObject({ refused: expect.stringContaining('Labels has no tag "Parent"') });
	});
	// A model writes who is in a role as a name, a list of names, or the role with its names.
	test("coerce: a field that takes names alone takes them as a model writes them", () => {
		const who: Field = { type: "tags", id: "role1", label: "Tenant", value: [], keys: [{ key: "1", label: "Me", flag: true }, { key: "2", label: "Dana Lee", flag: true }] };
		expect(fieldKind(who)).toBe('names, one ("A") or a list (["A", "B"]); {"<name>": false} takes one out: Me [1], Dana Lee [2]');
		expect(coerce(who, "Dana Lee")).toEqual({ value: [{ key: "2" }] });
		expect(coerce(who, ["Me", "Dana Lee"])).toEqual({ value: [{ key: "1" }, { key: "2" }] });
		expect(coerce(who, "Me, Dana Lee")).toEqual({ value: [{ key: "1" }, { key: "2" }] });
		// The role and who is in it: a key that names no tag is the names' label, not a tag.
		expect(coerce(who, { Tenant: ["Me", "Dana Lee"] })).toEqual({ value: [{ key: "1" }, { key: "2" }] });
		expect(coerce(who, { Landlord: "Dana Lee" })).toEqual({ value: [{ key: "2" }] });
		const both = { ...who, value: [{ key: "1" }, { key: "2" }] } as Field;
		expect(coerce(both, { "Dana Lee": false })).toEqual({ value: [{ key: "1" }] });
		// A name that isn't there: what to make first.
		const refused = coerce(who, "Harbor Mutual") as { refused: string };
		expect(refused.refused).toContain('Tenant [role1] has no tag "Harbor Mutual". Its tags: Me [1], Dana Lee [2].');
		expect(refused.refused).toContain("It takes those names only: one that isn't there yet has to be made first, where the map says they come from; then make this call again.");
		// A field with valued tags keeps its own notation and refusal.
		const tags: Field = { type: "tags", id: "labels", label: "Labels", value: [], keys: [{ key: "area", label: "Area", values: ["Home", "Work"] }, { key: "flag", label: "Flagged", flag: true }] };
		expect(fieldKind(tags)).toContain('tags, set with {"<tag>": "<value>"}');
		expect((coerce(tags, { Colour: "red" }) as { refused: string }).refused).not.toContain("made first");
	});

	test("coerce: switches, durations, tags, colors", () => {
		const tags: Field = { type: "tags", id: "labels", label: "Labels", value: [], keys: [{ key: "area", label: "Area", values: ["Home", "Work"] }, { key: "flag", label: "Flagged", flag: true }] };
		expect(coerce(tags, "area: work, Flagged")).toEqual({ value: [{ key: "area", value: "Work" }, { key: "flag" }] });
		expect(coerce(tags, "Area: Moon")).toMatchObject({ refused: expect.stringContaining("Its values: Home, Work") });
		// An object sets those tags and keeps the others; null or false removes one; a list replaces.
		const set: Field = { ...tags, value: [{ key: "area", value: "Home" }, { key: "flag" }] } as Field;
		expect(coerce(set, { Area: "work" })).toEqual({ value: [{ key: "flag" }, { key: "area", value: "Work" }] });
		expect(coerce(set, { Flagged: false })).toEqual({ value: [{ key: "area", value: "Home" }] });
		expect(coerce(set, { area: null })).toEqual({ value: [{ key: "flag" }] });
		// From the command line every value is text: "null" removes a tag as null does.
		expect(coerce(set, { area: "null" })).toEqual({ value: [{ key: "flag" }] });
		expect(coerce(set, ["Area: Work"])).toEqual({ value: [{ key: "area", value: "Work" }] });
		expect(coerce({ type: "duration", id: "d", label: "D", value: null, none: "Never" }, "90")).toEqual({ value: 90 });
		expect(coerce({ type: "duration", id: "d", label: "D", value: null, none: "Never" }, "none")).toEqual({ value: null });
		expect(coerce({ type: "switch", id: "s", label: "S", value: false }, "maybe")).toMatchObject({ refused: expect.any(String) });
		// A date clears as the person's clear button does it, with an empty value.
		const due: Field = { type: "datetime", id: "due", label: "Due", value: "2026-12-20" };
		expect(coerce(due, null)).toEqual({ value: "" });
		expect(coerce(due, "none")).toEqual({ value: "" });
		expect(coerce(due, "")).toEqual({ value: "" });
		expect(coerce(due, "2026-12-24")).toEqual({ value: "2026-12-24" });
		expect(coerce(due, 20261224)).toMatchObject({ refused: expect.stringContaining("Due") });
		// A repeat rule: typed, as an object, or none when the field names it.
		const repeat: Field = { type: "recurrence", id: "r", label: "Repeats", value: null, none: "Doesn't repeat" };
		expect(coerce(repeat, "every 2nd tue")).toEqual({ value: { freq: "monthly", interval: 1, byDay: [{ day: "tu", nth: 2 }] } });
		expect(coerce(repeat, { freq: "yearly", interval: 1, byMonth: [12], byMonthDay: [10] })).toEqual({ value: { freq: "yearly", interval: 1, byMonth: [12], byMonthDay: [10] } });
		expect(coerce(repeat, "Doesn't repeat")).toEqual({ value: null });
		expect(coerce(repeat, "now and then")).toMatchObject({ refused: expect.stringContaining("can't read") });
		expect(coerce(repeat, { freq: "weekly", interval: 0 })).toMatchObject({ refused: expect.stringContaining("interval") });
		expect(coerce({ ...repeat, none: undefined } as Field, null)).toMatchObject({ refused: expect.any(String) });
		expect(coerce({ type: "color", id: "c", label: "C", value: "red" }, "Blue")).toEqual({ value: "blue" });
	});
	test("money and number fields: plain digits, exact minor units, the currency by its code", () => {
		const amount: Field = { type: "money", id: "a", label: "Amount", value: null, currency: "USD", currencies: ["EUR", "JPY"] };
		expect(coerce(amount, "1234.50 USD")).toEqual({ value: { minor: 123450, currency: "USD" } });
		expect(coerce(amount, "1,234.5")).toEqual({ value: { minor: 123450, currency: "USD" } });
		expect(coerce(amount, "EUR 12")).toEqual({ value: { minor: 1200, currency: "EUR" } });
		expect(coerce(amount, "-5 jpy")).toEqual({ value: { minor: -5, currency: "JPY" } });
		expect(coerce(amount, 12.5)).toEqual({ value: { minor: 1250, currency: "USD" } });
		expect(coerce(amount, { amount: "3.10", currency: "eur" })).toEqual({ value: { minor: 310, currency: "EUR" } });
		expect(coerce(amount, { minor: 99, currency: "EUR" })).toEqual({ value: { minor: 99, currency: "EUR" } });
		expect(coerce(amount, null)).toEqual({ value: null });
		expect(coerce(amount, "none")).toEqual({ value: null });
		expect(coerce(amount, "12.345 USD")).toMatchObject({ refused: expect.stringContaining('"1234.50 USD"') });
		expect(coerce(amount, "1.5 JPY")).toMatchObject({ refused: expect.stringContaining("JPY") });
		// A currency the field doesn't take.
		expect(coerce(amount, "12 HUF")).toMatchObject({ refused: expect.any(String) });
		expect(fieldKind(amount)).toContain('such as "1234.50 USD" (currencies: USD, EUR, JPY)');
		// A declared field (in a map) has no currency: the example still names one, never "undefined".
		const declared = fieldKind({ type: "money", id: "", label: "", value: null } as unknown as Field);
		expect(declared).toContain('such as "1234.50 USD"');
		expect(declared).not.toContain("undefined");
		const distance: Field = { type: "number", id: "d", label: "Distance", value: null, unit: "km", decimals: 1, min: 0, max: 100 };
		expect(coerce(distance, "12.5 km")).toEqual({ value: 12.5 });
		expect(coerce(distance, 7)).toEqual({ value: 7 });
		expect(coerce(distance, "")).toEqual({ value: null });
		expect(coerce(distance, "12.55")).toMatchObject({ refused: expect.stringContaining("at most 1 decimals") });
		expect(coerce(distance, 150)).toMatchObject({ refused: expect.any(String) });
		expect(coerce(distance, "far")).toMatchObject({ refused: expect.any(String) });
	});
	test("typed values read as text: the form that can't be misread", () => {
		const t: Node = {
			type: "page",
			summary: { typed: "text", parts: [{ typed: "number", value: 2 }, " payments"] },
			children: [
				{ type: "table", id: "t", columns: [{ key: "a", title: "Amount" }, { key: "d", title: "Due" }], rows: [{ id: "1", cells: { a: { typed: "money", minor: 200000, currency: "EUR" }, d: { text: { typed: "date", date: "2026-12-20" }, sub: "rent" } } }] },
				{ type: "form", id: "f", fields: [{ type: "money", id: "m", label: "Paid", value: { minor: 1250, currency: "USD" }, currency: "USD" }, { type: "number", id: "n", label: "Km", value: 5, unit: "km" }] },
			],
		};
		const text = treeText(t, { declared }).text;
		expect(text).toContain("2000.00 EUR");
		expect(text).toContain("2026-12-20");
		expect(text).toContain("2 payments");
		expect(text).toContain("12.50 USD");
		expect(text).toContain("5 km");
		expect(text).not.toContain("[object Object]");
	});
});

describe("what changed between renders", () => {
	test("rows added, removed and moved; fields; a dialog opening; at most 40 lines", () => {
		const before: Node = { type: "page", children: [{ type: "table", id: "t", columns: [{ key: "a", title: "A" }], sections: [{ id: "open", label: "Open" }, { id: "done", label: "Done" }], rows: [{ id: "1", group: "open", cells: { a: "One" } }, { id: "2", group: "open", cells: { a: "Two" } }] }] };
		const after: Node = { type: "page", children: [{ type: "table", id: "t", columns: [{ key: "a", title: "A" }], sections: [{ id: "open", label: "Open" }, { id: "done", label: "Done" }], rows: [{ id: "1", group: "done", cells: { a: "One" } }, { id: "3", group: "open", cells: { a: "Three" } }] }], dialog: { id: "d", title: "Edit", children: [] } };
		expect(changes(before, after, 0).lines).toEqual(['Dialog "Edit" opened.', "~ One  {id: 1} (moved from Open to Done)", "+ added: Three  {id: 3} (in Open)", "- removed: Two  {id: 2} (from Open)"]);
		const many = (n: number): Node => ({ type: "table", id: "t", columns: [{ key: "a", title: "A" }], rows: Array.from({ length: n }, (_, i) => ({ id: `r${i}`, cells: { a: `Row ${i}` } })) });
		const diff = changes(many(0), many(60), 0);
		expect(diff.lines).toHaveLength(CHANGE_LINES);
		expect(diff.more).toBe(20);
		// Sensitive values stay masked.
		const field = (value: string): Node => ({ type: "form", id: "f", fields: [{ type: "text", id: "k", label: "Key", value, sensitive: true }] });
		expect(changes(field("a"), field("b"), 0).lines.join("\n")).not.toContain('"b"');
	});
});

describe("names the agent gives", () => {
	test("pickNamed: the same name, else any case, else what starts with it, else what contains it", () => {
		const names = ["Renew passport", "Passport photos", "Book flights"];
		expect(pickNamed(names, "renew passport")).toEqual(["Renew passport"]);
		expect(pickNamed(names, "passport")).toEqual(["Passport photos"]);
		expect(pickNamed(names, "flights")).toEqual(["Book flights"]);
		expect(pickNamed(names, "o")).toHaveLength(3);
		expect(pickNamed(names, "visa")).toEqual([]);
	});

	test("pickNamed: words in any order, when nothing contains them as written", () => {
		const names = ["#10 Launch the new marketing website", "#12 Switch DNS to the new host", "#13 Legal review of the website privacy policy"];
		expect(pickNamed(names, "DNS switch")).toEqual(["#12 Switch DNS to the new host"]);
		expect(pickNamed(names, "website launch")).toEqual(["#10 Launch the new marketing website"]);
		// A phrase found as written wins over rows that only have its words.
		expect(pickNamed(names, "the website")).toEqual(["#13 Legal review of the website privacy policy"]);
		// Several rows with every word are candidates, not a match.
		expect(pickNamed(names, "new the")).toHaveLength(2);
		expect(pickNamed(names, "website renewal")).toEqual([]);
	});

	test("pickNamed: a possessive word fits the name without it", () => {
		const names = ["Prepare 1:1 notes for Daniel", "Run the sprint retrospective"];
		expect(pickNamed(names, "notes for Daniel's 1:1")).toEqual(["Prepare 1:1 notes for Daniel"]);
		expect(pickNamed(names, "Daniel’s notes")).toEqual(["Prepare 1:1 notes for Daniel"]);
		expect(pickNamed(names, "Dana's notes")).toEqual([]);
	});

	test("sameWord: an inflection or a derivation of one stem, and nothing looser", () => {
		const same = [["renewal", "renew"], ["tasks", "task"], ["cancellation", "cancel"], ["scheduling", "schedule"], ["planning", "plan"], ["replies", "reply"], ["booking", "book"], ["printers", "printer"], ["organization", "organize"], ["renewing", "renewal"], ["taxes", "tax"], ["moving", "move"], ["hiring", "hire"], ["submitted", "submit"], ["migration", "migrate"], ["insurance", "insure"]];
		for (const [a, b] of same) expect([a, b, sameWord(a, b), sameWord(b, a)]).toEqual([a, b, true, true]);
		// Near misses: another word that starts alike, a short stem under a long ending, a last "e" or "y" that makes another word.
		const other = [["renew", "review"], ["renewal", "removal"], ["plan", "plane"], ["part", "party"], ["store", "story"], ["state", "station"], ["pass", "passport"], ["car", "care"], ["post", "poster"], ["book", "booklet"], ["port", "portal"], ["contract", "contact"], ["launch", "lunch"], ["plant", "planet"], ["form", "format"], ["read", "ready"], ["bus", "business"], ["dana", "daniel"], ["do", "does"]];
		for (const [a, b] of other) expect([a, b, sameWord(a, b), sameWord(b, a)]).toEqual([a, b, false, false]);
	});

	test("pickNamed: a word in another form, in any order, and without the filler it was said with", () => {
		const names = ["#6 Renew passport", "#7 Passport photos", "#8 Cancel the gym membership", "#9 Quote for the office printers", "#10 Book a dentist appointment", "#11 Review the pass policy"];
		expect(pickNamed(names, "passport renewal")).toEqual(["#6 Renew passport"]);
		expect(pickNamed(names, "the passport renewal task")).toEqual(["#6 Renew passport"]);
		expect(pickNamed(names, "renewing my passport")).toEqual(["#6 Renew passport"]);
		expect(pickNamed(names, "gym cancellation")).toEqual(["#8 Cancel the gym membership"]);
		expect(pickNamed(names, "printer quotes")).toEqual(["#9 Quote for the office printers"]);
		expect(pickNamed(names, "the dentist booking")).toEqual(["#10 Book a dentist appointment"]);
		expect(pickNamed(names, "the photos task")).toEqual(["#7 Passport photos"]);
		// The words as written win over the same words in another form.
		expect(pickNamed([...names, "#12 Passport renewal fee"], "passport renewal")).toEqual(["#12 Passport renewal fee"]);
		// Two rows the words fit are candidates, never a pick: with the filler gone only "passport" is left.
		expect(pickNamed(names, "the passport task")).toEqual(["#6 Renew passport", "#7 Passport photos"]);
		expect(pickNamed([...names, "#13 Renew passport for Anna"], "passport renewal")).toEqual(["#6 Renew passport", "#13 Renew passport for Anna"]);
		// Near misses fit nothing: another word, a word no row has, filler alone.
		expect(pickNamed(names, "passport review")).toEqual([]);
		expect(pickNamed(names, "passport removal")).toEqual([]);
		expect(pickNamed(names, "visa renewal")).toEqual([]);
		expect(pickNamed(names, "gym cancellation fee")).toEqual([]);
		expect(pickNamed(names, "the dentist bill")).toEqual([]);
		expect(pickNamed(names, "the task")).toEqual([]);
		// Without forms (a tag that takes any text) a word fits only as written.
		expect(pickNamed(names, "passport renewal", false)).toEqual([]);
		expect(pickNamed(names, "renew passport", false)).toEqual(["#6 Renew passport"]);
	});

	test("coerce: a relation's row by words in another form; a tag that takes any text keeps a new value", () => {
		const field: Field = { type: "tags", id: "related", label: "Related", value: [], keys: [{ key: "parent", label: "Parent", values: ["#6 Renew passport", "#7 Passport photos", "#8 Cancel the gym membership"] }, { key: "assignee", label: "Assignee", values: ["Payment"], freeform: true }] };
		expect(coerce(field, { parent: "the passport renewal" })).toEqual({ value: [{ key: "parent", value: "#6 Renew passport" }] });
		expect(coerce(field, { parent: "gym cancellation task" })).toEqual({ value: [{ key: "parent", value: "#8 Cancel the gym membership" }] });
		expect(coerce(field, { parent: "the passport task" })).toEqual({ refused: expect.stringContaining('fits more than one value of tag Parent: #6 Renew passport, #7 Passport photos') });
		expect(coerce(field, { parent: "passport review" })).toEqual({ refused: expect.stringContaining("has no value"), missing: [{ field: "Related", key: { key: "parent", label: "Parent", values: field.keys[0].values! }, value: "passport review" }] });
		// Every value no value fits is said at once, so a relation's several values are looked for together.
		const many = { ...field, keys: [{ ...field.keys[0], multiple: true }, field.keys[1]] };
		const both = coerce(many, { parent: ["the dentist", "#6", "the gym bill"] });
		expect(both).toMatchObject({ missing: [{ value: "the dentist" }, { value: "the gym bill" }] });
		expect((both as { refused: string }).refused).toBe('Tag Parent of Related has no value "the dentist". Its values: #6 Renew passport, #7 Passport photos, #8 Cancel the gym membership. Tag Parent of Related has no value "the gym bill". Its values: #6 Renew passport, #7 Passport photos, #8 Cancel the gym membership.');
		expect(coerce(many, ["Parent: the dentist"])).toMatchObject({ missing: [{ value: "the dentist" }] });
		// Several fits are still refused as such, at once.
		expect(coerce(many, { parent: ["the passport task", "the dentist"] })).toEqual({ refused: expect.stringContaining("fits more than one value") });
		expect(coerce(field, { assignee: "Payments" })).toEqual({ value: [{ key: "assignee", value: "Payments" }] });
	});
});

describe("reads say what can be done, only at act", () => {
	test("acting reads list ids where they differ, effects, dialog actions and fillable forms; agent: false is left out at every level", () => {
		const acting = treeText(tree(true), { declared, acting: true, details: true }).text;
		expect(acting).toContain("Toolbar actions: New, Refresh");
		expect(acting).toContain("Row actions: Done, Snooze (or: Star), Purge (asks) (a row that allows fewer lists its own)");
		expect(acting).toContain("Dialog actions: Save");
		expect(acting).toContain("## Form [draft] (set with values; a draft: changes nothing until its action runs)");
		expect(acting).toContain("- PIN [pin] (not offered to agents): (empty)");
		expect(acting).not.toContain("Secret thing");
		const read = treeText(tree(true), { declared }).text;
		expect(read).toContain("Row actions: Done, Snooze (or: Star), Purge");
		expect(read).not.toContain("Dialog actions");
		expect(read).not.toContain("Secret thing");
		// Without declarations (a read as before): unchanged.
		expect(treeText(tree(), {}).text).toContain("Secret thing");
		const json = JSON.stringify(treeJson(tree(), { declared, acting: true, details: true }));
		expect(json).not.toContain("Secret thing");
		expect(json).toContain('"effect":"destructive"');
		expect(JSON.stringify(treeJson(tree(), { declared }))).not.toContain('"effect"');
	});
});

describe("access and settings", () => {
	test("act is the most a plugin declaring it allows; write grants are checked", () => {
		expect(effectiveAccess("act")).toBe("act");
		expect(effectiveAccess("act", "read")).toBe("read");
		const grant = { client: "claude-code", plugin: "ontrack", granted: 1, until: 2, duration: "today" };
		expect(agentSettings({ writeGrants: [grant, { ...grant, plugin: "" }, { ...grant, duration: "session" }, { ...grant, duration: "ever" }] }).writeGrants).toEqual([grant as never]);
	});
	test("routing: an agent's clipboard and navigation never reach the person; its toasts do for changes, as from it", () => {
		const core = { toastSource: (id: string) => (id === "write" ? "Claude Code" : null) } as never;
		const routing = personRouting(core);
		const agent = (id: string) => ({ id, actor: { kind: "agent" as const, client: "Claude Code", session: "s", mode: "interactive" as const } });
		const person = { id: "p", actor: { kind: "person" as const, via: "window" as const } };
		expect(routing.toast(agent("write"))).toEqual({ show: true, source: "Claude Code" });
		expect(routing.toast(agent("view"))).toEqual({ show: false });
		expect(routing.toast(person)).toEqual({ show: true });
		expect(routing.toast(undefined)).toEqual({ show: true });
		expect(routing.clipboard(agent("write"))).toBe(false);
		expect(routing.clipboard(person)).toBe(true);
		expect(routing.navigate(agent("view"))).toBe(false);
		expect(routing.navigate(person)).toBe(true);
	});
});

describe("the core acting on real plugins", () => {
	let world: World;
	beforeAll(async () => {
		world = await createWorld({ acting: true });
	});
	afterAll(async () => {
		await world.stop();
	});
	const rows = Array.from({ length: 201 }, (_, i) => `r${i}`);

	test("at most 60 changes a minute per session; a call refused before anything was asked or ran isn't one", async () => {
		const core = world.agents.core;
		const s = core.openSession("busy-agent", "interactive");
		// A model that corrects a refused call isn't told to wait a minute for it.
		for (let i = 0; i < 70; i++) expect((await core.call(s, "run_action", { plugin: "errands", action: "done-all", rows })).text).toContain("at most 200 rows");
		for (let i = 0; i < 3; i++) expect((await core.call(s, "run_batch", { plugin: "errands", steps: Array.from({ length: 20 }, () => ({ action: "copy-list" })) })).isError).toBeUndefined();
		const limited = await core.call(s, "run_action", { plugin: "errands", action: "copy-list" });
		expect(limited).toMatchObject({ isError: true, kind: "refused" });
		expect(limited.text).toContain("60 changes in the last minute");
		// Another session isn't limited.
		expect((await core.call(core.openSession("other-agent", "interactive"), "run_action", { plugin: "errands", action: "copy-list" })).isError).toBeUndefined();
		core.closeSession(s);
	}, 30_000);

	test("a change that needs no approval plays no action sound", async () => {
		const core = world.agents.core;
		const s = core.openSession("sound-agent", "interactive");
		const before = world.acted();
		expect((await core.call(s, "run_action", { plugin: "errands", action: "copy-list" })).isError).toBeUndefined();
		expect(world.acted()).toBe(before);
		core.closeSession(s);
	});

	test("a second call waits behind the first's approval; a this-session grant ends with its session", async () => {
		const core = world.agents.core;
		const s = core.openSession("queued-agent", "interactive");
		const acted = world.acted();
		const order: string[] = [];
		const first = core.call(s, "run_action", { plugin: "errands", action: "done", row: "e1" }).then((r) => (order.push("first"), r));
		const second = core.call(s, "run_action", { plugin: "errands", action: "done", row: "e2" }).then((r) => (order.push("second"), r));
		const asked = await until(() => core.state().approvals.find((a) => a.change), 4000, "the first approval");
		await Bun.sleep(100);
		expect(core.state().approvals.filter((a) => a.change)).toHaveLength(1);
		world.agents.handle({ operation: "answer", id: asked.id, allow: true, scope: "grant", duration: "session" });
		expect((await first).text).toContain("The person allowed it");
		// The grant covers the second: it never asks.
		expect((await second).text).toContain("Allowed by the person's grant for changes in Errands (this session)");
		expect(order).toEqual(["first", "second"]);
		expect(world.acted() - acted).toBe(2); // one sound for the approved change, one for the granted
		expect(core.state().writeGrants).toMatchObject([{ client: "queued-agent", plugin: "errands", pluginName: "Errands", session: s.id }]);
		core.closeSession(s);
		expect(core.state().writeGrants).toEqual([]);
	});

	test("saved grants are listed with the plugin's name and revoked", async () => {
		const core = world.agents.core;
		const s = core.openSession("granted-agent", "interactive");
		const pending = core.call(s, "fill_form", { plugin: "errands", form: "details", row: "e4", values: { note: "x" } });
		const asked = await until(() => core.state().approvals.find((a) => a.change), 4000, "the approval");
		expect(asked.change).toMatchObject({ effect: "write", grantable: true, steps: [{ kind: "fill", label: "details", effect: "write", targets: [{ id: "e4", title: "Order birthday cake", details: true }], rowCount: 1, fields: { values: [{ label: "Note", value: "x" }] } }] });
		world.agents.handle({ operation: "answer", id: asked.id, allow: true, scope: "grant", duration: "hour" });
		await pending;
		expect(world.settings().writeGrants).toMatchObject([{ client: "granted-agent", plugin: "errands", duration: "hour" }]);
		world.agents.handle({ operation: "revokeWriteGrant", client: "granted-agent", plugin: "errands" });
		expect(world.settings().writeGrants).toEqual([]);
		expect(core.state().writeGrants).toEqual([]);
	});

	test("lowering access below act refuses acting and drops the acting copies", async () => {
		const core = world.agents.core;
		const s = core.openSession("lowered-agent", "interactive");
		await core.call(s, "run_action", { plugin: "errands", action: "new-errand" });
		expect(world.host.snapshot("errands", "screen:list", `agent:${s.id}:list`)?.tree).toBeTruthy();
		world.agents.handle({ operation: "setAccess", plugin: "errands", access: "read" });
		expect(world.host.snapshot("errands", "screen:list", `agent:${s.id}:list`)?.viewers ?? 0).toBe(0);
		const r = await core.call(s, "run_action", { plugin: "errands", action: "new-errand" });
		expect(r).toMatchObject({ isError: true, kind: "refused" });
		expect(r.text).toContain("The person lets agents only read Errands");
		const read = await core.call(s, "read_screen", { plugin: "errands" });
		expect(read.text).not.toContain("[new-errand]");
		world.agents.handle({ operation: "setAccess", plugin: "errands", access: null });
	});

	test("the host refuses agents' events on the person's instance, select, reorder, kept actions and secret fields", () => {
		const actor = { kind: "agent" as const, client: "x", session: "s", mode: "interactive" as const };
		const host = world.host;
		expect(host.agentEvent("errands", "screen:list", "person", "copy-list", {}, actor, "none")).toMatchObject({ refused: expect.stringContaining("own instances") });
		host.open("errands", "screen:list", "agent:test:list", {});
		return until(() => host.snapshot("errands", "screen:list", "agent:test:list")?.tree, 4000, "render").then(() => {
			expect(host.agentEvent("errands", "screen:list", "agent:test:list", "select", { table: "errands", rowId: "e1" }, actor, "none")).toMatchObject({ refused: expect.stringContaining("isn't offered to agents") });
			expect(host.agentEvent("errands", "screen:list", "agent:test:list", "reset-code", { rowId: "e4" }, actor, "none")).toMatchObject({ refused: expect.stringContaining("isn't offered to agents") });
			expect(host.agentEvent("errands", "screen:list", "agent:test:list", "done", { rowId: "nope" }, actor, "none")).toMatchObject({ refused: expect.any(String) });
			expect(host.agentEvent("errands", "screen:debug", "agent:test:list", "done", { rowId: "e1" }, actor, "none")).toMatchObject({ refused: expect.any(String) });
			host.close("errands", "screen:list", "agent:test:list");
		});
	});

	test("a row's tags need old values: a missing or stale one changes nothing, a right one keeps the other tags", async () => {
		const core = world.agents.core;
		const s = core.openSession("labels-agent", "interactive");
		const read = async () => ((await world.state()).errands as { id: string; labels: unknown }[]).find((e) => e.id === "e2")!.labels;
		// The debug screen renders after the change: wait for it to show what's wanted, if it comes.
		const labels = async (want?: unknown) => {
			for (let i = 0; want !== undefined && i < 50 && JSON.stringify(await read()) !== JSON.stringify(want); i++) await Bun.sleep(20);
			return read();
		};
		const missing = await core.call(s, "fill_form", { plugin: "errands", row: "e2", values: { Assignee: "Ann" } });
		expect(missing).toMatchObject({ isError: true, kind: "refused" });
		expect(missing.text).toContain('needs old_values with each tag\'s value as you read it');
		expect(missing.text).toContain('Now: {"Assignee":null}');
		// Old values only for what values sets.
		expect((await core.call(s, "fill_form", { plugin: "errands", row: "e2", values: { Assignee: "Ann" }, old_values: { Assignee: null, Area: null } })).text).toContain("which values doesn't set");
		const claim = core.call(s, "fill_form", { plugin: "errands", row: "e2", values: { Assignee: "Ann" }, old_values: { Assignee: null } });
		const asked = await until(() => core.state().approvals.find((a) => a.change), 4000, "the approval");
		world.agents.handle({ operation: "answer", id: asked.id, allow: true, scope: "grant", duration: "session" });
		expect((await claim).text).toContain("Done: set 1 field");
		expect(await labels([{ key: "assignee", value: "Ann" }])).toEqual([{ key: "assignee", value: "Ann" }]);
		// Another agent that read it before Ann took it: refused, with what it holds now.
		const other = core.openSession("late-agent", "interactive");
		const r = await core.call(other, "fill_form", { plugin: "errands", row: "e2", values: { Assignee: "Bob" }, old_values: { Assignee: "none" } });
		expect(r).toMatchObject({ isError: true });
		expect(r.text).toContain('Tag Assignee of Labels is "Ann" now, not "none" as old_values says');
		expect(await labels()).toEqual([{ key: "assignee", value: "Ann" }]);
		core.closeSession(other);
		// The grant covers its next change: Area set, Assignee kept.
		expect((await core.call(s, "fill_form", { plugin: "errands", row: "e2", values: { Area: "Home" }, old_values: { Area: "" } })).text).toContain("Done: set 1 field");
		const both = [{ key: "assignee", value: "Ann" }, { key: "area", value: "Home" }];
		expect(await labels(both)).toEqual(both);
		// Set whole, the old value is the whole field.
		const whole = await core.call(s, "fill_form", { plugin: "errands", row: "e2", values: { Labels: "Assignee: Bob" } });
		expect(whole.text).toContain('needs its whole value now: {"Labels":{"Assignee":"Ann","Area":"Home"}}');
		// What the refusal offers works as given; a tag it leaves out must have none.
		expect((await core.call(s, "fill_form", { plugin: "errands", row: "e2", values: { Labels: "Assignee: Bob" }, old_values: { Labels: { Assignee: "Ann" } } })).text).toContain('Tag Area of Labels is "Home" now, not null');
		expect((await core.call(s, "fill_form", { plugin: "errands", row: "e2", values: { Labels: "Assignee: Bob, Area: Home" }, old_values: { Labels: { Assignee: "Ann", Area: "Home" } } })).text).toContain("Done: set 1 field");
		const bob = [{ key: "assignee", value: "Bob" }, { key: "area", value: "Home" }];
		expect(await labels(bob)).toEqual(bob);
		expect((await core.call(s, "fill_form", { plugin: "errands", row: "e2", values: { Labels: [] }, old_values: { Labels: "Assignee: Bob, Area: Home" } })).text).toContain("Done: set 1 field");
		expect((await core.call(s, "fill_form", { plugin: "errands", row: "e2", values: { Note: "y" }, old_values: { Note: null } })).text).toContain("Done: set 1 field");
		// Other fields take old values when given.
		expect((await core.call(s, "fill_form", { plugin: "errands", row: "e2", values: { Note: "x" }, old_values: { Note: "something else" } })).text).toContain('Note is "y" now, not "something else"');
		core.closeSession(s);
	});

	test("the host refuses an agent's field event whose expect no longer holds", async () => {
		const actor = { kind: "agent" as const, client: "x", session: "s", mode: "interactive" as const };
		const host = world.host;
		host.open("errands", "screen:list", "agent:test:expect", {});
		await until(() => host.snapshot("errands", "screen:list", "agent:test:expect")?.tree, 4000, "render");
		host.setPanes("errands", "screen:list", "agent:test:expect", "test", { errands: ["e4"] });
		await until(() => JSON.stringify(host.snapshot("errands", "screen:list", "agent:test:expect")?.tree).includes('"id":"labels"'), 4000, "e4 drawer");
		const payload = { form: "details", field: "note", rowId: "e4", value: "new" };
		expect(host.agentEvent("errands", "screen:list", "agent:test:expect", "field", payload, actor, "none", { value: "stale" })).toMatchObject({ refused: expect.stringContaining("conflict") });
		const note = ((await world.state()).errands as { id: string; note: string }[]).find((e) => e.id === "e4")!.note;
		expect(host.agentEvent("errands", "screen:list", "agent:test:expect", "field", payload, actor, "none", { value: note })).toMatchObject({ id: expect.any(String) });
		host.close("errands", "screen:list", "agent:test:expect");
	});
});
