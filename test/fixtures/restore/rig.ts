// A package manager, history and change journal on one scratch profile, wired as the app wires
// them, with recorded runtime hooks: for restore tests (test/history-restore.test.ts) and the
// process that crash tests kill mid-restore (crash.ts beside this file).
import type { ScreenNames } from "../../../src/shared/actions";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { History } from "../../../src/bun/history";
import { HistoryService, recordRestore } from "../../../src/bun/history-service";
import { ChangeJournal } from "../../../src/bun/journal";
import { PackageManager, type RuntimeHooks } from "../../../src/bun/packages";

export const PLUGIN = "fixture";

/** A plugin archive: `migrate` is the migration's source (declared when given). */
export async function packaged(version: string, schema = 1, migrate?: string) {
	const source = mkdtempSync(join(tmpdir(), "toolbelt-restore-package-"));
	const manifest = {
		formatVersion: 1, id: PLUGIN, name: "Fixture", version, repo: "test/fixture", entry: "index.js", protocol: 3, agent: { access: "read" }, icon: "box",
		screens: [{ id: "main", title: "Main" }], requires: { host: ">=0.1.0", bun: ">=1.3.0", platforms: ["portable"] }, capabilities: { required: ["ui.core"], optional: [] },
		data: { schema }, ...(migrate ? { migration: { entry: "migrate.js" } } : {}),
	};
	writeFileSync(join(source, "toolbelt.json"), JSON.stringify(manifest));
	writeFileSync(join(source, "index.js"), "");
	const files = ["toolbelt.json", "index.js"];
	if (migrate) writeFileSync(join(source, "migrate.js"), migrate), files.push("migrate.js");
	const tar = Bun.spawn(["tar", "--format", "ustar", "-czf", join(source, "package.tgz"), "-C", source, ...files]);
	if (await tar.exited) throw new Error("tar failed");
	const bytes = new Uint8Array(await Bun.file(join(source, "package.tgz")).arrayBuffer());
	return { bytes, hash: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"), source };
}

/** A migration that prefixes `state.txt` with `migrated:`, reading the source copy it's given. */
export const PREFIXING_MIGRATION = `const fs = require("node:fs");
const req = JSON.parse(await Bun.stdin.text());
let before = "";
try { before = fs.readFileSync(req.sourceDir + "/state.txt", "utf8"); } catch {}
fs.writeFileSync(req.targetDir + "/state.txt", "migrated:" + before);
console.log(JSON.stringify({ type: "migration-complete" }));`;

export type Rig = ReturnType<typeof rig>;

/**
 * `info`: what the host would say about the plugin (its version, schema and history declaration);
 * `calls`: the runtime hooks in order; `fail`: a hook to fail (`prepare` refuses as a busy plugin
 * does). `fault` kills or fails the transaction at a boundary.
 */
export function rig(root = mkdtempSync(join(tmpdir(), "toolbelt-restore-")), opts: { fault?: (point: string) => void; cap?: number; now?: () => number; hostVersion?: string; names?: (plugin: string) => ScreenNames } = {}) {
	const journal = new ChangeJournal(join(root, "journal"), { log: () => {} });
	const logs: string[] = [];
	const history = new History(join(root, "history"), { data: join(root, "data"), seq: (p) => journal.commit(p), log: (l) => logs.push(l), ...(opts.cap ? { cap: () => opts.cap! } : {}), ...(opts.now ? { now: opts.now } : {}) });
	const info = { version: "1.0.0", schema: 1 as number | null, history: { exclude: ["cache"] } as { exclude?: string[]; snapshots?: false } | undefined };
	// `host.known = false`: the host doesn't know the plugin this session (it's disabled).
	const host = { known: true };
	history.attach({ hold: (_p, work) => work(), info: () => (host.known ? info : null) });
	const calls: string[] = [];
	const fail: { prepare?: string; probe?: string; activate?: string } = {};
	const hooks: RuntimeHooks = {
		prepare: async (_id, reason) => {
			calls.push(`prepare:${reason}`);
			if (fail.prepare) throw new Error(fail.prepare);
		},
		stop: async () => void calls.push("stop"),
		probe: async (_c, staged) => {
			calls.push(`probe:${(await Bun.file(join(staged, "state.txt")).text().catch(() => ""))}`);
			if (fail.probe) throw new Error(fail.probe);
		},
		activate: async () => {
			calls.push("activate");
			if (fail.activate) throw new Error(fail.activate);
		},
		remove: () => void calls.push("remove"),
		snapshot: (p) => history.beforeUpgrade(p.id, { version: p.version, schema: p.dataSchema ?? p.manifest.data.schema }),
		deleteHistory: (id) => history.delete(id),
		restored: (record) => recordRestore(history, journal, record),
	};
	const manager = new PackageManager(root, hooks, opts.hostVersion ?? "0.1.0", opts.fault);
	let cap = opts.cap ?? 1024 ** 3;
	const service = new HistoryService({ history, journal, packages: manager, cap: () => cap, setCap: (b) => void (cap = b), ...(opts.names ? { names: opts.names } : {}) });
	return { root, data: join(root, "data", PLUGIN), journal, history, info, host, calls, fail, manager, service, logs };
}
