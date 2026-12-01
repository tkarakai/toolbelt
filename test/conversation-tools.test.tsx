// A conversation's tool calls: the wrench where the agent's icon is, the same size, outside the
// row's button (so it doesn't highlight with it), then the chevron and the summary.
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Tooltip } from "radix-ui";
import type { Message } from "../src/shared/protocol";

const g = globalThis as Record<string, unknown>;
const added: string[] = [];
const stub = (name: string, value: unknown) => {
	if (g[name] === undefined) (g[name] = value), added.push(name);
};
let ConversationView: typeof import("../src/ui/renderer/Conversation").ConversationView;
let FloatingSurface: typeof import("../src/ui/renderer/floating-context").FloatingSurface;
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
	({ ConversationView } = await import("../src/ui/renderer/Conversation"));
	({ FloatingSurface } = await import("../src/ui/renderer/floating-context"));
});
afterAll(() => {
	for (const name of added) delete g[name];
});

const messages: Message[] = [
	{ role: "user", text: "What's due?" },
	{ role: "tool", text: '{"plugin":"ontrack"}', tool: { name: "read_screen" } },
	{ role: "assistant", text: "Two tasks." },
];

test.each([false, true])("the wrench lines up with the agent's icon, outside the row's button (floating: %p)", async (floating) => {
	const out = renderToStaticMarkup(
		<Tooltip.Provider>
			<FloatingSurface.Provider value={floating}>
				<ConversationView node={{ type: "conversation", id: "chat", messages }} />
			</FloatingSurface.Provider>
		</Tooltip.Provider>,
	);
	const icon = out.match(/<div data-tool-icon(?:="[^"]*")? class="([^"]+)"/)?.[1] ?? "";
	expect(icon).toContain(floating ? "size-5.5" : "size-7");
	const button = out.slice(out.indexOf("<button"), out.indexOf("</button>"));
	expect(button).toContain("read_screen");
	expect(button).not.toContain("lucide-wrench");
	expect(out.indexOf("data-tool-icon")).toBeLessThan(out.indexOf("<button"));
	// The row starts at the left edge, like the agent's messages.
	expect(out).not.toMatch(/ml-7\.5|ml-9/);
});
