// History fixture (test/history.test.ts): a plugin that writes its data file on each change,
// before it answers (write-then-rename), and keeps a cache folder it excludes from snapshots.
// Actions: `add` (write: appends a note), `skip` (write, not handled), `fail` (write, throws after
// writing). Every event it receives is appended to `received` in order, so tests can check that
// events held during a snapshot's clone arrive afterwards, in order. TOOLBELT_TEST_HISTORY=off
// declares `snapshots: false`.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, definePlugin, type Node } from "../../../../src/sdk";

const dir = dataDir();
const file = join(dir, "notes.json");
type State = { notes: string[]; received: string[] };
const load = (): State => {
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return { notes: [], received: [] };
	}
};
const save = (s: State) => {
	mkdirSync(dir, { recursive: true });
	writeFileSync(`${file}.tmp`, JSON.stringify(s));
	renameSync(`${file}.tmp`, file);
};
mkdirSync(join(dir, "cache"), { recursive: true });
writeFileSync(join(dir, "cache", "thumb.bin"), String(Date.now()));

definePlugin({
	history: process.env.TOOLBELT_TEST_HISTORY === "off" ? { snapshots: false } : { exclude: ["cache"] },
	actions: { add: { effect: "write" }, skip: { effect: "write" }, fail: { effect: "write" } },
	render: {
		"screen:main": (): Node => ({ type: "page", actions: ["add", "skip", "fail"].map((id) => ({ id, label: id })), children: [] }),
	},
	onEvent(_surface, name) {
		const s = load();
		s.received.push(name);
		if (name === "add") s.notes.push(`note ${s.notes.length + 1}`);
		save(s);
		if (name === "skip") return false;
		if (name === "fail") throw new Error("it broke");
	},
});
