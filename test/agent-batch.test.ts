// run_batch (docs/agent-interface.md, "Batches"): several changes in one plugin, one question for
// all of them, all or nothing before they run, in order after; dialogs in lanes of their own.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createWorld, until, type World } from "./agent-scenarios/harness";
import { editDistance } from "../src/bun/agent/act";
import { namesWhatEarlierStepsMake } from "../src/bun/agent/core";

type Errand = { id: string; title: string; done: boolean; note: string; priority: string; labels?: { key: string; value?: string }[] };
type State = { errands: Errand[]; removed: string[]; drafts: string[]; counts: Record<string, number> };

describe("run_batch", () => {
	let world: World;
	beforeAll(async () => {
		world = await createWorld({ acting: true });
	});
	afterAll(async () => {
		await world.stop();
	});
	const core = () => world.agents.core;
	const asked = () => until(() => core().state().approvals.find((a) => a.change), 4000, "the batch's question");
	/** The fixture's state once `ready` holds for it (the debug screen renders after each event). */
	const state = async (ready: (s: State) => boolean = () => true) => {
		const end = Date.now() + 4000;
		for (;;) {
			const s = (await world.state()) as State;
			if (ready(s) || Date.now() > end) return s;
			await Bun.sleep(20);
		}
	};
	/**
	 * A new second for the fixture's message budget (`LIMITS.messagesPerSecond`): these tests run
	 * within one, and every change renders each earlier session's acting copy, still held, again.
	 */
	const breathe = () => Bun.sleep(1050);
	const errand = (s: State, id: string) => s.errands.find((e) => e.id === id);

	test("refused before anything is asked: no steps, too many, a malformed step", async () => {
		const s = core().openSession("malformed-agent", "interactive");
		expect(await core().call(s, "run_batch", { plugin: "errands", steps: [] })).toMatchObject({ isError: true, kind: "refused" });
		const many = await core().call(s, "run_batch", { plugin: "errands", steps: Array.from({ length: 21 }, () => ({ action: "done", row: "e1" })) });
		expect(many.text).toContain("at most 20 steps");
		const mixed = await core().call(s, "run_batch", { plugin: "errands", steps: [{ action: "done", row: "e1", form: "details" }] });
		expect(mixed.text).toContain("Step 1 runs an action and can't take form");
		expect((await core().call(s, "run_batch", { plugin: "errands", steps: [{ row: "e1" }] })).text).toContain("Step 1 needs action");
		expect(core().state().approvals).toEqual([]);
		core().closeSession(s);
	});

	test("a step that can't be prepared asks nothing and runs nothing", async () => {
		const s = core().openSession("unprepared-agent", "interactive");
		const r = await core().call(s, "run_batch", { plugin: "errands", steps: [{ action: "done", row: "e1" }, { action: "done", row: "nope" }] });
		expect(r).toMatchObject({ isError: true });
		expect(r.text).toContain("Step 2 of 2 couldn't be prepared, so nothing was asked");
		expect(world.audit().find((a) => a.session === s.id && a.operation === "run_batch")).toMatchObject({ outcome: "error", detail: "a step couldn't be prepared" });
		await Bun.sleep(100);
		expect(errand(await state(), "e1")!.done).toBe(false);
		core().closeSession(s);
	});

	test("the person is asked once for every step; a no runs none of them", async () => {
		const s = core().openSession("denied-agent", "interactive");
		const pending = core().call(s, "run_batch", { plugin: "errands", steps: [{ action: "done", row: "e1" }, { action: "urgent", row: "e2" }] });
		const q = await asked();
		expect(q.change).toMatchObject({ plugin: "errands", effect: "write", grantable: true, steps: [{ kind: "run", label: "Mark done", targets: [{ id: "e1" }] }, { kind: "run", label: "Make urgent", targets: [{ id: "e2" }] }] });
		expect(core().state().approvals.filter((a) => a.change)).toHaveLength(1);
		world.agents.handle({ operation: "answer", id: q.id, allow: false });
		const r = await pending;
		expect(r).toMatchObject({ isError: true, kind: "refused" });
		expect(r.text).toContain("didn't allow these changes. Nothing was done.");
		const after = await state();
		expect(errand(after, "e1")!.done).toBe(false);
		expect(errand(after, "e2")!.priority).toBe("normal");
		expect(world.audit().filter((a) => a.session === s.id && a.operation === "change_approval")).toMatchObject([{ outcome: "denied", steps: 2, rows: 2, approval: "denied" }]);
		core().closeSession(s);
	});

	test("allowed: every step runs in order, two dialogs in lanes of their own, and the lanes close", async () => {
		const s = core().openSession("batch-agent", "interactive");
		const pending = core().call(s, "run_batch", {
			plugin: "errands",
			steps: [
				{ action: "done", row: "e1" },
				{ action: "new-errand", values: { title: "Buy milk" } },
				{ action: "new-errand", values: { title: "Buy eggs" } },
				{ form: "details", row: "e4", values: { note: "Chocolate" } },
			],
		});
		const q = await asked();
		expect(q.change!.steps.map((x) => [x.kind, x.label])).toEqual([["run", "Mark done"], ["run", "Add errand"], ["run", "Add errand"], ["fill", "details"]]);
		// Nothing that changes data ran before the answer; both drafts are open, apart.
		const before = await state((x) => x.drafts.join() === "Buy eggs,Buy milk");
		expect([...(core() as unknown as { holds: Map<string, unknown> }).holds.keys()].filter((k) => k.includes("~"))).toHaveLength(2);
		expect(before.drafts).toEqual(["Buy eggs", "Buy milk"]);
		expect(errand(before, "e1")!.done).toBe(false);
		world.agents.handle({ operation: "answer", id: q.id, allow: true, scope: "grant", duration: "session" });
		const r = await pending;
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain("Done: all 4 steps ran in Errands. The person allowed all 4 changes in ToolBelt, at once.");
		expect(r.text).toContain("Step 2: ");
		const after = await state((x) => x.errands.some((e) => e.title === "Buy eggs") && errand(x, "e4")!.note === "Chocolate");
		expect(errand(after, "e1")!.done).toBe(true);
		expect(errand(after, "e4")!.note).toBe("Chocolate");
		expect(after.errands.map((e) => e.title).filter((t) => t.startsWith("Buy "))).toEqual(["Buy light bulbs", "Buy milk", "Buy eggs"]);
		expect(after.drafts).toEqual([]);
		// The lanes were released with the batch.
		const holds = (core() as unknown as { holds: Map<string, unknown> }).holds;
		expect([...holds.keys()].filter((k) => k.includes("~"))).toEqual([]);
		const audit = world.audit().filter((a) => a.session === s.id);
		expect(audit.filter((a) => a.operation === "change_approval")).toMatchObject([{ outcome: "ok", steps: 4, effect: "write", approval: "once" }]);
		expect(audit.filter((a) => a.step).map((a) => [a.operation, a.step, a.steps, a.outcome])).toEqual([["run_action", 1, 4, "ok"], ["run_action", 2, 4, "ok"], ["run_action", 3, 4, "ok"], ["fill_form", 4, 4, "ok"]]);
		expect(audit.find((a) => a.operation === "run_batch")).toMatchObject({ outcome: "ok", steps: 4, approval: "once" });

		// The grant the person chose covers the next batch: nothing is asked.
		const granted = await core().call(s, "run_batch", { plugin: "errands", steps: [{ action: "urgent", row: "e2" }, { action: "urgent", row: "e4" }] });
		expect(granted.text).toContain("Done: all 2 steps ran in Errands. Allowed by the person's grant for changes in Errands (this session)");
		const json = await core().call(s, "run_batch", { plugin: "errands", steps: [{ action: "urgent", row: "e5" }], format: "json" });
		expect(json.data).toMatchObject({ outcome: "done", steps: [{ step: 1 }] });
		expect(world.audit().filter((a) => a.session === s.id && a.operation === "change_approval")).toHaveLength(1);
		core().closeSession(s);
	});

	test("two steps on the same row: the second runs on the row as the first left it", async () => {
		const s = core().openSession("same-row-agent", "interactive");
		const pending = core().call(s, "run_batch", { plugin: "errands", steps: [{ form: "details", row: "e5", values: { note: "Paid" } }, { action: "urgent", row: "e5" }] });
		const q = await asked();
		world.agents.handle({ operation: "answer", id: q.id, allow: true, scope: "once" });
		const r = await pending;
		expect(r.text).toContain("Done: all 2 steps ran in Errands.");
		const after = await state((x) => errand(x, "e5")?.note === "Paid (urgent)");
		expect(errand(after, "e5")).toMatchObject({ note: "Paid (urgent)", priority: "high" });
		core().closeSession(s);
	});

	test("two tags of one field set by steps an action separates: each step sets its own tag", async () => {
		await breathe();
		const s = core().openSession("tags-agent", "interactive");
		const pending = core().call(s, "run_batch", {
			plugin: "errands",
			steps: [
				{ form: "details", row: "e4", values: { Assignee: "Ann" }, old_values: { Assignee: null } },
				{ action: "urgent", row: "e4" },
				{ form: "details", row: "e4", values: { Area: "Home" }, old_values: { Area: null } },
			],
		});
		const q = await asked();
		world.agents.handle({ operation: "answer", id: q.id, allow: true, scope: "once" });
		const r = await pending;
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain("Done: all 3 steps ran in Errands.");
		const after = await state((x) => (errand(x, "e4")?.labels ?? []).length === 2);
		expect(errand(after, "e4")).toMatchObject({ priority: "high", labels: [{ key: "assignee", value: "Ann" }, { key: "area", value: "Home" }] });
		core().closeSession(s);
	});

	test("steps sure to stop each other are refused before the person is asked", async () => {
		const s = core().openSession("clashing-agent", "interactive");
		const before = await state();
		const batch = (steps: unknown[]) => core().call(s, "run_batch", { plugin: "errands", steps });
		// A step on a row an earlier step deletes.
		const gone = await batch([{ action: "remove", row: "e2" }, { action: "done", row: "e2" }, { action: "done", row: "e4" }]);
		expect(gone.isError).toBe(true);
		expect(gone.text).toContain("Steps 1 and 2 get in each other's way: step 1 (\"Remove\") deletes \"Pick up dry cleaning\" {id: e2} or changes it for good");
		expect(gone.text).toContain("Nothing was asked and nothing ran.");
		// A delete of a row an earlier step changes.
		const stale = await batch([{ form: "details", row: "e2", values: { note: "Ticket 14" } }, { action: "done", row: "e4" }, { action: "remove", row: "e2" }]);
		expect(stale.text).toContain("Steps 1 and 3 get in each other's way: step 3 (\"Remove\") deletes \"Pick up dry cleaning\" {id: e2} or changes it for good, and that runs only on a row exactly as the person looked at it");
		// One field set twice, the second from an old value the first replaces.
		const twice = await batch([{ form: "details", row: "e2", values: { note: "One" } }, { form: "details", row: "e2", values: { note: "Two" }, old_values: { note: errand(before, "e2")!.note } }]);
		expect(twice.text).toContain("Steps 1 and 2 get in each other's way: both set Note on \"Pick up dry cleaning\" {id: e2}, and step 2's old_values for it can't hold once step 1 ran.");
		expect(core().state().approvals.filter((x) => x.change)).toHaveLength(0);
		expect(await state()).toEqual(before);
		expect(world.audit().filter((x) => x.session === s.id && x.operation === "run_batch").map((x) => x.detail)).toEqual(["steps collide", "steps collide", "steps collide"]);
		core().closeSession(s);
	});

	test("a step whose row an earlier step moved out of the view still runs, and says so", async () => {
		await breathe();
		const s = core().openSession("following-agent", "interactive");
		const pending = core().call(s, "run_batch", { plugin: "errands", steps: [{ action: "done", row: "e2" }, { form: "details", row: "e2", values: { note: "Late" } }] });
		const q = await asked();
		world.agents.handle({ operation: "answer", id: q.id, allow: true, scope: "once" });
		const r = await pending;
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain("Done: all 2 steps ran in Errands.");
		expect(r.text).toContain('Step 1 of this batch ("Mark done") moved row "e2" out of your acting copy\'s view; this step ran on it all the same, and your acting copy now shows every row.');
		const after = await state((x) => errand(x, "e2")?.note === "Late");
		expect(errand(after, "e2")).toMatchObject({ done: true, note: "Late" });
		core().closeSession(s);
	});

	test("a step that fails after the answer stops the rest and names the earlier step; what ran stays done", async () => {
		await breathe();
		const s = core().openSession("failing-agent", "interactive");
		const before = await state();
		const pending = core().call(s, "run_batch", { plugin: "errands", steps: [{ form: "details", row: "e4", values: { priority: "high" } }, { form: "details", row: "e4", values: { note: "Candles" }, old_values: { note: errand(before, "e4")!.note } }, { form: "details", row: "e1", values: { note: "Never" } }] });
		const q = await asked();
		// The note changes while the person decides: the second step's old value no longer holds.
		await world.person({ event: { screen: "errands/list", name: "field", payload: { form: "details", field: "note", value: "Chocolate", rowId: "e4" } } });
		world.agents.handle({ operation: "answer", id: q.id, allow: true, scope: "once" });
		const r = await pending;
		expect(r.isError).toBe(true);
		expect(r.text).toContain("Step 2 of 3 didn't go through, so the batch stopped there (1 step done before it stay done");
		expect(r.text).toContain("Step 1 of this batch (a field change) changed this row first");
		expect(world.audit().find((a) => a.session === s.id && a.operation === "run_batch")).toMatchObject({ outcome: "error", detail: "a step didn't go through" });
		core().closeSession(s);
	});

	test("an autonomous session can't be asked; each step counts toward the minute's limit", async () => {
		const auto = core().openSession("auto-agent", "autonomous");
		const r = await core().call(auto, "run_batch", { plugin: "errands", steps: [{ action: "done", row: "e4" }, { action: "urgent", row: "e4" }] });
		expect(r).toMatchObject({ isError: true, kind: "refused" });
		expect(r.text).toContain("These 2 changes need the person's approval, and an autonomous session can't ask for it.");
		core().closeSession(auto);
		const s = core().openSession("limited-agent", "interactive");
		// Calls refused at once (too many rows) don't count, as run_action's don't.
		const rows = Array.from({ length: 201 }, (_, i) => `r${i}`);
		for (let i = 0; i < 15; i++) await core().call(s, "run_action", { plugin: "errands", action: "done-all", rows });
		for (let i = 0; i < 3; i++) expect((await core().call(s, "run_batch", { plugin: "errands", steps: Array.from({ length: 16 }, () => ({ action: "copy-list" })) })).isError).toBeUndefined();
		const over = await core().call(s, "run_batch", { plugin: "errands", steps: Array.from({ length: 16 }, () => ({ action: "copy-list" })) });
		expect(over).toMatchObject({ isError: true, kind: "refused" });
		expect(over.text).toContain("48 changes in the last minute, and this batch has 16");
		expect((await core().call(s, "run_batch", { plugin: "errands", steps: [{ action: "copy-list" }] })).text).toContain("No approval needed");
		core().closeSession(s);
	}, 30_000);
});

// A step whose row offers its action only once an earlier step has changed that row (a declared
// plugin's rule on the row's facts): planned from the declaration, asked with the rest, resolved in
// its turn (docs/agent-interface.md, "Batches").
describe("run_batch: a step after an earlier step's move on the same row", () => {
	let world: World;
	beforeAll(async () => {
		world = await createWorld({ declared: true });
		world.host.open("chores", "screen:list", "test:chores", { filters: { status: [] } });
	});
	afterAll(async () => {
		await world.stop();
	});
	const core = () => world.agents.core;
	const asked = () => until(() => core().state().approvals.find((a) => a.change), 4000, "the batch's question");
	/** Each chore's state, from an instance of the test's own that shows every chore. */
	const states = () => {
		const tree = world.host.snapshot("chores", "screen:list", "test:chores")?.tree as { children: { rows: { id: string; facts: { state: string } }[] }[] } | undefined;
		return Object.fromEntries((tree?.children[0]?.rows ?? []).map((r) => [r.id, r.facts.state]));
	};
	const settled = async (want: Record<string, string>) => {
		await until(() => Object.entries(want).every(([id, s]) => states()[id] === s) || null, 4000, `chores ${JSON.stringify(want)}`).catch(() => null);
		return states();
	};
	const batch = (s: ReturnType<ReturnType<typeof core>["openSession"]>, steps: unknown[]) => core().call(s, "run_batch", { plugin: "chores", steps });
	const allow = async () => {
		const q = await asked();
		world.agents.handle({ operation: "answer", id: q.id, allow: true, scope: "once" });
		return q;
	};

	test("Reopen, then Start on a done chore: one question, the second step marked as after the first, both run", async () => {
		const s = core().openSession("reopen-start-agent", "interactive");
		await settled({ c3: "done" });
		const pending = batch(s, [{ action: "Reopen", row: "c3" }, { action: "Start", row: "c3" }]);
		const q = await allow();
		expect(q.change!.steps).toMatchObject([{ kind: "run", label: "Reopen", targets: [{ id: "c3" }] }, { kind: "run", label: "Start", effect: "write", targets: [{ id: "c3" }], rowCount: 1, after: 1 }]);
		expect(q.change!.steps[0]!.after).toBeUndefined();
		expect(q.change!.grantable).toBe(true);
		const r = await pending;
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain("Done: all 2 steps ran in Chores. The person allowed both changes in ToolBelt, at once.");
		expect((await settled({ c3: "doing" })).c3).toBe("doing");
		expect(world.audit().filter((a) => a.session === s.id && a.step).map((a) => [a.action, a.outcome])).toEqual([["reopen", "ok"], ["start", "ok"]]);
		core().closeSession(s);
	});

	test("Finish, then Reopen on an open chore, and a step already offered (Start, then Finish): each runs", async () => {
		const s = core().openSession("finish-reopen-agent", "interactive");
		await settled({ c1: "open" });
		const pending = batch(s, [{ action: "finish", row: "Mop the kitchen floor" }, { action: "reopen", row: "c1" }]);
		const q = await allow();
		expect(q.change!.steps.map((x) => [x.label, x.after])).toEqual([["Finish", undefined], ["Reopen", 1]]);
		const r = await pending;
		expect(r.isError).toBeUndefined();
		// Finish moved the chore out of the acting copy's open-only view: Reopen followed it.
		expect(r.text).toContain("Done: all 2 steps ran in Chores.");
		expect((await settled({ c1: "open" })).c1).toBe("open");
		await Bun.sleep(1050);
		// Start then Finish: Finish is offered on an open chore already, so nothing is planned for later.
		const both = batch(s, [{ action: "start", row: "c1" }, { action: "finish", row: "c1" }]);
		const q2 = await allow();
		expect(q2.change!.steps.map((x) => [x.label, x.after])).toEqual([["Start", undefined], ["Finish", undefined]]);
		expect((await both).text).toContain("Done: all 2 steps ran in Chores.");
		expect((await settled({ c1: "done" })).c1).toBe("done");
		core().closeSession(s);
	});

	test("a step no earlier step leads to is still refused before asking, and nothing runs", async () => {
		await Bun.sleep(1050);
		const s = core().openSession("cant-follow-agent", "interactive");
		const before = await settled({ c2: "doing", c4: "open" });
		// Reopen on c4 (open): no earlier step changes c4.
		const other = await batch(s, [{ action: "finish", row: "c2" }, { action: "reopen", row: "c4" }]);
		expect(other).toMatchObject({ isError: true, kind: "refused" });
		expect(other.text).toContain("Step 2 of 2 couldn't be prepared, so nothing was asked and no step that changes your data ran: \"reopen\" isn't offered for row \"c4\". Reopen is for rows where state is \"done\"; this row has state: \"open\".");
		// An action the row's table doesn't have at all, after a step on the same row.
		const unknown = await batch(s, [{ action: "finish", row: "c2" }, { action: "Fly away", row: "c2" }]);
		expect(unknown).toMatchObject({ isError: true });
		expect(unknown.text).toContain("Step 2 of 2 couldn't be prepared");
		// One the person couldn't be told about now: it opens a dialog (Retire…), or asks its own question (Remove).
		const dialog = await batch(s, [{ action: "finish", row: "c4" }, { action: "Retire…", row: "c4", values: { notes: "keep" } }]);
		expect(dialog.text).toContain("Step 2 of 2 couldn't be prepared");
		expect(core().state().approvals.filter((a) => a.change)).toHaveLength(0);
		await Bun.sleep(100);
		expect(states()).toEqual(before);
		core().closeSession(s);
	});

	test("a planned step its row still doesn't offer in its turn stops the batch there; what ran stays done", async () => {
		await Bun.sleep(1050);
		const s = core().openSession("still-not-agent", "interactive");
		await settled({ c2: "doing", c4: "open" });
		// Skip this time is for chores that repeat: c2 doesn't, so after Finish it still isn't offered.
		const failing = batch(s, [{ action: "Finish", row: "c2" }, { action: "Skip this time", row: "c2" }, { action: "Finish", row: "c4" }]);
		const q = await allow();
		expect(q.change!.steps.map((x) => [x.label, x.after])).toEqual([["Finish", undefined], ["Skip this time", 1], ["Finish", undefined]]);
		const f = await failing;
		expect(f).toMatchObject({ isError: true });
		expect(f.text).toContain("Step 2 of 3 didn't go through, so the batch stopped there (1 step done before it stay done");
		expect(f.text).toContain('Skip this time [skip] waited for step 1 of this batch ("Finish") to change row "c2", and it still isn\'t offered there. Skip this time [skip] is for rows where ');
		expect(f.text).toContain('this row has state: "done", recurring: false. This step wasn\'t done; the steps before it stay done.');
		expect(f.text).toContain("Step 3: not done: Not run: step 2 of 3 didn't go through.");
		expect(await settled({ c2: "done" })).toMatchObject({ c2: "done", c4: "open" });
		expect(world.audit().filter((a) => a.session === s.id && a.step).map((a) => [a.action, a.outcome, a.detail])).toEqual([
			["finish", "ok", undefined],
			["skip", "denied", "not offered after an earlier step"],
			["finish", "denied", "not run: an earlier step failed"],
		]);
		expect(world.audit().find((a) => a.session === s.id && a.operation === "run_batch")).toMatchObject({ outcome: "error", detail: "a step didn't go through" });
		core().closeSession(s);
	});

	test("two rows, each with a step after an earlier one: every step names its own earlier step", async () => {
		await Bun.sleep(1050);
		const s = core().openSession("two-rows-agent", "interactive");
		await settled({ c1: "done", c3: "doing", c4: "open" });
		const pending = batch(s, [{ action: "Reopen", row: "c1" }, { action: "Finish", row: "c4" }, { action: "Finish", row: "c3" }, { action: "Start", row: "c1" }, { action: "Reopen", row: "c4" }]);
		const q = await allow();
		// Start on c1 waits for step 1, Reopen on c4 for step 2.
		expect(q.change!.steps.map((x) => [x.label, x.targets[0]!.id, x.after])).toEqual([["Reopen", "c1", undefined], ["Finish", "c4", undefined], ["Finish", "c3", undefined], ["Start", "c1", 1], ["Reopen", "c4", 2]]);
		const r = await pending;
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain("Done: all 5 steps ran in Chores.");
		expect(await settled({ c1: "doing", c3: "done", c4: "open" })).toMatchObject({ c1: "doing", c3: "done", c4: "open" });
		core().closeSession(s);
	});
});

// A model writes "add it, then do this to it" as one call. A later step that names what an earlier
// one makes can't be prepared before that one ran: the batch runs in parts (docs/agent-interface.md,
// "Batches"). A name no earlier step passes is simply wrong, and nothing runs.
describe("run_batch: a step that names what an earlier step makes", () => {
	let world: World;
	beforeAll(async () => {
		world = await createWorld({ declared: true });
		world.host.open("chores", "screen:list", "test:chores", { filters: { status: [] } });
	});
	afterAll(async () => {
		await world.stop();
	});
	const core = () => world.agents.core;
	const names = () => {
		const tree = world.host.snapshot("chores", "screen:list", "test:chores")?.tree as { children: { rows: { id: string; cells: Record<string, unknown>; facts: { state: string } }[] }[] } | undefined;
		return (tree?.children[0]?.rows ?? []).map((r) => `${JSON.stringify(r.cells)} ${r.facts.state}`).join("\n");
	};
	/** Allows the next question that isn't one of `seen`. */
	const allowNext = async (seen: Set<string>) => {
		const q = await until(() => core().state().approvals.find((a) => a.change && !seen.has(a.id)), 4000, "the next part's question");
		seen.add(q.id);
		world.agents.handle({ operation: "answer", id: q.id, allow: true, scope: "once" });
		return q;
	};

	test("the steps before it run first, then the rest finds what they made: each part is asked for", async () => {
		const s = core().openSession("staged-agent", "interactive");
		const pending = core().call(s, "run_batch", { plugin: "chores", steps: [{ action: "New chore", values: { Name: "Sweep the porch" } }, { action: "Start", row: "Sweep the porch" }] });
		const seen = new Set<string>();
		expect((await allowNext(seen)).change!.steps).toHaveLength(1);
		expect((await allowNext(seen)).change!.steps).toMatchObject([{ label: "Start" }]);
		const r = await pending;
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain("Done: all 2 steps ran in Chores, the later ones once those they build on were made.");
		expect(r.text).toContain("Step 2: Done:");
		await until(() => /Sweep the porch.* doing/.test(names()) || null, 4000, "the new chore, started");
		core().closeSession(s);
	}, 20_000);

	// A model adds a policy and, in the same request, a term on "Northgate Insurance insures Gray
	// Subaru Outback": the title it expects, in words it passed, that the row doesn't go by.
	test("a later step that names the new row by other words the step passed finds the row that step added", async () => {
		await Bun.sleep(1050);
		const s = core().openSession("titled-agent", "interactive");
		const pending = core().call(s, "run_batch", { plugin: "chores", steps: [{ action: "New chore", values: { Name: "Scrub the gutters", Room: "Yard" } }, { action: "Start", row: "Yard gutters scrub" }] });
		const seen = new Set<string>();
		expect((await allowNext(seen)).change!.steps).toHaveLength(1);
		expect((await allowNext(seen)).change!.steps).toMatchObject([{ label: "Start" }]);
		const r = await pending;
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain("Done: all 2 steps ran in Chores");
		expect(r.text).toMatch(/Names read as: row "Yard gutters scrub" is the row step 1 added, \{id: c\d+\}\./);
		await until(() => /Scrub the gutters.* doing/.test(names()) || null, 4000, "the new chore, started");
		core().closeSession(s);
	}, 20_000);

	test("a row no earlier step passes is refused whole, with what to send next", async () => {
		const s = core().openSession("unstaged-agent", "interactive");
		const r = await core().call(s, "run_batch", { plugin: "chores", steps: [{ action: "New chore", values: { Name: "Dust the shelves" } }, { action: "Start", row: "Polish the moon" }] });
		expect(r).toMatchObject({ isError: true });
		expect(r.text).toContain("Step 2 of 2 couldn't be prepared, so nothing was asked and no step that changes your data ran:");
		expect(r.text).toContain("Send all 2 steps again, with step 2 corrected as its message says.");
		expect(names()).not.toContain("Dust the shelves");
		core().closeSession(s);
	});

	test("a later part that fails says which steps ran and aren't to be sent again", async () => {
		const s = core().openSession("half-staged-agent", "interactive");
		// "Wash the windows" is made by step 1; step 2 names it and an action it doesn't offer.
		const pending = core().call(s, "run_batch", { plugin: "chores", steps: [{ action: "New chore", values: { Name: "Wash the windows" } }, { action: "Reopen", row: "Wash the windows" }] });
		const seen = new Set<string>();
		await allowNext(seen);
		const r = await pending;
		expect(r).toMatchObject({ isError: true });
		expect(r.text).toContain("Step 1 ran and stays done (the person can revert it in ToolBelt's History): don't send it again, only step 2, corrected.");
		expect(names()).toContain("Wash the windows");
		core().closeSession(s);
	}, 20_000);

	test("what counts as naming what an earlier step makes", () => {
		const earlier = [{ action: "New", values: { Name: "Summit Bank", Kind: "Organization" } }];
		expect(namesWhatEarlierStepsMake('World › Arrangements has no row "Summit Bank", by id or by title.', earlier)).toBe(true);
		expect(namesWhatEarlierStepsMake('Issuer [role1] has no tag "summit bank". Its tags: Me.', earlier)).toBe(true);
		expect(namesWhatEarlierStepsMake('"Summit Bank" fits no item of Terms on row "x".', earlier)).toBe(true);
		// A name they don't pass, a refusal about something else, and no earlier values.
		expect(namesWhatEarlierStepsMake('World › Arrangements has no row "Harbor Mutual", by id or by title.', earlier)).toBe(false);
		expect(namesWhatEarlierStepsMake('Limit [creditLimit] is required and empty, so "Save" wasn\'t pressed.', earlier)).toBe(false);
		expect(namesWhatEarlierStepsMake('World › Arrangements has no row "Summit Bank".', [{ action: "Start", row: "c1" }])).toBe(false);
		// The title the plugin will give what a step makes: its words as passed, one in another form.
		const policy = [{ action: "New arrangement", values: { Kind: "Insurance", role1: "Northgate Insurance", role2: "Gray Subaru Outback", role3: "Me" } }];
		expect(namesWhatEarlierStepsMake('World › Arrangements has no row "Northgate Insurance insures Gray Subaru Outback", by id or by title.', policy)).toBe(true);
		expect(namesWhatEarlierStepsMake('World › Arrangements has no row "Northgate Insurance covers Gray Subaru Outback", by id or by title.', policy)).toBe(false);
	});
});

// A small model writes a field's name a letter off and repeats it when refused, and gives a
// dialog's values in any order (docs/agent-interface.md, "Finding what the agent names").
describe("a dialog's values, as a model writes them", () => {
	let world: World;
	beforeAll(async () => {
		world = await createWorld({ declared: true });
		world.host.open("chores", "screen:list", "test:chores", { filters: { status: [] } });
	});
	afterAll(async () => {
		await world.stop();
	});
	const core = () => world.agents.core;
	const allow = async () => {
		const q = await until(() => core().state().approvals.find((a) => a.change), 4000, "the question");
		world.agents.handle({ operation: "answer", id: q.id, allow: true, scope: "once" });
	};

	test("a field that shows only once another is set can be given before it; a name a letter off is read as the field it is closest to", async () => {
		const s = core().openSession("order-agent", "interactive");
		const pending = core().call(s, "run_action", { plugin: "chores", action: "New chore", values: { Every: "Week", Repeatts: true, Name: "Water the ferns" } });
		const r = await Promise.race([pending, allow().then(() => pending)]);

		expect(r.isError).toBeUndefined();
		expect(r.text).toContain('Repeats [repeats] = "on"');
		expect(r.text).toContain('Every [every] = "Week"');
		core().closeSession(s);
	}, 20_000);

	// The same model wrote "Rene" for Renews, eighteen times running.
	test("a field's name cut short is read as the one field that starts with it", async () => {
		await Bun.sleep(1050);
		const s = core().openSession("short-agent", "interactive");
		const pending = core().call(s, "run_action", { plugin: "chores", action: "New chore", values: { Repe: true, Every: "Week", Name: "Water the cacti" } });
		const r = await Promise.race([pending, allow().then(() => pending)]);
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain('Repeats [repeats] = "on"');
		// Too short to mean one field, or the start of none: refused as before.
		const none = await core().call(s, "run_action", { plugin: "chores", action: "New chore", values: { Rep: true, Name: "Water the moss" } });
		expect(none).toMatchObject({ isError: true });
		core().closeSession(s);
	}, 20_000);

	// A model named what it was about to make as the action's row: {"action": "New", "row": "Summit Bank", "values": {"Name": "Summit Bank"}}.
	test("an action that makes a row, given that row's name as row, runs without it; another missing row is still refused", async () => {
		const s = core().openSession("made-agent", "interactive");
		const pending = core().call(s, "run_action", { plugin: "chores", action: "New chore", row: "Beat the carpets", values: { Name: "Beat the carpets" } });
		const r = await Promise.race([pending, allow().then(() => pending)]);
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain('"New chore" makes "Beat the carpets" and takes no row: row was left out');

		const other = await core().call(s, "run_action", { plugin: "chores", action: "New chore", row: "Polish the moon", values: { Name: "Shake the mats" } });
		expect(other).toMatchObject({ isError: true });
		expect(other.text).toContain('has no row "Polish the moon"');
		core().closeSession(s);
	}, 20_000);

	/** Runs a change and answers its question. */
	const run = async (s: ReturnType<ReturnType<typeof core>["openSession"]>, args: Record<string, unknown>) => {
		await Bun.sleep(1050);
		const pending = core().call(s, "run_action", { plugin: "chores", ...args });
		return Promise.race([pending, allow().then(() => pending)]);
	};
	/** The chores the person's list shows, by name. */
	const names = () => ((world.host.snapshot("chores", "screen:list", "test:chores")?.tree as { children: { rows?: { cells: Record<string, unknown> }[] }[] } | undefined)?.children.flatMap((c) => c.rows ?? []) ?? []).map((r) => JSON.stringify(r.cells));
	const listed = (name: string) => names().some((n) => n.includes(name));
	/** A done chore of that name, with no notes: its Retire dialog asks nothing. */
	const done = async (s: ReturnType<ReturnType<typeof core>["openSession"]>, name: string) => {
		expect((await run(s, { action: "New chore", values: { Name: name } })).isError).toBeUndefined();
		expect((await run(s, { action: "Finish", row: name })).isError).toBeUndefined();
	};

	// A local model asked to delete a task with nothing under it: {"action": "Delete", "values": {"subtasks": "keep"}},
	// then {"confirm": true}, {"ok": true}… against a dialog that asks nothing; it never sent {}.
	test("a dialog that asks nothing is pressed by values that only say go ahead, or name what it asks in another case", async () => {
		const s = core().openSession("press-agent", "interactive");
		await done(s, "Empty the bins");
		await done(s, "Sweep the stairs");
		// Anything else is still refused: it isn't a field, and it doesn't say "press".
		const other = await core().call(s, "run_action", { plugin: "chores", action: "Retire…", row: "Empty the bins", values: { Name: "Something" } });
		expect(other).toMatchObject({ isError: true });
		expect(other.text).toContain("asks nothing now");
		expect(listed("Empty the bins")).toBe(true);

		// It has no notes, so its Retire dialog doesn't ask what happens to them.
		const r = await run(s, { action: "Retire…", row: "Empty the bins", values: { notes: "keep" } });
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain('Done: "Retire…" filled and ran "Retire"');
		expect(r.text).toContain('Values read as: "notes" isn\'t asked now (it shows only when');
		await until(() => !listed("Empty the bins") || null, 4000, "the bins chore retired");

		const y = await run(s, { action: "Retire…", row: "Sweep the stairs", values: { confirm: true } });
		expect(y.isError).toBeUndefined();
		expect(y.text).toContain('Values read as: "confirm" isn\'t a field (the dialog asks nothing): its button was pressed.');
		await until(() => !listed("Sweep the stairs") || null, 4000, "the stairs chore retired");
		core().closeSession(s);
	}, 40_000);

	// The same model, after "Dialog actions: Delete task": {"action": "Delete task", "row": "30"}.
	// (Here the button goes by its id: its label, Retire, reads as the row's own Retire….)
	test("the open dialog's button, sent as the action with the row it was opened for, is pressed; with another row it isn't", async () => {
		const s = core().openSession("button-agent", "interactive");
		await done(s, "Fold the towels");
		await done(s, "Air the duvets");
		const opened = await core().call(s, "run_action", { plugin: "chores", action: "Retire…", row: "Fold the towels" });
		expect(opened.text).toContain("Not done yet");
		const wrong = await core().call(s, "run_action", { plugin: "chores", action: "retire-chore", row: "Air the duvets" });
		expect(wrong).toMatchObject({ isError: true });
		expect(listed("Fold the towels") && listed("Air the duvets")).toBe(true);

		const r = await run(s, { action: "retire-chore", row: "Fold the towels" });
		expect(r.isError).toBeUndefined();
		expect(r.text).toContain('"retire-chore" is the button of dialog "Retire Fold the towels?", which was open for that row: it was pressed.');
		await until(() => !listed("Fold the towels") || null, 4000, "the towels chore retired");
		expect(listed("Air the duvets")).toBe(true);
		core().closeSession(s);
	}, 40_000);

	// What a model writes when it nests the next change in the first one's values.
	test("steps written inside a change's values are refused with how several changes go", async () => {
		const s = core().openSession("nested-agent", "interactive");
		const r = await core().call(s, "run_action", { plugin: "chores", action: "New chore", values: { Name: "Shake the rugs", steps: [{ action: "Start", row: "Shake the rugs" }] } });
		expect(r).toMatchObject({ isError: true });
		expect(r.text).toContain("steps isn't a field: several changes go as");
		core().closeSession(s);
	});

	test("fields of a dialog passed as a row's own, and an item's action without its item, are refused with what to pass", async () => {
		const s = core().openSession("hint-agent", "interactive");
		// Until is Postpone…'s field, not the chore's own.
		const until = await core().call(s, "fill_form", { plugin: "chores", row: "c1", values: { Until: "2027-01-05" } });
		expect(until).toMatchObject({ isError: true });
		expect(until.text).toContain('Row "c1" has no such fields of its own. It is a field of the dialog that Postpone… [postpone] opens: pass that action with it as values.');
		// Unlink is an action of a link, an item of the chore's list.
		const unlink = await core().call(s, "run_action", { plugin: "chores", action: "Unlink", row: "c1", values: { Name: "x" } });
		expect(unlink).toMatchObject({ isError: true });
		expect(unlink.text).toContain("To set the row's own fields rather than an item's, leave action out: pass row and values.");
		core().closeSession(s);
	});

	test("a name that is another field's somewhere in the plugin is never read as a field here", async () => {
		const s = core().openSession("named-agent", "interactive");
		// "Effort" is a row's field, not the dialog's: it isn't read as anything the dialog has.
		const r = await core().call(s, "run_action", { plugin: "chores", action: "New chore", values: { Name: "Air the rugs", Effort: "Big" } });
		expect(r).toMatchObject({ isError: true });
		expect(r.text).toContain("Effort");
		core().closeSession(s);
	});

	test("letters to add, drop or change", () => {
		expect(editDistance("renevs", "renews")).toBe(1);
		expect(editDistance("repeatts", "repeats")).toBe(1);
		expect(editDistance("rate", "rate")).toBe(0);
		expect(editDistance("limit", "notice")).toBeGreaterThan(2);
	});
});
