// The inline Markdown field (renderer/compose.tsx): its links open in the browser, so a filled field
// has an edit button that is always a way into the editor, even when a link fills the box; an empty
// field is one button; read-only shows the text alone.
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Field } from "../src/shared/protocol";
import { ReadOnly } from "../src/ui/renderer/read-only";

// The renderer loads with a few browser globals (as in approval-details.test.tsx).
const g = globalThis as Record<string, unknown>;
const added: string[] = [];
const stub = (name: string, value: unknown) => {
	if (g[name] === undefined) (g[name] = value), added.push(name);
};
let InlineMarkdown: typeof import("../src/ui/renderer/compose").InlineMarkdown;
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
	({ InlineMarkdown } = await import("../src/ui/renderer/compose"));
});
afterAll(() => {
	for (const name of added) delete g[name];
});

const field = (value: string): Extract<Field, { type: "textarea" }> => ({ type: "textarea", id: "notes", label: "Notes", value, markdown: true });
const draw = (value: string, readOnly = false) =>
	renderToStaticMarkup(
		<ReadOnly.Provider value={readOnly}>
			<InlineMarkdown id="f-notes" field={field(value)} onChange={() => {}} />
		</ReadOnly.Provider>,
	);

describe("inline Markdown field", () => {
	test("a value that is only a link still has an edit button, before the link in tab order", () => {
		const out = draw("https://docs.example.com/onboarding");
		const button = out.search(/<button(?=[^>]*\bid="f-notes")(?=[^>]*\bdata-edit)(?=[^>]*aria-label="Edit Notes")/);
		const link = out.indexOf('<a href="https://docs.example.com/onboarding"');
		expect(button).toBeGreaterThan(-1);
		expect(link).toBeGreaterThan(button);
		// The box itself isn't a button around the links.
		expect(out).not.toContain('role="button"');
	});

	test("the edit button shows on touch screens and the text leaves room for it", () => {
		const out = draw("See [the checklist](https://wiki.example.com/onb).");
		expect(out).toContain("pointer-coarse:opacity-60");
		expect(out).toContain("pointer-coarse:after:-inset-2");
		expect(out).toMatch(/class="[^"]*\bpr-9\b/);
	});

	test("an empty field is one button with its placeholder and no separate edit button", () => {
		const out = draw("  ");
		expect(out).toContain('role="button"');
		expect(out).toContain('aria-label="Edit Notes"');
		expect(out).toContain("Add text…");
		expect(out).not.toContain("data-edit");
	});

	test("read-only keeps the link but has no way to edit", () => {
		const out = draw("https://docs.example.com/onboarding", true);
		expect(out).toContain('<a href="https://docs.example.com/onboarding"');
		expect(out).not.toContain("<button");
		expect(out).not.toContain('role="button"');
	});
});
