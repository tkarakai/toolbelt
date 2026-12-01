// A conversation's turns: each question's work (tool calls, thoughts, what the agent said between
// them) folds under "Worked for …" above its answer, and stays open while the agent works.
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Tooltip } from "radix-ui";
import type { Message } from "../src/shared/protocol";
import { guessWorking, toolLabel, toolStatus, turnsOf, workDuration, type Turn } from "../src/ui/renderer/pure";
import { validateTree } from "../src/shared/validation";

const q = (text: string, at: number): Message => ({ role: "user", text, at });
const tool = (name: string, text: string, status?: "running" | "done" | "failed" | "waiting", at?: number): Message => ({ role: "tool", text, tool: { name, ...(status ? { status } : {}) }, ...(at !== undefined ? { at } : {}) });
const say = (text: string, at?: number): Message => ({ role: "assistant", text, ...(at !== undefined ? { at } : {}) });

describe("turnsOf", () => {
	const messages: Message[] = [
		{ role: "system", text: "Claude Code started." },
		q("What's due?", 1_000),
		tool("read_screen", "ontrack", "done", 2_000),
		tool("read_screen", "houses", "done", 3_000),
		say("Let me check the updates too.", 4_000),
		{ role: "thought", text: "Updates live in Software Updates.", at: 5_000 },
		tool("search_screens", "updates", "done", 8_000),
		say("Two tasks are due.", 89_000),
		say("Anything else?", 90_000),
		q("Thanks", 100_000),
		say("You're welcome.", 101_000),
	];
	const items = turnsOf(messages, false);

	test("a note before the first question, then one turn per question", () => {
		expect(items.map((i) => i.kind)).toEqual(["note", "turn", "turn"]);
	});

	test("the work runs to the last step; what follows is the answer", () => {
		const t = items[1] as Turn;
		expect(t.steps.map((s) => s.kind)).toEqual(["tools", "text", "thought", "tools"]);
		expect(t.steps[0]).toMatchObject({ kind: "tools", name: "read_screen", status: "done" });
		expect((t.steps[0] as { calls: Message[] }).calls).toHaveLength(2);
		expect(t.steps[2]).toMatchObject({ kind: "thought", ms: 3_000 });
		expect(t.answer.map((m) => m.text)).toEqual(["Two tasks are due.", "Anything else?"]);
		expect(workDuration(t.end! - t.start!)).toBe("1m 28s");
	});

	test("a turn without steps is just its answer", () => {
		const t = items[2] as Turn;
		expect(t.steps).toEqual([]);
		expect(t.answer).toHaveLength(1);
	});

	test("only the last turn is working", () => {
		const live = turnsOf([...messages, q("And next week?", 110_000), tool("read_screen", "running…")], true);
		expect(live.filter((i) => i.kind === "turn").map((t) => (t as Turn).working)).toEqual([false, false, true]);
	});

	test("a waiting call makes its run wait; a failed one shows", () => {
		const [t] = turnsOf([q("Done?", 1), tool("run_action", "x", "done"), tool("run_action", "y", "waiting")], true) as Turn[];
		expect(t.steps[0]).toMatchObject({ status: "waiting" });
		const [f] = turnsOf([q("Done?", 1), tool("run_action", "x", "failed"), say("It failed.", 5)], false) as Turn[];
		expect(f.steps[0]).toMatchObject({ status: "failed" });
	});
});

test("a call's status from the plugin, else from its summary (older plugins)", () => {
	expect(toolStatus(tool("read_screen", "x", "waiting"))).toBe("waiting");
	expect(toolStatus(tool("read_screen", "done"))).toBe("done");
	expect(toolStatus(tool("read_screen", "failed"))).toBe("failed");
	expect(toolStatus(tool("read_screen", "running…"))).toBe("running");
	expect(toolStatus(tool("run_action", "waiting for your approval…"))).toBe("waiting");
	expect(guessWorking([q("x", 1), tool("read_screen", "running…")])).toBe(true);
	expect(guessWorking([q("x", 1), tool("read_screen", "done"), say("Hi")])).toBe(false);
});

test("tool runs in plain words", () => {
	expect(toolLabel("read_screen", 1, "done")).toBe("Read a screen");
	expect(toolLabel("read_screen", 3, "done")).toBe("Read 3 screens");
	expect(toolLabel("read_screen", 1, "running")).toBe("Reading a screen…");
	expect(toolLabel("fetch", 2, "done")).toBe("Used fetch 2 times");
	expect(workDuration(400)).toBe("1s");
	expect(workDuration(60_000)).toBe("1m");
	expect(workDuration(3_720_000)).toBe("1h 2m");
});

test("thoughts, a tool's status and working pass validation (ui.conversation-steps); a made-up status doesn't", () => {
	const messages = [q("x", 1), { role: "thought", text: "Hmm", at: 2 }, tool("read_screen", "ontrack", "waiting", 3)];
	expect(() => validateTree({ type: "conversation", id: "chat", messages, working: true })).not.toThrow();
	expect(() => validateTree({ type: "conversation", id: "chat", messages: [tool("read_screen", "x", "pending" as never)] })).toThrow();
});

// ── the view ──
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

const html = (messages: Message[], working?: boolean) =>
	renderToStaticMarkup(
		<Tooltip.Provider>
			<FloatingSurface.Provider value={true}>
				<ConversationView node={{ type: "conversation", id: "chat", messages, ...(working !== undefined ? { working } : {}) }} />
			</FloatingSurface.Provider>
		</Tooltip.Provider>,
	);

test("a finished question's work is one folded line above the answer", () => {
	const out = html([q("What's due?", 1_000), tool("read_screen", "ontrack", "done", 2_000), say("Two tasks.", 13_000)]);
	expect(out).toContain("Worked for 12s");
	expect(out).toContain('aria-expanded="false"');
	expect(out).not.toContain("Read a screen"); // folded
	expect(out).toContain("Two tasks.");
	expect(out).not.toContain("tb-shimmer");
	// No rule after the line; the steps fold (animated) rather than vanish.
	expect(out).not.toContain("h-px");
	expect(out).toMatch(/<div inert="" class="grid transition-\[grid-template-rows,opacity\][^"]*grid-rows-\[0fr\]/);
	// The question's time, and the answer's above it.
	const times = [...out.matchAll(/<time dateTime="([^"]+)"/g)].map((m) => Date.parse(m[1]!));
	expect(times).toEqual([1_000, 13_000]);
	expect(out.indexOf('dateTime="1970-01-01T00:00:13.000Z"')).toBeLessThan(out.indexOf("Two tasks."));
});

test("while the agent works, its steps show and the line shimmers", () => {
	const out = html([q("What's due?", Date.now() - 5_000), tool("read_screen", "ontrack", "running")], true);
	expect(out).toMatch(/Working for \ds/);
	expect(out).toContain("tb-shimmer");
	expect(out).toContain("Reading a screen…");
	expect(out).toMatch(/grid-rows-\[1fr\]/);
});

test("waiting for approval is said in its own words, without the shimmer", () => {
	const out = html([q("Close it", Date.now() - 2_000), tool("run_action", "ontrack · complete", "waiting")], true);
	expect(out).toContain("Waiting for your approval in ToolBelt");
	expect(out).not.toContain("tb-shimmer");
});
