// Language and region in the SDK (capability `preferences`, `ui.typed-values`): `ctx.preferences`,
// `onPreferences`, typed values on screens and the fake host's preferences.
import { describe, expect, test } from "bun:test";
import { CAPABILITIES, DEFAULT_PREFERENCES, definePlugin, formatDate, formatMoney, localToday, parseMoney, typed, type Node, type PluginDefinition, type Preferences } from "../src/sdk";
import { localPreferences, setLocalPreferences } from "../src/shared/formats";
import { fakeHost } from "../src/sdk/testing";

const sp = (s: unknown) => JSON.stringify(s).replace(/\u00a0/g, " ");

/** A plugin with one screen of amounts and dates, that remembers what it was told. */
function ledger() {
	const heard: Preferences[] = [];
	let renders = 0;
	const plugin: PluginDefinition = {
		actions: { region: { effect: "view" } },
		render: {
			"screen:main": (ctx): Node => {
				renders++;
				return {
					type: "page",
					summary: typed.text`${typed.number(2)} payments`,
					children: [
						{
							type: "table",
							id: "payments",
							columns: [
								{ key: "what", title: "What" },
								{ key: "amount", title: "Amount" },
								{ key: "when", title: "When" },
							],
							rows: [{ id: "1", cells: { what: `Rent (${ctx.preferences.region})`, amount: typed.money(200000, "EUR"), when: typed.date("2026-12-20") } }],
						},
					],
				};
			},
		},
		onPreferences: (p) => void heard.push(p),
		onEvent(_s, name, _p, ctx) {
			if (name === "region") ctx.toast(ctx.preferences.region);
		},
	};
	return { plugin, heard, renders: () => renders };
}

describe("ctx.preferences", () => {
	test("hello carries them; a change calls onPreferences and renders open screens again", async () => {
		const l = ledger();
		const host = fakeHost(l.plugin, { preferences: { region: "HU", currency: "HUF", timeZone: "Europe/Budapest" } });
		await host.hello();
		await host.open("screen:main");
		expect(host.currentPreferences).toMatchObject({ region: "HU", currency: "HUF" });
		expect(sp(host.shown("screen:main"))).toContain("2 000,00 EUR");
		expect(JSON.stringify(host.tree("screen:main"))).toContain("Rent (HU)");
		// The tree keeps the typed value: ToolBelt formats it.
		expect(JSON.stringify(host.tree("screen:main"))).toContain('"typed":"money"');
		const before = l.renders();
		await host.preferences({ region: "DE", currency: "EUR" });
		expect(l.heard.map((p) => p.region)).toEqual(["DE"]);
		expect(l.renders()).toBeGreaterThan(before);
		expect(JSON.stringify(host.tree("screen:main"))).toContain("Rent (DE)");
		expect(sp(host.shown("screen:main"))).toContain("2.000,00 €");
		expect(sp(host.shown("screen:main"))).toContain("20 Dec 2026");
		// The same preferences again: nothing to hear.
		await host.preferences({ region: "DE" });
		expect(l.heard).toHaveLength(1);
		host.close();
	});
	test("the format functions take them, as the renderer formats", async () => {
		let ctxPrefs: Preferences | undefined;
		const host = fakeHost({ render: {}, start: (ctx) => void (ctxPrefs = ctx.preferences) }, { preferences: { region: "US", timeZone: "America/Denver" } });
		await host.hello();
		expect(formatMoney({ minor: 200000, currency: "EUR" }, ctxPrefs!)).toBe("€2,000.00");
		expect(formatDate("2026-12-20", ctxPrefs!, "short")).toBe("12/20/2026");
		expect(parseMoney("(1,234.50)", "USD", ctxPrefs!)).toBe(-123450);
		host.close();
	});
	test("a plugin that doesn't declare them: US English formats at its own time zone, never told", async () => {
		const l = ledger();
		const host = fakeHost(l.plugin, { preferences: null });
		await host.hello();
		await host.open("screen:main");
		expect(JSON.stringify(host.tree("screen:main"))).toContain("Rent (US)");
		await host.preferences({ region: "DE" });
		expect(l.heard).toHaveLength(0);
		// What the person sees still follows them: ToolBelt formats the typed values.
		expect(sp(host.shown("screen:main"))).toContain("2.000,00 €");
		const r = await host.event("screen:main", "region", {}, {});
		expect(r.toasts.map((t) => t.text)).toEqual(["US"]);
		host.close();
	});
	test("defaults: the fake host's hello carries DEFAULT_PREFERENCES", async () => {
		let seen: Preferences | undefined;
		const host = fakeHost({ render: {}, start: (ctx) => void (seen = ctx.preferences) });
		await host.hello();
		expect(seen).toEqual(DEFAULT_PREFERENCES);
		host.close();
	});
	test("a preferences message on a host's own: unknown values keep the last good ones", async () => {
		const lines: string[] = [];
		const input = new TransformStream<Uint8Array, Uint8Array>();
		const writer = input.writable.getWriter();
		const enc = new TextEncoder();
		const heard: Preferences[] = [];
		definePlugin({ render: {}, onPreferences: (p) => void heard.push(p) }, { write: (l) => void lines.push(l), input: input.readable as unknown as AsyncIterable<Uint8Array> });
		await writer.write(enc.encode(JSON.stringify({ type: "hello", protocol: 3, capabilities: [...CAPABILITIES], preferences: { ...DEFAULT_PREFERENCES, region: "HU" } }) + "\n"));
		await Bun.sleep(20);
		await writer.write(enc.encode(JSON.stringify({ type: "preferences", preferences: { region: "ZZ", timeZone: "Asia/Tokyo", currency: 5 } }) + "\n"));
		await Bun.sleep(20);
		expect(heard).toHaveLength(1);
		expect(heard[0]).toMatchObject({ region: "HU", timeZone: "Asia/Tokyo", currency: "USD" });
		await writer.close();
	});
});

describe("typed values on hosts without ui.typed-values", () => {
	test("the SDK formats them by ctx.preferences before sending", async () => {
		const l = ledger();
		const host = fakeHost(l.plugin, { preferences: { region: "HU" } });
		await host.hello(CAPABILITIES.filter((c) => c !== "ui.typed-values"));
		await host.open("screen:main");
		const tree = JSON.stringify(host.tree("screen:main"));
		expect(tree).not.toContain('"typed"');
		expect(tree.replace(/\u00a0/g, " ")).toContain("2 000,00 EUR");
		expect(host.invalid).toEqual([]);
		host.close();
	});
});

describe("date styles on hosts without ui.date-styles", () => {
	const plugin = (seen: string[]): PluginDefinition => ({
		render: {
			"screen:main": (ctx): Node => {
				seen.push(ctx.today());
				return { type: "page", children: [{ type: "stats", items: [{ label: "Next", value: typed.date("2027-01-12", "weekday") }, { label: "Month", value: typed.date("2027-01-12", "month") }, { label: "On", value: typed.date("2027-01-12") }] }] };
			},
		},
	});
	test("dates in the newer styles go as text; others stay typed", async () => {
		const host = fakeHost(plugin([]), { preferences: { region: "GB" } });
		await host.hello(CAPABILITIES.filter((c) => c !== "ui.date-styles"));
		await host.open("screen:main");
		const tree = JSON.stringify(host.tree("screen:main"));
		expect(tree).toContain('"Tue 12 Jan"');
		expect(tree).toContain('"Jan 2027"');
		expect(tree).toContain('"typed":"date","date":"2027-01-12"}');
		expect(host.invalid).toEqual([]);
		host.close();
	});
	test("hosts with it get them typed; ctx.today() counts in the person's time zone", async () => {
		const seen: string[] = [];
		const host = fakeHost(plugin(seen), { preferences: { timeZone: "Pacific/Kiritimati" } });
		await host.hello();
		await host.open("screen:main");
		expect(JSON.stringify(host.tree("screen:main"))).toContain('"style":"weekday"');
		expect(seen.at(-1)).toBe(localToday({ timeZone: "Pacific/Kiritimati" }));
		// Format functions called without preferences follow the person's once ToolBelt sent them.
		expect(localPreferences().timeZone).toBe("Pacific/Kiritimati");
		host.close();
		setLocalPreferences(null);
	});
});
