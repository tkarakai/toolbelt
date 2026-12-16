import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ChoiceCards } from "../src/ui/renderer/ChoiceCards";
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
