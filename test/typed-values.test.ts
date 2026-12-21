// Typed values and money/number fields through the real host (the ledger fixture): its trees pass
// the host's checks with typed values in them, agents read them as the person does with the form
// that can't be misread beside it, a preference change gives agents new text without a render,
// and a money field's value reaches the plugin as exact minor units.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PluginHost } from "../src/bun/host";
import { DEFAULT_PREFERENCES } from "../src/shared/formats";
import { treeText } from "../src/bun/agent/serialize";
import type { Node } from "../src/shared/protocol";

const data = mkdtempSync(join(tmpdir(), "toolbelt-typed-"));
const toasts: string[] = [];
const refused: string[] = [];
const host = new PluginHost({
	dirs: [join(import.meta.dir, "fixtures", "typed-values")],
	bun: process.execPath,
	host: { name: "test", version: "0" },
	data,
	preferences: { ...DEFAULT_PREFERENCES, timeZone: "UTC" },
	diagnostic: (_plugin, kind, detail) => void (kind.includes("refus") && refused.push(JSON.stringify(detail))),
});
const trees: Node[] = [];
host.subscribe({ plugins: () => {}, tree: (_p, _s, tree) => trees.push(tree), toast: (_p, t) => toasts.push(t) });
host.start();
afterAll(() => host.stopPlugin("ledger"));

const until = async <T>(check: () => T | undefined | null | false) => {
	for (const end = Date.now() + 5000; Date.now() < end; await Bun.sleep(20)) {
		const v = check();
		if (v) return v;
	}
	throw new Error("timed out");
};
const sp = (s: string) => s.replace(/\u00a0/g, " ");

test("typed values pass the host's checks; agents read them formatted and plain", async () => {
	await until(() => host.list()[0]?.state === "running");
	host.open("ledger", "screen:main");
	const tree = await until(() => trees.at(-1));
	// The person's renderer gets the typed values themselves.
	expect(JSON.stringify(tree)).toContain('"typed":"money"');
	const agent = await until(() => host.snapshot("ledger", "screen:main")?.tree);
	const text = sp(treeText(agent).text);
	expect(text).toContain("€2,000.00 (2000.00 EUR)");
	expect(text).toContain("-$12.50 (-12.50 USD)");
	expect(text).toContain("Summary: 3 payments, last on Dec 20, 2026 (2026-12-20)");
	expect(text).toContain("Budget left: HUF 1,234,567.89 (1234567.89 HUF)");
	expect(text).not.toContain("[object Object]");
	expect(JSON.stringify(agent)).not.toContain('"typed"');
	// The same object each read, until the preferences change.
	expect(host.snapshot("ledger", "screen:main")?.tree).toBe(agent);
	host.setPreferences({ ...DEFAULT_PREFERENCES, region: "DE", currency: "EUR", measurement: "metric", timeZone: "Europe/Berlin" });
	const german = sp(treeText(host.snapshot("ledger", "screen:main")!.tree!).text);
	expect(german).toContain("2.000,00 € (2000.00 EUR)");
	expect(german).toContain("20 Dec 2026 (2026-12-20)");
	expect(refused).toEqual([]);
});

test("a money field's value reaches the plugin in exact minor units", async () => {
	host.event("ledger", "screen:main", "field", { form: "entry", field: "amount", value: { minor: 123456, currency: "EUR" } });
	await until(() => toasts.includes('got amount {"minor":123456,"currency":"EUR"}'));
	// Another currency picked beside an empty amount reaches it too, and the field keeps it.
	host.event("ledger", "screen:main", "field", { form: "entry", field: "amount", value: null, currency: "HUF" });
	await until(() => toasts.includes("got amount null in HUF"));
	await until(() => JSON.stringify(host.snapshot("ledger", "screen:main")!.tree).includes('"currency":"HUF","currencies":["USD","EUR","JPY"]'));
	host.event("ledger", "screen:main", "field", { form: "entry", field: "count", value: 12.5 });
	await until(() => toasts.includes("got count 12.5"));
	host.event("ledger", "screen:main", "prefs");
	await until(() => toasts.includes("prefs DE EUR"));
});
