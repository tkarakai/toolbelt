// Choices that follow a fact (capability `agent.entry-options`; docs/plugins.md, "Declaring the
// interaction map"): a select whose options are the values of one entry of a vocabulary, the one
// its holder's fact names. One declared field serves every entry (the roles of this contract's
// kind), follows the person's changes, and two dialogs open at once may show different entries.
import { describe, expect, test } from "bun:test";
import { declaredMap } from "../src/bun/agent/map";
import { declarePlugin, declarationProblem, renderProblem, type Node, type PluginDeclaration } from "../src/sdk";
import { fakeHost } from "../src/sdk/testing";
import { CAPABILITIES } from "../src/shared/package";
import type { Declarations, Field, VocabularyEntry } from "../src/shared/protocol";
import { validateDeclarations } from "../src/shared/validation";

/** The person's kinds of contract, each with its roles: their own words, which they may change. */
let kinds: VocabularyEntry[] = [];
const reset = () =>
	(kinds = [
		{ id: "lease", label: "Lease", values: [{ value: "1", label: "Landlord" }, { value: "2", label: "Tenant" }, { value: "3", label: "Leased" }] },
		{ id: "care", label: "Care", values: [{ value: "1", label: "Provider" }, { value: "2", label: "Patient" }] },
	]);
reset();

const declaration = (): PluginDeclaration => ({
	purpose: "Contracts and who is in them.",
	surfaces: {
		"screen:contracts": {
			purpose: "Every contract.",
			tables: { contracts: { row: "A contract.", facts: { kind: { vocabulary: "kinds", label: "the contract's kind" } }, forms: ["payer"] } },
		},
	},
	actions: {
		term: { effect: "view", label: "Add term", on: "rows:contracts", opens: "term" },
		save: { effect: "write", label: "Add" },
	},
	dialogs: { term: { title: "Add term", forms: ["term"], submit: "save", facts: { kind: { vocabulary: "kinds", label: "the contract's kind" } } } },
	forms: {
		term: {
			effect: "view",
			fields: {
				pays: { label: "Pays", type: "select", options: { vocabulary: "kinds", entryFrom: "kind" }, required: true },
				notice: { label: "Notice by", type: "select", options: { vocabulary: "kinds", entryFrom: "kind", also: [{ value: "0", label: "Either party" }] } },
			},
		},
		// A row's own form follows its row's fact.
		payer: { effect: "write", fields: { payer: { label: "Payer", type: "combobox", options: { vocabulary: "kinds", entryFrom: "kind" } } } },
	},
	vocabularies: { kinds: { describe: "The person's kinds of contract, each with its roles", entries: () => kinds } },
});

type Page = Extract<Node, { type: "page" }>;
const pageOf = (ui: ReturnType<typeof declarePlugin>, dialog?: string): Page => ({
	type: "page",
	children: [
		{
			type: "table",
			id: "contracts",
			columns: [{ key: "name", title: "Contract" }],
			actions: ui.rowActions("contracts"),
			rows: [
				ui.row("contracts", { id: "a", cells: { name: "Flat" }, facts: { kind: "lease" }, pane: [ui.form("payer", { facts: { kind: "lease" }, values: { payer: "2" } })] }),
				ui.row("contracts", { id: "b", cells: { name: "Doctor" }, facts: { kind: "care" } }),
			],
		},
	],
	...(dialog ? { dialog: ui.dialog("term", { facts: { kind: dialog }, children: [ui.form("term", { facts: { kind: dialog } })] }) } : {}),
});
const fieldsOf = (page: Page) => (page.dialog!.children[0] as Extract<Node, { type: "form" }>).fields as Extract<Field, { type: "select" }>[];

describe("declaring choices that follow a fact", () => {
	const broken = (change: (d: PluginDeclaration) => void) => {
		const d = declaration();
		change(d);
		return () => declarePlugin(d);
	};

	test("the declaration holds together, and is what the host's schema takes", () => {
		reset();
		const ui = declarePlugin(declaration());
		expect(ui.declarations.dialogs!.term.facts).toEqual({ kind: { vocabulary: "kinds", label: "the contract's kind" } });
		expect(ui.declarations.forms.term.fields!.notice.options).toEqual({ vocabulary: "kinds", entryFrom: "kind", also: [{ value: "0", label: "Either party" }] });
		expect(() => validateDeclarations({ views: {}, ...ui.declarations })).not.toThrow();
		expect(declarationProblem({ views: {}, ...ui.declarations }, ["contracts"])).toBeNull();
		expect(CAPABILITIES).toContain("agent.entry-options");
	});

	test("what doesn't hold together is refused when the plugin loads, in words", () => {
		expect(broken((d) => (d.dialogs!.term.facts = {}))).toThrow(`field "pays" of form "term" takes its choices from the entry fact "kind" names, which dialog "term" doesn't declare`);
		expect(broken((d) => (d.dialogs!.term.facts = { kind: { values: ["lease", "care"] } }))).toThrow(
			`field "pays" of form "term" takes its choices from an entry of vocabulary "kinds", but fact "kind" of dialog "term" names no vocabulary's entry (declare it with vocabulary)`,
		);
		expect(
			broken((d) => {
				d.vocabularies!.sizes = { entries: () => [] };
				d.dialogs!.term.facts = { kind: { vocabulary: "sizes" } };
			}),
		).toThrow(`fact "kind" of dialog "term" names an entry of "sizes"`);
		expect(broken((d) => (d.dialogs!.term.facts = { kind: { vocabulary: "rooms" } }))).toThrow(`fact "kind" of dialog "term" names vocabulary "rooms", which isn't declared`);
		expect(broken((d) => (d.dialogs!.term.facts = { kind: { vocabulary: "kinds", values: ["lease"] } }))).toThrow(`fact "kind" of dialog "term" has values and a vocabulary`);
		// A rule lists fixed values: the person's own words aren't any.
		expect(broken((d) => (d.forms!.term.fields!.pays.when = { kind: "lease" }))).toThrow(`names fact "kind", which names an entry of vocabulary "kinds": a rule can't list the person's own words`);
		expect(broken((d) => (d.forms!.term.fields!.notice.options = { vocabulary: "kinds", entryFrom: "kind", also: [{ value: "0", label: "Either" }, { value: "0", label: "Any" }] }))).toThrow(`lists a choice twice in also`);
		// A form nothing lists has no holder whose fact could name the entry.
		expect(broken((d) => (d.forms!.loose = { effect: "view", fields: { who: { label: "Who", type: "select", options: { vocabulary: "kinds", entryFrom: "kind" } } } }))).toThrow(`but no dialog, table or screen lists its form`);
		// A filter has no holder's fact to follow.
		expect(broken((d) => (d.surfaces["screen:contracts"].filters = { kind: { label: "Kind", options: { vocabulary: "kinds", entryFrom: "kind" } as never } }))).toThrow(`entryFrom is for a form field's options`);
		// The schema refuses what isn't the shape.
		const sent = (options: unknown) => () => validateDeclarations({ views: {}, actions: {}, forms: { f: { effect: "view", fields: { x: { label: "X", type: "select", options } } } } });
		expect(sent({ vocabulary: "kinds", entryFrom: "kind", also: [{ value: "0", label: "Either party" }] })).not.toThrow();
		expect(sent({ vocabulary: "kinds", entryFrom: 3 })).toThrow();
		expect(sent({ vocabulary: "kinds", entryFrom: "" })).toThrow();
		expect(sent({ vocabulary: "kinds", also: "0" })).toThrow();
	});
});

describe("a render is checked against the entry its holder's fact names", () => {
	reset();
	const ui = declarePlugin(declaration());
	const d: Declarations = { views: {}, ...ui.declarations };
	const problem = (page: Page) => renderProblem(page, "screen:contracts", d, ui.vocabularies());

	test("the builders draw the entry's values, with the fixed ones first, for whichever entry the fact names", () => {
		const lease = pageOf(ui, "lease");
		expect(fieldsOf(lease).map((f) => f.options)).toEqual([
			[{ value: "1", label: "Landlord" }, { value: "2", label: "Tenant" }, { value: "3", label: "Leased" }],
			[{ value: "0", label: "Either party" }, { value: "1", label: "Landlord" }, { value: "2", label: "Tenant" }, { value: "3", label: "Leased" }],
		]);
		expect(problem(lease)).toBeNull();
		const care = pageOf(ui, "care");
		expect(fieldsOf(care)[0].options).toEqual([{ value: "1", label: "Provider" }, { value: "2", label: "Patient" }]);
		expect(problem(care)).toBeNull();
		// A row's own form follows the row's fact.
		expect(problem(pageOf(ui))).toBeNull();
	});

	test("another entry's values, a fact that names no entry, and a fact left out are refused", () => {
		const page = pageOf(ui, "care");
		fieldsOf(page)[0].options = [{ value: "1", label: "Landlord" }, { value: "2", label: "Tenant" }, { value: "3", label: "Leased" }];
		expect(problem(page)).toBe(`field "pays" of form "term" shows "3", which the declaration doesn't have there (the values of "care" in vocabulary "kinds" now)`);
		const relabelled = pageOf(ui, "care");
		fieldsOf(relabelled)[0].options = [{ value: "1", label: "Doctor" }, { value: "2", label: "Patient" }];
		expect(problem(relabelled)).toBe(`field "pays" of form "term" labels "1" "Doctor", declared "Provider" (the values of "care" in vocabulary "kinds" now)`);
		const without = pageOf(ui, "lease");
		fieldsOf(without)[1].options.shift();
		expect(problem(without)).toBe(`field "notice" of form "term" lacks "0", which the declaration has there (the values of "lease" in vocabulary "kinds" now, with its declared also)`);
		const gone = pageOf(ui, "lease");
		gone.dialog!.facts = { kind: "loan" };
		expect(problem(gone)).toBe(`dialog "term" has fact "kind" = "loan", which is no entry of vocabulary "kinds" now`);
		// A holder that leaves the fact out names no entry: the field then has only its fixed choices.
		const none = pageOf(ui, "lease");
		none.dialog!.facts = {};
		expect(problem(none)).toBe(`field "pays" of form "term" shows "1", "2", "3", which the declaration doesn't have there (its holder carries no fact "kind", so none of vocabulary "kinds" now)`);
		const unpicked = pageOf(ui, "lease");
		unpicked.dialog = ui.dialog("term", { facts: {}, children: [ui.form("term", { facts: {} })] });
		expect(fieldsOf(unpicked).map((f) => f.options)).toEqual([[], [{ value: "0", label: "Either party" }]]);
		expect(problem(unpicked)).toBeNull();
		const row = pageOf(ui);
		(row.children[0] as Extract<Node, { type: "table" }>).rows[1].facts = { kind: "loan" };
		expect(problem(row)).toBe(`row "b" of table "contracts" has fact "kind" = "loan", which is no entry of vocabulary "kinds" now`);
	});
});

describe("through the SDK and the fake host", () => {
	const plugin = () => {
		const ui = declarePlugin(declaration());
		const open = new Map<string, string>();
		return {
			declared: ui,
			render: { "screen:contracts": (_ctx: unknown, view: { instance: string }) => pageOf(ui, open.get(view.instance)) },
			onEvent: (_s: string, name: string, payload: unknown, ctx: { invalidate(): void }, origin: { instance: string }) => {
				if (name === "term") open.set(origin.instance, (payload as { rowId: string }).rowId === "a" ? "lease" : "care");
				if (name === "rename") kinds = kinds.map((k) => (k.id === "care" ? { ...k, values: [{ value: "1", label: "Clinic" }, { value: "2", label: "Patient" }] } : k));
				ctx.invalidate();
			},
		};
	};

	test("two copies of a screen show different entries at once, and a renamed role reaches the next render", async () => {
		reset();
		const host = fakeHost(plugin());
		await host.hello();
		expect(host.invalid).toEqual([]);
		await host.open("screen:contracts");
		await host.open("screen:contracts", "second");
		await host.event("screen:contracts", "term", { rowId: "a" });
		await host.event("screen:contracts", "term", { rowId: "b" }, { instance: "second" });
		await host.idle();
		expect(host.rejected).toEqual([]);
		const labels = (instance?: string) => fieldsOf(host.tree("screen:contracts", instance) as Page)[0].options.map((o) => o.label);
		expect(labels()).toEqual(["Landlord", "Tenant", "Leased"]);
		expect(labels("second")).toEqual(["Provider", "Patient"]);
		// The person renames a role: the vocabulary goes first, and the dialog that shows it follows.
		await host.event("screen:contracts", "rename", {});
		await host.idle();
		expect(host.rejected).toEqual([]);
		expect(host.vocabularies.kinds[1].values).toEqual([{ value: "1", label: "Clinic" }, { value: "2", label: "Patient" }]);
		expect(labels("second")).toEqual(["Clinic", "Patient"]);
		host.close();
		reset();
	});
});

describe("the map names the vocabulary and the fact, and lists each entry's values once", () => {
	test("a field that follows a fact is one line, whatever the entry", () => {
		reset();
		const ui = declarePlugin(declaration());
		const map = declaredMap({
			plugin: { id: "contracts", name: "Contracts", version: "1.0.0" },
			screens: [{ id: "contracts", title: "Contracts", default: true }],
			declarations: { views: {}, ...ui.declarations },
			vocabularies: ui.vocabularies(),
			acting: true,
			change: "change",
		}).text;
		expect(map).toContain(`Pays (one of the values of the contract's kind in the "kinds" in Vocabulary; required, no default: from the person's words, else ask them)`);
		expect(map).toContain(`Notice by [notice] (Either party [0], or one of the values of the contract's kind in the "kinds" in Vocabulary)`);
		expect(map).toContain(`Payer (one of the values of the contract's kind in the "kinds" in Vocabulary)`);
		expect(map).toContain(`Lease (Landlord [1], Tenant [2], Leased [3])`);
		expect(map).toContain(`Care (Provider [1], Patient [2])`);
	});
});
