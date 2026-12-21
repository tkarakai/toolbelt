import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ChoiceCards, SegmentedField } from "../src/ui/renderer/ChoiceCards";
import { CAPABILITIES, withoutSegmentedFields, type Node } from "../src/sdk";
import { fakeHost } from "../src/sdk/testing";
import { fieldKind } from "../src/bun/agent/serialize";
import type { Field } from "../src/shared/protocol";

const field = (value = "keep"): Extract<Field, { type: "select" }> => ({
	type: "select",
	id: "subtasks",
	label: "What happens to them?",
	value,
	appearance: "cards",
	options: [
		{ value: "keep", label: "Keep them", description: "#44 and #45 move to the top level." },
		{ value: "delete", label: "Delete them too", description: "All 6 go with #42: 7 tasks in all.", tone: "danger" },
	],
});

describe("choice cards", () => {
	test("are a radio group: every option a card with its words, the picked one checked and the one that takes the keyboard", () => {
		const html = renderToStaticMarkup(<ChoiceCards id="f-subtasks" field={field()} onChange={() => {}} />);
		expect(html).toContain('role="radiogroup"');
		expect(html).toContain('aria-label="What happens to them?"');
		expect(html.match(/role="radio"/g)).toHaveLength(2);
		expect(html).toMatch(/aria-checked="true"[^>]*data-value="keep"[^>]*tabindex="0"/);
		expect(html).toMatch(/aria-checked="false"[^>]*data-value="delete"[^>]*tabindex="-1"/);
		expect(html).toContain("#44 and #45 move to the top level.");
		expect(html).toContain("All 6 go with #42: 7 tasks in all.");
	});
	test("a picked card in a tone is drawn in it", () => {
		const html = renderToStaticMarkup(<ChoiceCards id="f-subtasks" field={field("delete")} onChange={() => {}} />);
		const picked = html.slice(html.indexOf('data-value="delete"'));
		expect(picked).toContain("border-destructive");
		expect(html.slice(0, html.indexOf('data-value="delete"'))).not.toContain("border-destructive");
	});
	test("a value no option has picks nothing (ui.select-unpicked): no card is checked, and the first takes the keyboard", () => {
		const html = renderToStaticMarkup(<ChoiceCards id="f-subtasks" field={field("")} onChange={() => {}} />);
		expect(html).not.toContain('aria-checked="true"');
		expect(html).toMatch(/aria-checked="false"[^>]*data-value="keep"[^>]*tabindex="0"/);
		expect(html).toMatch(/data-value="delete"[^>]*tabindex="-1"/);
		expect(html).not.toContain("border-destructive");
	});
	test("agents read each choice with what it does", () => {
		expect(fieldKind(field())).toBe("one of: Keep them [keep] — #44 and #45 move to the top level; Delete them too [delete] — All 6 go with #42: 7 tasks in all");
		expect(fieldKind({ ...field(), options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] })).not.toContain("—");
	});
});

describe("segmented fields (ui.segmented-field)", () => {
	const seg = (value = "out"): Extract<Field, { type: "select" }> => ({
		type: "select",
		id: "direction",
		label: "Direction",
		value,
		appearance: "segmented",
		options: [
			{ value: "in", label: "In", description: "Money coming in" },
			{ value: "out", label: "Out" },
		],
	});
	test("a radio group of segments: the picked one checked and the one that takes the keyboard, under the sliding selection", () => {
		const html = renderToStaticMarkup(<SegmentedField id="f-direction" field={seg()} onChange={() => {}} />);
		expect(html).toContain('role="radiogroup"');
		expect(html).toContain('aria-label="Direction"');
		expect(html).toContain('data-slot="tabs-thumb"');
		expect(html.match(/role="radio"/g)).toHaveLength(2);
		expect(html).toMatch(/aria-checked="false"[^>]*data-value="in"[^>]*title="Money coming in"[^>]*tabindex="-1"/);
		expect(html).toMatch(/aria-checked="true"[^>]*data-value="out"[^>]*tabindex="0"/);
		// Segments wrap rather than cut their labels off.
		expect(html).toContain("flex-wrap");
	});
	test("nothing picked: the first segment takes the keyboard", () => {
		const html = renderToStaticMarkup(<SegmentedField id="f-direction" field={seg("")} onChange={() => {}} />);
		expect(html).not.toContain('aria-checked="true"');
		expect(html).toMatch(/data-value="in"[^>]*tabindex="0"/);
	});
	test("hosts without the capability get a dropdown; others keep it", async () => {
		const tree: Node = { type: "page", children: [{ type: "form", id: "f", fields: [seg(), { ...seg(), id: "kind", appearance: "cards" }] }] };
		const plain = withoutSegmentedFields(tree);
		expect(JSON.stringify(plain)).not.toContain("segmented");
		expect(JSON.stringify(plain)).toContain('"appearance":"cards"');
		expect(withoutSegmentedFields({ type: "text", text: "x" })).toEqual({ type: "text", text: "x" });
		const plugin = { forms: { f: { effect: "view" as const } }, render: { "screen:main": (): Node => tree } };
		const old = fakeHost(plugin);
		await old.hello(CAPABILITIES.filter((c) => c !== "ui.segmented-field"));
		await old.open("screen:main");
		expect(JSON.stringify(old.tree("screen:main"))).not.toContain("segmented");
		expect(old.invalid).toEqual([]);
		old.close();
		const now = fakeHost(plugin);
		await now.hello();
		await now.open("screen:main");
		expect(JSON.stringify(now.tree("screen:main"))).toContain('"appearance":"segmented"');
		now.close();
	});
	test("agents read it as the select it is", () => {
		expect(fieldKind(seg())).toContain("one of:");
	});
});
