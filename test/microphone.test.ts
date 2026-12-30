// The microphone of a voice conversation (src/ui/lib/microphone.ts): a new audio context each
// time it opens, and noticing one that delivers nothing.
import { afterEach, describe, expect, test } from "bun:test";
import { audio, MicWatch, openMic, STALLED_MS } from "../src/ui/lib/microphone";

const g = globalThis as Record<string, unknown>;
const before = { window: g.window, navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"), AudioWorkletNode: g.AudioWorkletNode };
afterEach(() => {
	g.window = before.window;
	if (before.navigator) Object.defineProperty(globalThis, "navigator", before.navigator);
	g.AudioWorkletNode = before.AudioWorkletNode;
});

test("the microphone always opens on a new audio context, and the last one is closed", async () => {
	const node = () => ({ connect: (to: unknown) => to, disconnect() {}, gain: { value: 1 }, port: {} });
	class FakeContext {
		state = "running";
		destination = node();
		audioWorklet = { addModule: async () => {} };
		createMediaStreamSource = node;
		createGain = node;
		async resume() {}
		async close() {
			this.state = "closed";
		}
	}
	g.window = { AudioContext: FakeContext };
	g.AudioWorkletNode = function () {
		return node();
	};
	const track = { enabled: true, stop() {}, addEventListener() {}, removeEventListener() {} };
	Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }) } } });

	(await openMic(() => {}, () => {}, false)).close();
	const first = audio();
	expect(first.state).toBe("running"); // the closing tone still plays on it
	(await openMic(() => {}, () => {}, false)).close();
	expect(audio()).not.toBe(first);
	expect(first.state).toBe("closed");
	expect(audio().state).toBe("running");
});

describe("a microphone that delivers nothing", () => {
	/** Runs the conversation's timer for `ms`, with or without frames, and returns what it said to do. */
	const setup = () => {
		let now = 1000;
		const w = new MicWatch(() => now);
		const run = (ms: number, o: { frames?: boolean; paused?: boolean } = {}) => {
			const said: string[] = [];
			for (let t = 0; t < ms; t += 66) {
				now += 66;
				if (o.frames) w.frame();
				const r = w.check(!!o.paused);
				if (r) said.push(r);
			}
			return said;
		};
		return { w, run, sleep: (ms: number) => (now += ms) };
	};
	test("is opened again, then given up on if that didn't help", () => {
		const { w, run } = setup();
		expect(run(STALLED_MS - 200)).toEqual([]);
		expect(run(400)).toEqual(["reopen"]);
		w.restart();
		expect(run(STALLED_MS + 100)).toEqual(["give-up"]);
	});
	test("once sound came back, a later stall is opened again too", () => {
		const { w, run } = setup();
		expect(run(STALLED_MS + 100)).toEqual(["reopen"]);
		w.restart();
		expect(run(5000, { frames: true })).toEqual([]);
		expect(run(STALLED_MS + 100)).toEqual(["reopen"]);
	});
	test("silence while muted, or while the page was paused, isn't a stall", () => {
		const { run, sleep } = setup();
		expect(run(60_000, { paused: true })).toEqual([]);
		expect(run(STALLED_MS - 200)).toEqual([]);
		sleep(60_000);
		expect(run(STALLED_MS - 200)).toEqual([]);
	});
});
