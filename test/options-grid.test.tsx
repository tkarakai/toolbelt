// An `options` field as a grid (`ui.options-columns`), a card's title dot that is a form's color
// (`ui.card-color`), a form's fields on one line (`ui.form-row`), a `tags` field's placeholder
// (`ui.tag-placeholder`) and a `tags` field as a dropdown (`ui.tag-select`), server-rendered,
// with their validation and what older hosts get.
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import type { Field, Node, OptionItem } from "../src/shared/protocol";
import { validateTree } from "../src/shared/validation";
import { CAPABILITIES } from "../src/shared/package";
import { withoutRowForms } from "../src/sdk";
import { fakeHost } from "../src/sdk/testing";
import { fieldKind } from "../src/bun/agent/serialize";
import { cardColorField, cellFields, drawsTitleDot, hostedIn, hostedKey, HostedColors } from "../src/ui/renderer/cells";

type RenderModule = typeof import("../src/ui/renderer/Render");
type Form = Extract<Node, { type: "form" }>;
type Card = Extract<Node, { type: "card" }>;

const roles = (value: OptionItem[], more: Partial<Extract<Field, { type: "options" }>> = {}): Extract<Field, { type: "options" }> => ({
	type: "options",
	id: "roles",
	label: "Roles",
	colors: true,
	reorder: true,
	value,
	textColumn: { label: "Role", tooltip: "What this place is called." },
	columns: [
		{ id: "place", label: "Place", tooltip: "Participant or subject." },
		{ id: "shares", label: "Shares", align: "center" },
		{ id: "owns", label: "Owns", tooltip: "Its shares are ownership.", align: "center" },
	],
	countColumn: { label: "In it", tooltip: "How many are in it now." },
	...more,
});
const ITEMS: OptionItem[] = [
	{ key: "r1", text: "Owner", color: "amber", count: 4, cells: { place: "place1", shares: "shares1", owns: "owns1" } },
	{ key: "r2", text: "Owned", color: "slate", count: 3, cells: { place: "place2", shares: "shares2" }, blank: { owns: "The subject is what's owned" } },
];
const place = (id: string, value: string): Field => ({ type: "select", id, label: `${id} place`, value, appearance: "segmented", options: [{ value: "participant", label: "Participant" }, { value: "subject", label: "Subject" }] });
const form = (): Form => ({
	type: "form",
	id: "kind-roles",
	fields: [
		roles(ITEMS),
		place("place1", "participant"),
		{ type: "switch", id: "shares1", label: "Owner holds shares", value: true },
		{ type: "switch", id: "owns1", label: "Owner owns the subject", value: true },
		place("place2", "subject"),
		{ type: "switch", id: "shares2", label: "Owned holds shares", value: false },
		{ type: "text", id: "note", label: "Note", value: "" },
	],
});

describe("options grid, card color, row forms", () => {
	const g = globalThis as Record<string, unknown>;
	const added: string[] = [];
	const stub = (name: string, value: unknown) => {
		if (g[name] === undefined) (g[name] = value), added.push(name);
	};
	let R: RenderModule;
	let TooltipProvider: (props: { children: ReactNode }) => ReactNode;
	let TagsField: typeof import("../src/ui/renderer/fields").TagsField;
	let TagCatalogs: typeof import("../src/ui/renderer/fields").TagCatalogs;
	let tagSelectKey: typeof import("../src/ui/renderer/fields").tagSelectKey;
	beforeAll(async () => {
		const el = () => ({ appendChild() {}, setAttribute() {}, style: {}, dataset: {}, styleSheet: null, childNodes: [] });
		stub("location", new URL("http://localhost/"));
		stub("window", globalThis);
		stub("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
		stub("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
		stub("document", { documentElement: { dataset: {}, style: {} }, head: el(), body: el(), createElement: el, createTextNode: () => ({}), getElementsByTagName: () => [el()], addEventListener() {}, removeEventListener() {}, querySelector: () => null });
		stub("navigator", { userAgent: "" });
		stub("addEventListener", () => {});
		// The renderer's store imports Electrobun's view API, from the Hutch devkit (absent on CI).
		mock.module("electrobun/view", () => ({ Electroview: class { static defineRPC = () => ({}) } }));
		R = await import("../src/ui/renderer/Render");
		({ TooltipProvider } = (await import("../src/ui/components/ui/tooltip")) as never);
		({ TagsField, TagCatalogs, tagSelectKey } = await import("../src/ui/renderer/fields"));
	});
	afterAll(() => {
		for (const name of added) delete g[name];
	});
	const html = (node: ReactNode) => renderToStaticMarkup(<TooltipProvider>{node}</TooltipProvider>);
	const count = (s: string, part: string) => s.split(part).length - 1;

	test("hosts list the capabilities", () => {
		for (const c of ["ui.options-columns", "ui.card-color", "ui.form-row", "ui.tag-placeholder", "ui.tag-select"]) expect(CAPABILITIES).toContain(c as never);
	});

	test("a grid draws a head per column and each item's fields in its row, not as rows of the form", () => {
		const out = html(<R.Render node={form()} emit={() => {}} />);
		expect(out).toContain("data-option-grid");
		const head = out.slice(out.indexOf("data-option-head"), out.indexOf("<ul"));
		// The heads in order: the text's, the columns', the count's.
		expect([...head.matchAll(/>(Role|Place|Shares|Owns|In it)</g)].map((m) => m[1])).toEqual(["Role", "Place", "Shares", "Owns", "In it"]);
		// A head with a tooltip is a button that explains it; one without is its words.
		expect(count(head, "data-option-help")).toBe(4);
		// Every cell's field is drawn once, in the grid, in the compact size and named by its label.
		const grid = out.slice(out.indexOf("data-option-grid"));
		expect(count(out, 'role="radiogroup"')).toBe(2);
		expect(count(grid, "data-compact")).toBe(2);
		expect(count(out, 'role="switch"')).toBe(3);
		for (const label of ["Owner holds shares", "Owner owns the subject", "Owned holds shares"]) expect(grid).toContain(`aria-label="${label}"`);
		// No row of the form carries a hosted field's label; the field no cell names stays a row.
		expect(out).not.toContain('for="kind-roles-shares1"');
		expect(out).toContain('for="kind-roles-note"');
		// Nothing to show, and why: a dash with the reason, and the reason in words for the stacked layout.
		expect(grid).toContain(`aria-label="Owns: The subject is what&#x27;s owned"`);
		expect(count(grid, "The subject is what&#x27;s owned")).toBe(2);
		// Each row shows its place in the order where its grip appears, and its count under the count's head.
		expect(grid).toMatch(/>1<\/span>/);
		expect(grid).toMatch(/>2<\/span>/);
		expect(grid).toContain(">4</span>");
	});

	test("without columns the list and the form are as before", () => {
		const plain: Form = { ...form(), fields: form().fields.map((f) => (f.type === "options" ? { ...f, columns: undefined, value: f.value.map(({ cells: _c, blank: _b, ...o }) => o) } : f)) };
		const out = html(<R.Render node={plain} emit={() => {}} />);
		expect(out).not.toContain("data-option-grid");
		expect(out).not.toContain("data-option-head");
		expect(out).toContain('for="kind-roles-shares1"');
		expect(out).toContain('title="Used 4 times"');
		expect(out).not.toContain("data-compact");
	});

	test("cellFields: only fields of the form that a grid's items name, never a grid itself", () => {
		expect([...cellFields(form().fields)].sort()).toEqual(["owns1", "place1", "place2", "shares1", "shares2"]);
		expect(cellFields([roles([{ text: "A", cells: { place: "missing", shares: "roles" } }])]).size).toBe(0);
		// Without `columns`, `cells` mean nothing.
		expect(cellFields([roles(ITEMS, { columns: undefined }), place("place1", "subject")]).size).toBe(0);
	});

	test("a grid's columns and cells are validated", () => {
		const tree = (field: unknown) => ({ type: "form", id: "f", fields: [field] });
		expect(() => validateTree(tree(roles(ITEMS)) as never)).not.toThrow();
		expect(() => validateTree(tree(roles(ITEMS, { columns: [{ id: "place", label: "Place" }, { id: "place", label: "Again" }] })) as never)).toThrow();
		expect(() => validateTree(tree(roles([{ text: "A", cells: { nope: "place1" } }])) as never)).toThrow();
		expect(() => validateTree(tree(roles([{ text: "A", blank: { nope: "why" } }])) as never)).toThrow();
		expect(() => validateTree(tree(roles(ITEMS, { columns: [{ id: "place", label: "Place", align: "left" as never }] })) as never)).toThrow();
		expect(() => validateTree(tree(roles(ITEMS, { countColumn: { label: 3 as never } })) as never)).toThrow();
	});

	test("agents read a grid as the list it is, and its cells as the fields they are", () => {
		expect(fieldKind(roles(ITEMS))).toBe(fieldKind(roles(ITEMS, { columns: undefined, textColumn: undefined, countColumn: undefined })));
	});

	const card = (more: Partial<Card> = {}): Card => ({ type: "card", id: "kind", title: "Insurance", icon: "shield", color: { form: "draft", field: "color" }, boxed: true, children: [{ type: "text", text: "Insurer insures Insured." }], ...more });
	const draft = (): Form => ({ type: "form", id: "draft", fields: [{ type: "text", id: "name", label: "Name", value: "Insurance" }, { type: "color", id: "color", label: "Color", value: "teal" }] });

	test("a card's title dot is the form's color field, which the form no longer draws", () => {
		const hosted = hostedIn([card(), draft()]);
		expect([...hosted.colors]).toEqual([hostedKey("draft", "color")]);
		const events: unknown[] = [];
		const out = html(
			<HostedColors.Provider value={hosted}>
				<R.Render node={card() as never} emit={(name, payload) => events.push([name, payload])} />
				<R.Render node={draft()} emit={() => {}} />
			</HostedColors.Provider>,
		);
		expect(out).toContain("data-card-color");
		expect(out).toContain('aria-label="Color: teal"');
		// The dot comes before the icon and the title.
		expect(out.indexOf("data-card-color")).toBeLessThan(out.indexOf("data-card-icon"));
		// The swatches are the dot's, not a row of the form.
		expect(out).not.toContain('role="radiogroup"');
		expect(out).toContain('for="draft-name"');
	});

	test("without a dot to draw, the form keeps its color field", () => {
		// No dialog around them, a card without a title, a collapsible card, a field that isn't a color or isn't there.
		const plain = html(
			<>
				<R.Render node={card() as never} emit={() => {}} />
				<R.Render node={draft()} emit={() => {}} />
			</>,
		);
		expect(plain).not.toContain("data-card-color");
		expect(plain).toContain('role="radiogroup"');
		expect(drawsTitleDot(card({ title: undefined }))).toBe(false);
		expect(drawsTitleDot(card({ collapsible: true }))).toBe(false);
		for (const c of [card({ title: undefined }), card({ collapsible: true }), card({ color: { form: "draft", field: "name" } }), card({ color: { form: "other", field: "color" } })]) expect(hostedIn([c, draft()]).colors.size).toBe(0);
		expect(cardColorField(card(), new Map([["draft", draft()]]))?.value).toBe("teal");
		expect(() => validateTree(card())).not.toThrow();
		expect(() => validateTree(card({ color: { form: "draft" } as never }))).toThrow();
	});

	test("a row form puts its fields on one line in a dialog, and is drawn as usual outside one", () => {
		const row: Form = { type: "form", id: "draft", appearance: "row", fields: [{ type: "text", id: "name", label: "Name", value: "", description: "What it's called" }, { type: "switch", id: "on", label: "On", value: true }] };
		const inDialog = html(
			<R.InDialog.Provider value>
				<R.Render node={row} emit={() => {}} />
			</R.InDialog.Provider>,
		);
		expect(inDialog).toContain("data-form-row");
		// The description is the field's tooltip, not a line under it.
		expect(inDialog).toContain('title="What it&#x27;s called"');
		expect(inDialog).not.toContain(">What it&#x27;s called<");
		// A text field takes the room left; a switch keeps its width.
		expect(count(inDialog, "flex-[1_1_12rem]")).toBe(1);
		const outside = html(<R.Render node={row} emit={() => {}} />);
		expect(outside).not.toContain("data-form-row");
		expect(outside).toContain(">What it&#x27;s called<");
		expect(() => validateTree(row)).not.toThrow();
		expect(() => validateTree({ ...row, appearance: "column" as never })).toThrow();
	});

	test("hosts without ui.form-row get the form without the appearance; others keep it", async () => {
		const tree: Node = { type: "page", children: [{ type: "form", id: "f", appearance: "row", fields: [{ type: "text", id: "name", label: "Name", value: "" }] }, { type: "form", id: "g", appearance: "inline", fields: [] }] };
		const plain = withoutRowForms(tree);
		expect(JSON.stringify(plain)).not.toContain('"row"');
		expect(JSON.stringify(plain)).toContain('"appearance":"inline"');
		expect(withoutRowForms({ type: "text", text: "x" })).toEqual({ type: "text", text: "x" });
		const plugin = { forms: { f: { effect: "view" as const }, g: { effect: "view" as const } }, render: { "screen:main": (): Node => tree } };
		const old = fakeHost(plugin);
		await old.hello(CAPABILITIES.filter((c) => c !== "ui.form-row"));
		await old.open("screen:main");
		expect(JSON.stringify(old.tree("screen:main"))).not.toContain('"appearance":"row"');
		expect(old.invalid).toEqual([]);
		old.close();
		const now = fakeHost(plugin);
		await now.hello();
		await now.open("screen:main");
		expect(JSON.stringify(now.tree("screen:main"))).toContain('"appearance":"row"');
		now.close();
	});

	test("a tags field reads its placeholder while it holds no pill", () => {
		const tags = (value: { key: string }[], placeholder?: string): Extract<Field, { type: "tags" }> => ({ type: "tags", id: "takes", label: "Takes", value, keys: [{ key: "person", label: "Person", flag: true }, { key: "home", label: "Home", flag: true }], ...(placeholder && { placeholder }) });
		const empty = html(<TagsField id="f-takes" field={tags([], "Any kind")} onChange={() => {}} />);
		expect(empty).toContain("data-tags-placeholder");
		expect(empty).toContain("Any kind");
		expect(empty.indexOf("Any kind")).toBeLessThan(empty.indexOf("data-tag-add"));
		expect(html(<TagsField id="f-takes" field={tags([{ key: "person" }], "Any kind")} onChange={() => {}} />)).not.toContain("Any kind");
		expect(html(<TagsField id="f-takes" field={tags([])} onChange={() => {}} />)).not.toContain("data-tags-placeholder");
		expect(() => validateTree({ type: "form", id: "f", fields: [tags([], "Any kind")] })).not.toThrow();
		expect(() => validateTree({ type: "form", id: "f", fields: [{ ...tags([]), placeholder: 3 as never }] })).toThrow();
	});

	test("a tags field with one key that holds one value can be a dropdown showing the value's icon", () => {
		const icon = (more: Partial<Extract<Field, { type: "tags" }>> = {}): Extract<Field, { type: "tags" }> => ({ type: "tags", id: "icon", label: "Icon", value: [{ key: "icon", value: "Shield" }], keys: [{ key: "icon", label: "Icon", values: ["Shield", "Key"], catalog: "icons" }], required: true, appearance: "select", ...more });
		const catalogs = { icons: { details: { Shield: { title: "Shield", icon: "shield" }, Key: { title: "Key", icon: "key-round" } } } };
		const out = html(
			<TagCatalogs.Provider value={catalogs}>
				<TagsField id="f-icon" field={icon()} onChange={() => {}} />
			</TagCatalogs.Provider>,
		);
		// A select's trigger: the icon, the value's words, a chevron; no pill and no Add.
		expect(out).toContain("data-tags-select");
		expect(out).toContain('role="combobox"');
		expect(out).toContain('aria-label="Icon: Shield"');
		expect(count(out, "<svg")).toBe(2);
		expect(out).toContain(">Shield<");
		expect(out).not.toContain("data-tag-add");
		expect(out).not.toContain("Change Icon");
		// Nothing picked yet: it asks.
		expect(html(<TagsField id="f-icon" field={icon({ value: [] })} onChange={() => {}} />)).toContain("Choose…");
		// Without the appearance it is the pill it was.
		const pill = html(<TagsField id="f-icon" field={icon({ appearance: undefined })} onChange={() => {}} />);
		expect(pill).not.toContain("data-tags-select");
		expect(pill).toContain("Change Icon");
		// Only a field with one key that holds one value: flags, `multiple` keys, several keys and Add-only fields keep their pills.
		expect(tagSelectKey(icon())?.key).toBe("icon");
		const k = icon().keys[0]!;
		for (const other of [icon({ keys: [{ ...k, flag: true }] }), icon({ keys: [{ ...k, multiple: true }] }), icon({ keys: [k, { key: "b", label: "B" }] }), icon({ addOnly: true }), icon({ keys: [] })]) expect(tagSelectKey(other)).toBeNull();
		expect(() => validateTree({ type: "form", id: "f", fields: [icon()] })).not.toThrow();
		expect(() => validateTree({ type: "form", id: "f", fields: [icon({ appearance: "menu" as never })] })).toThrow();
		// Agents read it as the tags field it is.
		expect(fieldKind(icon())).toBe(fieldKind(icon({ appearance: undefined })));
	});
});
