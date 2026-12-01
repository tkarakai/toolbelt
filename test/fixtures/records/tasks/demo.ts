#!/usr/bin/env bun
// The browser preview's per-record history demo (docs/maintenance.md, "Per-record history in the
// preview"). Builds this folder's tasks fixture as a local plugin archive, loads it into a preview
// running on a development profile (POST /development) and makes sample changes through the
// preview's /event route, as you in the window and as a paired "iPhone": revertible actions, a
// revert that will be refused, host-recorded form fields (one of them sensitive).
//
//   bun test/fixtures/records/tasks/demo.ts [--port 5174] [--out <folder>] [--build-only] [--no-changes]
//
// It stays a test fixture: it's never bundled, and only a development profile can load it.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { validatePackage } from "../../../../src/sdk/package";

const args = process.argv.slice(2);
const flag = (name: string) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? (args[i + 1] ?? "") : undefined;
};
const port = Number(flag("port") ?? process.env.PORT ?? 5174);
const out = resolve(flag("out") ?? join(tmpdir(), "toolbelt-tasks-demo"));
const base = `http://localhost:${port}`;
const PLUGIN = "tasks";
const SURFACE = "screen:main";

/** Builds the archive: the bundled plugin and a complete manifest, checked like a release. */
async function build(): Promise<string> {
	const pkg = join(out, "package");
	rmSync(out, { recursive: true, force: true });
	mkdirSync(pkg, { recursive: true });
	const built = await Bun.build({ entrypoints: [join(import.meta.dir, "index.ts")], outdir: pkg, target: "bun", naming: "index.js" });
	if (!built.success) throw new Error(`build failed:\n${built.logs.join("\n")}`);
	writeFileSync(
		join(pkg, "toolbelt.json"),
		JSON.stringify(
			{
				formatVersion: 1,
				id: PLUGIN,
				name: "Tasks",
				version: "1.0.0",
				repo: "test/tasks",
				entry: "index.js",
				protocol: 3,
				agent: { access: "act" },
				icon: "list-checks",
				requires: { host: ">=0.12.0", bun: ">=1.3.0", platforms: ["portable"] },
				capabilities: { required: ["ui.core", "secrets"], optional: ["ui.history"] },
				data: { schema: 1 },
				screens: [{ id: "main", title: "Main", default: true }],
				quickView: true,
			},
			null,
			2,
		),
	);
	validatePackage(pkg);
	const archive = join(out, "tasks-1.0.0.tar.gz");
	const tar = Bun.spawn(["tar", "--format", "ustar", "-czf", archive, "-C", pkg, "toolbelt.json", "index.js"], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
	if ((await tar.exited) !== 0) throw new Error("tar failed");
	return archive;
}

async function post(path: string, body: unknown) {
	const res = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
	if (!res.ok || json.error) throw new Error(`${path}: ${String(json.error ?? res.status)}`);
	return json;
}

/** One person's event, as the window (or a paired device by `device`); retried while the plugin starts. */
async function send(name: string, payload: unknown, device?: string) {
	const q = new URLSearchParams({ plugin: PLUGIN, surface: SURFACE, name, ...(device ? { device } : {}) });
	for (let i = 0; ; i++)
		try {
			const r = await post(`/event?${q}`, payload);
			console.log(`  ${device ?? "you"}: ${name} ${JSON.stringify(payload)} → ${String(r.outcome)}`);
			return;
		} catch (error) {
			if (i >= 40) throw error;
			await Bun.sleep(250);
		}
}

const archive = await build();
console.log(`Built ${archive}`);
if (args.includes("--build-only")) process.exit(0);
const loaded = await post("/development", { operation: "load", archive, repo: "test/tasks", approved: true });
console.log(`Loaded it into the preview's development profile: ${JSON.stringify(loaded.installed ?? loaded)}`);
if (args.includes("--no-changes")) process.exit(0);
console.log("Sample changes:");
// A bulk snooze (one entry, a record per task), then both woken: reverting the bulk entry later
// puts back #13 (snoozed again below) and refuses #12 ("#12 moved again since").
await send("snooze-all", { rowIds: ["12", "13"] });
await send("unsnooze", { rowId: "12" });
await send("unsnooze", { rowId: "13" });
// A revertible action: Revert works.
await send("snooze", { rowId: "13" });
// A revertible-looking action whose plugin always refuses the revert.
await send("pin", { rowId: "13" });
// Form fields the host records itself: a title from the iPhone, a status, and a sensitive token.
await send("field", { form: "task", field: "title", value: "Call the bank about the card", rowId: "13" }, "iPhone");
await send("field", { form: "task", field: "status", value: "done", rowId: "12" });
await send("field", { form: "task", field: "token", value: "tok-demo-1234", rowId: "13" });
await send("field", { form: "task", field: "title", value: "Pay invoice", rowId: "12" });
console.log(`Done. Open ${base}/#/tasks and select a task, or ${base}/#/_history. (The last field edit is written to the journal within 10 s.)`);
