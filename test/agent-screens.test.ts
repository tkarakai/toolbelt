// A call that names a row and no screen, in a declared plugin whose rows are on two screens: the
// screen is the one that has the row, with the fields or the action the call is about.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createWorld, until, type World } from "./agent-scenarios/harness";

describe("a row named without its screen", () => {
	let world: World;
	beforeAll(async () => {
		world = await createWorld({ access: { shelves: "act" } }, { dirs: [join(import.meta.dir, "fixtures", "agents-screens")] });
	});
	afterAll(async () => {
		await world.stop();
	});
	const core = () => world.agents.core;
	const allowed = async (tool: string, params: Record<string, unknown>) => {
		const s = core().openSession(`screens-${Math.random()}`, "interactive");
		const pending = core().call(s, tool, { plugin: "shelves", ...params });
		const asked = until(() => core().state().approvals.find((a) => a.change), 4000, "the question").then((q) => void world.agents.handle({ operation: "answer", id: q.id, allow: true, scope: "once" }));
		const r = await Promise.race([pending, asked.then(() => pending)]);
		asked.catch(() => {});
		core().closeSession(s);
		return r;
	};

	test("a row's fields are set on the one other screen that has the row", async () => {
		const r = await allowed("fill_form", { row: "Dune", values: { Due: "Friday" } });
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain('Due [due] = "Friday"');
		expect(r.text).toContain("the row is on Shelves › Books: its fields were set there");
	}, 20_000);

	// A book's id is on the default screen too, as an item of a reader's list of books.
	test("an id that is something else on the default screen goes to the screen whose row has those fields", async () => {
		const r = await allowed("fill_form", { row: "8", values: { Due: "Monday" } });
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain('for "Emma" {id: 8} in Shelves › Books: Due [due] = "Monday"');
		// Fields no screen's row of that id has are refused as before.
		const none = await core().call(core().openSession("screens-none", "interactive"), "fill_form", { plugin: "shelves", row: "8", values: { Colour: "red" } });
		expect(none).toMatchObject({ isError: true });
		// A screen that is named is the one used.
		const named = await core().call(core().openSession("screens-named", "interactive"), "fill_form", { plugin: "shelves", screen: "readers", row: "8", values: { Due: "Sunday" } });
		expect(named).toMatchObject({ isError: true });
	}, 20_000);

	test("an action one other screen alone offers runs there", async () => {
		const r = await allowed("run_action", { action: "Tidy" });
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain("in Shelves › Books");
	}, 20_000);

	// "Delete" on an arrangement's id was refused on the things' screen, where the id is an item of a thing's list.
	test("a row action by an id that is only a drawer's list item on the default screen runs where the id is a row", async () => {
		const r = await allowed("run_action", { action: "Mark", row: "7" });
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain("{id: 7} in Shelves › Books");
		expect(r.text).toContain("the row is on Shelves › Books: it ran there");
		// A reader's own id stays the reader's.
		const reader = await allowed("run_action", { action: "Mark", row: "1" });
		expect(reader.text).toContain("in Shelves › Readers");
	}, 20_000);

	test("a row action offered on both screens runs where the row is", async () => {
		const r = await allowed("run_action", { action: "Mark", row: "Emma" });
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain("the row is on Shelves › Books: it ran there");
		const read = await core().call(core().openSession("screens-read", "interactive"), "read_screen", { plugin: "shelves", screen: "books" });
		expect(read.text).toContain("Emma ✓");
	}, 20_000);
});
