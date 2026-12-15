// The action sound (docs/agent-interface.md, Approvals): a short, cute robotic sound every
// connected screen plays as an agent's approved change runs, asked once or covered by a grant
// (the app's `acted` message). The person picks it for all devices in Settings → Agent Access →
// Approvals. Agents often run several changes in a row, so the sounds stack: each is under a
// quarter of a second, one that comes while others still play waits its turn a beat after the
// last, and each in a run climbs a step of a pentatonic scale, so a burst plays as a small rising
// tune rather than a clash. A run that falls far behind is cut short.
import { ACTION_SOUND_DEFAULTS, type ActionSoundId } from "../../shared/agents";
import { audio, whenRunning } from "./chime";

/**
 * One tone: an oscillator gliding from `from` to `to` Hz over `glide` s, starting `at` s in and
 * lasting `dur` s, through a low-pass (`cutoff`, default 3200 Hz) or, with `band`, a band-pass
 * sweeping between two frequencies. `warble`: vibrato (rate Hz, depth Hz).
 */
type Tone = { type: OscillatorType; from: number; to?: number; glide?: number; at: number; dur: number; level: number; cutoff?: number; band?: [number, number]; warble?: [number, number] };

/** The sounds, in the order Settings lists them; ids as `ACTION_SOUNDS` in `src/shared/agents.ts`. */
export const ROBOTS: { id: ActionSoundId; label: string; tones: Tone[] }[] = [
	{ id: "blip", label: "Blip", tones: [{ type: "square", from: 700, to: 1400, glide: 0.05, at: 0, dur: 0.085, level: 0.5, cutoff: 2800 }, { type: "sine", from: 2800, at: 0.045, dur: 0.04, level: 0.18 }] },
	{ id: "beep-boop", label: "Beep-boop", tones: [{ type: "square", from: 1046.5, at: 0, dur: 0.06, level: 0.45, cutoff: 2600 }, { type: "square", from: 784, at: 0.075, dur: 0.075, level: 0.45, cutoff: 2200 }] },
	{ id: "chirp", label: "Chirp", tones: [{ type: "sine", from: 900, to: 2600, glide: 0.08, at: 0, dur: 0.09, level: 0.55, warble: [45, 110] }, { type: "sine", from: 1500, to: 3000, glide: 0.05, at: 0.1, dur: 0.06, level: 0.4, warble: [60, 90] }] },
	{ id: "bloop", label: "Bloop", tones: [{ type: "sine", from: 1500, to: 420, glide: 0.09, at: 0, dur: 0.12, level: 0.65 }, { type: "triangle", from: 3000, to: 840, glide: 0.09, at: 0, dur: 0.1, level: 0.12 }] },
	{ id: "pixel", label: "Pixel", tones: [{ type: "square", from: 987.77, at: 0, dur: 0.05, level: 0.4, cutoff: 3400 }, { type: "square", from: 1318.51, at: 0.055, dur: 0.1, level: 0.4, cutoff: 3400 }] },
	{ id: "servo", label: "Servo", tones: [{ type: "sawtooth", from: 220, to: 440, glide: 0.14, at: 0, dur: 0.15, level: 0.55, band: [600, 2200] }, { type: "sine", from: 1800, at: 0.15, dur: 0.03, level: 0.3 }] },
	{ id: "trill", label: "Trill", tones: [1318.51, 1567.98, 1318.51, 1760].map((hz, i) => ({ type: "triangle" as const, from: hz, at: i * 0.035, dur: 0.045, level: 0.5 })) },
];
const robotOf = (id: string) => ROBOTS.find((r) => r.id === id) ?? ROBOTS.find((r) => r.id === ACTION_SOUND_DEFAULTS.sound)!;

/** Steps (semitones) a run climbs, one per sound; it starts again past the top. */
export const STACK_STEPS = [0, 2, 4, 7, 9, 12, 14, 16];
/** The least time between two sounds' starts, a run's end (silence that starts a new one) and how far behind it may fall (s). */
export const STACK_GAP = 0.075;
export const RUN_ENDS = 0.6;
export const MOST_BEHIND = 1.2;

let bus: { c: AudioContext; node: AudioNode } | null = null;
function output(c: AudioContext): AudioNode {
	if (bus?.c === c) return bus.node;
	const input = c.createGain();
	input.gain.value = 0.45;
	const comp = c.createDynamicsCompressor();
	comp.threshold.value = -16;
	comp.knee.value = 10;
	comp.ratio.value = 4;
	comp.attack.value = 0.002;
	comp.release.value = 0.15;
	input.connect(comp).connect(c.destination);
	bus = { c, node: input };
	return input;
}

function tone(c: AudioContext, out: AudioNode, t: Tone, start: number, pitch: number, level: number) {
	const at = start + t.at;
	const end = at + t.dur;
	const osc = c.createOscillator();
	osc.type = t.type;
	osc.frequency.setValueAtTime(t.from * pitch, at);
	if (t.to) osc.frequency.exponentialRampToValueAtTime(t.to * pitch, at + (t.glide ?? t.dur));
	if (t.warble) {
		const lfo = c.createOscillator();
		lfo.frequency.value = t.warble[0];
		const depth = c.createGain();
		depth.gain.value = t.warble[1] * pitch;
		lfo.connect(depth).connect(osc.frequency);
		lfo.start(at);
		lfo.stop(end + 0.02);
	}
	const filter = c.createBiquadFilter();
	if (t.band) {
		filter.type = "bandpass";
		filter.Q.value = 4;
		filter.frequency.setValueAtTime(t.band[0], at);
		filter.frequency.exponentialRampToValueAtTime(t.band[1], end);
	} else {
		filter.type = "lowpass";
		filter.Q.value = 0.7;
		filter.frequency.value = (t.cutoff ?? 3200) * Math.min(pitch, 1.6);
	}
	const gain = c.createGain();
	const peak = t.level * level;
	gain.gain.setValueAtTime(0, at);
	gain.gain.linearRampToValueAtTime(peak, at + 0.004);
	gain.gain.setValueAtTime(peak, Math.max(at + 0.004, end - 0.03));
	gain.gain.exponentialRampToValueAtTime(0.0001, end);
	osc.connect(filter).connect(gain).connect(out);
	osc.start(at);
	osc.stop(end + 0.02);
}

/** The run being played: when its last sound starts (context time) and how many it has had. */
let run = { last: -Infinity, count: 0 };

/** Plays an action sound now, or a beat after the one before, a step higher in a run. */
export function playAction(id: string) {
	const c = audio();
	if (!c) return;
	const robot = robotOf(id);
	whenRunning(c, () => {
		const now = c.currentTime + 0.01;
		if (now - run.last > RUN_ENDS) run = { last: -Infinity, count: 0 };
		const start = Math.max(now, run.last + STACK_GAP);
		if (start - now > MOST_BEHIND) return;
		const step = STACK_STEPS[run.count % STACK_STEPS.length]!;
		const pitch = 2 ** (step / 12);
		const level = 0.9 ** Math.min(run.count, 5);
		run = { last: start, count: run.count + 1 };
		const out = output(c);
		for (const t of robot.tones) tone(c, out, t, start, pitch, level);
	});
}
