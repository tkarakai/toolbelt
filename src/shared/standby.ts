// The standby microphone (capability `ui.voice-standby`, docs/architecture.md): when ToolBelt
// listens for a plugin's call word with no conversation on, and what the person sees about it.
// Pure rules, shared by the main process (src/bun/standby.ts) and the renderer.
import type { VoiceStandbyState } from "./protocol";

/** What the helper sees (native/standby-mic.m). */
export type StandbyFacts = {
	/** A laptop's lid is closed: its own microphone is off in hardware. */
	lid: boolean;
	battery: boolean;
	/** The screen is locked, or another person's session is in front. */
	locked: boolean;
	permission: "allowed" | "unasked" | "denied";
	/** Other apps with a microphone open. */
	users: string[];
	inputs: StandbyInput[];
};
export type StandbyInput = { uid: string; name: string; /** CoreAudio's four letters: `bltn`, `usb `, `blue`, … */ transport: string };

/** The person's standby settings, kept in settings.json. */
export type StandbySettings = {
	/** Plugins the person let listen, by id. */
	allowed: string[];
	/** Listens on battery too. */
	battery: boolean;
	/** Paused until this time (ms since the epoch); null: until resumed. Absent: not paused. */
	pausedUntil?: number | null;
};
export const STANDBY_DEFAULTS: StandbySettings = { allowed: [], battery: false };

/** Saved standby settings, each field checked. */
export function standbySettings(saved: unknown): StandbySettings {
	const s = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
	return {
		allowed: Array.isArray(s.allowed) ? [...new Set(s.allowed.filter((p): p is string => typeof p === "string"))] : [],
		battery: s.battery === true,
		...(s.pausedUntil === null || Number.isFinite(s.pausedUntil) ? { pausedUntil: s.pausedUntil as number | null } : {}),
	};
}

/** What the person's screens show about standby (`standbyState`). */
export type StandbyView = {
	/** Plugins that asked to listen: `allowed` once the person said so. */
	plugins: { id: string; label: string; allowed: boolean }[];
	state: VoiceStandbyState;
	/** While paused: until when (null: until resumed). */
	until?: number | null;
	/** The microphone it listens with, or the paired device (`away`). */
	device?: string;
	/** A paired device listens in the Mac's place. */
	away?: true;
	/** While another app uses a microphone: which. */
	app?: string;
	battery: boolean;
};

export type StandbyRequest =
	| { operation: "read" }
	/** The person's answer to a plugin that asked, or taking it back in Settings. */
	| { operation: "allow"; plugin: string; on: boolean }
	/** `until`: ms since the epoch, or null until resumed. */
	| { operation: "pause"; until: number | null }
	/** The Mac listens from now on: a pause ends, and so does listening on a paired device. */
	| { operation: "resume" }
	| { operation: "setBattery"; on: boolean };

/** Inputs that aren't a microphone in the room, or that standing by would spoil. */
const NEVER = new Set([
	"virt", // another app's virtual device
	"grup", // an aggregate of others
	"blue", "blea", // a Bluetooth headset drops to call quality while its microphone is open
	"ccwd", "ccwl", // an iPhone as a microphone (Continuity)
	"airp",
]);

/** The microphone to stand by with: the Mac's own while its lid is open, else a wired one. */
export function standbyInput(facts: Pick<StandbyFacts, "lid" | "inputs">): StandbyInput | null {
	const usable = facts.inputs.filter((i) => !NEVER.has(i.transport));
	return (facts.lid ? undefined : usable.find((i) => i.transport === "bltn")) ?? usable.find((i) => i.transport !== "bltn") ?? null;
}

/** Whether ToolBelt listens now, or why not. The first that applies is the one the person reads. */
export function standbyState(o: { asked: boolean; allowed: boolean; settings: StandbySettings; facts: StandbyFacts | null; talking: boolean; now: number }): VoiceStandbyState {
	const { settings, facts } = o;
	if (!o.asked) return "off";
	if (!o.allowed) return "asking";
	if (pausedNow(settings, o.now)) return "paused";
	if (o.talking) return "talking";
	if (!facts) return "starting";
	if (facts.permission === "denied") return "not-allowed";
	if (facts.locked) return "locked";
	if (facts.battery && !settings.battery) return "battery";
	if (facts.users.length) return "in-use";
	if (!standbyInput(facts)) return facts.lid ? "lid-closed" : "no-microphone";
	return "listening";
}

export const pausedNow = (s: StandbySettings, now: number) => s.pausedUntil === null || (s.pausedUntil !== undefined && s.pausedUntil > now);

/**
 * The ear beside a composer's microphone, as this screen's device sees it. `on`: this device
 * listens; `elsewhere`: another does; `waits`: it listens again after the conversation; `idle`: a tap
 * makes it listen; `blocked`: it can't now, and the state says why; `starting`: about to say.
 */
export type StandbyEar = "on" | "elsewhere" | "waits" | "idle" | "blocked" | "starting";
/** `here`: on a paired device, whether its own microphone stands by; absent on the Mac. */
export function standbyEar(v: Pick<StandbyView, "state" | "away">, here?: "off" | "starting" | "on"): StandbyEar {
	if (here === "starting") return "starting";
	if (here === "on") return v.state === "talking" ? "waits" : "on";
	if (v.away) return "elsewhere";
	// A paired device can take over whatever holds the Mac back.
	if (here) return v.state === "listening" ? "elsewhere" : "idle";
	switch (v.state) {
		case "listening": return "on";
		case "talking": return "waits";
		case "paused": case "off": case "asking": return "idle";
		case "starting": return "starting";
		default: return "blocked";
	}
}

/** Tomorrow at 8 in the morning, for "until tomorrow". */
export function tomorrow(now: number): number {
	const d = new Date(now);
	d.setDate(d.getDate() + 1);
	d.setHours(8, 0, 0, 0);
	return d.getTime();
}

/** A state in the person's words: what it does, and why when it isn't listening. */
export function standbyWords(v: Pick<StandbyView, "state" | "app" | "device">): { title: string; detail?: string } {
	switch (v.state) {
		case "listening": return { title: "Listening for", ...(v.device ? { detail: v.device } : {}) };
		case "talking": return { title: "Talking", detail: "Listens again afterwards" };
		case "paused": return { title: "Paused" };
		case "battery": return { title: "Not listening", detail: "On battery" };
		case "locked": return { title: "Not listening", detail: "The Mac is locked" };
		case "in-use": return { title: "Not listening", detail: `${v.app ?? "Another app"} is using a microphone` };
		case "lid-closed": return { title: "Not listening", detail: "The lid is closed, which turns the Mac's microphone off" };
		case "no-microphone": return { title: "Not listening", detail: "No microphone to listen with" };
		case "not-allowed": return { title: "Not listening", detail: "macOS doesn't let ToolBelt use the microphone" };
		case "no-sound": return { title: "Not listening", detail: "No sound comes from the microphone" };
		case "asking": return { title: "Waiting for your OK" };
		case "starting": return { title: "Starting" };
		case "off": return { title: "Off" };
	}
}
