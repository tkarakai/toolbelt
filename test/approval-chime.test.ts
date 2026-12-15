// The approval chime (src/ui/lib/chime.ts): once per approval in a view, and never when this device's switch is off.
import { afterAll, beforeAll, expect, mock, test } from "bun:test";

let tones = 0;
let state: AudioContextState = "running";
let resume = () => Promise.resolve();
class FakeContext {
	currentTime = 0;
	destination = {};
	get state() {
		return state;
	}
	resume = () => resume();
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

test("each approval plays this device's chosen sound, and an unknown choice plays the default", () => {
	tones = 0;
	saved.set(chime.CHIME_SOUND_KEY, "bell");
	chime.chimeFor("d1");
	expect(tones).toBe(4); // one note, four partials
	tones = 0;
	saved.set(chime.CHIME_SOUND_KEY, "gone");
	chime.chimeFor("d2");
	expect(tones).toBe(6); // Glass: two notes, three partials
	tones = 0;
	chime.playChime("arpeggio");
	expect(tones).toBe(9);
	saved.delete(chime.CHIME_SOUND_KEY);
});

test("a context still waiting for the person's first touch doesn't chime late", async () => {
	state = "suspended";
	tones = 0;
	const realNow = Date.now;
	let now = 1_000;
	Date.now = () => now;
	resume = () => {
		now += 5_000; // the person touched the page much later
		return Promise.resolve();
	};
	try {
		chime.chimeFor("c1");
		await Promise.resolve();
		await Promise.resolve();
		expect(tones).toBe(0);
		resume = () => Promise.resolve(); // touched in time
		chime.chimeFor("c2");
		await Promise.resolve();
		await Promise.resolve();
		expect(tones).toBe(6);
	} finally {
		Date.now = realNow;
		state = "running";
		resume = () => Promise.resolve();
	}
});
