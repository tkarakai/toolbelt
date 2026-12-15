// The approval chime (docs/agent-interface.md, Approvals). When an approval appears the app sends
// `chime` to every connected screen (`src/bun/approval-chime.ts`) with the sound the person chose
// for all devices in Settings → Agent Access → Approvals, and this plays it. Every sound is
// synthesized with Web Audio, so there is no sound file to ship: FM and additive voices (an
// electric piano's tine, glass, a bell, a wooden bar, a soft pad), each note a slightly detuned
// pair whose brightness fades as it rings, spread a little across the stereo field, then a soft
// generated room and a gentle compressor.
import type { ChimeSound } from "../../shared/agents";

let ctx: AudioContext | null = null;
let bus: AudioNode | null = null;
/** The page's audio context, shared by the chime and the action sounds (`action-sound.ts`). */
export function audio(): AudioContext | null {
	try {
		if (!ctx || ctx.state === "closed") {
			ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
			bus = null;
		}
		return ctx;
	} catch {
		return null;
	}
}

// A page may only start sound after the person has touched it (a browser on a paired device; the
// Mac's web views may start it at once): resume the context on the first press or key.
if (typeof window !== "undefined") {
	const unlock = () => {
		void audio()?.resume().catch(() => {});
		window.removeEventListener("pointerdown", unlock, true);
		window.removeEventListener("keydown", unlock, true);
	};
	window.addEventListener("pointerdown", unlock, true);
	window.addEventListener("keydown", unlock, true);
}

/** A small, soft room: stereo noise fading over 1.6 s, darker as it fades. */
function room(c: AudioContext): AudioBuffer {
	const seconds = 1.6;
	const length = Math.floor(c.sampleRate * seconds);
	const ir = c.createBuffer(2, length, c.sampleRate);
	for (let ch = 0; ch < 2; ch++) {
		const data = ir.getChannelData(ch);
		let low = 0;
		for (let i = 0; i < length; i++) {
			const t = i / length;
			// A one-pole low-pass whose cutoff falls with time: the tail loses its highs first.
			const k = 0.55 - 0.45 * t;
			low += k * (Math.random() * 2 - 1 - low);
			data[i] = low * Math.pow(1 - t, 2.6) * (i < c.sampleRate * 0.012 ? i / (c.sampleRate * 0.012) : 1);
		}
	}
	return ir;
}

/** The shared output: dry and room-filled, under a gentle compressor so no sound is ever harsh. */
function output(c: AudioContext): AudioNode {
	if (bus) return bus;
	const input = c.createGain();
	const comp = c.createDynamicsCompressor();
	comp.threshold.value = -18;
	comp.knee.value = 12;
	comp.ratio.value = 3;
	comp.attack.value = 0.003;
	comp.release.value = 0.25;
	const master = c.createGain();
	master.gain.value = 0.55;
	const dry = c.createGain();
	dry.gain.value = 0.85;
	const wet = c.createGain();
	wet.gain.value = 0.32;
	const reverb = c.createConvolver();
	reverb.buffer = room(c);
	input.connect(dry).connect(comp);
	input.connect(reverb).connect(wet).connect(comp);
	comp.connect(master).connect(c.destination);
	return (bus = input);
}

/** A partial: its frequency as a multiple of the note's, its level and how long it rings (s). */
type Partial = { ratio: number; level: number; decay: number };
/**
 * A timbre. `fm`: a modulator at `ratio` × the note whose depth (`index` × the note) fades over
 * `decay`, the bright strike of a tine or glass. `bright`: the low-pass cutoff at the strike and
 * where it settles (Hz). `detune`: the pair's spread (cents).
 */
type Voice = { partials: Partial[]; attack: number; detune: number; bright: [number, number]; fm?: { ratio: number; index: number; decay: number } };
/** A note: its pitch (Hz), when it starts after the first (s), how loud and where (pan −1…1). */
type Note = { hz: number; at: number; level: number; pan?: number };

/** An electric piano's tine: a round body and a bell-like strike that fades quickly. */
const TINE: Voice = { attack: 0.004, detune: 5, bright: [7000, 2200], fm: { ratio: 1, index: 1.4, decay: 0.5 }, partials: [{ ratio: 1, level: 1, decay: 1.6 }, { ratio: 2, level: 0.12, decay: 0.6 }] };
/** Glass: a pure body with a shimmer above it. */
const GLASS: Voice = { attack: 0.006, detune: 4, bright: [9000, 3200], fm: { ratio: 3.5, index: 0.35, decay: 0.25 }, partials: [{ ratio: 1, level: 1, decay: 1.4 }, { ratio: 2.0, level: 0.1, decay: 0.7 }, { ratio: 4.2, level: 0.025, decay: 0.3 }] };
/** A struck bell's inharmonic partials, beating slowly as they ring. */
const BELL: Voice = { attack: 0.003, detune: 7, bright: [8000, 2600], partials: [{ ratio: 0.5, level: 0.25, decay: 2.4 }, { ratio: 1, level: 1, decay: 2.2 }, { ratio: 1.19, level: 0.22, decay: 1.4 }, { ratio: 1.56, level: 0.18, decay: 1.1 }, { ratio: 2, level: 0.3, decay: 1.2 }, { ratio: 2.74, level: 0.12, decay: 0.7 }, { ratio: 3.76, level: 0.05, decay: 0.4 }] };
/** A wooden bar: the soft knock of a mallet, the marimba's overtone two octaves up, a short ring. */
const WOOD: Voice = { attack: 0.002, detune: 3, bright: [5000, 1800], fm: { ratio: 1, index: 0.8, decay: 0.03 }, partials: [{ ratio: 1, level: 1, decay: 0.6 }, { ratio: 4, level: 0.14, decay: 0.15 }] };
/** A soft pad: a slow swell and a long release. */
const PAD: Voice = { attack: 0.09, detune: 9, bright: [3800, 2400], partials: [{ ratio: 1, level: 1, decay: 1.7 }, { ratio: 2, level: 0.2, decay: 1.3 }, { ratio: 3, level: 0.05, decay: 0.9 }] };

const F5 = 698.46, G5 = 783.99, A5 = 880, FS6 = 1479.98, C6 = 1046.5, D6 = 1174.66, E6 = 1318.51, G6 = 1567.98, B6 = 1975.53;

/** The sounds, the first the default; ids as `CHIME_SOUNDS` in `src/shared/agents.ts`. */
export const CHIMES: { id: ChimeSound; label: string; voice: Voice; notes: Note[] }[] = [
	{ id: "glass", label: "Glass", voice: GLASS, notes: [{ hz: A5, at: 0, level: 0.7, pan: -0.15 }, { hz: E6, at: 0.14, level: 0.6, pan: 0.15 }] },
	{ id: "bell", label: "Bell", voice: BELL, notes: [{ hz: C6, at: 0, level: 0.55 }] },
	{ id: "ding-dong", label: "Ding-dong", voice: TINE, notes: [{ hz: E6, at: 0, level: 0.6, pan: 0.15 }, { hz: C6, at: 0.32, level: 0.6, pan: -0.15 }] },
	{ id: "arpeggio", label: "Arpeggio", voice: TINE, notes: [{ hz: C6, at: 0, level: 0.5, pan: -0.25 }, { hz: E6, at: 0.075, level: 0.45, pan: -0.08 }, { hz: G6, at: 0.15, level: 0.42, pan: 0.08 }, { hz: B6, at: 0.225, level: 0.36, pan: 0.25 }] },
	{ id: "marimba", label: "Marimba", voice: WOOD, notes: [{ hz: G5, at: 0, level: 0.8, pan: -0.12 }, { hz: D6, at: 0.13, level: 0.75, pan: 0.12 }] },
	{ id: "bloom", label: "Bloom", voice: PAD, notes: [{ hz: F5, at: 0, level: 0.32, pan: -0.3 }, { hz: A5, at: 0.05, level: 0.3, pan: -0.1 }, { hz: C6, at: 0.1, level: 0.28, pan: 0.1 }, { hz: E6, at: 0.15, level: 0.26, pan: 0.3 }] },
	{ id: "ping", label: "Ping", voice: GLASS, notes: [{ hz: FS6, at: 0, level: 0.45 }] },
];
const chimeOf = (id: string) => CHIMES.find((c) => c.id === id) ?? CHIMES[0]!;

function note(c: AudioContext, out: AudioNode, voice: Voice, { hz, at, level, pan = 0 }: Note, start: number) {
	const t = start + at;
	const longest = Math.max(...voice.partials.map((p) => p.decay));
	const end = t + voice.attack + longest * 1.6;
	// Brightness fades as the note rings.
	const tone = c.createBiquadFilter();
	tone.type = "lowpass";
	tone.Q.value = 0.5;
	tone.frequency.setValueAtTime(voice.bright[0], t);
	tone.frequency.setTargetAtTime(voice.bright[1], t + voice.attack, longest / 3);
	const place = c.createStereoPanner();
	place.pan.value = pan;
	tone.connect(place).connect(out);
	const fm = voice.fm;
	const mod = fm && c.createOscillator();
	const depth = fm && c.createGain();
	if (mod && depth && fm) {
		mod.frequency.value = hz * fm.ratio;
		depth.gain.setValueAtTime(hz * fm.index, t);
		depth.gain.setTargetAtTime(0, t, fm.decay / 3);
		mod.connect(depth);
		mod.start(t);
		mod.stop(end);
	}
	for (const p of voice.partials)
		for (const cents of [-voice.detune / 2, voice.detune / 2]) {
			const osc = c.createOscillator();
			osc.type = "sine";
			osc.frequency.value = hz * p.ratio;
			osc.detune.value = cents;
			if (depth && p.ratio === 1) depth.connect(osc.frequency);
			const gain = c.createGain();
			const peak = (level * p.level) / 2;
			gain.gain.setValueAtTime(0, t);
			gain.gain.linearRampToValueAtTime(peak, t + voice.attack);
			// A smooth exponential fall that never clicks off.
			gain.gain.setTargetAtTime(0, t + voice.attack, p.decay / 3);
			osc.connect(gain).connect(tone);
			osc.start(t);
			osc.stop(end);
		}
}

/** Plays a sound now: the one the app sent, or the one being chosen in Settings. */
export function playChime(id: string) {
	const c = audio();
	if (!c) return;
	const sound = chimeOf(id);
	const play = () => {
		const out = output(c);
		const now = c.currentTime + 0.02;
		for (const n of sound.notes) note(c, out, sound.voice, n, now);
	};
	whenRunning(c, play);
}

/** Plays now, or once a suspended context resumes, unless that takes the person's later touch: too late to sound. */
export function whenRunning(c: AudioContext, play: () => void) {
	if (c.state === "running") return play();
	const asked = Date.now();
	c.resume().then(() => Date.now() - asked < 1000 && play(), () => {});
}

const chimed = new Set<string>();
/** Chimes for an approval, once in this view however it's asked (the app's message, or `chimeOnOpen`). */
export function chimeFor(id: string, sound: string) {
	if (chimed.has(id)) return;
	chimed.add(id);
	playChime(sound);
}

/** When this page loaded: a screen opening now may have missed the app's `chime`. */
export const pageLoaded = Date.now();
/** How recent a page and an approval must be for the page to chime by itself (ms). */
export const OPENED_MS = 4000;
/**
 * A screen opened for an approval (the window an agent asked to open) shows it before the app's
 * message can reach it: chime here, if the chime is on and the approval and the page are new.
 */
export function chimeOnOpen(approval: { id: string; at: number }, chime: { enabled: boolean; sound: string }, now = Date.now()) {
	if (chime.enabled && now - pageLoaded < OPENED_MS && now - approval.at < OPENED_MS) chimeFor(approval.id, chime.sound);
}
