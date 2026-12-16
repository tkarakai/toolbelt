// Declared mode (docs/plugins.md, "Declaring the interaction map"): what `declarePlugin` refuses,
// what its builders draw, what the wire carries, and the renders `renderProblem` refuses, through
// the fake host as the real one checks them.
import { describe, expect, test } from "bun:test";
import { declarePlugin, declarationProblem, fitsTemplate, fillTemplate, passes, renderProblem, type Node, type PluginDeclaration } from "../src/sdk";
import { fakeHost } from "../src/sdk/testing";
import { validateMessage } from "../src/shared/validation";
import type { Declarations, Field, When } from "../src/shared/protocol";

const STATES = [
	{ value: "open", label: "Open" },
	{ value: "done", label: "Done" },
];
let rooms = [
	{ id: "kitchen", label: "Kitchen" },
	{ id: "yard", label: "Yard" },
];

const declaration = (): PluginDeclaration => ({
	purpose: "Chores by room.",
	surfaces: {
		"screen:list": {
			purpose: "Every chore.",
			facts: { anyDone: { label: "some are done" } },
			filters: { status: { label: "Status", options: STATES } },
			tables: { chores: { row: "A chore.", facts: { state: { values: STATES }, recurring: { describe: "It repeats." }, noted: { label: "has notes" } }, forms: ["chore"] } },
		},
	},
	actions: {
		add: { effect: "view", label: "New chore", on: "toolbar:list", opens: "new", primary: true, icon: "plus" },
		clear: { effect: "destructive", label: "Clear {count} done", on: "toolbar:list", when: { anyDone: true }, confirm: "Remove them?" },
		finish: { effect: "write", label: "Finish", on: "rows:chores", when: { state: "open" }, swipe: "trailing" },
		reopen: { effect: "write", label: "Reopen", on: "rows:chores", when: { state: "done" } },
		skip: { effect: "write", label: "Skip", on: "rows:chores", when: { state: "open", recurring: true } },
		later: { effect: "view", label: "Later…", on: "rows:chores", when: { state: "open" }, alternates: ["later:day"] },
		"later:day": { effect: "write", label: "A day" },
		remove: { effect: "destructive", label: "Remove", on: "rows:chores", confirm: "Remove it?", tone: "destructive" },
		secret: { effect: "write", agent: false, label: "Secret", on: "rows:chores" },
		"finish-all": { effect: "write", label: "Finish", on: "bulk:chores" },
		note: { effect: "write", label: "Add note", on: "details:chores", text: true },
		wipe: { effect: "write", label: "Clear notes", on: "details:chores", when: { noted: true } },
		save: { effect: "write", label: "{label}", when: { taken: false } },
		"save-anyway": { effect: "write", label: "{label}", when: { taken: true }, confirm: "A chore has this name. Add another?" },
	},
	dialogs: { new: { title: "New chore", forms: ["draft"], submit: ["save", "save-anyway"], facts: { repeats: { label: "Repeats is on" }, taken: { label: "a chore has that name" } } } },
	forms: {
		draft: {
			effect: "view",
			fields: {
				name: { label: "Name", type: "text" },
				room: { label: "Room", type: "select", options: { vocabulary: "rooms" } },
				repeats: { label: "Repeats", type: "switch" },
				every: { label: "Every", type: "select", options: [{ value: "daily", label: "Day" }], when: { repeats: true } },
			},
		},
		chore: { effect: "write", fields: { name: { label: "Name", type: "text" }, owner: { agent: false } } },
	},
	vocabularies: { rooms: { describe: "The rooms", entries: () => rooms } },
});

describe("declarePlugin", () => {
	const bad = (change: (d: PluginDeclaration) => void) => () => {
		const d = declaration();
		change(d);
		return declarePlugin(d);
	};
	test("refuses a declaration that doesn't hold together, saying what", () => {
		expect(bad((d) => void (d.actions.finish.on = "rows:tasks"))).toThrow('declarePlugin: action "finish" is on "rows:tasks", which names no declared table');
		expect(bad((d) => void (d.actions.finish.on = "somewhere"))).toThrow("names no declared place (toolbar:<screen>, rows:<table>");
		expect(bad((d) => void (d.actions.finish.when = { status: "open" }))).toThrow(`action "finish"'s rule names fact "status", which its holder doesn't declare (rows:chores)`);
		expect(bad((d) => void (d.actions.finish.when = { state: "later" }))).toThrow(`gives fact "state" the value "later", which it doesn't take (open, done)`);
		expect(bad((d) => void (d.actions.skip.when = { recurring: "yes" }))).toThrow(`the value "yes", which it doesn't take (true or false)`);
		expect(bad((d) => void (d.actions.add.opens = "nothing"))).toThrow(`action "add" opens dialog "nothing", which isn't declared in dialogs`);
		expect(bad((d) => void (d.actions.later.alternates = ["gone"]))).toThrow(`has the alternate "gone", which isn't declared in actions`);
		expect(bad((d) => void delete d.actions.finish.label)).toThrow(`action "finish" needs a label`);
		expect(bad((d) => void (d.dialogs!.new.submit = undefined))).toThrow(`dialog "new" has forms and needs submit`);
		expect(bad((d) => void delete d.actions.save.when)).toThrow(`dialog "new" has several submit actions, so each needs a rule (when) over the dialog's facts: "save" has none`);
		expect(bad((d) => void (d.actions.save.when = { anyDone: false }))).toThrow(`action "save"'s rule names fact "anyDone", which its holder doesn't declare (it submits dialog "new")`);
		expect(bad((d) => void (d.dialogs!.new.submit = ["save", "gone"]))).toThrow(`dialog "new" is submitted by "gone", which isn't declared in actions`);
		expect(bad((d) => void (d.actions.wipe.when = { taken: true }))).toThrow(`action "wipe"'s rule names fact "taken", which its holder doesn't declare (details:chores)`);
		expect(bad((d) => void (d.dialogs!.new.forms = ["nope"]))).toThrow(`dialog "new" lists form "nope", which isn't declared in forms`);
		expect(bad((d) => void (d.forms!.draft.fields!.room.options = { vocabulary: "places" }))).toThrow(`field "room" of form "draft" names vocabulary "places", which isn't declared`);
		expect(bad((d) => void delete d.forms!.draft.fields!.name.type)).toThrow(`field "name" of form "draft" needs a label and a type (or agent: false)`);
		expect(bad((d) => void (d.forms!.draft.fields!.every.when = { recurring: true }))).toThrow(`field "every" of form "draft"'s rule names fact "recurring", which its holder doesn't declare (dialog "new")`);
		expect(bad((d) => void (d.surfaces["screen:other"] = { purpose: "x", tables: { chores: {} } }))).toThrow(`table "chores" is declared by "screen:list" and "screen:other"`);
		expect(bad((d) => void (d.surfaces["screen:list"].filtersFrom = "labels"))).toThrow(`takes filters from vocabulary "labels", which isn't declared`);
	});

	test("a manifest screen without a surface, and a surface that is no screen", () => {
		const d: Declarations = { views: {}, ...declarePlugin(declaration()).declarations };
		expect(declarationProblem(d, ["list"])).toBeNull();
		expect(declarationProblem(d, ["list", "settings"])).toBe('screen "settings" has no surface in the declaration (surfaces["screen:settings"])');
		expect(declarationProblem(d, [])).toBe(`surface "screen:list" isn't a screen of the manifest`);
		expect(declarationProblem({ views: {}, actions: {}, forms: {} }, ["list"])).toBeNull();
	});

	test("sends what the map needs and keeps how buttons are drawn", () => {
		const ui = declarePlugin(declaration());
		expect(ui.declarations.actions.add).toEqual({ effect: "view", label: "New chore", on: ["toolbar:list"], opens: "new" });
		expect(ui.declarations.actions.clear).toEqual({ effect: "destructive", label: "Clear {count} done", on: ["toolbar:list"], when: { anyDone: [true] }, confirm: true });
		expect(ui.declarations.surfaces!["screen:list"].tables!.chores.facts).toEqual({ state: { values: STATES }, recurring: { describe: "It repeats." }, noted: { label: "has notes" } });
		expect(ui.declarations.actions.wipe).toEqual({ effect: "write", label: "Clear notes", on: ["details:chores"], when: { noted: [true] } });
		expect(ui.declarations.dialogs!.new.submit).toEqual(["save", "save-anyway"]);
		expect(ui.declarations.actions["save-anyway"]).toEqual({ effect: "write", label: "{label}", when: { taken: [true] }, confirm: true });
		expect(ui.declarations.vocabularies).toEqual({ rooms: { describe: "The rooms" } });
		expect(() => validateMessage({ type: "declarations", declarations: { views: {}, ...ui.declarations } })).not.toThrow();
		expect(() => validateMessage({ type: "vocabularies", vocabularies: ui.vocabularies() })).not.toThrow();
		expect(() => validateMessage({ type: "declarations", declarations: { views: {}, ...ui.declarations, purpose: "x".repeat(201) } })).toThrow();
		// Malformed declarations and facts are refused by the schema before any check reads them.
		const sent = (change: object) => () => validateMessage({ type: "declarations", declarations: { views: {}, ...ui.declarations, ...change } });
		expect(sent({ actions: { finish: { effect: "write", when: { state: "open" } } } })).toThrow();
		expect(sent({ actions: { finish: { effect: "write", on: "rows:chores" } } })).toThrow();
		expect(sent({ surfaces: { "screen:list": { tables: {} } } })).toThrow();
		expect(sent({ dialogs: { new: { title: 3 } } })).toThrow();
		expect(sent({ forms: { draft: { effect: "view", fields: { name: { type: "slider" } } } } })).toThrow();
		expect(() => validateMessage({ type: "vocabularies", vocabularies: { rooms: [{ id: "kitchen" }] } })).toThrow();
		// The person's own words are as long as they wrote them; what the author writes is bounded.
		const long = "A room under the eaves ".repeat(20);
		expect(() => validateMessage({ type: "vocabularies", vocabularies: { rooms: [{ id: long, label: long, values: [long, { value: long, label: long }] }] } })).not.toThrow();
		expect(sent({ actions: { finish: { effect: "write", label: long } } })).toThrow();
		expect(sent({ dialogs: { new: { title: "New", submit: "save" } } })).toThrow();
		const row = (facts: unknown) => () => validateMessage({ type: "render", surface: "screen:list", instance: "person", tree: { type: "table", id: "t", columns: [], rows: [{ id: "a", cells: {}, facts }] } });
		expect(row({ state: "open", recurring: true })).not.toThrow();
		expect(row({ state: 3 })).toThrow();
		expect(row({ state: { nested: true } })).toThrow();
	});

	test("draws buttons, rows, forms, dialogs and filters from the declaration", () => {
		const ui = declarePlugin(declaration());
		expect(ui.toolbar("list", { anyDone: false })).toEqual([{ id: "add", label: "New chore", icon: "plus", primary: true }]);
		expect(ui.toolbar("list", { anyDone: true }).map((a) => a.id)).toEqual(["add", "clear"]);
		expect(ui.action("clear", { count: 3 })).toEqual({ id: "clear", label: "Clear 3 done", confirm: "Remove them?" });
		expect(ui.rowActions("chores").map((a) => a.id)).toEqual(["finish", "reopen", "skip", "later", "remove", "secret"]);
		expect(ui.rowActions("chores").find((a) => a.id === "later")!.menu).toEqual([{ id: "later:day", label: "A day" }]);
		// Which side a swipe reveals it on is how it's drawn: on the row's button, not in the map.
		expect(ui.rowActions("chores").find((a) => a.id === "finish")).toEqual({ id: "finish", label: "Finish", swipe: "trailing" });
		expect(ui.declarations.actions.finish).toEqual({ effect: "write", label: "Finish", on: ["rows:chores"], when: { state: ["open"] } });
		expect(ui.bulkActions("chores")).toEqual([{ id: "finish-all", label: "Finish" }]);
		expect(ui.offers("chores", { state: "open", recurring: false })).toEqual(["finish", "later", "remove", "secret"]);
		expect(ui.row("chores", { id: "a", cells: {}, facts: { state: "done", recurring: true } }).actions).toEqual(["reopen", "remove", "secret"]);
		expect(() => ui.row("chores", { id: "a", cells: {} })).toThrow("needs its facts: state, recurring");
		expect(ui.form("draft", { facts: { repeats: false }, values: { name: "Mop", room: "yard" } }).fields).toEqual([
			{ id: "name", label: "Name", type: "text", value: "Mop" },
			{ id: "room", label: "Room", type: "select", value: "yard", options: [{ value: "kitchen", label: "Kitchen" }, { value: "yard", label: "Yard" }] },
			{ id: "repeats", label: "Repeats", type: "switch", value: false },
		]);
		expect(ui.form("draft", { facts: { repeats: true } }).fields.map((f) => f.id)).toEqual(["name", "room", "repeats", "every"]);
		// A field kept for the person is drawn only as the plugin gives it.
		expect(ui.form("chore").fields.map((f) => f.id)).toEqual(["name"]);
		expect(ui.form("chore", { fields: { owner: { type: "text", label: "Owner" } }, values: { owner: "Ann" } }).fields[1]).toEqual({ id: "owner", label: "Owner", type: "text", value: "Ann" });
		expect(() => ui.form("chore", { fields: { extra: {} } })).toThrow(`field "extra" isn't declared in form "chore"`);
		expect(() => ui.form("draft", { fields: { name: { type: "switch" } } })).toThrow("is declared text, drawn switch");
		expect(ui.dialog("new", { facts: { repeats: false }, submit: { label: "Add" }, children: [] })).toEqual({ id: "new", title: "New chore", children: [], actions: [{ id: "save", label: "Add", primary: true }], facts: { repeats: false } });
		// Of several submit actions, the one the dialog's facts call for.
		expect(ui.dialog("new", { facts: { taken: true }, submit: { label: "Add" }, children: [] }).actions).toEqual([{ id: "save-anyway", label: "Add", confirm: "A chore has this name. Add another?", primary: true }]);
		expect(ui.filter("list", "status", { selected: ["open"], options: { done: { count: 2 } } })).toEqual({ id: "status", label: "Status", options: [{ value: "open", label: "Open" }, { value: "done", label: "Done", count: 2 }], selected: ["open"] });
		for (const call of [() => ui.action("nope"), () => ui.rowActions("nope"), () => ui.form("nope"), () => ui.dialog("nope", { children: [] }), () => ui.filter("list", "nope")]) expect(call).toThrow("isn't declared");
	});

	test("templates and rules", () => {
		expect(fillTemplate("Clear {count} done", { count: 2 })).toBe("Clear 2 done");
		expect(fillTemplate("Snooze {task}")).toBe("Snooze {task}");
		expect(fitsTemplate("Clear {count} done", "Clear 12 done")).toBe(true);
		expect(fitsTemplate("Clear {count} done", "Clear done")).toBe(false);
		expect(fitsTemplate("Save (now)", "Save (now)")).toBe(true);
		expect(fitsTemplate("Save", "Saved")).toBe(false);
		expect(passes(undefined, undefined)).toBe(true);
		expect(passes({ state: ["open", "doing"], recurring: [true] }, { state: "doing", recurring: true })).toBe(true);
		expect(passes({ state: ["open"] }, { state: "done" })).toBe(false);
		expect(passes({ state: ["open"] }, undefined)).toBe(false);
		// A true-or-false fact left out is false.
		expect(passes({ recurring: [false] }, { state: "open" })).toBe(true);
		expect(passes({ recurring: [true] }, { state: "open" })).toBe(false);
		expect(passes({ recurring: [false] }, undefined)).toBe(true);
	});
});

describe("a list of rules passes when any one does", () => {
	// Finish: open, or done and recurring. The drawer's Clear notes, the dialog's Every field and
	// its two submit actions, and the chore form's placement each by a list too.
	const listed = (): PluginDeclaration => {
		const d = declaration();
		d.actions.finish.when = [{ state: "open" }, { state: "done", recurring: true }];
		d.actions.wipe.when = [{ noted: true }, { state: "done" }];
		d.actions.clear.when = [{ anyDone: true }];
		d.actions.save.when = [{ taken: false }, { repeats: true }];
		d.actions["save-anyway"].when = [{ taken: true, repeats: false }];
		d.forms!.draft.fields!.every.when = [{ repeats: true }, { taken: true }];
		d.forms!.chore.when = [{ state: "open" }, { recurring: true }];
		return d;
	};

	test("evaluation, with one function for the SDK and the host", () => {
		const when: When = [{ state: ["open"] }, { state: ["done"], recurring: [true] }];
		expect(passes(when, { state: "open" })).toBe(true);
		expect(passes(when, { state: "done", recurring: true })).toBe(true);
		expect(passes(when, { state: "done" })).toBe(false);
		expect(passes(when, undefined)).toBe(false);
		// A list of one is that rule.
		expect(passes([{ state: ["open"] }], { state: "open" })).toBe(true);
		expect(passes([{ state: ["open"] }], { state: "done" })).toBe(false);
		// The lists a declaration may not hold: none of its rules passes, and an empty rule passes everything.
		expect(passes([], { state: "open" })).toBe(false);
	});

	test("the wire keeps the list, and the schema takes it", () => {
		const ui = declarePlugin(listed());
		expect(ui.declarations.actions.finish.when).toEqual([{ state: ["open"] }, { state: ["done"], recurring: [true] }]);
		expect(ui.declarations.forms.draft.fields!.every.when).toEqual([{ repeats: [true] }, { taken: [true] }]);
		expect(ui.declarations.forms.chore.when).toEqual([{ state: ["open"] }, { recurring: [true] }]);
		const sent = (when: unknown) => () => validateMessage({ type: "declarations", declarations: { views: {}, ...ui.declarations, actions: { ...ui.declarations.actions, finish: { ...ui.declarations.actions.finish, when } } } });
		expect(sent(ui.declarations.actions.finish.when)).not.toThrow();
		// No nesting, no bare values, no fact without values.
		expect(sent([[{ state: ["open"] }]])).toThrow();
		expect(sent(["open"])).toThrow();
		expect(sent([{ state: "open" }])).toThrow();
		expect(sent([{ state: [] }])).toThrow();
	});

	test("an empty list, and an empty rule in a list, are refused when the declaration arrives", () => {
		const bad = (change: (d: PluginDeclaration) => void) => () => {
			const d = listed();
			change(d);
			return declarePlugin(d);
		};
		expect(bad((d) => void (d.actions.finish.when = []))).toThrow(`declarePlugin: action "finish"'s rule is an empty list: give it at least one rule, or leave when out`);
		expect(bad((d) => void (d.actions.finish.when = [{ state: "open" }, {}]))).toThrow(`action "finish"'s rule lists an empty rule, which every holder passes: name its facts, or leave when out`);
		// Also where no place reads the rule: an alternate.
		expect(bad((d) => void (d.actions["later:day"].when = []))).toThrow(`action "later:day"'s rule is an empty list`);
		expect(bad((d) => void (d.forms!.chore.when = []))).toThrow(`form "chore"'s rule is an empty list`);
		expect(bad((d) => void (d.forms!.draft.fields!.every.when = [{}]))).toThrow(`field "every" of form "draft"'s rule lists an empty rule`);
		// Every rule of a list names declared facts and values.
		expect(bad((d) => void (d.actions.finish.when = [{ state: "open" }, { status: "done" }]))).toThrow(`action "finish"'s rule names fact "status", which its holder doesn't declare (rows:chores)`);
		expect(bad((d) => void (d.actions.finish.when = [{ state: "open" }, { state: "later" }]))).toThrow(`gives fact "state" the value "later", which it doesn't take (open, done)`);
		expect(bad((d) => void (d.actions.save.when = [{ taken: false }, { anyDone: true }]))).toThrow(`action "save"'s rule names fact "anyDone", which its holder doesn't declare (it submits dialog "new")`);
		// The host's check says the same of a declaration that didn't come through declarePlugin.
		const d: Declarations = { views: {}, ...declarePlugin(listed()).declarations };
		expect(declarationProblem(d, ["list"])).toBeNull();
		expect(declarationProblem({ ...d, actions: { ...d.actions, finish: { ...d.actions.finish, when: [] } } }, ["list"])).toBe(`action "finish"'s rule is an empty list: give it at least one rule, or leave when out`);
		// A single empty rule stays what it was: no rule.
		expect(bad((d) => void (d.actions.finish.when = {}))).not.toThrow();
	});

	test("the builders offer by it: rows, toolbar, a form's fields, a dialog's submit actions", () => {
		const ui = declarePlugin(listed());
		expect(ui.offers("chores", { state: "open", recurring: false })).toEqual(["finish", "later", "remove", "secret"]);
		expect(ui.offers("chores", { state: "done", recurring: true })).toEqual(["finish", "reopen", "remove", "secret"]);
		expect(ui.offers("chores", { state: "done", recurring: false })).toEqual(["reopen", "remove", "secret"]);
		expect(ui.row("chores", { id: "a", cells: {}, facts: { state: "done", recurring: true } }).actions).toEqual(["finish", "reopen", "remove", "secret"]);
		expect(ui.toolbar("list", { anyDone: true }).map((a) => a.id)).toEqual(["add", "clear"]);
		expect(ui.toolbar("list", { anyDone: false }).map((a) => a.id)).toEqual(["add"]);
		const fields = (facts: Record<string, boolean>) => ui.form("draft", { facts }).fields.map((f) => f.id);
		expect(fields({})).toEqual(["name", "room", "repeats"]);
		expect(fields({ repeats: true })).toEqual(["name", "room", "repeats", "every"]);
		expect(fields({ taken: true })).toEqual(["name", "room", "repeats", "every"]);
		const submit = (facts: Record<string, boolean>) => ui.dialog("new", { facts, children: [] }).actions!.map((a) => a.id);
		expect(submit({})).toEqual(["save"]);
		expect(submit({ taken: true })).toEqual(["save-anyway"]);
		expect(submit({ taken: true, repeats: true })).toEqual(["save"]);
	});

	test("a render is checked by it, and a refusal quotes every alternative", () => {
		const ui = declarePlugin(listed());
		const d: Declarations = { views: { "screen:list": { filters: { status: [] } } }, ...ui.declarations };
		type Page = Extract<Node, { type: "page" }>;
		const page = (dialogFacts?: Record<string, boolean>): Page => ({
			type: "page",
			facts: { anyDone: false },
			filters: [ui.filter("list", "status")],
			actions: ui.toolbar("list", { anyDone: false }),
			children: [
				{
					type: "table",
					id: "chores",
					columns: [{ key: "name", title: "Chore" }],
					actions: ui.rowActions("chores"),
					bulkActions: ui.bulkActions("chores"),
					rows: [
						ui.row("chores", { id: "a", cells: { name: "Mop" }, facts: { state: "open", recurring: false }, pane: [ui.form("chore", { values: { name: "Mop" } }), { type: "composer", id: "notes", action: ui.action("note") }] }),
						ui.row("chores", { id: "b", cells: { name: "Rake" }, facts: { state: "done", recurring: true } }),
						ui.row("chores", { id: "c", cells: { name: "Dust" }, facts: { state: "done", recurring: false } }),
					],
				},
			],
			...(dialogFacts ? { dialog: ui.dialog("new", { facts: dialogFacts, submit: { label: "Add" }, children: [ui.form("draft", { facts: dialogFacts })] }) } : {}),
		});
		const problem = (change: (p: Page) => void, dialogFacts?: Record<string, boolean>) => {
			const tree = page(dialogFacts);
			change(tree);
			return renderProblem(tree, "screen:list", d, ui.vocabularies());
		};
		const table = (p: Page) => p.children[0] as Extract<Node, { type: "table" }>;
		expect(problem(() => {})).toBeNull();
		for (const facts of [{}, { repeats: true }, { taken: true }, { taken: true, repeats: true }] as Record<string, boolean>[]) expect(problem(() => {}, facts)).toBeNull();
		expect(problem((p) => void table(p).rows[2].actions!.push("finish"))).toBe(`row "c" of table "chores" offers "finish", which its facts (state: "done", recurring: false) don't: declared when either (state is "open") or (state is "done", recurring is true)`);
		expect(problem((p) => void (table(p).rows[1].actions = ["reopen", "remove", "secret"]))).toBe(`row "b" of table "chores" doesn't offer "finish", which its facts (state: "done", recurring: true) call for: declared when either (state is "open") or (state is "done", recurring is true)`);
		// A drawer's action and a form's placement, by the row's facts.
		expect(problem((p) => void (table(p).rows[0].pane as Node[]).push({ type: "card", id: "n", title: "Notes", actions: [ui.action("wipe")], children: [] }))).toBe(
			`action "wipe" (section "Notes" in the drawer of "Mop") is offered though its row's facts (state: "open", recurring: false) don't pass its rule: either (noted is true) or (state is "done")`,
		);
		expect(problem((p) => void (table(p).rows[2].pane = [ui.form("chore", { values: { name: "Dust" } }), { type: "card", id: "n", title: "Notes", actions: [ui.action("wipe")], children: [] }]))).toBe(
			`form "chore" in the drawer of "Dust" is shown though its holder's facts (state: "done", recurring: false) don't pass its rule: either (state is "open") or (recurring is true)`,
		);
		// A dialog's field and its submit actions, by the dialog's facts.
		expect(problem((p) => void (p.dialog!.children = [ui.form("draft", { facts: { repeats: true } })]), {})).toBe(`form "draft" shows field "every" though its holder's facts (none) don't pass its rule: either (repeats is true) or (taken is true)`);
		expect(problem((p) => void (p.dialog!.actions = []), { taken: true, repeats: true })).toBe(`dialog "new" lacks its submit action "save", which its facts (taken: true, repeats: true) call for: declared when either (taken is false) or (repeats is true)`);
	});
});

describe("a render is checked against the declaration", () => {
	const ui = declarePlugin(declaration());
	const d: Declarations = { views: { "screen:list": { filters: { status: [] } } }, ...ui.declarations };
	type Break = (page: Extract<Node, { type: "page" }>) => void;
	const page = (dialog?: "new", facts = { anyDone: false }): Extract<Node, { type: "page" }> => ({
		type: "page",
		facts,
		filters: [ui.filter("list", "status")],
		actions: ui.toolbar("list", facts),
		children: [
			{
				type: "table",
				id: "chores",
				columns: [{ key: "name", title: "Chore" }],
				actions: ui.rowActions("chores"),
				bulkActions: ui.bulkActions("chores"),
				rows: [
					ui.row("chores", { id: "a", cells: { name: "Mop" }, facts: { state: "open", recurring: false }, pane: [ui.form("chore", { values: { name: "Mop" } }), { type: "composer", id: "notes", action: ui.action("note") }] }),
					ui.row("chores", { id: "b", cells: { name: "Rake" }, facts: { state: "done", recurring: true } }),
				],
			},
		],
		...(dialog ? { dialog: ui.dialog("new", { facts: { repeats: false }, submit: { label: "Add" }, children: [ui.form("draft", { facts: { repeats: false } })] }) } : {}),
	});
	const problem = (change: Break, dialog?: "new") => {
		const tree = page(dialog);
		change(tree);
		return renderProblem(tree, "screen:list", d, ui.vocabularies());
	};
	const table = (p: Extract<Node, { type: "page" }>) => p.children[0] as Extract<Node, { type: "table" }>;

	test("what the builders draw passes, with and without a dialog", () => {
		expect(problem(() => {})).toBeNull();
		expect(problem(() => {}, "new")).toBeNull();
		expect(renderProblem(page(undefined, { anyDone: true }), "screen:list", d, ui.vocabularies())).toBeNull();
		// Surfaces that aren't screens, and plugins that declare no surfaces, aren't checked.
		expect(renderProblem({ type: "text", text: "x" }, "popover", d)).toBeNull();
		expect(renderProblem(page(), "screen:list", { views: {}, actions: d.actions, forms: d.forms })).toBeNull();
	});

	test("rows: their facts, and exactly the actions the facts call for", () => {
		expect(problem((p) => void (table(p).rows[1].actions = ["reopen", "remove", "secret", "finish"]))).toBe(`row "b" of table "chores" offers "finish", which its facts (state: "done", recurring: true) don't: declared when state is "open"`);
		expect(problem((p) => void (table(p).rows[0].actions = ["later", "remove"]))).toBe(`row "a" of table "chores" doesn't offer "finish", which its facts (state: "open", recurring: false) call for: declared when state is "open"`);
		expect(problem((p) => void (table(p).rows[0].actions = ["finish", "later"]))).toBe(`row "a" of table "chores" doesn't offer "remove", which its facts (state: "open", recurring: false) call for: declared for every row`);
		expect(problem((p) => void delete table(p).rows[0].facts)).toBe(`row "a" of table "chores" carries no fact "state"`);
		expect(problem((p) => void (table(p).rows[0].facts = { state: "open" }))).toBeNull();
		expect(problem((p) => void (table(p).rows[1].facts = { state: "done" }))).toBeNull();
		expect(problem((p) => void (table(p).rows[0].facts = { state: "late", recurring: false }))).toBe(`row "a" of table "chores" has fact "state" = "late", which it doesn't take (open, done)`);
		expect(problem((p) => void (table(p).rows[0].facts = { state: "open", recurring: false, extra: true }))).toBe(`row "a" of table "chores" carries fact "extra", which isn't declared`);
		// An action kept from agents is the plugin's own business.
		expect(problem((p) => void (table(p).rows[0].actions = ["finish", "later", "remove"]))).toBeNull();
	});

	test("action lists, places, labels, confirmations, text and menus", () => {
		expect(problem((p) => void table(p).actions!.splice(-2))).toContain(`table "chores"'s actions: it lacks action "remove", which the declaration has there`);
		expect(problem((p) => void (table(p).bulkActions = []))).toBe(`table "chores"'s bulk actions: it lacks action "finish-all", which the declaration has there`);
		expect(problem((p) => void p.actions!.push(ui.action("finish")))).toBe(`action "finish" (toolbar) isn't declared on toolbar:list`);
		expect(problem((p) => void (p.actions = []))).toBe(`the toolbar lacks action "add", which the declaration has there (page facts: anyDone: false)`);
		expect(problem((p) => void p.actions!.push(ui.action("clear", { count: 1 })))).toBe(`the toolbar shows action "clear", which the declaration doesn't have there (page facts: anyDone: false)`);
		expect(problem((p) => void (p.actions![0].label = "Add a chore"))).toBe(`action "add" (toolbar) is labelled "Add a chore", declared "New chore"`);
		expect(problem((p) => void delete table(p).actions!.find((a) => a.id === "remove")!.confirm)).toContain(`action "remove" (row "Mop" in table "chores") is declared to ask first (confirm) and doesn't`);
		expect(problem((p) => void (table(p).actions!.find((a) => a.id === "finish")!.confirm = "Sure?"))).toContain(`asks first (confirm), which isn't declared`);
		expect(problem((p) => void (table(p).actions!.find((a) => a.id === "finish")!.menu = [ui.action("reopen")]))).toContain(`has "reopen" on its menu, which isn't one of its declared alternates`);
		expect(problem((p) => void ((table(p).rows[0].pane![1] as Extract<Node, { type: "composer" }>).action = ui.action("finish")))).toContain(`action "finish"`);
	});

	test("the page: facts, filters and forms", () => {
		expect(problem((p) => void delete p.facts)).toBeNull();
		expect(problem((p) => void (p.facts = { anyDone: "yes" }))).toBe(`the page has fact "anyDone" = "yes", which it doesn't take (true or false)`);
		expect(problem((p) => void (p.filters = []))).toBe(`the page's filters: it lacks filter "status", which the declaration has there`);
		expect(problem((p) => void p.filters![0].options.pop())).toBe(`filter "status" lacks "done", which the declaration has there`);
		expect(problem((p) => void (p.filters![0].options[0].label = "Todo"))).toBe(`filter "status" labels "open" "Todo", declared "Open"`);
		expect(problem((p) => void p.children.push(ui.form("chore")))).toBe(`the page shows form "chore", which the declaration doesn't have there`);
	});

	test("dialogs and their fields", () => {
		expect(problem((p) => void (p.dialog!.id = "other"), "new")).toBe(`dialog "other" isn't declared in dialogs`);
		expect(problem((p) => void (p.dialog!.title = "Add"), "new")).toBe(`dialog "new" is titled "Add", declared "New chore"`);
		expect(problem((p) => void delete p.dialog!.facts, "new")).toBeNull();
		expect(problem((p) => void (p.dialog!.facts = { repeats: false, more: true }), "new")).toBe(`dialog "new" carries fact "more", which isn't declared`);
		expect(problem((p) => void (p.dialog!.actions = []), "new")).toBe(`dialog "new" lacks its submit action "save", which its facts (repeats: false) call for: declared when taken is false`);
		// Of two submit actions, exactly the one the dialog's facts call for.
		expect(problem((p) => void (p.dialog!.facts = { repeats: false, taken: true }), "new")).toBe(`dialog "new" shows its submit action "save", which its facts (repeats: false, taken: true) don't call for: declared when taken is false`);
		expect(problem((p) => void ((p.dialog!.facts = { repeats: false, taken: true }), (p.dialog!.actions = [])), "new")).toBe(`dialog "new" lacks its submit action "save-anyway", which its facts (repeats: false, taken: true) call for: declared when taken is true`);
		expect(problem((p) => void p.dialog!.actions!.push(ui.action("save-anyway", { label: "Add" })), "new")).toBe(`dialog "new" shows its submit action "save-anyway", which its facts (repeats: false) don't call for: declared when taken is true`);
		expect(problem((p) => void ((p.dialog!.facts = { repeats: false, taken: true }), (p.dialog!.actions = [ui.action("save-anyway", { label: "Add" })])), "new")).toBeNull();
		expect(problem((p) => void (p.dialog!.children = []), "new")).toBe(`dialog "new" lacks form "draft", which the declaration has there`);
		const fields = (p: Extract<Node, { type: "page" }>) => (p.dialog!.children[0] as Extract<Node, { type: "form" }>).fields;
		expect(problem((p) => void fields(p).pop(), "new")).toContain(`lacks field "repeats", which its declaration has (facts: repeats: false)`);
		expect(problem((p) => void fields(p).push({ type: "text", id: "more", label: "More", value: "" }), "new")).toContain(`shows field "more", which isn't declared`);
		expect(problem((p) => void fields(p).push({ type: "select", id: "every", label: "Every", value: "daily", options: [{ value: "daily", label: "Day" }] }), "new")).toContain(`shows field "every" though its holder's facts (repeats: false) don't pass its rule: repeats is true`);
		expect(problem((p) => void (fields(p)[0].label = "Title"), "new")).toContain(`is labelled "Title", declared "Name"`);
		expect(problem((p) => void (fields(p)[0].label = ""), "new")).toBeNull();
		expect(problem((p) => void (fields(p)[0] = { type: "switch", id: "name", label: "Name", value: false }), "new")).toContain(`is a switch field, declared text`);
		expect(problem((p) => void (fields(p)[1] as Extract<Field, { type: "select" }>).options.pop(), "new")).toContain(`lacks "yard", which the declaration has there (vocabulary "rooms" now)`);
	});

	test("a row's drawer offers exactly the actions its row's facts call for", () => {
		const notes = (p: Extract<Node, { type: "page" }>, actions: boolean) => void table(p).rows[0].pane!.push({ type: "card", id: "notes", title: "Notes", ...(actions ? { actions: [ui.action("wipe")] } : {}), children: [] });
		expect(problem((p) => notes(p, true))).toBe(`action "wipe" (section "Notes" in the drawer of "Mop") is offered though its row's facts (state: "open", recurring: false) don't pass its rule: noted is true`);
		expect(problem((p) => void (table(p).rows[0].facts = { state: "open", noted: true }))).toBe(`the drawer of row "a" of table "chores" doesn't offer "wipe", which its facts (state: "open", noted: true) call for: declared when noted is true`);
		expect(problem((p) => void ((table(p).rows[0].facts = { state: "open", noted: true }), notes(p, true)))).toBeNull();
		expect(problem((p) => void table(p).rows[0].pane!.pop())).toBe(`the drawer of row "a" of table "chores" doesn't offer "note", which its facts (state: "open", recurring: false) call for: declared for every row's drawer`);
		// A row whose drawer wasn't sent isn't checked for it.
		expect(problem((p) => void (table(p).rows[1].facts = { state: "done", noted: true }))).toBeNull();
	});

	test("a row's drawer shows exactly its table's forms", () => {
		expect(problem((p) => void (table(p).rows[0].pane = [{ type: "text", text: "nothing" }]))).toBe(`the drawer of row "a" of table "chores" lacks form "chore", which the declaration has there`);
		expect(problem((p) => void table(p).rows[0].pane!.push(ui.form("draft", { facts: { repeats: false } })))).toContain(`isn't declared for rows of table "chores"`);
	});
});

describe("through the SDK and the fake host", () => {
	const plugin = (broken = false) => {
		const ui = declarePlugin(declaration());
		const render = (): Node => ({
			type: "page",
			facts: { anyDone: false },
			filters: [ui.filter("list", "status")],
			actions: ui.toolbar("list", { anyDone: false }),
			children: [{ type: "table", id: "chores", columns: [{ key: "name", title: "Chore" }], actions: ui.rowActions("chores"), bulkActions: ui.bulkActions("chores"), rows: [{ ...ui.row("chores", { id: "a", cells: { name: "Mop" }, facts: { state: "done", recurring: false } }), ...(broken ? { actions: ["finish"] } : {}) }] }],
		});
		return { declared: ui, views: { "screen:list": { filters: { status: [] } } }, render: { "screen:list": render }, onEvent: (_s: string, name: string, _p: unknown, ctx: { invalidate(): void }) => (name === "add" ? ((rooms = [...rooms, { id: "attic", label: "Attic" }]), ctx.invalidate()) : false) };
	};

	test("the declaration and the vocabularies go to a host that takes them, and again when the person's words change", async () => {
		rooms = rooms.slice(0, 2);
		const host = fakeHost(plugin());
		await host.hello();
		expect(host.invalid).toEqual([]);
		expect(host.declarations.surfaces!["screen:list"].purpose).toBe("Every chore.");
		expect(host.declarations.purpose).toBe("Chores by room.");
		expect(host.vocabularies).toEqual({ rooms: [{ id: "kitchen", label: "Kitchen" }, { id: "yard", label: "Yard" }] });
		await host.open("screen:list");
		expect(host.rejected).toEqual([]);
		const sent = () => host.messages.filter((m) => m.type === "vocabularies").length;
		expect(sent()).toBe(1);
		await host.event("screen:list", "add");
		await host.idle();
		expect(sent()).toBe(2);
		expect(host.vocabularies.rooms.map((r) => r.id)).toEqual(["kitchen", "yard", "attic"]);
		host.close();
		rooms = rooms.slice(0, 2);

		// A host without the capability gets the declaration's plain part and no vocabularies.
		const old = fakeHost(plugin());
		await old.hello(["ui.core"]);
		expect(old.messages.some((m) => m.type === "vocabularies")).toBe(false);
		old.close();
	});

	test("a render that isn't what was declared is refused, as the host refuses it", async () => {
		const host = fakeHost(plugin(true));
		await host.hello();
		await host.open("screen:list");
		expect(host.rejected.map((r) => r.reason)).toEqual([`doesn't match the declaration: row "a" of table "chores" offers "finish", which its facts (state: "done", recurring: false) don't: declared when state is "open"`]);
		expect(host.tree("screen:list")).toBeUndefined();
		host.close();
	});

	test("declared mode takes no separate actions or forms", () => {
		const ui = declarePlugin(declaration());
		expect(() => fakeHost({ declared: ui, actions: { more: { effect: "view" } }, render: {} })).toThrow("declared");
	});
});

describe("a list on a row", () => {
	const LINKS = [{ id: "after", label: "After" }];
	const withList = (): PluginDeclaration => {
		const d = declaration();
		return {
			...d,
			surfaces: { "screen:list": { ...d.surfaces["screen:list"], tables: { chores: { ...d.surfaces["screen:list"].tables!.chores, forms: ["chore", "links"], lists: { links: { label: "Links", item: "<link> → <chore>" }, notes: { label: "Notes", item: "a note's text" } } } } } },
			actions: { ...d.actions, note: { ...d.actions.note, adds: "notes" }, unlink: { effect: "write", label: "Unlink", on: "items:links" }, peek: { effect: "view", agent: false, label: "Peek", on: "items:links" } },
			forms: { ...d.forms, links: { effect: "write", fields: { links: { label: "Links", type: "tags", keys: { vocabulary: "links" }, values: { rows: "chores" }, adds: "links" } } } },
			vocabularies: { ...d.vocabularies, links: { describe: "Links", entries: () => LINKS } },
		};
	};

	test("its declaration holds together, or says what doesn't", () => {
		const d: Declarations = { views: {}, ...declarePlugin(withList()).declarations };
		expect(declarationProblem(d, ["list"])).toBeNull();
		const action = (id: string, change: object) => declarationProblem({ ...d, actions: { ...d.actions, [id]: { ...d.actions[id], ...change } } }, ["list"]);
		expect(action("unlink", { on: ["items:gone"] })).toBe(`action "unlink" is on "items:gone", which names no declared list`);
		expect(action("note", { adds: "gone" })).toBe(`action "note" adds to list "gone", which no table declares`);
		expect(action("note", { on: ["toolbar:list"] })).toBe(`action "note" adds to list "notes" and must be on a row of its table (details:chores)`);
		const field = (change: object) => declarationProblem({ ...d, forms: { ...d.forms, links: { effect: "write", fields: { links: { ...d.forms.links.fields!.links, ...change } } } } }, ["list"]);
		expect(field({ adds: "gone" })).toBe(`field "links" of form "links" adds to list "gone", which no table declares`);
		expect(field({ type: "text", keys: undefined, values: undefined })).toBe(`field "links" of form "links" adds to a list and must be a tags field`);
	});

	const ui = declarePlugin(withList());
	const d: Declarations = { views: { "screen:list": { filters: { status: [] } } }, ...ui.declarations };
	const page = (change: (pane: Node[]) => Node[] = (p) => p): Node => ({
		type: "page",
		facts: { anyDone: false },
		filters: [ui.filter("list", "status")],
		actions: ui.toolbar("list", { anyDone: false }),
		children: [
			{
				type: "table",
				id: "chores",
				columns: [{ key: "name", title: "Chore" }],
				actions: ui.rowActions("chores"),
				bulkActions: ui.bulkActions("chores"),
				rows: [
					ui.row("chores", {
						id: "a",
						cells: { name: "Mop" },
						facts: { state: "open", recurring: false },
						pane: change([
							ui.form("chore", { values: { name: "Mop" } }),
							ui.form("links", { values: { links: [] }, fields: { links: { keys: LINKS.map((l) => ({ key: l.id, label: l.label, values: ["Rake"] })) } } }),
							{ type: "list", id: "links", of: "links", group: "After", items: [{ id: "after:Rake", title: "Rake", actions: ui.itemActions("links") }] },
							{ type: "composer", id: "notes", action: ui.action("note") },
						]),
					}),
				],
			},
		],
	});
	const problem = (change?: (pane: Node[]) => Node[]) => renderProblem(page(change), "screen:list", d, ui.vocabularies());

	test("the builders draw the adding field as its Add button and each item's actions", () => {
		const form = ui.form("links", { values: { links: [] }, fields: { links: { keys: [] } } }) as Extract<Node, { type: "form" }>;
		expect(form.fields[0]).toMatchObject({ type: "tags", id: "links", addOnly: true, value: [] });
		expect(ui.itemActions("links").map((a) => (typeof a === "string" ? a : a.id))).toEqual(["unlink", "peek"]);
		expect(problem()).toBeNull();
	});

	test("a render is checked: the list is in its table's drawer, and every item offers the list's actions", () => {
		const list = (change: object) => (pane: Node[]) => pane.map((n) => (n.type === "list" ? ({ ...n, ...change } as Node) : n));
		expect(problem(list({ items: [{ id: "after:Rake", title: "Rake" }] }))).toBe(`item "after:Rake" of list "links" (list "links") lacks action "unlink", which the declaration has there`);
		expect(problem(list({ of: "gone" }))).toContain(`isn't declared on items:gone`);
		expect(problem((pane) => pane.map((n) => (n.type === "form" && n.id === "links" ? { ...n, fields: n.fields.map((f) => ({ ...f, addOnly: false })) } : n)))).toContain(`is declared to add to list "links" and must be drawn as its Add button (addOnly)`);
	});

	test("an event that changed nothing says so, and the host is told", async () => {
		const host = fakeHost({ declared: ui, views: { "screen:list": { filters: { status: [] } } }, render: { "screen:list": () => page() }, onEvent: (_s: string, name: string) => (name === "unlink" ? { unchanged: true } : false) });
		await host.hello();
		await host.open("screen:list");
		expect(host.rejected).toEqual([]);
		expect(await host.event("screen:list", "unlink", { rowId: "a", item: "after:Rake" })).toMatchObject({ handled: true, unchanged: true });
		expect((await host.event("screen:list", "finish", { rowId: "a" })).handled).toBe(false);
		host.close();
	});
});
