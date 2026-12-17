// A failing plugin keeps the reason it failed for: messages already on their way when it failed
// (its `ready` after a refused declaration, the rest of the same read, queued startup messages)
// don't put another error in its place. Each plugin writes its messages in one write, so they
// reach the host in one read, the order that raced before.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PluginHost } from "../src/bun/host";
import { LIMITS } from "../src/shared/package";

async function until(check: () => boolean, ms = 5000) {
	const end = Date.now() + ms;
	while (!check()) {
		if (Date.now() > end) throw new Error("timeout");
		await Bun.sleep(10);
	}
}

const hello = (declarations: unknown = { views: {}, actions: {}, forms: {} }) => ({ type: "hello", protocol: 3, sdk: "test", capabilities: [], declarations });
/** Declared mode, with only the first of the manifest's two screens. */
const half = { purpose: "Half a plugin.", surfaces: { "screen:main": { purpose: "The one screen it declares." } }, views: {}, actions: {}, forms: {} };

/** Runs a plugin whose script first writes `messages` in one write, then `later` (a script) after 100 ms. */
async function run(messages: unknown[], opts: { later?: string; open?: boolean; settle?: number } = {}) {
	const root = mkdtempSync(join(tmpdir(), "tb-first-failure-"));
	writeFileSync(join(root, "toolbelt.json"), JSON.stringify({ id: "first", name: "First", entry: "index.js", protocol: 3, agent: { access: "read" }, screens: [{ id: "main", title: "Main", default: true }, { id: "more", title: "More" }] }));
	writeFileSync(
		join(root, "index.js"),
		`const send = (m) => console.log(JSON.stringify(m));
process.stdout.write(${JSON.stringify(messages.map((m) => JSON.stringify(m) + "\n").join(""))});
setTimeout(() => { ${opts.later ?? ""} }, 100);
setInterval(() => {}, 1000);`,
	);
	const logs: string[] = [];
	const started: string[] = [];
	const host = new PluginHost({ dirs: [root], bun: process.execPath, data: join(root, "data"), host: { name: "test", version: "0.1.0" }, diagnostic: (_p, kind, line) => kind === "stderr" && logs.push(String(line)) });
	host.subscribe({ plugins: () => {}, tree: () => {}, toast: () => {}, started: (id) => started.push(id) });
	try {
		host.start();
		if (opts.open) {
			await until(() => host.list()[0]?.state === "running");
			host.open("first", "screen:main");
		}
		await until(() => host.list()[0]?.state === "crashed");
		// Anything still on its way has had time to arrive.
		await Bun.sleep(opts.settle ?? 300);
		return { state: host.list()[0]!.state, error: host.list()[0]!.error, logs, started };
	} finally {
		await host.stopPlugin("first");
		rmSync(root, { recursive: true, force: true });
	}
}

const invalidDeclaration = 'Invalid declaration: screen "more" has no surface in the declaration (surfaces["screen:more"])';

test("a refused declaration in hello stays the reason when its ready arrives in the same read", async () => {
	const failed = await run([hello(half), { type: "ready" }]);
	expect(failed).toMatchObject({ state: "crashed", error: invalidDeclaration, started: [] });
});

test("a refused declarations message stays the reason when its ready arrives in the same read", async () => {
	const failed = await run([hello(), { type: "declarations", declarations: half }, { type: "ready" }, { type: "badge", value: 1 }]);
	expect(failed).toMatchObject({ state: "crashed", error: invalidDeclaration, started: [] });
});

test("a queued startup message that fails the plugin stays the reason, and the plugin doesn't start", async () => {
	// Two views of an undeclared surface before ready: the first fails the plugin when ready replays it.
	const view = { type: "view", surface: "screen:nope", instance: "person", view: {} };
	const failed = await run([hello(), view, view, { type: "ready" }]);
	expect(failed).toMatchObject({ state: "crashed", error: "Undeclared surface", started: [] });
});

test("a render past the rate stays the reason when that render is also invalid", async () => {
	const later = `for (let i = 0; i <= ${LIMITS.rendersPerSecond}; i++) send({ type: "render", surface: "screen:main", instance: "person", tree: { type: "nope" } });`;
	const failed = await run([hello(), { type: "ready" }], { later, open: true });
	expect(failed).toMatchObject({ state: "crashed", error: "Render rate exceeded" });
});

test("a ready in a later read doesn't replace the reason either", async () => {
	// The ready comes in a later read, after the plugin failed for its declaration.
	const failed = await run([hello(half)], { later: 'send({ type: "ready" });' });
	expect(failed.error).toBe(invalidDeclaration);
});

// A ready that is wrong in itself still fails the plugin, with that reason.
for (const { name, messages, later } of [
	{ name: "before hello", messages: [{ type: "ready" }, hello()] },
	{ name: "twice in one read", messages: [hello(), { type: "ready" }, { type: "ready" }] },
	{ name: "again while running", messages: [hello(), { type: "ready" }], later: 'send({ type: "ready" });' },
])
	test(`an unexpected ready fails the plugin: ${name}`, async () => {
		const failed = await run(messages, { later });
		expect(failed).toMatchObject({ state: "crashed", error: "Unexpected ready message" });
	});
