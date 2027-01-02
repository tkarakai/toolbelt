import { expect, test } from "bun:test";
import { createPageHistory, samePage, type Page } from "../src/ui/lib/page-history";

const any = () => true;
const none = () => undefined;

test("each new screen is a step; Back and Forward walk them like a browser", () => {
	const h = createPageHistory();
	h.arrive({ plugin: "ontrack", screen: "inbox" }, none);
	h.arrive({ plugin: "ontrack", screen: "today" }, none);
	h.arrive({ plugin: "world", screen: "things" }, none);
	expect(h.peek(1, any)).toBeUndefined();
	expect(h.go(-1, undefined, any)).toMatchObject({ plugin: "ontrack", screen: "today" });
	// Arriving at the page a move goes to adds no step.
	h.arrive({ plugin: "ontrack", screen: "today" }, none);
	expect(h.go(-1, undefined, any)).toMatchObject({ plugin: "ontrack", screen: "inbox" });
	h.arrive({ plugin: "ontrack", screen: "inbox" }, none);
	expect(h.peek(-1, any)).toBeUndefined();
	expect(h.go(-1, undefined, any)).toBeUndefined();
	expect(h.go(1, undefined, any)).toMatchObject({ screen: "today" });
	h.arrive({ plugin: "ontrack", screen: "today" }, none);
	expect(h.peek(1, any)).toMatchObject({ plugin: "world" });
});

test("arriving at the page already shown is no step, and a new step drops the forward ones", () => {
	const h = createPageHistory();
	h.arrive({ plugin: "a", screen: "1" }, none);
	h.arrive({ plugin: "a", screen: "1" }, none);
	h.arrive({ plugin: "a", screen: "2" }, none);
	h.go(-1, undefined, any);
	h.arrive({ plugin: "a", screen: "1" }, none);
	h.arrive({ plugin: "b" }, none);
	expect(h.peek(1, any)).toBeUndefined();
	expect(h.go(-1, undefined, any)).toMatchObject({ plugin: "a", screen: "1" });
	expect(h.peek(-1, any)).toBeUndefined();
});

test("a step remembers what was selected when it was left, and Back brings it back", () => {
	const h = createPageHistory();
	let selected: Record<string, { item: string } | null> = { world: { item: "7" } };
	const leaving = (p: Page) => selected[p.plugin] ?? null;
	h.arrive({ plugin: "world", screen: "things" }, leaving);
	h.arrive({ plugin: "ontrack", screen: "inbox" }, leaving);
	// World's selection moved on meanwhile (a jump inside World from the popover): the step keeps 7.
	selected = { world: { item: "9" }, ontrack: { item: "42" } };
	const back = h.go(-1, selected.ontrack, any);
	expect(back).toEqual({ plugin: "world", screen: "things", selection: { item: "7" } });
	h.arrive({ plugin: "world", screen: "things" }, leaving);
	// And Forward brings back what was selected on the page Back left.
	expect(h.go(1, { item: "7" }, any)).toEqual({ plugin: "ontrack", screen: "inbox", selection: { item: "42" } });
});

test("a jump to another item on the same screen is a step of its own", () => {
	const h = createPageHistory();
	h.arrive({ plugin: "world", screen: "arrangements" }, none);
	h.push({ plugin: "world", screen: "arrangements", selection: { item: "12" } }, { item: "3" });
	const back = h.go(-1, { item: "12" }, any);
	expect(back).toEqual({ plugin: "world", screen: "arrangements", selection: { item: "3" } });
	// The route doesn't change, so nothing arrives; the next real arrival is a step as usual.
	h.arrive({ plugin: "world", screen: "things" }, none);
	expect(h.go(-1, undefined, any)).toMatchObject({ screen: "arrangements", selection: { item: "3" } });
});

test("steps that can't be shown are skipped both ways, and the buttons say where they lead", () => {
	const h = createPageHistory();
	for (const plugin of ["a", "gone", "b"]) h.arrive({ plugin }, none);
	const usable = (p: Page) => p.plugin !== "gone";
	expect(h.peek(-1, usable)).toMatchObject({ plugin: "a" });
	expect(h.go(-1, undefined, usable)).toMatchObject({ plugin: "a" });
	h.arrive({ plugin: "a" }, none);
	expect(h.peek(1, usable)).toMatchObject({ plugin: "b" });
	expect(h.peek(-1, usable)).toBeUndefined();
	expect(h.go(1, undefined, () => false)).toBeUndefined();
	expect(h.current()).toMatchObject({ plugin: "a" });
});

test("the oldest steps go past the limit, and listeners hear every change", () => {
	const h = createPageHistory(3);
	let heard = 0;
	const stop = h.subscribe(() => heard++);
	for (const plugin of ["1", "2", "3", "4", "5"]) h.arrive({ plugin }, none);
	expect(heard).toBe(5);
	const before = h.version();
	expect(h.go(-1, undefined, any)?.plugin).toBe("4");
	expect(h.version()).toBe(before + 1);
	h.arrive({ plugin: "4" }, none);
	expect(h.go(-1, undefined, any)?.plugin).toBe("3");
	h.arrive({ plugin: "3" }, none);
	expect(h.go(-1, undefined, any)).toBeUndefined();
	stop();
	h.arrive({ plugin: "x" }, none);
	expect(heard).toBe(7);
});

test("samePage compares screens, not selections", () => {
	expect(samePage({ plugin: "a", screen: "s", selection: { item: "1" } }, { plugin: "a", screen: "s" })).toBe(true);
	expect(samePage({ plugin: "a" }, { plugin: "a", screen: "" })).toBe(true);
	expect(samePage({ plugin: "a", screen: "s" }, { plugin: "a", screen: "t" })).toBe(false);
});

test("replacing a step adds none: a page's list takes its place, and the steps around it stay", () => {
	const h = createPageHistory();
	h.replace({ plugin: "_history", screen: "changes" });
	expect(h.current()).toEqual({ plugin: "_history", screen: "changes" });
	h.replace({ plugin: "_history" });
	expect(h.current()).toEqual({ plugin: "_history" });
	expect(h.peek(-1, any)).toBeUndefined();
	h.arrive({ plugin: "a", screen: "1" }, none);
	h.go(-1, undefined, any);
	h.arrive({ plugin: "_history" }, none);
	h.replace({ plugin: "_history", screen: "changes" });
	expect(h.peek(1, any)).toMatchObject({ plugin: "a", screen: "1" });
});

test("a tab list's step shown wider, as one of its tabs, keeps the steps after it", () => {
	const h = createPageHistory();
	h.arrive({ plugin: "a" }, none);
	h.arrive({ plugin: "a", screen: "2" }, none);
	h.arrive({ plugin: "b" }, none);
	h.go(-1, undefined, any);
	h.arrive({ plugin: "a", screen: "2" }, none);
	h.go(-1, { item: "5" }, any);
	h.arrive({ plugin: "a", screen: "1" }, none);
	expect(h.current()).toEqual({ plugin: "a", screen: "1" });
	expect(h.peek(1, any)).toMatchObject({ plugin: "a", screen: "2", selection: { item: "5" } });
});
