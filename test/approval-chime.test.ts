// The approval chime (src/ui/lib/chime.ts): once per approval in a view, and never when this device's switch is off.
import { afterAll, beforeAll, expect, mock, test } from "bun:test";

let tones = 0;
let state: AudioContextState = "running";
class FakeContext {
	currentTime = 0;
	destination = {};
	get state() {
		return state;
	}
	resume = () => Promise.resolve();
	private node = () => ({ connect: (n: unknown) => n, gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, frequency: { value: 0 }, type: "", start() {}, stop() {} });
	createGain = this.node;
	createBiquadFilter = this.node;
	createOscillator = () => {
		tones++;
		return this.node();
	};
}
const saved = new Map<string, unknown>();
const realWindow = (globalThis as { window?: unknown }).window;

let chime: typeof import("../src/ui/lib/chime");
beforeAll(async () => {
	(globalThis as { window?: unknown }).window = { AudioContext: FakeContext, addEventListener() {}, removeEventListener() {} };
	mock.module("../src/ui/lib/uistate", () => ({ readPersisted: (key: string, initial: unknown) => (saved.has(key) ? saved.get(key) : initial), isTyping: () => false }));
	chime = await import("../src/ui/lib/chime");
});
afterAll(() => {
	(globalThis as { window?: unknown }).window = realWindow;
	mock.restore();
});

test("an approval chimes once when its dialog appears, however often the view draws it", () => {
	tones = 0;
	chime.chimeFor("a1");
	const once = tones;
	expect(once).toBeGreaterThan(0);
	chime.chimeFor("a1");
	expect(tones).toBe(once);
	chime.chimeFor("a2");
	expect(tones).toBe(once * 2);
});

test("with the switch off an approval is silent, and Preview still plays", () => {
	saved.set(chime.CHIME_KEY, false);
	tones = 0;
	chime.chimeFor("b1");
	expect(tones).toBe(0);
	chime.playChime();
	expect(tones).toBeGreaterThan(0);
	saved.delete(chime.CHIME_KEY);
});

test("a context still waiting for the person's first touch doesn't chime late", async () => {
	state = "suspended";
	tones = 0;
	const realNow = Date.now;
	let now = 1_000;
	Date.now = () => now;
	try {
		const ctx = new FakeContext();
		ctx.resume = () => {
			now += 5_000; // the person touched the page much later
			return Promise.resolve();
		};
		(globalThis as { window: { AudioContext: unknown } }).window.AudioContext = function () {
			return ctx;
		};
		// A fresh module: its context is the slow one.
		const fresh = await import(`../src/ui/lib/chime?late`);
		fresh.chimeFor("c1");
		await Promise.resolve();
		await Promise.resolve();
		expect(tones).toBe(0);
	} finally {
		Date.now = realNow;
		state = "running";
	}
});
