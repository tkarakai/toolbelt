// The chime that draws the person to an agent's approval dialog (docs/agent-interface.md,
// Approvals): a short sound of the person's choosing (`CHIMES`; Glass, two soft rising tones, by
// default), synthesized with Web Audio, so there is no sound file to ship. Each view (the Mac's window, each paired device) plays it once per approval when the
// dialog appears, unless this device's Settings → Agents switch has turned it off.
import { readPersisted } from "./uistate";

/** This device's switch (Settings → Agents → Access, "Approvals"). */
export const CHIME_KEY = "toolbelt.approval-chime";

let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
	try {
		if (!ctx || ctx.state === "closed") ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
		return ctx;
	} catch {
		return null;
	}
}

// A page may only start sound after the person has touched it: resume the context on the first
// press or key so a later approval can sound without one.
if (typeof window !== "undefined") {
	const unlock = () => {
		void audio()?.resume().catch(() => {});
		window.removeEventListener("pointerdown", unlock, true);
		window.removeEventListener("keydown", unlock, true);
	};
	window.addEventListener("pointerdown", unlock, true);
	window.addEventListener("keydown", unlock, true);
}

/** A partial of a voice: its frequency as a multiple of the note's, its level and how long it rings (s). */
type Partial = { ratio: number; level: number; decay: number };
/** How a sound's notes sound: the partials, and how fast each note starts (s). */
type Voice = { partials: Partial[]; attack: number };
/** A note: its pitch (Hz), when it starts after the first (s) and how loud it is. */
type Note = { hz: number; at: number; level: number };

/** A soft sine with a quiet octave and twelfth: glassy, long. */
const GLASS: Voice = { attack: 0.006, partials: [{ ratio: 1, level: 1, decay: 1.1 }, { ratio: 2, level: 0.18, decay: 0.5 }, { ratio: 3, level: 0.05, decay: 0.3 }] };
/** A struck bell's inharmonic partials, ringing longest. */
const BELL: Voice = { attack: 0.003, partials: [{ ratio: 1, level: 1, decay: 1.8 }, { ratio: 2, level: 0.3, decay: 1.1 }, { ratio: 2.76, level: 0.16, decay: 0.7 }, { ratio: 5.4, level: 0.05, decay: 0.3 }] };
/** A wooden bar: a quick strike and a short ring with a high overtone. */
const WOOD: Voice = { attack: 0.002, partials: [{ ratio: 1, level: 1, decay: 0.45 }, { ratio: 3.93, level: 0.12, decay: 0.12 }, { ratio: 9.8, level: 0.03, decay: 0.05 }] };
/** A plain, short sine. */
const PURE: Voice = { attack: 0.01, partials: [{ ratio: 1, level: 1, decay: 0.45 }, { ratio: 2, level: 0.08, decay: 0.2 }] };

const A5 = 880, C6 = 1046.5, D6 = 1174.66, E6 = 1318.51, G5 = 783.99, G6 = 1567.98;

/** The sounds a person can choose (Settings → Agent Access → Approvals), the first the default. */
export const CHIMES = [
	{ id: "glass", label: "Glass", voice: GLASS, notes: [{ hz: A5, at: 0, level: 0.8 }, { hz: E6, at: 0.13, level: 0.65 }] },
	{ id: "bell", label: "Bell", voice: BELL, notes: [{ hz: C6, at: 0, level: 0.7 }] },
	{ id: "ding-dong", label: "Ding-dong", voice: GLASS, notes: [{ hz: E6, at: 0, level: 0.75 }, { hz: C6, at: 0.3, level: 0.7 }] },
	{ id: "arpeggio", label: "Arpeggio", voice: GLASS, notes: [{ hz: C6, at: 0, level: 0.6 }, { hz: E6, at: 0.085, level: 0.55 }, { hz: G6, at: 0.17, level: 0.5 }] },
	{ id: "marimba", label: "Marimba", voice: WOOD, notes: [{ hz: G5, at: 0, level: 0.9 }, { hz: C6, at: 0.12, level: 0.85 }] },
	{ id: "double-tap", label: "Double tap", voice: PURE, notes: [{ hz: D6, at: 0, level: 0.6 }, { hz: D6, at: 0.14, level: 0.5 }] },
	{ id: "ping", label: "Ping", voice: PURE, notes: [{ hz: E6, at: 0, level: 0.6 }] },
] as const satisfies readonly { id: string; label: string; voice: Voice; notes: readonly Note[] }[];
export type ChimeId = (typeof CHIMES)[number]["id"];
/** This device's choice of sound. */
export const CHIME_SOUND_KEY = "toolbelt.approval-chime-sound";
const chimeOf = (id: string) => CHIMES.find((c) => c.id === id) ?? CHIMES[0];

function note(c: AudioContext, out: AudioNode, voice: Voice, { hz, at, level }: Note, start: number) {
	const t = start + at;
	for (const p of voice.partials) {
		const osc = c.createOscillator();
		osc.type = "sine";
		osc.frequency.value = hz * p.ratio;
		const gain = c.createGain();
		gain.gain.setValueAtTime(0, t);
		gain.gain.linearRampToValueAtTime(level * p.level, t + voice.attack);
		gain.gain.exponentialRampToValueAtTime(0.0001, t + p.decay);
		osc.connect(gain).connect(out);
		osc.start(t);
		osc.stop(t + p.decay + 0.05);
	}
}

/** Plays a sound now, this device's choice unless one is named (Settings' Preview plays it whatever the switch says). */
export function playChime(id: string = readPersisted(CHIME_SOUND_KEY, CHIMES[0].id)) {
	const c = audio();
	if (!c) return;
	const sound = chimeOf(id);
	const play = () => {
		const now = c.currentTime + 0.02;
		const out = c.createGain();
		out.gain.value = 0.22;
		const soften = c.createBiquadFilter();
		soften.type = "lowpass";
		soften.frequency.value = 6000;
		out.connect(soften).connect(c.destination);
		for (const n of sound.notes) note(c, out, sound.voice, n, now);
	};
	if (c.state === "running") return play();
	// A context still waiting for the person's first touch resumes only then: too late to chime.
	const asked = Date.now();
	c.resume().then(() => Date.now() - asked < 1000 && play(), () => {});
}

const chimed = new Set<string>();
/** Chimes for an approval the first time its dialog appears in this view, if the switch is on. */
export function chimeFor(id: string) {
	if (chimed.has(id)) return;
	chimed.add(id);
	if (readPersisted(CHIME_KEY, true)) playChime();
}
