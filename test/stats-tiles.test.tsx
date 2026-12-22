// Figure tiles (`stats`): each draws its label above its value, unless the label is empty.
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import type { Node } from "../src/shared/formatted";

const g = globalThis as Record<string, unknown>;
const added: string[] = [];
const stub = (name: string, value: unknown) => {
	if (g[name] === undefined) (g[name] = value), added.push(name);
};
let R: typeof import("../src/ui/renderer/Render");
let TooltipProvider: (props: { children: ReactNode }) => ReactNode;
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
});
afterAll(() => {
	for (const name of added) delete g[name];
});

const html = (node: Node) => renderToStaticMarkup(<TooltipProvider><R.Render node={node} emit={() => {}} /></TooltipProvider>);
const labels = (out: string) => [...out.matchAll(/data-slot="card-description"[^>]*>([^<]*)</g)].map((m) => m[1]);

test("a tile's label sits above its value; an empty label draws no line", () => {
	const both = html({ type: "stats", items: [{ label: "Spent this year", value: "$1,432.91" }, { label: "Earned this year", value: "$0.00", hint: "Nothing yet" }] });
	expect(labels(both)).toEqual(["Spent this year", "Earned this year"]);
	const bare = html({ type: "stats", items: [{ label: "", value: "-$255,598.63", hint: "Cleared -$256,412.60" }] });
	expect(labels(bare)).toEqual([]);
	expect(bare).toContain("-$255,598.63");
	expect(bare).toContain("Cleared -$256,412.60");
});
