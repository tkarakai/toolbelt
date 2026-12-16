// A recurrence field's choices that aren't rules (capability `ui.recurrence-choices`): what
// validation takes, how agents read and fill them, how a declared field carries them, and how the
// field draws them.
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { coerce } from "../src/bun/agent/act";
import { declaredMap } from "../src/bun/agent/map";
import { fieldKind, fieldText } from "../src/bun/agent/serialize";
import { declarePlugin, renderProblem, type Node, type PluginDeclaration } from "../src/sdk";
import { fieldValueFits } from "../src/shared/actions";
import { CAPABILITIES } from "../src/shared/package";
import type { Field } from "../src/shared/protocol";
import { validateDeclarations, validateTree } from "../src/shared/validation";

type RecurrenceInput = Extract<Field, { type: "recurrence" }>;
const SETTLED = { value: "settled", label: "As soon as I settle it", description: "The next one is made the moment this one is settled." };
const field = (value: RecurrenceInput["value"] = "settled", extra: Partial<RecurrenceInput> = {}): RecurrenceInput => ({ type: "recurrence", id: "repeat", label: "Repeats", value, none: "Doesn't repeat", choices: [SETTLED], ...extra });
const weekly = { freq: "weekly" as const, interval: 1, byDay: [{ day: "mo" as const }] };

test("is a capability", () => {
	expect(CAPABILITIES).toContain("ui.recurrence-choices");
});

describe("validation", () => {
	const form = (f: Record<string, unknown>) => ({ type: "form", id: "f", fields: [f] });
	test("a choice's value is a value the field holds; rules and none still are", () => {
		expect(() => validateTree(form(field()))).not.toThrow();
		expect(() => validateTree(form(field(weekly)))).not.toThrow();
		expect(() => validateTree(form(field(null)))).not.toThrow();
		expect(() => validateTree(form(field("weekly")))).toThrow("value");
		expect(() => validateTree(form(field("settled", { choices: undefined })))).toThrow("value");
	});
	test("choices: at least one and at most 8, each with a value and a label, none twice", () => {
		const choices = (list: unknown) => () => validateTree(form({ ...field(null), choices: list }));
		expect(choices([SETTLED, { value: "later", label: "Later" }])).not.toThrow();
		expect(choices([])).toThrow("choices");
		expect(choices(Array.from({ length: 9 }, (_, i) => ({ value: `c${i}`, label: `C${i}` })))).toThrow("choices");
		expect(choices([{ value: "", label: "Empty" }])).toThrow("choices[0].value");
		expect(choices([{ value: "a", label: " " }])).toThrow("choices[0].label");
		expect(choices([SETTLED, { ...SETTLED, label: "Other" }])).toThrow("choices[1].value");
		expect(choices([SETTLED, { value: "other", label: "as soon as I SETTLE it" }])).toThrow("choices[1].label");
		expect(choices([{ value: "a", label: "A", description: 3 }])).toThrow();
	});
	test("a declared recurrence field may carry choices", () => {
		const declarations = (choices: unknown) => ({ views: {}, actions: {}, forms: { task: { effect: "write", fields: { repeat: { label: "Repeats", type: "recurrence", none: "Doesn't repeat", choices } } } } });
		expect(() => validateDeclarations(declarations([SETTLED]))).not.toThrow();
		expect(() => validateDeclarations(declarations([{ value: "a" }]))).toThrow();
	});
});

describe("agents", () => {
	test("a choice fits as its value", () => {
		expect(fieldValueFits(field(), "settled")).toBe(true);
		expect(fieldValueFits(field(), "weekly")).toBe(false);
		expect(fieldValueFits(field("settled", { choices: undefined }), "settled")).toBe(false);
		expect(fieldValueFits(field(), weekly)).toBe(true);
	});
	test("fill a choice by its value or label, before a rule; refusals list the choices", () => {
		const f = field(null);
		expect(coerce(f, "settled")).toEqual({ value: "settled" });
		expect(coerce(f, "As soon as I settle it")).toEqual({ value: "settled" });
		expect(coerce(f, "  as soon as i settle it ")).toEqual({ value: "settled" });
		expect(coerce(f, "As soon as I settle it [settled]")).toEqual({ value: "settled" });
		expect(coerce(f, "every monday")).toEqual({ value: weekly });
		expect(coerce(f, "Doesn't repeat")).toEqual({ value: null });
		const refused = (coerce(f, "now and then") as { refused: string }).refused;
		expect(refused).toContain("can't read");
		expect(refused).toContain("one of: As soon as I settle it [settled] — The next one is made the moment this one is settled");
		// Without choices, text is only ever a rule.
		expect(coerce(field(null, { choices: undefined }), "settled")).toMatchObject({ refused: expect.stringContaining("can't read") });
	});
	test("the field's kind names the choices, and a chosen value reads as its label", () => {
		expect(fieldKind(field())).toBe(
			'a repeat rule in words, such as "every 2 weeks on mon", "monthly on the 2nd tue" or "dec 10 yearly", or one of: As soon as I settle it [settled] — The next one is made the moment this one is settled, or null (Doesn\'t repeat)',
		);
		expect(fieldKind(field(null, { choices: undefined }))).not.toContain("one of");
		expect(fieldText(field(), 0)).toBe("As soon as I settle it");
		expect(fieldText(field(weekly), 0)).toBe("Every Monday");
		expect(fieldText(field(null), 0)).toBe("Doesn't repeat");
	});
});

describe("declared", () => {
	const declaration = (choices?: unknown): PluginDeclaration => ({
		purpose: "Tasks.",
		surfaces: { "screen:list": { purpose: "Every task.", tables: { tasks: { row: "A task.", forms: ["task"] } } } },
		actions: {},
		forms: { task: { effect: "write", fields: { repeat: { label: "Repeats", type: "recurrence", none: "Doesn't repeat", ...(choices !== undefined ? { choices } : {}) } } } },
	} as PluginDeclaration);
	test("only a recurrence field has choices, each value once", () => {
		expect(() => declarePlugin(declaration([SETTLED]))).not.toThrow();
		const d = declaration();
		(d.forms!.task.fields!.repeat as Record<string, unknown>).type = "text";
		(d.forms!.task.fields!.repeat as Record<string, unknown>).choices = [SETTLED];
		expect(() => declarePlugin(d)).toThrow("only a recurrence field takes");
		expect(() => declarePlugin(declaration([SETTLED, SETTLED]))).toThrow("each once");
	});
	test("the builder draws them, and a render must send the declared ones, as with none", () => {
		const ui = declarePlugin(declaration([SETTLED]));
		const drawn = ui.form("task", { values: { repeat: "settled" } }).fields[0];
		expect(drawn).toEqual({ id: "repeat", label: "Repeats", type: "recurrence", value: "settled", none: "Doesn't repeat", choices: [SETTLED] });
		const page = (f: Field): Node => ({ type: "page", children: [{ type: "table", id: "tasks", columns: [{ key: "name", title: "Task" }], rows: [{ id: "a", cells: { name: "Groceries" }, facts: {}, pane: [{ type: "form", id: "task", fields: [f] }] }] }] });
		expect(renderProblem(page(drawn), "screen:list", { views: {}, ...ui.declarations }, ui.vocabularies())).toBeNull();
		expect(renderProblem(page({ ...(drawn as RecurrenceInput), choices: undefined, value: null }), "screen:list", { views: {}, ...ui.declarations }, ui.vocabularies())).toContain(`lacks "settled"`);
		expect(renderProblem(page({ ...(drawn as RecurrenceInput), choices: [{ ...SETTLED, label: "Right away" }] }), "screen:list", { views: {}, ...ui.declarations }, ui.vocabularies())).toContain("declared choices");
		const plain = declarePlugin(declaration());
		expect(renderProblem(page(drawn), "screen:list", { views: {}, ...plain.declarations }, plain.vocabularies())).toContain(`shows "settled"`);
	});
	test("an agent reading the map sees them", () => {
		const ui = declarePlugin(declaration([SETTLED]));
		const map = declaredMap({ plugin: { id: "tasks", name: "Tasks", version: "1.0.0" }, screens: [{ id: "list", title: "Tasks", default: true }], declarations: { views: {}, ...ui.declarations }, vocabularies: ui.vocabularies(), acting: true, change: "change" });
		expect(map.text).toContain("one of: As soon as I settle it [settled] — The next one is made the moment this one is settled");
	});
});

describe("the field", () => {
	// The renderer, server-rendered: it needs a few browser globals to load.
	const g = globalThis as Record<string, unknown>;
	const added: string[] = [];
	const stub = (name: string, value: unknown) => {
		if (g[name] === undefined) (g[name] = value), added.push(name);
	};
	let RecurrenceField: typeof import("../src/ui/renderer/RecurrenceField").RecurrenceField;
	let RecurrencePanel: typeof import("../src/ui/renderer/RecurrenceField").RecurrencePanel;
	beforeAll(async () => {
		const el = () => ({ appendChild() {}, setAttribute() {}, style: {}, dataset: {}, styleSheet: null, childNodes: [] });
		stub("location", new URL("http://localhost/"));
		stub("window", globalThis);
		stub("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
		stub("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
		stub("document", { documentElement: { dataset: {}, style: {} }, head: el(), body: el(), createElement: el, createTextNode: () => ({}), getElementsByTagName: () => [el()], addEventListener() {}, removeEventListener() {}, querySelector: () => null });
		stub("navigator", { userAgent: "" });
		stub("addEventListener", () => {});
		mock.module("electrobun/view", () => ({ Electroview: class { static defineRPC = () => ({}) } }));
		({ RecurrenceField, RecurrencePanel } = await import("../src/ui/renderer/RecurrenceField"));
	});
	afterAll(() => {
		for (const name of added) delete g[name];
	});
	test("its button reads the choice's label", () => {
		const html = renderToStaticMarkup(<RecurrenceField id="f-repeat" field={field()} onChange={() => {}} />);
		expect(html).toContain('aria-label="Repeats: As soon as I settle it"');
		expect(html).toContain(">As soon as I settle it<");
	});
	test("its popover lists the choices first, the picked one pressed; the builder hides its rule and the preview says what it means", () => {
		const html = renderToStaticMarkup(<RecurrencePanel field={field()} draft="settled" seed="" onDraft={() => {}} onDone={() => {}} />);
		expect(html.indexOf('aria-label="Choices"')).toBeGreaterThan(-1);
		expect(html.indexOf('aria-label="Choices"')).toBeLessThan(html.indexOf('aria-label="Type Repeats"'));
		expect(html).toMatch(/aria-pressed="true"[^>]*>.*As soon as I settle it/);
		expect(html).not.toContain('aria-label="Every how many"');
		expect(html).not.toContain('aria-label="Ends"');
		expect(html).not.toContain("Next:");
		expect(html.match(/The next one is made the moment this one is settled\./g)).toHaveLength(2);
	});
	test("with a rule, the choice isn't pressed and the builder and dates show as before", () => {
		const html = renderToStaticMarkup(<RecurrencePanel field={field(weekly, { anchor: "2026-12-10" })} draft={weekly} seed="" onDraft={() => {}} onDone={() => {}} />);
		expect(html).toMatch(/aria-pressed="false"[^>]*>.*As soon as I settle it/);
		expect(html).toContain('aria-label="Every how many"');
		expect(html).toContain("Next:");
	});
	test("without choices, there is no group", () => {
		const html = renderToStaticMarkup(<RecurrencePanel field={field(weekly, { choices: undefined })} draft={weekly} seed="" onDraft={() => {}} onDone={() => {}} />);
		expect(html).not.toContain('aria-label="Choices"');
	});
});
