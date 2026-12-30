import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KeepAwake, keepAwakeCommand } from "../src/bun/keep-awake";
import { DEFAULTS, loadSettings } from "../src/bun/settings";

function fake() {
	const children: { killed: boolean; end: () => void }[] = [];
	const spawn = () => {
		const { promise, resolve } = Promise.withResolvers<void>();
		const child = { killed: false, end: resolve, exited: promise, kill() { child.killed = true; resolve(); } };
		children.push(child);
		return child;
	};
	return { children, spawn };
}

test("one child while on, none after off", async () => {
	const { children, spawn } = fake();
	const awake = new KeepAwake(spawn, 5);
	awake.set(false);
	expect(children).toHaveLength(0);
	awake.set(true);
	awake.set(true);
	expect(children).toHaveLength(1);
	awake.set(false);
	expect(children[0].killed).toBe(true);
	await Bun.sleep(20);
	expect(children).toHaveLength(1);
});

test("a child that ends by itself is started again, unless turned off meanwhile", async () => {
	const { children, spawn } = fake();
	const awake = new KeepAwake(spawn, 5);
	awake.set(true);
	children[0].end();
	await Bun.sleep(30);
	expect(children).toHaveLength(2);
	children[1].end();
	await Promise.resolve();
	awake.set(false);
	await Bun.sleep(30);
	expect(children).toHaveLength(2);
});

test("turning off and on again leaves only the new child", async () => {
	const { children, spawn } = fake();
	const awake = new KeepAwake(spawn, 5);
	awake.set(true);
	awake.set(false);
	awake.set(true);
	await Bun.sleep(20);
	expect(children.map((c) => c.killed)).toEqual([true, false]);
	awake.set(false);
});

test("a failed start is tried again", async () => {
	const { children, spawn } = fake();
	let fail = true;
	const awake = new KeepAwake(() => {
		if (fail) { fail = false; throw new Error("no caffeinate"); }
		return spawn();
	}, 5);
	awake.set(true);
	await Bun.sleep(30);
	expect(children).toHaveLength(1);
	awake.set(false);
});

test.if(process.platform === "darwin")("caffeinate ends with the process it watches", async () => {
	const owner = Bun.spawn(["/bin/sleep", "30"]);
	const caffeinate = Bun.spawn(keepAwakeCommand(owner.pid), { stdio: ["ignore", "ignore", "pipe"] });
	try {
		expect(await Promise.race([caffeinate.exited, Bun.sleep(200).then(() => "running")])).toBe("running");
		owner.kill();
		expect(await Promise.race([caffeinate.exited, Bun.sleep(3000).then(() => "running")])).toBe(0);
	} finally {
		owner.kill();
		caffeinate.kill();
	}
});

test("off by default, and only a saved true turns it on", () => {
	const before = process.env.TOOLBELT_CONFIG_DIR;
	const dir = mkdtempSync(join(tmpdir(), "toolbelt-awake-"));
	process.env.TOOLBELT_CONFIG_DIR = dir;
	try {
		expect(DEFAULTS.keepAwake).toBe(false);
		for (const [saved, on] of [[true, true], [false, false], ["yes", false], [undefined, false]] as const) {
			writeFileSync(join(dir, "settings.json"), JSON.stringify({ keepAwake: saved }));
			expect(loadSettings().keepAwake).toBe(on);
		}
	} finally {
		if (before === undefined) delete process.env.TOOLBELT_CONFIG_DIR;
		else process.env.TOOLBELT_CONFIG_DIR = before;
	}
});
