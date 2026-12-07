// Lines (`ui.lines`): what the host keeps of a plugin's lines, how the sheet filters, orders and
// groups them, the number on the menu bar icon, and a view's handled lines.
import { beforeEach, describe, expect, test } from "bun:test";
import type { Line } from "../src/shared/protocol";
import { LINE_LIMITS } from "../src/shared/protocol";
import { checkLines, offeredLines, validateMessage } from "../src/shared/validation";
import { groupLines, lineTime, menuBarCount, nextLineChange, POPOVER_DEFAULTS, popoverSettings, sheetLines, urgencyNow } from "../src/shared/lines";
import { claimLineToast, lineKey, peekLineState, pressLine, resetLines, undoLine, withHandled, type LineTransport } from "../src/ui/lib/lines";

const NOW = 1_800_000_000_000;
const line = (id: string, urgency: Line["urgency"], extra: Partial<Line> = {}): Line => ({ id, title: `Line ${id}`, urgency, ...extra });
const plugin = (id: string, lines: Line[]) => ({ manifest: { id }, lines });

describe("checkLines", () => {
	test("keeps what fits, cuts long text and says what it dropped", () => {
		const { lines, problems } = checkLines([
			{ id: "a", title: "A", urgency: "waiting", reason: "  Because  ", at: 5, tag: "T".repeat(40), extra: 1, detail: { note: "n".repeat(700), facts: [{ label: "L", value: "V" }] }, actions: [{ id: "x", label: "X", leaves: true, tone: "destructive" }], screen: "main" },
			{ id: "a", title: "Again", urgency: "late" },
			{ id: "b", title: "", urgency: "late" },
			{ id: "c", title: "C", urgency: "urgent" },
			{ id: "d", title: "D", urgency: "soon", at: "tomorrow" },
			{ id: "e", title: "E", urgency: "soon", detail: { facts: [{ label: "", value: "v" }] } },
			{ id: "f", title: "F", urgency: "soon", actions: [{ id: "", label: "x" }] },
			"nope",
			{ id: "g", title: "G", urgency: "later", reason: "", tag: " ", detail: {}, actions: [] },
		]);
		expect(lines).toEqual([
			{ id: "a", title: "A", reason: "Because", urgency: "waiting", at: 5, tag: `${"T".repeat(23)}…`, detail: { note: `${"n".repeat(599)}…`, facts: [{ label: "L", value: "V" }] }, actions: [{ id: "x", label: "X", leaves: true }], screen: "main" },
			{ id: "g", title: "G", urgency: "later" },
		]);
		expect(problems).toEqual([
			"lines[1] has the id of an earlier line",
			"lines[2] needs a title",
			"lines[3] needs an urgency: waiting, late, soon, later",
			"lines[4] has an at that isn't a time (epoch ms)",
			"lines[5] has a detail that isn't { note, facts: [{ label, value }] }",
			"lines[6] has actions that aren't [{ id, label, leaves }]",
			"lines[7] isn't an object",
		]);
	});

	test("at most the limits: lines, facts and buttons", () => {
		const many = Array.from({ length: LINE_LIMITS.lines + 5 }, (_, i) => ({ id: `l${i}`, title: "T", urgency: "later", actions: Array.from({ length: 5 }, (_, a) => ({ id: `a${a}`, label: "A" })), detail: { facts: Array.from({ length: 9 }, () => ({ label: "l", value: "v" })) } }));
		const { lines, problems } = checkLines(many);
		expect(lines).toHaveLength(LINE_LIMITS.lines);
		expect(lines[0].actions).toHaveLength(LINE_LIMITS.actions);
		expect(lines[0].detail?.facts).toHaveLength(LINE_LIMITS.facts);
		expect(problems).toEqual([`more than ${LINE_LIMITS.lines} lines: the rest were dropped`]);
		expect(checkLines("no")).toEqual({ lines: [], problems: ["lines isn't a list"] });
		// A malformed list never costs the plugin its process: the message itself is valid.
		expect(() => validateMessage({ type: "lines", lines: "no" })).not.toThrow();
	});

	test("only declared actions that aren't destructive stay as buttons; an unknown screen is dropped", () => {
		const sent = checkLines([{ id: "a", title: "A", urgency: "late", actions: [{ id: "ok", label: "Ok" }, { id: "wipe", label: "Wipe" }, { id: "ghost", label: "Ghost" }], screen: "nowhere" }]).lines;
		const { lines, problems } = offeredLines(sent, { ok: { effect: "write" }, wipe: { effect: "destructive" } }, ["main"]);
		expect(lines).toEqual([{ id: "a", title: "A", urgency: "late", actions: [{ id: "ok", label: "Ok" }] }]);
		expect(problems).toHaveLength(3);
		expect(offeredLines(sent, { ok: { effect: "write" } }).lines[0].screen).toBe("nowhere");
	});
});

describe("the sheet", () => {
	const plugins = [
		plugin("tasks", [line("t1", "later"), line("t2", "late"), line("t3", "soon", { at: NOW + 60_000 }), line("t4", "soon", { at: NOW - 60_000 })]),
		plugin("procs", [line("p1", "waiting", { at: NOW - 12 * 60_000 }), line("p2", "later")]),
		plugin("idle", []),
		{ manifest: { id: "none" } },
	];

	test("a coming line whose time has passed is late", () => {
		expect(urgencyNow(line("x", "soon", { at: NOW - 1 }), NOW)).toBe("late");
		expect(urgencyNow(line("x", "soon", { at: NOW + 1 }), NOW)).toBe("soon");
		expect(urgencyNow(line("x", "soon"), NOW)).toBe("soon");
		expect(urgencyNow(line("x", "later", { at: NOW - 1 }), NOW)).toBe("later");
	});

	test("most pressing first; within an urgency, the plugins' order and each plugin's own", () => {
		const all = sheetLines(plugins, POPOVER_DEFAULTS, NOW);
		expect(all.map((l) => `${l.urgency}:${l.line.id}`)).toEqual(["waiting:p1", "late:t2", "late:t4", "soon:t3", "later:t1", "later:p2"]);
	});

	test("settings choose what gets in, overall and per plugin", () => {
		const ids = (settings: Parameters<typeof sheetLines>[1]) => sheetLines(plugins, settings, NOW).map((l) => l.line.id);
		expect(ids({ show: "needs", plugins: {} })).toEqual(["p1", "t2", "t4"]);
		expect(ids({ show: "soon", plugins: {} })).toEqual(["p1", "t2", "t4", "t3"]);
		expect(ids({ show: "all", plugins: { tasks: "needs", procs: "none" } })).toEqual(["t2", "t4"]);
		expect(ids({ show: "needs", plugins: { tasks: "all" } })).toEqual(["p1", "t2", "t4"]);
	});

	test("groups by urgency, by plugin (the most pressing first) or as one list", () => {
		const all = sheetLines(plugins, POPOVER_DEFAULTS, NOW);
		expect(groupLines(all, "urgency").map((g) => [g.urgency, g.lines.length])).toEqual([["waiting", 1], ["late", 2], ["soon", 1], ["later", 2]]);
		expect(groupLines(all, "tool").map((g) => [g.plugin, g.lines.map((l) => l.line.id)])).toEqual([["procs", ["p1", "p2"]], ["tasks", ["t2", "t4", "t3", "t1"]]]);
		expect(groupLines(all, "none")).toHaveLength(1);
		expect(groupLines([], "none")).toEqual([]);
	});

	test("the number on the menu bar icon counts what's waiting (or pressing), through the settings", () => {
		expect(menuBarCount(plugins, POPOVER_DEFAULTS, NOW)).toBe(1);
		expect(menuBarCount(plugins, { ...POPOVER_DEFAULTS, count: "needs" }, NOW)).toBe(3);
		expect(menuBarCount(plugins, { ...POPOVER_DEFAULTS, count: "off" }, NOW)).toBe(0);
		expect(menuBarCount(plugins, { ...POPOVER_DEFAULTS, plugins: { procs: "none" } }, NOW)).toBe(0);
	});

	test("times beside lines, and when the sheet next changes", () => {
		expect(lineTime(line("x", "waiting", { at: NOW - 12 * 60_000 }), NOW)).toBe("12m");
		expect(lineTime(line("x", "soon", { at: NOW + 56 * 60_000 }), NOW)).toBe("in 56m");
		expect(lineTime(line("x", "soon", { at: NOW - 10 * 60_000 }), NOW)).toBe("10m ago");
		expect(lineTime(line("x", "soon", { at: NOW - 10_000 }), NOW)).toBeUndefined();
		expect(lineTime(line("x", "late"), NOW)).toBeUndefined();
		expect(nextLineChange([line("x", "soon", { at: NOW + 5_000 })], NOW)).toBe(5_000);
		expect(nextLineChange([], NOW)).toBe(60_000 - (NOW % 60_000));
	});

	test("saved settings: anything malformed takes its default", () => {
		expect(popoverSettings(undefined)).toEqual(POPOVER_DEFAULTS);
		expect(popoverSettings({ group: "tool", perGroup: 5, show: "needs", tools: false, openFirst: false, count: "off", plugins: { a: "none", b: "all", c: "soon", d: 3 } }))
			.toEqual({ group: "tool", perGroup: 5, show: "needs", tools: false, openFirst: false, count: "off", plugins: { a: "none", c: "soon" } });
		expect(popoverSettings({ group: "project", perGroup: 0, show: 1, tools: "yes", count: "all", plugins: [] })).toEqual(POPOVER_DEFAULTS);
	});
});

describe("handled lines in a view", () => {
	const sent: string[] = [];
	let answer: { event: string | null } = { event: "e1" };
	const transport: LineTransport = {
		press: async (p, l, a) => (sent.push(`${p}/${l}/${a}`), answer),
		toastButton: (p, a) => void sent.push(`toast:${p}/${a.id}`),
	};
	const state = peekLineState;
	beforeEach(() => {
		resetLines();
		sent.length = 0;
		answer = { event: "e1" };
	});
	const sheet = (id: string) => ({ plugin: "tasks", line: line(id, "late", { actions: [{ id: "done", label: "Done" }, { id: "review", label: "Review…", leaves: true }] }), urgency: "late" as const });
	const key = lineKey("tasks", "t1");

	test("a pressed line is handled at once with the button's label, then says what the plugin's toast says, with its button", async () => {
		const l = sheet("t1");
		await pressLine(transport, l, l.line.actions![0]);
		expect(sent).toEqual(["tasks/t1/done"]);
		expect(state().handled[key]).toMatchObject({ text: "Done" });
		// A toast for another event is the window's to show.
		expect(claimLineToast({ text: "Other", event: "e9" })).toBe(false);
		expect(claimLineToast({ text: "No event" })).toBe(false);
		expect(claimLineToast({ text: "Settled #1", action: { id: "undo", label: "Undo" }, event: "e1" })).toBe(true);
		expect(state().handled[key]).toMatchObject({ text: "Settled #1", undo: { id: "undo", label: "Undo" } });
		undoLine(transport, key);
		expect(sent).toEqual(["tasks/t1/done", "toast:tasks/undo"]);
		expect(state().handled[key]).toBeUndefined();
	});

	test("a button that leaves doesn't handle the line; a refused or failed one leaves a note under it", async () => {
		const l = sheet("t1");
		await pressLine(transport, l, l.line.actions![1]);
		expect(state().handled[key]).toBeUndefined();
		answer = { event: null };
		await pressLine(transport, l, l.line.actions![0]);
		expect(state().handled[key]).toBeUndefined();
		expect(state().notes[key]).toEqual({ text: "That changed. Try again." });
		answer = { event: "e2" };
		await pressLine(transport, l, l.line.actions![0]);
		expect(claimLineToast({ text: "It broke", tone: "error", event: "e2" })).toBe(true);
		expect(state().handled[key]).toBeUndefined();
		expect(state().notes[key]).toEqual({ text: "It broke" });
		resetLines();
		expect(state()).toEqual({ handled: {}, notes: {} });
	});

	test("a handled line the plugin dropped stays where it was", () => {
		const lines = [sheet("a"), sheet("c")];
		const b = sheet("b");
		const order = ["tasks\na", "tasks\nb", "tasks\nc"];
		expect(withHandled(lines, { "tasks\nb": { line: b, text: "Done" } }, order).map((l) => l.line.id)).toEqual(["a", "b", "c"]);
		// With nothing before it, it goes first in its urgency.
		const later = { plugin: "tasks", line: line("z", "later"), urgency: "later" as const };
		expect(withHandled([sheet("c"), later], { "tasks\na": { line: sheet("a"), text: "Done" } }, ["tasks\na", "tasks\nc", "tasks\nz"]).map((l) => l.line.id)).toEqual(["a", "c", "z"]);
		expect(withHandled([sheet("c")], { "tasks\nz": { line: later, text: "Done" } }, ["tasks\nc", "tasks\nz"]).map((l) => l.line.id)).toEqual(["c", "z"]);
	});
});
