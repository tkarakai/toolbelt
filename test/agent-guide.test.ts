// How to work in a plugin (capability `agent.guide`; docs/plugins.md, "Declaring the interaction
// map"), and what a declared map says once instead of on every field (docs/agent-interface.md, "A
// declared map"): a plugin with large dialogs is read with every message of a small local model.
import { describe, expect, test } from "bun:test";
import { declaredMap } from "../src/bun/agent/map";
import { declarePlugin, type PluginDeclaration } from "../src/sdk";
import { CAPABILITIES } from "../src/shared/package";
import { DECLARED_LIMITS } from "../src/shared/protocol";
import { validateDeclarations } from "../src/shared/validation";

const TYPES = [
	{ value: "rent", label: "Rent" },
	{ value: "loan", label: "Loan" },
	{ value: "deposit", label: "Deposit" },
];
const TERM_FACTS = { type: { values: TYPES, label: "type" }, balloon: { label: "balloon" } };

const declaration = (guide?: string): PluginDeclaration => ({
	purpose: "Contracts, who is in them and what they say.",
	...(guide !== undefined ? { guide } : {}),
	surfaces: {
		"screen:contracts": {
			purpose: "Every contract.",
			tables: { contracts: { row: "A contract.", lists: { terms: { label: "Terms", item: "<name>", describe: "What it says in numbers." } } } },
		},
	},
	actions: {
		new: { effect: "view", label: "New", on: "toolbar:contracts", opens: "contract" },
		create: { effect: "write", label: "Create" },
		"add-term": { effect: "view", label: "Add term", on: "details:contracts", opens: "term-new" },
		"edit-term": { effect: "view", label: "Edit", on: "items:terms", opens: "term-edit" },
		"save-term": { effect: "write", label: "Save" },
	},
	dialogs: {
		contract: { title: "New contract", forms: ["contract"], submit: "create" },
		"term-edit": { title: "Edit term", forms: ["term"], submit: "save-term", facts: TERM_FACTS },
		"term-new": { title: "Add term", forms: ["term"], submit: "save-term", facts: TERM_FACTS },
	},
	forms: {
		contract: {
			effect: "view",
			fields: {
				name: { label: "Name", type: "text" },
				parties: { label: "Parties", type: "tags", keys: { vocabulary: "people" }, describe: "Who is in it." },
				witnesses: { label: "Witnesses", type: "tags", keys: { vocabulary: "people" }, describe: "Who saw it signed." },
			},
		},
		term: {
			effect: "view",
			fields: {
				type: { label: "Type", type: "select", options: TYPES, required: true },
				rent: { label: "Rent", type: "money", required: true, when: { type: "rent" }, describe: "How much each month." },
				due: { label: "First due", type: "datetime", time: false, when: { type: "rent" }, describe: "The first day it's due." },
				principal: { label: "Principal", type: "money", required: true, when: { type: "loan" }, describe: "How much was lent." },
				paid: { label: "Paid out", type: "datetime", time: false, when: { type: "loan" }, describe: "The day the money was paid out." },
				months: { label: "Months", type: "number", when: { type: "loan" }, describe: "Its term in months." },
				last: { label: "Balloon amount", type: "money", when: { type: "loan", balloon: true }, describe: "The large last payment." },
				amount: { label: "Amount", type: "money", required: true, when: { type: "deposit" }, describe: "How much was paid as a deposit, which is paid back when the contract ends." },
				notes: { label: "Notes", type: "textarea" },
			},
		},
	},
	vocabularies: { people: { describe: "Everyone there is", entries: () => [{ id: "me", label: "Me", flag: true }, { id: "dana", label: "Dana Lee", flag: true }] } },
});

const mapOf = (guide?: string) => {
	const ui = declarePlugin(declaration(guide));
	return declaredMap({ plugin: { id: "contracts", name: "Contracts", version: "1.0.0" }, screens: [{ id: "contracts", title: "Contracts", default: true }], declarations: { views: {}, ...ui.declarations }, vocabularies: ui.vocabularies(), acting: true, change: "change" });
};

describe("how to work in a plugin", () => {
	const GUIDE = "A contract is made first, then its terms. Record what the person said and nothing more. After adding one, ask for its rent";

	test("the declaration carries it, the schema takes it, and the map gives it after its own rules", () => {
		const ui = declarePlugin(declaration(GUIDE));
		expect(ui.declarations.guide).toBe(GUIDE);
		expect(() => validateDeclarations({ views: {}, ...ui.declarations })).not.toThrow();
		expect(CAPABILITIES).toContain("agent.guide");
		const { text } = mapOf(GUIDE);
		const lines = text.split("\n");
		const at = lines.findIndex((l) => l.startsWith("How to work in Contracts, as the plugin says: "));
		expect(lines[at]).toBe(`How to work in Contracts, as the plugin says: ${GUIDE}.`);
		// After the map's rules, before the first screen.
		expect(at).toBeGreaterThan(lines.findIndex((l) => l.startsWith("Changes go through change")));
		expect(at).toBeLessThan(lines.findIndex((l) => l.startsWith("## ")));
	});

	test("a plugin that says nothing has no such line, and the guide is part of the map's stamp", () => {
		const without = mapOf();
		expect(without.text).not.toContain("How to work in");
		expect(mapOf(GUIDE).stamp).not.toBe(without.stamp);
		expect(mapOf(`${GUIDE}, and its deposit`).stamp).not.toBe(mapOf(GUIDE).stamp);
	});

	test("an empty one and one that's too long are refused", () => {
		const sent = (guide: unknown) => () => validateDeclarations({ views: {}, actions: {}, forms: {}, guide });
		expect(sent("x".repeat(DECLARED_LIMITS.guide))).not.toThrow();
		expect(sent("x".repeat(DECLARED_LIMITS.guide + 1))).toThrow();
		expect(sent("  ")).toThrow();
		expect(sent(3)).toThrow();
	});
});

describe("what a declared map says once", () => {
	const { text } = mapOf();

	test("how a value is written: in full with the first field of its type, shortly after it", () => {
		// What "required" asks of the agent is said with the first required field.
		expect(text).toContain("Type (one of: Rent, Loan, Deposit; required, no default: from the person's words, else ask them)");
		expect(text).toContain('Rent (an amount: plain digits with "." before at most 2 decimals and the currency code, such as "1234.50 USD", or null to clear; required (no default). How much each month');
		expect(text).toContain("Principal (an amount; required (no default). How much was lent");
		expect(text).toContain("First due [due] (date YYYY-MM-DD, or null to clear. The first day it's due");
		expect(text).toContain("Paid out [paid] (date YYYY-MM-DD. The day the money was paid out");
		expect(text).toContain("null clears a date, an amount or a number.");
	});

	test("fields that show under the same thing stand under it, each keeping what else it asks", () => {
		expect(text).toContain("{only when type Rent: Rent (");
		expect(text).toMatch(/\{only when type Loan: Principal \(.*; Paid out \[paid\] \(.*; Months \(.*; Balloon amount \[last\] \(an amount\. The large last payment; only when balloon\)\}/);
		// One field under a rule keeps it on itself.
		expect(text).toContain("which is paid back when the contract ends; only when type Deposit)");
	});

	test("a dialog several actions open is given with the first, and the others point there", () => {
		expect(text).toContain("Edit [edit-term] (opens a dialog; its values: Type (");
		expect(text).toContain('Add term [add-term] (opens a dialog; its values: the fields of Edit [edit-term] above, each under its "only when")');
		expect(text.split("{only when type Loan:").length).toBe(2);
	});

	test("a field that takes names says how names are passed once, and its vocabulary lists names alone", () => {
		expect(text).toContain('Parties (names, one ("A") or a list (["A", "B"]); {"<name>": false} takes one out: the "people" in Vocabulary. Who is in it)');
		expect(text).toContain('Witnesses (names: the "people" in Vocabulary. Who saw it signed)');
		expect(text).toContain("people (Everyone there is): Me; Dana Lee [dana].");
	});
});
