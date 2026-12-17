// A screen's own search for agents (docs/agent-interface.md, "Reading surfaces" and "Finding what
// the agent names"): search_screens lists the rows a screen's own search finds that its words don't,
// and a row named by words that fit no title is refused with the rows that search lists. The
// errands fixture's search finds errands "by meaning" (words their titles don't say) under a
// trailing "By meaning" section, and a search with "slowly" in it answers too late.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { PERSON } from "../src/shared/protocol";
import { createWorld, until, type World } from "./agent-scenarios/harness";

const WAIT = 1000;
let world: World;
beforeAll(async () => {
	world = await createWorld({ acting: true }, { ownSearchMs: WAIT });
});
afterAll(async () => {
	await world.stop();
});
const session = (name: string) => world.agents.core.openSession(name, "interactive");
const call = (s: ReturnType<typeof session>, tool: string, args: Record<string, unknown>) => world.agents.core.call(s, tool, args);
/** How a refusal offers the rows the screen's own search finds. */
const OWN = "The screen's own search finds, for those words (by meaning, or by words in a row's details): ";
const count = (text: string, part: string) => text.split(part).length - 1;
/** A search's text and its JSON data, from two calls at once. */
async function search(s: ReturnType<typeof session>, args: Record<string, unknown>) {
	const [text, json] = await Promise.all([call(s, "search_screens", args), call(s, "search_screens", { ...args, format: "json" })]);
	return { text: text.text, data: json.data };
}
/** The errands fixture's state, from its debug screen. */
async function errands(s: ReturnType<typeof session>) {
	const r = await call(s, "read_screen", { plugin: "errands", screen: "debug" });
	return JSON.parse(r.text.slice(r.text.indexOf("{"))) as { errands: { id: string; done: boolean; note: string; related?: { key: string; value?: string }[] }[]; counts: Record<string, number> };
}

describe("a row named by words that fit no title", () => {
	test("is refused with the rows the screen's own search finds, never picked and nothing asked", async () => {
		const s = session("meaning-agent");
		const r = await call(s, "change", { plugin: "errands", screen: "list", action: "Mark done", row: "the lamp thing" });
		expect(r).toMatchObject({ isError: true, kind: "refused" });
		expect(r.text).toBe(
			`Errands › Errands has no row "the lamp thing", by id or by title, even with its search and filters cleared. The screen's own search finds, for those words (by meaning, or by words in a row's details): "Buy light bulbs" {id: e1} (By meaning). If the person's words clearly mean one of them, pass its id; ask the person only if more than one could be meant. Nothing was done.`,
		);
		expect(world.agents.core.state().approvals).toEqual([]);
		expect((await errands(s)).errands.find((e) => e.id === "e1")!.done).toBe(false);
		world.agents.core.closeSession(s);
	});

	test("several of them, in the search's order; a row it lists isn't also listed as having some of the words", async () => {
		const s = session("merge-agent");
		const two = await call(s, "change", { plugin: "errands", screen: "list", row: "lamp or party", values: { Note: "x" } });
		expect(two.text).toContain(`${OWN}"Buy light bulbs" {id: e1} (By meaning), "Order birthday cake" {id: e4} (By meaning). If the person's words clearly mean one of them, pass its id; ask the person only if more than one could be meant.`);
		// "light" is in e1's title, and its search finds e1 by "lamp": offered once, as the search's.
		const once = await call(s, "change", { plugin: "errands", screen: "list", row: "light lamp", values: { Note: "x" } });
		expect(once.text).toContain(`${OWN}"Buy light bulbs" {id: e1} (By meaning).`);
		expect(once.text).not.toContain("Rows with some of those words");
		expect(count(once.text, "{id: e1}")).toBe(1);
		// The search finds nothing: the closest rows by words stay, and the result says no read of the search is needed.
		const none = await call(s, "change", { plugin: "errands", screen: "list", row: "light bulletin", values: { Note: "x" } });
		expect(none.text).toContain('Rows with some of those words: "Buy light bulbs" {id: e1}. If one of them is meant, pass its id');
		expect(none.text).toContain("The screen's own search finds no row for those words either.");
		expect(none.text).not.toContain("read_screen with view");
		world.agents.core.closeSession(s);
	});

	test("the same in a batch's step, a field change and a read of one row", async () => {
		const s = session("steps-agent");
		const batch = await call(s, "change", { plugin: "errands", steps: [{ screen: "list", action: "Mark done", row: "the laundry" }] });
		expect(batch).toMatchObject({ isError: true });
		expect(batch.text).toContain("Step 1 of 1 couldn't be prepared");
		expect(batch.text).toContain(`${OWN}"Pick up dry cleaning" {id: e2} (By meaning).`);
		const fill = await call(s, "change", { plugin: "errands", screen: "list", row: "suit", values: { Note: "x" } });
		expect(fill.text).toContain(`${OWN}"Pick up dry cleaning" {id: e2} (By meaning).`);
		const read = await call(s, "read_screen", { plugin: "errands", row: "celebration" });
		expect(read.text).toContain(`${OWN}"Order birthday cake" {id: e4} (By meaning).`);
		expect(read.text).toContain("Nothing was read.");
		expect(world.agents.core.state().approvals).toEqual([]);
		const state = await errands(s);
		expect(state.errands.filter((e) => e.done).map((e) => e.id)).toEqual(["e3"]);
		expect(state.errands.every((e) => !e.note)).toBe(true);
		world.agents.core.closeSession(s);
	});

	test("the search is read in an instance of its own: the person's view and the acting copy keep theirs", async () => {
		const s = session("private-agent");
		await call(s, "change", { plugin: "errands", screen: "list", row: "celebration", values: { Note: "x" } });
		expect(world.host.personView("errands", "screen:list")).toEqual({});
		expect(world.host.snapshot("errands", "screen:list", PERSON)?.tree ?? null).toBeNull();
		const acting = await call(s, "read_screen", { plugin: "errands", screen: "list", acting: true });
		expect(acting.text).toContain("Your acting copy (changes act here; the person's screens are separate): as the screen starts");
		world.agents.core.closeSession(s);
	});

	test("a search that doesn't answer in time is said, with how to read it", async () => {
		const s = session("slow-agent");
		const started = Date.now();
		const r = await call(s, "change", { plugin: "errands", screen: "list", action: "Mark done", row: "lamp slowly" });
		expect(Date.now() - started).toBeLessThan(WAIT + 1000);
		expect(r.text).toContain(`The screen's own search wasn't read (it didn't answer within ${WAIT / 1000} s); read_screen with view {"search": "…"} may find rows by other words. Nothing was done.`);
		expect(r.text).not.toContain(OWN);
		world.agents.core.closeSession(s);
	});

	test("a screen without a search: no search, and no read of one suggested", async () => {
		const s = session("plain-agent");
		const r = await call(s, "read_screen", { plugin: "kit", row: "zzz nothing" });
		expect(r.text).toBe('Kit › Updates has no row "zzz nothing", by id or by title, even with its search and filters cleared. Nothing was read.');
		world.agents.core.closeSession(s);
	});
});

describe("a relation's value named by words that fit no value", () => {
	/** How the refusal ends when it offers rows for one value, and for several. */
	const RULE = "If the person's words clearly mean one of them, pass that value as written; ask the person only if more than one could be meant. Nothing was done.";
	const RULES = "For each, if the person's words clearly mean one of the rows offered for it, pass that value as written; ask the person only if more than one could be meant. Nothing was done.";
	/** A change to the Order birthday cake errand's Related field (its After takes the other errands). */
	const related = (s: ReturnType<typeof session>, after: unknown, row = "e4") => call(s, "change", { plugin: "errands", screen: "list", row, values: { Related: { After: after } }, old_values: { After: null } });

	test("is refused with the rows the screen's own search finds that the key takes, never picked and nothing asked", async () => {
		const s = session("relation-agent");
		const r = await related(s, "the lamp thing");
		expect(r).toMatchObject({ isError: true, kind: "refused" });
		expect(r.text).toBe(`Tag After of Related has no value "the lamp thing" by its words. ${OWN}"Buy light bulbs" (By meaning). ${RULE}`);
		// The row being changed isn't a value its own key takes: found by the search ("party"), never offered.
		const self = await related(s, "lamp or party");
		expect(self.text).toBe(`Tag After of Related has no value "lamp or party" by its words. ${OWN}"Buy light bulbs" (By meaning). ${RULE}`);
		// Several, in the search's order.
		const two = await related(s, "lamp or party", "e2");
		expect(two.text).toContain(`${OWN}"Buy light bulbs" (By meaning), "Order birthday cake" (By meaning). ${RULE}`);
		expect(world.agents.core.state().approvals).toEqual([]);
		expect((await errands(s)).errands.every((e) => !("related" in e))).toBe(true);
		world.agents.core.closeSession(s);
	});

	test("several values: each looked for, at once; a value that fits by its words isn't", async () => {
		const s = session("relations-agent");
		const r = await related(s, ["the lamp thing", "Pick up dry cleaning", "my suit"]);
		expect(r.text).toBe(`Tag After of Related has no value "the lamp thing" by its words. ${OWN}"Buy light bulbs" (By meaning). Tag After of Related has no value "my suit" by its words. ${OWN}"Pick up dry cleaning" (By meaning). ${RULES}`);
		// One the search finds nothing for: said, with the key's values, beside one it finds.
		const mixed = await related(s, ["the lamp thing", "zebra crossing"]);
		expect(mixed.text).toBe(
			`Tag After of Related has no value "the lamp thing" by its words. ${OWN}"Buy light bulbs" (By meaning). Tag After of Related has no value "zebra crossing" by its words. The screen's own search finds no row it takes for those words either. Its values: Buy light bulbs, Pick up dry cleaning, Return library books. ${RULE}`,
		);
		world.agents.core.closeSession(s);
	});

	test("the same in a batch's step and in a dialog's values", async () => {
		const s = session("relation-steps-agent");
		const batch = await call(s, "change", { plugin: "errands", steps: [{ screen: "list", row: "e4", values: { Related: { After: "the laundry" } }, old_values: { After: null } }] });
		expect(batch).toMatchObject({ isError: true });
		expect(batch.text).toContain("Step 1 of 1 couldn't be prepared");
		expect(batch.text).toContain(`${OWN}"Pick up dry cleaning" (By meaning). ${RULE}`);
		const dialog = await call(s, "change", { plugin: "errands", screen: "list", action: "New errand", values: { Title: "Balloons", Related: { "Together with": "the celebration" } } });
		expect(dialog.text).toContain(`Tag Together with [with] of Related has no value "the celebration" by its words. ${OWN}"Order birthday cake" (By meaning). ${RULE}`);
		expect(world.agents.core.state().approvals).toEqual([]);
		world.agents.core.closeSession(s);
	});

	test("nothing found, a search that doesn't answer in time, and a tag that isn't a relation", async () => {
		const s = session("relation-edge-agent");
		const none = await related(s, "zebra crossing");
		expect(none.text).toBe('Tag After of Related has no value "zebra crossing" by its words. The screen\'s own search finds no row it takes for those words either. Its values: Buy light bulbs, Pick up dry cleaning, Return library books. Nothing was done.');
		const started = Date.now();
		const slow = await related(s, "lighting slowly");
		expect(Date.now() - started).toBeLessThan(WAIT + 1000);
		expect(slow.text).toBe(
			`Tag After of Related has no value "lighting slowly" by its words. The screen's own search wasn't read (it didn't answer within ${WAIT / 1000} s); read_screen with view {"search": "…"} may find rows by other words. Its values: Buy light bulbs, Pick up dry cleaning, Return library books. Nothing was done.`,
		);
		// A value the key can't take now is offered with why.
		const done = await call(s, "change", { plugin: "errands", screen: "list", row: "e4", values: { Related: { "Together with": "novels" } }, old_values: { "Together with": null } });
		expect(done.text).toBe(`Tag Together with [with] of Related has no value "novels" by its words. ${OWN}"Return library books" (By meaning; it can't be taken now: Done already). If the person's words clearly mean one of them, pass that value as written; ask the person only if more than one could be meant. Nothing was done.`);
		// Area's values aren't rows: refused as before, with no search.
		const area = await call(s, "change", { plugin: "errands", screen: "list", row: "e4", values: { Labels: { Area: "Moon" } }, old_values: { Area: null } });
		expect(area.text).toBe('Tag Area of Labels has no value "Moon". Its values: Home, Work. Nothing was done.');
		world.agents.core.closeSession(s);
	});

	test("the value offered, passed as written, is the change the person is asked about", async () => {
		const s = session("relation-pass-agent");
		const pending = related(s, "Return library books", "e2");
		const q = await until(() => world.agents.core.state().approvals.find((a) => a.change), 4000, "the question");
		world.agents.handle({ operation: "answer", id: q.id, allow: true });
		expect(await pending).not.toMatchObject({ isError: true });
		expect((await errands(s)).errands.find((e) => e.id === "e2")).toMatchObject({ related: [{ key: "after", value: "Return library books" }] });
		world.agents.core.closeSession(s);
	});
});

describe("search_screens with the screens' own searches", () => {
	test("adds the rows only a screen's own search finds, marked as found by it", async () => {
		const s = session("search-agent");
		const r = await search(s, { query: "lamp" });
		expect(r.text).toContain('Nothing on 8 screens mentions "lamp".\nFound by the screen\'s own search, not by these words (it may find rows by meaning, or by words the screen doesn\'t show; make sure a row is the one meant):\n- Errands › Errands › By meaning: Buy light bulbs · Hardware store  {id: e1}');
		expect(r.data).toMatchObject({
			matchCount: 0,
			screensSearched: 8,
			failed: [],
			// Two screens have a search (Desk › Tasks and Errands › Errands); the others aren't asked or counted.
			ownSearch: { matches: [{ plugin: "errands", screen: "list", id: "e1", section: "By meaning" }], matchCount: 1, screensSearched: 2, failed: [] },
		});
		world.agents.core.closeSession(s);
	});

	test("a row the words find isn't listed again; several rows ask which", async () => {
		const s = session("dedupe-agent");
		const words = await search(s, { query: "light", plugin: "errands" });
		expect(words.text).toContain("- Errands › Errands › Open: Buy light bulbs · Hardware store  {id: e1}");
		expect(words.data).toMatchObject({ ownSearch: { matches: [], screensSearched: 1 } });
		expect(words.text).not.toContain("own search");
		// Rows with every word are the ones that fit: rows only the search lists don't make it ask which.
		const one = await search(s, { query: "bulbs", plugin: "errands" });
		expect(one.text).toContain("- Errands › Errands › Open: Buy light bulbs · Hardware store  {id: e1}");
		expect(one.text).toContain("- Errands › Errands › By meaning: Order birthday cake · Bakery  {id: e4}");
		expect(one.text).not.toContain("ask which");
		// Two rows found by meaning alone: the person may mean either.
		const both = await call(s, "search_screens", { query: "lamp suit", plugin: "errands" });
		expect(both.text).toContain("- Errands › Errands › By meaning: Buy light bulbs · Hardware store  {id: e1}\n- Errands › Errands › By meaning: Pick up dry cleaning · Dry cleaners  {id: e2}");
		expect(both.text).toContain("(If the person means one of these 2 rows and their words fit more than one, ask which before changing anything.)");
		world.agents.core.closeSession(s);
	});

	test("a search that doesn't answer in time is reported, never counted as searched", async () => {
		const s = session("slow-search-agent");
		const started = Date.now();
		const r = await search(s, { query: "lamp slowly" });
		expect(Date.now() - started).toBeLessThan(WAIT + 1000);
		expect(r.text).toContain(`The own search of 1 screen couldn't be read, so rows only it would find are unknown:\n- Errands › Errands: it didn't answer within ${WAIT / 1000} s`);
		// Desk › Tasks' search answered; Errands' didn't.
		expect(r.data).toMatchObject({ screensSearched: 8, ownSearch: { matches: [], screensSearched: 1, failed: [{ plugin: "errands", screen: "list", reason: `it didn't answer within ${WAIT / 1000} s` }] } });
		world.agents.core.closeSession(s);
	});
});
