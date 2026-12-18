// Declared mode against real plugin processes (docs/plugins.md, "Declaring the interaction map"):
// the host keeps what a plugin declares and its vocabularies, refuses a declaration that leaves a
// screen out and a render that isn't what was declared, and computes the map from the declaration
// alone, with a stamp for the part that changes only with the plugin and one for the person's words.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PluginHost } from "../src/bun/host";
import { declaredMap, ruleText } from "../src/bun/agent/map";
import { isDeclared } from "../src/shared/declared";

const fixtures = join(import.meta.dir, "fixtures");
const data = mkdtempSync(join(tmpdir(), "toolbelt-declared-"));

async function until<T>(check: () => T | undefined | null | false, ms = 5000): Promise<T> {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		const v = check();
		if (v) return v;
		await Bun.sleep(20);
	}
	throw new Error("timed out");
}

describe("a rule in the map's words", () => {
	const facts = { state: { values: [{ value: "inbox", label: "Inbox" }, { value: "todo", label: "To do" }, { value: "snoozed", label: "Scheduled" }, { value: "settled", label: "Settled" }] }, accepted: {}, archived: {}, noted: { label: "has notes" } };
	test("one rule reads as before; a list reads either (…) or (…)", () => {
		expect(ruleText({ state: ["inbox", "todo"], archived: [false] }, facts)).toBe("state Inbox or To do; not archived");
		expect(ruleText({ state: ["inbox", "todo", "snoozed"] }, facts)).toBe("any state but Settled");
		expect(ruleText([{ state: ["inbox"] }, { state: ["snoozed", "settled"], accepted: [false] }], facts)).toBe("either (state Inbox) or (state Scheduled or Settled; not accepted)");
		expect(ruleText([{ state: ["inbox"] }, { noted: [true] }, { archived: [true], accepted: [false] }], facts)).toBe("either (state Inbox) or (has notes) or (archived; not accepted)");
		// A list of one, and rules that read the same, are one rule.
		expect(ruleText([{ state: ["inbox", "todo"], archived: [false] }], facts)).toBe("state Inbox or To do; not archived");
		expect(ruleText([{ noted: [true] }, { noted: [true] }], facts)).toBe("has notes");
		// A rule that takes every value of its fact passes every holder, and so does a list with one.
		expect(ruleText([{ state: ["inbox"] }, { noted: [true, false] }], facts)).toBe("");
	});
});

describe("a plugin in declared mode", () => {
	let host: PluginHost | undefined;
	let id = "chores";
	afterEach(async () => {
		if (host) await host.stopPlugin(id);
		host = undefined;
	});
	const start = (dir: string, plugin: string, broken?: string) => {
		id = plugin;
		const logs: string[] = [];
		host = new PluginHost({ dirs: [join(fixtures, dir)], bun: process.execPath, host: { name: "test", version: "0" }, data, env: broken ? { TOOLBELT_TEST_CHORES_BREAK: broken } : {}, diagnostic: (_p, kind, line) => kind === "stderr" && logs.push(String(line)) });
		host.start();
		return logs;
	};
	const running = () => until(() => host!.list()[0]?.state === "running");

	test("its declaration and vocabularies reach the host, and its screens pass the check", { timeout: 20_000 }, async () => {
		start("agents-declared", "chores");
		await running();
		const d = host!.declarations("chores")!;
		expect(isDeclared(d)).toBe(true);
		expect(d.purpose).toContain("Household chores");
		expect(Object.keys(d.surfaces!)).toEqual(["screen:list", "screen:settings"]);
		expect(d.actions.start).toEqual({ effect: "write", label: "Start", on: ["rows:chores"], when: [{ state: ["open"] }, { state: ["done"], recurring: [true] }] });
		expect(host!.vocabularies("chores").rooms.map((r) => r.id)).toEqual(["kitchen", "bath", "yard"]);
		for (const screen of ["list", "settings"]) {
			host!.open("chores", `screen:${screen}`);
			const shot = await until(() => host!.snapshot("chores", `screen:${screen}`));
			await until(() => host!.snapshot("chores", `screen:${screen}`)?.tree);
			expect(shot.error).toBeUndefined();
		}
		// A dialog, and the field that shows once a fact of it changes.
		host!.event("chores", "screen:list", "new-chore", {});
		const fields = () => JSON.stringify(host!.snapshot("chores", "screen:list")?.tree ?? null);
		await until(() => fields().includes('"title":"New chore"'));
		expect(fields()).not.toContain('"id":"every","label":"Every","type":"select","value":"daily","options":[{"value":"daily","label":"Day"},{"value":"weekly","label":"Week"}]}],"id":"repeat"');
		host!.event("chores", "screen:list", "field", { form: "repeat", field: "repeats", value: true });
		await until(() => fields().includes('"facts":{"repeats":true,"duplicate":false}'));
		expect(host!.snapshot("chores", "screen:list")?.error).toBeUndefined();
		// Its Add, and the Add that asks first once the name is one a chore has: the submit action its facts call for.
		expect(fields()).toContain('{"id":"add","label":"Add","primary":true,"disabled":true}');
		host!.event("chores", "screen:list", "field", { form: "draft", field: "name", value: "Mop the kitchen floor" });
		await until(() => fields().includes('"duplicate":true'));
		expect(fields()).toContain('{"id":"add-again","label":"Add","confirm":"A chore has this name already. Add another?","primary":true,"disabled":false}');
		expect(fields()).not.toContain('"id":"add",');
		expect(host!.snapshot("chores", "screen:list")?.error).toBeUndefined();
		host!.event("chores", "screen:list", "dialog-close", {});
		// A drawer action only rows with notes offer shows once the row has one.
		host!.event("chores", "screen:list", "add-note", { rowId: "c1", composer: "note", text: "Use the new mop" });
		await until(() => fields().includes('"id":"clear-notes"'));
		expect(host!.snapshot("chores", "screen:list")?.error).toBeUndefined();

		// The map: its static part keeps its stamp while the person's words change.
		const map = () => declaredMap({ plugin: { id: "chores", name: "Chores", version: "1.0.0" }, screens: [{ id: "list", title: "Chores", default: true }, { id: "settings", title: "Settings", default: false }], declarations: host!.declarations("chores")!, vocabularies: host!.vocabularies("chores"), acting: true, change: "change" });
		const before = map();
		host!.open("chores", "screen:settings");
		host!.event("chores", "screen:settings", "add-room", { rowId: "rooms", text: "Garage" });
		await until(() => host!.vocabularies("chores").rooms.length === 4);
		const after = map();
		expect(after.stamp).toBe(before.stamp);
		// A settings screen says where the person sees it.
		const roles = declaredMap({ plugin: { id: "chores", name: "Chores", version: "1.0.0" }, screens: [{ id: "list", title: "Chores", default: true }, { id: "settings", title: "Settings", default: false, settings: true }], declarations: host!.declarations("chores")!, vocabularies: host!.vocabularies("chores"), acting: true, change: "change" });
		expect(roles.text).toContain(`## Screen "settings": Settings (a settings screen: show_screen opens it in ToolBelt's Settings).`);
		expect(roles.text).toContain(`## Screen "list": Chores (the default screen).`);
		expect(after.text).toContain("- Start: Rows: either (state Open) or (state Done; recurring).");
		expect(after.vocabulary!.stamp).not.toBe(before.vocabulary!.stamp);
		expect(after.vocabulary!.text).toContain("Yard; Garage.");
		expect(after.text).toContain(`Map ${after.stamp}: it stays right until this plugin is updated. Vocabulary ${after.vocabulary!.stamp}`);
		// Read-only access: no actions, dialogs or fields to fill; the screens, filters and facts stay.
		const reading = declaredMap({ plugin: { id: "chores", name: "Chores", version: "1.0.0" }, screens: [{ id: "list", title: "Chores", default: true }], declarations: host!.declarations("chores")!, vocabularies: host!.vocabularies("chores"), acting: false, change: "change" });
		expect(reading.text).toContain("Filter Status: Open, Doing, Done.");
		expect(reading.text).not.toContain("New chore");
		// Where the agent acts, the map explains the facts its rules read; one that only the person's
		// screen uses (here: once no agent action reads it) is left to the reads.
		const says = structuredClone(host!.declarations("chores")!);
		says.actions["clear-notes"].agent = false;
		const without = declaredMap({ plugin: { id: "chores", name: "Chores", version: "1.0.0" }, screens: [{ id: "list", title: "Chores", default: true }], declarations: says, vocabularies: host!.vocabularies("chores"), acting: true, change: "change" });
		expect(map().text).toContain("A row's facts: state (Open, Doing, Done); recurring: It repeats: it has a rule in Every; has notes [noted].");
		expect(without.text).toContain("A row's facts: state (Open, Doing, Done); recurring: It repeats: it has a rule in Every.");
		expect(reading.text).toContain("has notes [noted]");
	});

	const refused: [string, string][] = [
		["offer", `doesn't match the declaration: row "c3" of table "chores" offers "start", which its facts (state: "done", recurring: false, noted: false) don't: declared when either (state is "open") or (state is "done", recurring is true)`],
		["drawer", `doesn't match the declaration: action "clear-notes" (section "Notes" in the drawer of "Mop the kitchen floor") is offered though its row's facts (state: "open", recurring: false, noted: false) don't pass its rule: noted is true`],
		["label", `doesn't match the declaration: action "new-chore" (toolbar) is labelled "Add a chore", declared "New chore"`],
		["facts", `doesn't match the declaration: row "c1" of table "chores" carries no fact "state"`],
	];
	for (const [broken, error] of refused)
		test(`a render that isn't what it declared is refused (${broken})`, async () => {
			const logs = start("agents-declared", "chores", broken);
			await running();
			// An instance of the test's own, so its view shows the done row too.
			host!.open("chores", "screen:list", "test:all", { filters: { status: [] } });
			await until(() => host!.snapshot("chores", "screen:list", "test:all")?.error);
			// The screen shows the start of a long reason; the log has all of it.
			const shot = host!.snapshot("chores", "screen:list", "test:all")!;
			expect(shot.tree).toBeNull();
			expect(error.startsWith(shot.error!.replace(/…$/, ""))).toBe(true);
			expect(logs.some((l) => l.includes(error))).toBe(true);
			expect(logs.some((l) => l.startsWith("Rejected a render of screen:list"))).toBe(true);
			// The plugin keeps running, and its other screen is shown.
			expect(host!.list()[0].state).toBe("running");
			host!.open("chores", "screen:settings");
			await until(() => host!.snapshot("chores", "screen:settings")?.tree);
		});

	test("a drawer with a field it didn't declare is refused when the drawer is sent", async () => {
		start("agents-declared", "chores", "field");
		await running();
		host!.open("chores", "screen:list");
		const error = await until(() => host!.snapshot("chores", "screen:list")?.error);
		expect(error).toContain(`shows field "extra", which isn't declared`);
	});

	test("a drawer that lacks an action its row's facts call for is refused", async () => {
		const logs = start("agents-declared", "chores", "drawer-missing");
		await running();
		host!.open("chores", "screen:list");
		await until(() => host!.snapshot("chores", "screen:list")?.tree);
		host!.event("chores", "screen:list", "add-note", { rowId: "c1", composer: "note", text: "Use the new mop" });
		await until(() => host!.snapshot("chores", "screen:list")?.error);
		expect(logs.some((l) => l.includes(`doesn't match the declaration: the drawer of row "c1" of table "chores" doesn't offer "clear-notes", which its facts (state: "open", recurring: false, noted: true) call for: declared when noted is true`))).toBe(true);
	});

	test("a list item that lacks the action its list declares is refused", async () => {
		const logs = start("agents-declared", "chores", "item");
		await running();
		host!.open("chores", "screen:list");
		await until(() => host!.snapshot("chores", "screen:list")?.tree);
		host!.event("chores", "screen:list", "field", { form: "links", field: "links", rowId: "c1", value: [{ key: "after", value: "Rake the leaves" }] });
		await until(() => host!.snapshot("chores", "screen:list")?.error);
		expect(logs.some((l) => l.includes(`item "after:Rake the leaves" of list "links"`) && l.includes(`lacks action "unlink"`))).toBe(true);
	});

	test("a word of the person's that is very long breaks no screen, and the map clips it", async () => {
		start("agents-declared", "chores", "long");
		await running();
		const attic = host!.vocabularies("chores").rooms.find((r) => r.id === "attic")!;
		expect(attic.label.length).toBeGreaterThan(300);
		for (const screen of ["list", "settings"]) {
			host!.open("chores", `screen:${screen}`);
			await until(() => host!.snapshot("chores", `screen:${screen}`)?.tree);
			expect(host!.snapshot("chores", `screen:${screen}`)?.error).toBeUndefined();
		}
		// The dialog whose Room field lists it.
		host!.event("chores", "screen:list", "new-chore", {});
		await until(() => JSON.stringify(host!.snapshot("chores", "screen:list")?.tree ?? null).includes(attic.label));
		expect(host!.snapshot("chores", "screen:list")?.error).toBeUndefined();
		expect(host!.list()[0].state).toBe("running");
		const map = declaredMap({ plugin: { id: "chores", name: "Chores", version: "1.0.0" }, screens: [{ id: "list", title: "Chores", default: true }], declarations: host!.declarations("chores")!, vocabularies: host!.vocabularies("chores"), acting: true, change: "change" });
		expect(map.vocabulary!.text).toContain(`Yard; ${attic.label.slice(0, 79)}… [attic].`);
	});

	test("a declaration that leaves out a screen of the manifest fails the plugin", async () => {
		start("declared-bad", "half");
		const failed = await until(() => host!.list().find((p) => p.state !== "starting" && p.state !== "running" && p.error));
		expect(failed.error).toBe('Invalid declaration: screen "more" has no surface in the declaration (surfaces["screen:more"])');
	});
});
