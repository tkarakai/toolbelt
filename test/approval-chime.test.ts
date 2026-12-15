// The approval chime: one setting for every device (src/shared/agents.ts), a chime per approval
// as it reaches the front (src/bun/approval-chime.ts), and the sounds (src/ui/lib/chime.ts).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ACTION_SOUNDS, agentSettings, CHIME_SOUNDS, type AgentsState, type ApprovalChime } from "../src/shared/agents";
import { approvalChimes } from "../src/bun/approval-chime";

describe("which state chimes", () => {
	const state = (ids: string[], chime: ApprovalChime = { enabled: true, sound: "bell" }) => ({ approvals: ids.map((id) => ({ id })), chime }) as unknown as AgentsState;
	test("an approval chimes as it reaches the front, once, and not while it waits behind another", () => {
		const next = approvalChimes();
		expect(next(state([]))).toBeNull();
		expect(next(state(["a"]))).toEqual({ id: "a", sound: "bell" });
		expect(next(state(["a"]))).toBeNull(); // the same approval, redrawn
		expect(next(state(["a", "b"]))).toBeNull(); // b waits behind a
		expect(next(state(["b"]))).toEqual({ id: "b", sound: "bell" }); // a answered: b is shown now
		expect(next(state([]))).toBeNull();
		expect(next(state(["b"]))).toEqual({ id: "b", sound: "bell" }); // shown again after nothing was
	});
	test("with the chime off nothing chimes", () => {
		const next = approvalChimes();
		expect(next(state(["a"], { enabled: false, sound: "glass" }))).toBeNull();
		expect(next(state(["a"]))).toBeNull(); // already in front
	});
	test("saved settings: on with Whistle and Servo by default, a sound it doesn't know is the default", () => {
		expect(agentSettings({}).chime).toEqual({ enabled: true, sound: "whistle" });
		expect(agentSettings({ chime: { enabled: false, sound: "marimba" } }).chime).toEqual({ enabled: false, sound: "marimba" });
		expect(agentSettings({ chime: { enabled: "no", sound: "klaxon" } }).chime).toEqual({ enabled: true, sound: "whistle" });
		expect(agentSettings({}).actionSound).toEqual({ enabled: true, sound: "servo" });
		expect(agentSettings({ actionSound: { enabled: false, sound: "servo" } }).actionSound).toEqual({ enabled: false, sound: "servo" });
		expect(agentSettings({ actionSound: { sound: "glass" } }).actionSound).toEqual({ enabled: true, sound: "servo" });
	});
});

describe("the sounds", () => {
	let started = 0;
	/** Each oscillator's first frequency and start time, newest last. */
	let oscs: { hz: number; at: number }[] = [];
	let state: AudioContextState = "running";
	let resume = () => Promise.resolve();
	const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {} });
	const node = () => ({ connect: (n: unknown) => n, gain: param(), frequency: param(), detune: param(), Q: param(), pan: param(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), type: "", buffer: null as unknown, start() {}, stop() {} });
	class FakeContext {
		currentTime = 0;
		sampleRate = 8000;
		destination = {};
		get state() {
			return state;
		}
		resume = () => resume();
		createGain = node;
		createBiquadFilter = node;
		createStereoPanner = node;
		createDynamicsCompressor = node;
		createConvolver = node;
		createBufferSource = node;
		createBuffer = (channels: number, length: number) => {
			const data = Array.from({ length: channels }, () => new Float32Array(length));
			return { getChannelData: (i: number) => data[i]! };
		};
		createOscillator = () => {
			started++;
			const o = node();
			const entry = { hz: 0, at: 0 };
			oscs.push(entry);
			o.frequency.setValueAtTime = ((v: number) => void (entry.hz = v)) as never;
			o.start = ((t: number) => void (entry.at = t)) as never;
			return o;
		};
	}
	const realWindow = (globalThis as { window?: unknown }).window;
	let chime: typeof import("../src/ui/lib/chime");
	let action: typeof import("../src/ui/lib/action-sound");
	beforeAll(async () => {
		(globalThis as { window?: unknown }).window = { AudioContext: FakeContext, addEventListener() {}, removeEventListener() {} };
		chime = await import("../src/ui/lib/chime");
		action = await import("../src/ui/lib/action-sound");
	});
	afterAll(() => {
		(globalThis as { window?: unknown }).window = realWindow;
	});

	test("every sound the setting allows plays, and only those", () => {
		expect(chime.CHIMES.map((c) => c.id)).toEqual([...CHIME_SOUNDS]);
		for (const c of chime.CHIMES) {
			started = 0;
			chime.playChime(c.id);
			expect(started).toBeGreaterThan(0);
		}
	});

	test("every action sound the setting allows plays", () => {
		expect(action.ROBOTS.map((r) => r.id)).toEqual([...ACTION_SOUNDS]);
		for (const r of action.ROBOTS) {
			started = 0;
			action.playAction(r.id);
			expect(started).toBeGreaterThan(0);
		}
	});

	test("action sounds in quick succession stack: a beat apart, each a step higher, a long run cut short", () => {
		const first = (id: string) => {
			oscs = [];
			action.playAction(id);
			return oscs[0]!;
		};
		// The shared context's clock, moved on so a new run starts.
		const c = chime.audio() as unknown as FakeContext;
		c.currentTime = 50;
		const a = first("pixel");
		const b = first("pixel");
		const d = first("pixel");
		expect(b.at - a.at).toBeCloseTo(action.STACK_GAP);
		expect(d.at - b.at).toBeCloseTo(action.STACK_GAP);
		expect(b.hz / a.hz).toBeCloseTo(2 ** (action.STACK_STEPS[1]! / 12));
		expect(d.hz / a.hz).toBeCloseTo(2 ** (action.STACK_STEPS[2]! / 12));
		// Far behind: dropped rather than played seconds late.
		const behind = Math.ceil(action.MOST_BEHIND / action.STACK_GAP) + 2;
		started = 0;
		for (let i = 0; i < behind; i++) action.playAction("pixel");
		expect(started).toBeLessThan(behind * 2);
		// After a pause a new run starts from the bottom, now.
		c.currentTime = 60;
		const fresh = first("pixel");
		expect(fresh.at).toBeCloseTo(60.01);
		expect(fresh.hz).toBeCloseTo(a.hz);
	});

	test("an unknown sound plays the default", () => {
		started = 0;
		chime.playChime("whistle");
		const whistle = started;
		started = 0;
		chime.playChime("klaxon");
		expect(started).toBe(whistle);
		started = 0;
		action.playAction("servo");
		const servo = started;
		started = 0;
		action.playAction("klaxon");
		expect(started).toBe(servo);
	});

	test("a view chimes once per approval, whether the app's message or the opening screen asks first", () => {
		started = 0;
		chime.chimeFor("x1", "ping");
		const once = started;
		expect(once).toBeGreaterThan(0);
		chime.chimeFor("x1", "ping");
		const soon = chime.pageLoaded + 1000; // the page has just opened
		chime.chimeOnOpen({ id: "x1", at: soon }, { enabled: true, sound: "ping" }, soon);
		expect(started).toBe(once);
		// A screen just opened for a new approval chimes by itself…
		chime.chimeOnOpen({ id: "x2", at: soon }, { enabled: true, sound: "ping" }, soon);
		expect(started).toBe(once * 2);
		// …but not for an approval that was already waiting, or with the chime off.
		chime.chimeOnOpen({ id: "x3", at: soon - chime.OPENED_MS - 1 }, { enabled: true, sound: "ping" }, soon);
		chime.chimeOnOpen({ id: "x4", at: soon }, { enabled: false, sound: "ping" }, soon);
		expect(started).toBe(once * 2);
		// A page open for a while leaves chiming to the app's message.
		const later = chime.pageLoaded + 60_000;
		chime.chimeOnOpen({ id: "x5", at: later }, { enabled: true, sound: "ping" }, later);
		expect(started).toBe(once * 2);
	});

	test("a context still waiting for the person's first touch doesn't chime late", async () => {
		state = "suspended";
		started = 0;
		const realNow = Date.now;
		let now = 1_000;
		Date.now = () => now;
		resume = () => {
			now += 5_000; // the person touched the page much later
			return Promise.resolve();
		};
		try {
			chime.playChime("glass");
			await Promise.resolve();
			await Promise.resolve();
			expect(started).toBe(0);
			resume = () => Promise.resolve(); // touched in time
			chime.playChime("glass");
			await Promise.resolve();
			await Promise.resolve();
			expect(started).toBeGreaterThan(0);
		} finally {
			Date.now = realNow;
			state = "running";
			resume = () => Promise.resolve();
		}
	});
});
