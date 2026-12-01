// The floating window's ring (`meter`, capability `ui.floating-meter`): filled to its value,
// colored by its tone, a moving highlight while busy, and its label as its accessible name.
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Tooltip } from "radix-ui";

const g = globalThis as Record<string, unknown>;
const added: string[] = [];
const stub = (name: string, value: unknown) => {
	if (g[name] === undefined) (g[name] = value), added.push(name);
};
let MeterRing: typeof import("../src/ui/Floating").MeterRing;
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
	({ MeterRing } = await import("../src/ui/Floating"));
});
afterAll(() => {
	for (const name of added) delete g[name];
});

const html = (meter: Parameters<typeof MeterRing>[0]["meter"]) => renderToStaticMarkup(
	<Tooltip.Provider>
		<MeterRing meter={meter} />
	</Tooltip.Provider>,
);
const dash = (out: string) => [...out.matchAll(/stroke-dasharray="([\d.]+) ([\d.]+)"/g)].map((m) => Number(m[1]) / Number(m[2]));

test("filled to its value, clamped, labelled, and colored by its tone", () => {
	const out = html({ value: 0.38, label: "Context 38% full", detail: "Summarized past 50%" });
	expect(out).toContain('aria-label="Context 38% full. Summarized past 50%"');
	expect(out).toContain('data-meter-tone="default"');
	expect(dash(out)[0]).toBeCloseTo(0.38, 3);
	expect(out).not.toContain("animate-spin");
	expect(dash(html({ value: 1.7, label: "x" }))[0]).toBeCloseTo(1, 3);
	expect(dash(html({ value: Number.NaN, label: "x" }))[0]).toBe(0);
	expect(html({ value: 0.6, label: "x", tone: "danger" })).toContain("text-red-600");
	expect(html({ value: 0.45, label: "x", tone: "warning" })).toContain("text-amber-600");
});

test("busy: a highlight circles the ring, which dims; a pulse instead with reduced motion", () => {
	const out = html({ value: 0.7, label: "Summarizing the chat", busy: true });
	expect(out).toContain('data-busy="true"');
	expect(out).toContain("animate-spin");
	expect(out).toContain("motion-reduce:animate-pulse");
	expect(dash(out)).toHaveLength(2);
});
