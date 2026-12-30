// Voice conversations (capability `ui.voice`, docs/plugins.md "Voice"): this view's microphone and
// speaker for one plugin's voice session at a time. The microphone streams 16 kHz PCM16 to the
// host in 60 ms chunks; the plugin's audio plays through Web Audio (echo cancellation removes Web
// Audio playback from the microphone, not an <audio> element's), quieter while ducked.
import { useSyncExternalStore } from "react";
import type { VoiceToView } from "../../shared/rpc";
import { toast } from "sonner";
import { inApp } from "./device";
import { audio, type Mic, MicWatch, NeedsTap, openMic } from "./microphone";
import { onVoice, rpc } from "./store";

/** Where a plugin's microphone is: held by this view, or another (named), per composer. */
type Held = { surface: string; composer: string; session: string; device: string | null };
type Mine = { plugin: string; surface: string; composer: string; session: string | null; phase: "starting" | "on"; muted?: boolean };
type State = { mine: Mine | null; held: Record<string, Held> };
let state: State = { mine: null, held: {} };
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
	state = { ...state, ...next };
	listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

/** What a composer's voice is doing on this view: talking here (muted or not), starting, or held elsewhere. */
export type VoiceHere = { mine: boolean; starting: boolean; muted: boolean; elsewhere: string | null };
const none: VoiceHere = { mine: false, starting: false, muted: false, elsewhere: null };
const cache = new Map<string, VoiceHere>();
export function useVoice(plugin: string, surface: string, composer: string): VoiceHere {
	return useSyncExternalStore(subscribe, () => {
		const m = state.mine;
		const mine = !!m && m.plugin === plugin && m.surface === surface && m.composer === composer;
		const h = state.held[plugin];
		const elsewhere = !mine && h && h.surface === surface && h.composer === composer ? (h.device ?? "another screen") : null;
		if (!mine && !elsewhere) return none;
		const muted = mine && !!m!.muted;
		const k = `${plugin}\n${surface}\n${composer}\n${mine}\n${m?.phase}\n${muted}\n${elsewhere}`;
		let v = cache.get(k);
		if (!v) cache.set(k, (v = { mine, starting: mine && m!.phase === "starting", muted, elsewhere }));
		return v;
	});
}
/** Whether this plugin's microphone is open anywhere (its sidebar item shows it). */
export function useVoiceOn(plugin: string): boolean {
	return useSyncExternalStore(subscribe, () => state.mine?.plugin === plugin || !!state.held[plugin]);
}
/** Whether this view is talking to a plugin right now (Esc ends it first). */
export const talkingTo = (plugin: string) => state.mine?.plugin === plugin;

// ── levels: the microphone's while listening, the voice's while speaking ──
let micLevel = 0;
let outLevel = 0;
const levelListeners = new Set<() => void>();
let levelTimer: ReturnType<typeof setInterval> | null = null;
/** A 0–1 level for the strip's bars, refreshed about 15 times a second while a session is on. */
export function useVoiceLevel(): number {
	return useSyncExternalStore(
		(l) => (levelListeners.add(l), () => void levelListeners.delete(l)),
		() => Math.round(Math.min(1, Math.max(micLevel, outLevel)) * 20) / 20,
	);
}

const toBase64 = (pcm: Int16Array) => {
	const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
	let s = "";
	for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(s);
};
const fromBase64 = (b64: string) => {
	const s = atob(b64);
	const bytes = new Uint8Array(s.length);
	for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
	return new Int16Array(bytes.buffer, 0, bytes.length >> 1);
};

/** Plays clips back to back through one gain node, and says when each finished or was cut. */
class Player {
	private gain: GainNode | null = null;
	private analyser: AnalyserNode | null = null;
	private next = 0;
	private sources = new Map<AudioBufferSourceNode, string>();
	private clips = new Map<string, { startedAt?: number; last: boolean; pending: number }>();
	constructor(private readonly report: (clip: string, outcome: "played" | "stopped", startedAt: number | undefined) => void) {}
	private out() {
		const c = audio();
		if (!this.gain || this.gain.context !== c) {
			this.gain = c.createGain();
			this.analyser = c.createAnalyser();
			this.analyser.fftSize = 512;
			this.gain.connect(this.analyser);
			this.gain.connect(c.destination);
		}
		return this.gain;
	}
	push(clip: string, pcm: Int16Array, rate: number, last: boolean) {
		const c = audio();
		const entry = this.clips.get(clip) ?? { last: false, pending: 0 };
		this.clips.set(clip, entry);
		entry.last ||= last;
		if (!pcm.length) {
			if (entry.last && !entry.pending) this.finish(clip, "played");
			return;
		}
		const buf = c.createBuffer(1, pcm.length, rate);
		const ch = buf.getChannelData(0);
		for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i]! / 32768;
		const now = c.currentTime;
		// A small jitter buffer when starting from silence.
		if (this.next < now) this.next = now + (this.sources.size ? 0.03 : 0.05);
		const src = c.createBufferSource();
		src.buffer = buf;
		src.connect(this.out());
		src.start(this.next);
		entry.startedAt ??= Date.now() + (this.next - now) * 1000;
		entry.pending++;
		this.next += buf.duration;
		this.sources.set(src, clip);
		src.onended = () => {
			this.sources.delete(src);
			entry.pending--;
			if (entry.last && entry.pending === 0) this.finish(clip, "played");
			if (!this.sources.size) this.next = 0;
		};
	}
	private finish(clip: string, outcome: "played" | "stopped") {
		const entry = this.clips.get(clip);
		if (!entry) return;
		this.clips.delete(clip);
		this.report(clip, outcome, entry.startedAt !== undefined && entry.startedAt <= Date.now() ? entry.startedAt : undefined);
	}
	/** Quieter while someone talks over it (0.2 ≈ −14 dB), back to full after. */
	duck(on: boolean) {
		const g = this.out().gain;
		const t = audio().currentTime;
		g.cancelScheduledValues(t);
		g.setTargetAtTime(on ? 0.2 : 1, t, on ? 0.03 : 0.12);
	}
	/** Stop now and drop what's queued; every clip not finished is reported cut short. */
	flush() {
		for (const s of this.sources.keys())
			try {
				s.onended = null;
				s.stop();
			} catch {}
		this.sources.clear();
		this.next = 0;
		if (this.gain) this.gain.gain.value = 1;
		for (const clip of [...this.clips.keys()]) this.finish(clip, "stopped");
	}
	level() {
		if (!this.analyser || !this.sources.size) return 0;
		const data = new Uint8Array(this.analyser.fftSize);
		this.analyser.getByteTimeDomainData(data);
		let e = 0;
		for (const v of data) e += ((v - 128) / 128) ** 2;
		return Math.min(1, Math.sqrt(e / data.length) * 4);
	}
}

/** Short tones: rising when a conversation opens, falling when it closes. */
function earcon(kind: "open" | "close") {
	try {
		const c = audio();
		const notes = kind === "open" ? [660, 880] : [700, 520];
		const t = c.currentTime + 0.02;
		notes.forEach((f, i) => {
			const o = c.createOscillator();
			const g = c.createGain();
			o.type = "sine";
			o.frequency.value = f;
			g.gain.setValueAtTime(0, t + i * 0.11);
			g.gain.linearRampToValueAtTime(0.12, t + i * 0.11 + 0.015);
			g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.11 + 0.16);
			o.connect(g).connect(c.destination);
			o.start(t + i * 0.11);
			o.stop(t + i * 0.11 + 0.18);
		});
	} catch {}
}

// ── the session this view holds ──
const CHUNK = 960; // 60 ms at 16 kHz
let mic: Mic | null = null;
let watch: MicWatch | null = null;
let reopening = false;
let player: Player | null = null;
let pending: Int16Array[] = []; // captured before the host answered with a session
let chunk = new Int16Array(CHUNK);
let filled = 0;
let wake: { release(): Promise<void> } | null = null;
/** The screen stays on while talking (a phone's would lock), but not while muted. */
function holdAwake(session: string) {
	void (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock
		?.request("screen")
		.then((w) => (state.mine?.session === session && !state.mine.muted && !wake ? (wake = w) : void w.release()))
		.catch(() => {});
}
function letSleep() {
	void wake?.release().catch(() => {});
	wake = null;
}

function sendChunk(pcm: Int16Array) {
	const s = state.mine?.session;
	if (!s) {
		if (pending.length < 100) pending.push(pcm); // about 6 s
		return;
	}
	rpc.send.voiceAudio({ session: s, pcm: toBase64(pcm) });
}
function onFrame(frame: Float32Array, rms: number) {
	watch?.frame();
	if (state.mine?.muted) return;
	micLevel = Math.min(1, rms * 8);
	for (let i = 0; i < frame.length; i++) {
		chunk[filled++] = Math.max(-32768, Math.min(32767, Math.round(frame[i]! * 32767)));
		if (filled === CHUNK) {
			sendChunk(chunk);
			chunk = new Int16Array(CHUNK);
			filled = 0;
		}
	}
}

function teardown(tone: boolean) {
	mic?.close();
	mic = null;
	watch = null;
	reopening = false;
	player?.flush();
	player = null;
	pending = [];
	filled = 0;
	micLevel = outLevel = 0;
	if (levelTimer) clearInterval(levelTimer);
	levelTimer = null;
	levelListeners.forEach((l) => l());
	letSleep();
	if (tone) earcon("close");
	set({ mine: null });
}

/**
 * The microphone is open but no audio comes from it (an iPhone can do this after the page was put
 * away): open it again on a new audio context, once; if that doesn't help, end and say so.
 */
async function checkMic(session: string) {
	const current = () => state.mine?.session === session;
	const todo = watch?.check(reopening || !!state.mine?.muted);
	if (!todo) return;
	const giveUp = () => {
		stopVoice("lost");
		toast.error("No sound is coming from the microphone. Close ToolBelt and open it again, then try once more.");
	};
	if (todo === "give-up") return giveUp();
	reopening = true;
	// What's queued plays on the context that's going away.
	player?.flush();
	mic?.close();
	mic = null;
	try {
		const next = await openMic(onFrame, () => stopVoice("lost"), true);
		if (!current()) return next.close();
		mic = next;
		if (state.mine?.muted) mic.mute(true);
	} catch {
		if (current()) giveUp();
		return;
	}
	reopening = false;
	filled = 0;
	watch?.restart();
}

/** Why the microphone couldn't open, for the person. */
function micProblem(error: unknown) {
	const name = (error as { name?: string })?.name;
	if (name === "NotAllowedError" || name === "SecurityError")
		return inApp
			? "ToolBelt isn't allowed to use the microphone. Allow it in System Settings → Privacy & Security → Microphone."
			: "This browser isn't allowed to use the microphone. Allow it in the site's settings, then try again.";
	if (name === "NotFoundError") return "No microphone found.";
	return "The microphone couldn't be opened.";
}

/**
 * What came of starting: talking (`on`), not (`off`: refused, or the microphone failed, which the
 * person was told), or, for an unprompted start, held back until the person taps (`tap`).
 */
export type VoiceStart = "on" | "off" | "tap";

/**
 * The person tapped a composer's microphone: open it here and start a session. `unprompted`
 * starts without a tap (the voice link): where the browser wants one first, nothing is said and
 * it answers `tap`, for the caller to ask for one. `called`: the call word started it, so its tone
 * is left out while the person is already saying what they want.
 */
export async function startVoice(plugin: string, surface: string, composer: string, { unprompted = false, called = false } = {}): Promise<VoiceStart> {
	if (state.mine) {
		if (state.mine.plugin === plugin && state.mine.surface === surface && state.mine.composer === composer) return "on";
		stopVoice();
	}
	const mine: Mine = { plugin, surface, composer, session: null, phase: "starting" };
	set({ mine });
	try {
		mic = await openMic(onFrame, () => stopVoice("lost"), unprompted);
	} catch (error) {
		if (state.mine === mine) set({ mine: null });
		// Without a tap, a refusal is usually the browser wanting one; a tap asks again and says why.
		const name = (error as { name?: string })?.name;
		if (unprompted && (error instanceof NeedsTap || name === "NotAllowedError" || name === "SecurityError")) return "tap";
		toast.error(micProblem(error));
		return "off";
	}
	if (state.mine !== mine) {
		mic?.close();
		return "off";
	}
	let started: Awaited<ReturnType<typeof rpc.request.voiceStart>>;
	try {
		started = await rpc.request.voiceStart({ plugin, surface, composer });
	} catch {
		started = { refused: "ToolBelt couldn't start talking" };
	}
	if (state.mine !== mine) {
		if ("session" in started) rpc.send.voiceStop({ session: started.session, reason: "person" });
		return "off";
	}
	if ("refused" in started) {
		teardown(false);
		toast.error(`Can't talk: ${started.refused}.`);
		return "off";
	}
	const session = started.session;
	player = new Player((clip, outcome, startedAt) => rpc.send.voicePlayed({ session, clip, outcome, startedAt, endedAt: Date.now(), at: Date.now() }));
	set({ mine: { ...mine, session, phase: "on" } });
	for (const p of pending) sendChunk(p);
	pending = [];
	if (!called || micLevel < 0.1) earcon("open");
	levelTimer = setInterval(() => {
		outLevel = player?.level() ?? 0;
		micLevel *= 0.85;
		levelListeners.forEach((l) => l());
		void checkMic(session);
	}, 66);
	watch = new MicWatch();
	holdAwake(session);
	return "on";
}

/** Mute or unmute this view's microphone; the conversation stays on. */
export function muteVoice(on: boolean) {
	const m = state.mine;
	if (!m?.session || !!m.muted === on) return;
	mic?.mute(on);
	watch?.restart();
	filled = 0; // a partial chunk from before muting isn't sent after it
	micLevel = 0;
	set({ mine: { ...m, muted: on } });
	if (on) letSleep();
	else holdAwake(m.session);
	rpc.send.voiceMute({ session: m.session, on });
}

/** End this view's session: the person ended it (End, Esc), or the microphone went away. */
export function stopVoice(reason: "person" | "lost" = "person") {
	const m = state.mine;
	if (!m) return;
	if (m.session) rpc.send.voiceStop({ session: m.session, reason });
	teardown(true);
}

/** Voice messages from the host. */
function onVoiceMessage(m: VoiceToView) {
	if (m.op === "held") {
		const held = { ...state.held };
		if (m.session) held[m.plugin] = { surface: m.surface, composer: m.composer, session: m.session, device: m.device };
		else delete held[m.plugin];
		set({ held });
		return;
	}
	if (!state.mine?.session || m.session !== state.mine.session) return;
	if (m.op === "audio") player?.push(m.clip, fromBase64(m.pcm), m.rate, !!m.last);
	else if (m.op === "duck") player?.duck(m.on);
	else if (m.op === "flush") player?.flush();
	else if (m.op === "end") {
		teardown(true);
		// The host ended it: it moved to another device, or no sound came from the microphone.
		if (m.why) toast(`${m.why}.`);
	}
}

// A page that's hidden (a phone locking) loses its microphone: say so rather than go quiet.
if (typeof document !== "undefined")
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden" && state.mine && !inApp) stopVoice("lost");
	});
onVoice(onVoiceMessage);
