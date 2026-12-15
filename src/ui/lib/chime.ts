// The chime that draws the person to an agent's approval dialog (docs/agent-interface.md,
// Approvals): two soft rising bell tones synthesized with Web Audio, so there is no sound file to
// ship. Each view (the Mac's window, each paired device) plays it once per approval when the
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

/** One bell tone: a sine with a quiet octave and twelfth, a quick attack and a long, soft decay. */
function tone(c: AudioContext, out: AudioNode, frequency: number, at: number, level: number) {
	const partials: [number, number, number][] = [
		[1, 1, 1.1], // ratio, relative level, decay (s)
		[2, 0.18, 0.5],
		[3, 0.05, 0.3],
	];
	for (const [ratio, rel, decay] of partials) {
		const osc = c.createOscillator();
		osc.type = "sine";
		osc.frequency.value = frequency * ratio;
		const gain = c.createGain();
		gain.gain.setValueAtTime(0, at);
		gain.gain.linearRampToValueAtTime(level * rel, at + 0.006);
		gain.gain.exponentialRampToValueAtTime(0.0001, at + decay);
		osc.connect(gain).connect(out);
		osc.start(at);
		osc.stop(at + decay + 0.05);
	}
}

/** Plays the chime now (Settings' Preview plays it whatever the switch says). */
export function playChime() {
	const c = audio();
	if (!c) return;
	const play = () => {
		const now = c.currentTime + 0.02;
		const out = c.createGain();
		out.gain.value = 0.22;
		const soften = c.createBiquadFilter();
		soften.type = "lowpass";
		soften.frequency.value = 6000;
		out.connect(soften).connect(c.destination);
		tone(c, out, 880, now, 0.8); // A5
		tone(c, out, 1318.51, now + 0.13, 0.65); // E6, a fifth above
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
