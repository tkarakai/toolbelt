// The standby microphone's helper (native/standby-mic.m), on macOS only: what it reports and that it
// never outlives its input. No test opens a microphone.
import { expect, test } from "bun:test";
import { buildNative, HELPER } from "../scripts/build-native";
import { startStandbyMic } from "../src/bun/standby-mic";
import type { StandbyFacts } from "../src/shared/standby";

const mac = test.skipIf(!buildNative());

mac("says what it sees, once, and ends", async () => {
	const run = Bun.spawnSync([HELPER, "facts"]);
	expect(run.exitCode).toBe(0);
	const { facts } = JSON.parse(run.stdout.toString()) as { facts: StandbyFacts };
	for (const key of ["lid", "battery", "locked"] as const) expect(typeof facts[key]).toBe("boolean");
	expect(["allowed", "unasked", "denied"]).toContain(facts.permission);
	expect(Array.isArray(facts.users)).toBe(true);
	for (const input of facts.inputs) expect(input).toEqual({ uid: expect.any(String), name: expect.any(String), transport: expect.stringMatching(/^.{4}$/) });
});

mac("reports to ToolBelt when it starts, and stops when told", async () => {
	let gone = false;
	const facts = await new Promise<StandbyFacts>((resolve) => {
		const mic = startStandbyMic([HELPER], { facts: (f) => (mic.stop(), resolve(f)), audio: () => {}, failed: () => {}, gone: () => (gone = true) });
	});
	expect(facts.inputs).toBeArray();
	await Bun.sleep(100);
	expect(gone).toBe(false); // it was asked to
});

mac("ends when its input closes, as when ToolBelt is gone", async () => {
	const proc = Bun.spawn([HELPER], { stdin: "pipe", stdout: "ignore" });
	await Bun.sleep(100);
	expect(proc.exitCode).toBeNull();
	proc.stdin.end();
	expect(await proc.exited).toBe(0);
});
