// Standing by for a call word (capability `ui.voice-standby`): plugins ask, the person allows each
// once, and this opens the microphone only while the rules in src/shared/standby.ts say so. The
// audio goes to the plugins allowed, which decide what a call is; ToolBelt shows that it listens,
// whatever the plugin shows, and the person can pause it from the menu bar. A paired device can listen
// in the Mac's place while ToolBelt is open on it: its page sends the audio (`listen`, `message`).
import type { PluginHost } from "./host";
import type { StandbyMic, StandbyMicEvents } from "./standby-mic";
import type { VoiceStandbyState } from "../shared/protocol";
import { validateVoicePcm } from "../shared/validation";
import { pausedNow, standbyInput, standbyState, type StandbyFacts, type StandbyRequest, type StandbySettings, type StandbyView } from "../shared/standby";

/** How long the helper waits before it's started again, once it ended by itself (ms). */
const RETRY_MS = 10_000;
/** An open microphone that sends nothing, or only zeros, for this long gives no sound (ms). */
export const STANDBY_SILENT_MS = 6000;
/** ...and is tried again after this long (ms). */
const REOPEN_MS = 30_000;
/** A device that listens and sends nothing for this long isn't listening any more (ms): its page was put away, or its connection hangs. */
export const STANDBY_AWAY_MS = 10_000;
/** ...and waits this long for its plugins to ask again after they, or ToolBelt, restarted (ms). */
export const STANDBY_ABSENT_MS = 20_000;

/** How loud a chunk of PCM16 (base64) is, in tenths from 0 to 1: the scale a conversation's level has. */
export function pcmLevel(pcm: string): number {
	const bytes = Buffer.from(pcm, "base64");
	const n = bytes.length >> 1;
	let sum = 0;
	for (let i = 0; i < n; i++) sum += (bytes.readInt16LE(i * 2) / 32768) ** 2;
	return n ? Math.round(Math.min(1, Math.sqrt(sum / n) * 8) * 10) / 10 : 0;
}

type Asked = { surface: string; composer: string; label: string };

export class Standby {
	private asked = new Map<string, Asked>();
	private talking = new Set<string>();
	private facts: StandbyFacts | null = null;
	private mic: StandbyMic | null = null;
	/** The microphone open now, by uid. */
	private open: string | null = null;
	private soundAt = 0;
	private silentSince = 0;
	private retry: ReturnType<typeof setTimeout> | undefined;
	private tick: ReturnType<typeof setInterval> | undefined;
	private shown = "";
	private level = 0;
	/** This build has no helper: there's nothing to listen with. */
	private missing = false;
	private told = new Map<string, string>();
	/**
	 * The paired device listening instead of the Mac, by its connection. The person's tap there
	 * allows the plugins it named, for as long as it listens.
	 */
	private away: { view: object; name: string; plugins: Set<string> } | null = null;
	private awayAt = 0;
	/** When one of its plugins last asked. */
	private wantedAt = 0;

	constructor(
		private readonly o: {
			host: Pick<PluginHost, "standbyState" | "standbyAudio">;
			settings(): StandbySettings;
			save(settings: StandbySettings): void;
			start(on: StandbyMicEvents): StandbyMic | null;
			changed(view: StandbyView): void;
			/** A device's page listens no more, without having asked: why, for the person. */
			ended?(view: object, why: string): void;
			/** How loud the Mac's microphone is (0–1, in tenths), whenever that changes: the ear moves with it. */
			level?(level: number): void;
			log?(line: string): void;
			now?(): number;
			silentMs?: number;
		},
	) {}

	private now = () => this.o.now?.() ?? Date.now();
	private allowed = (plugin: string) => this.o.settings().allowed.includes(plugin);
	private listeners = () => [...this.asked.keys()].filter((p) => this.allowed(p) || this.away?.plugins.has(p));

	/** A plugin asks to stand by (`voice-standby`), or stops (null; also when it stops running). */
	request(plugin: string, asked: Asked | null) {
		if (asked) this.asked.set(plugin, asked);
		else if (!this.asked.delete(plugin)) return;
		this.told.delete(plugin);
		this.update();
	}

	/** A conversation got its first microphone audio, or ended: standby waits meanwhile, on any device. */
	conversation(plugin: string, on: boolean) {
		if (on) this.talking.add(plugin);
		else this.talking.delete(plugin);
		this.awayAt = this.now();
		this.update();
	}

	/** The person tapped Listen on a paired device: it listens from now on, and the Mac's microphone closes. */
	listen(view: object, name: string, plugins: unknown): { ok: true } | { refused: string } {
		if (!Array.isArray(plugins) || !plugins.length || plugins.length > 100 || !plugins.every((p) => typeof p === "string")) return { refused: "no plugin waits for a call" };
		if (this.away && this.away.view !== view) this.leave(`Moved to ${name}`);
		this.away = { view, name, plugins: new Set(plugins as string[]) };
		this.awayAt = this.wantedAt = this.now();
		this.update();
		return { ok: true };
	}

	/** Stopped on that device, or its page is gone: the Mac listens again, where it may. */
	unlisten(view: object) {
		if (this.away?.view !== view) return;
		this.away = null;
		this.update();
	}

	/** A device's `standbyAudio` or `standbyStop` message; only the one that listens is heard. */
	message(view: object, name: string, payload: unknown) {
		if (this.away?.view !== view) return;
		if (name === "standbyStop") return this.unlisten(view);
		const pcm = (payload as { pcm?: unknown } | null)?.pcm;
		try {
			validateVoicePcm(pcm);
		} catch {
			return; // a malformed chunk from a view is dropped, as in a conversation
		}
		this.awayAt = this.now();
		if (this.talking.size) return;
		for (const plugin of this.listeners()) this.o.host.standbyAudio(plugin, pcm as string, this.away.name);
	}

	/** The device's page that listens, if one does: a call opens there. */
	listening = (): object | null => this.away?.view ?? null;

	private wanted = () => [...(this.away?.plugins ?? [])].some((p) => this.asked.has(p));

	private leave(why: string) {
		const view = this.away?.view;
		this.away = null;
		if (view) this.o.ended?.(view, why);
	}

	handle(request: StandbyRequest): StandbyView {
		const s = this.o.settings();
		const { pausedUntil: _, ...unpaused } = s;
		if (request.operation === "allow" && typeof request.plugin === "string") {
			const allowed = s.allowed.filter((p) => p !== request.plugin);
			this.o.save({ ...s, allowed: request.on ? [...allowed, request.plugin] : allowed });
			// "Not now" is an answer: the plugin hears `off`, and asks again when the person does.
			if (!request.on && this.asked.delete(request.plugin)) this.tell(request.plugin, "off");
			if (this.away && !this.wanted()) this.leave("Turned off on the Mac");
		} else if (request.operation === "pause" && (request.until === null || Number.isFinite(request.until))) {
			this.o.save({ ...s, pausedUntil: request.until });
			this.leave("Paused on the Mac");
		}
		else if (request.operation === "resume") {
			this.o.save(unpaused);
			this.leave("Moved to the Mac");
		}
		else if (request.operation === "setBattery") this.o.save({ ...s, battery: request.on === true });
		this.update();
		return this.view();
	}

	view(): StandbyView {
		const s = this.o.settings();
		const state = this.state();
		const input = this.facts && standbyInput(this.facts);
		return {
			plugins: [...this.asked].map(([id, a]) => ({ id, label: a.label, allowed: this.allowed(id) })),
			state,
			...(state === "paused" ? { until: s.pausedUntil ?? null } : {}),
			...(this.away ? { device: this.away.name, away: true as const } : state === "listening" && input ? { device: input.name } : {}),
			...(state === "in-use" && this.facts?.users[0] ? { app: this.facts.users[0] } : {}),
			battery: s.battery,
		};
	}

	private state(plugin?: string): VoiceStandbyState {
		const asked = plugin ? this.asked.has(plugin) : this.asked.size > 0;
		const allowed = plugin ? this.allowed(plugin) : this.listeners().length > 0;
		// The Mac's lock, battery and pause are about its own microphone; this one is in the person's hand.
		if (this.away && (plugin ? this.listeners().includes(plugin) : true)) return this.talking.size ? "talking" : this.wanted() ? "listening" : "starting";
		if (this.missing && asked && allowed) return "no-microphone";
		const state = standbyState({ asked, allowed, settings: this.o.settings(), facts: this.facts, talking: this.talking.size > 0, now: this.now() });
		return state === "listening" && this.silentSince ? "no-sound" : state;
	}

	private tell(plugin: string, state: VoiceStandbyState) {
		const until = state === "paused" ? (this.o.settings().pausedUntil ?? undefined) : undefined;
		const key = `${state} ${until ?? ""}`;
		if (this.told.get(plugin) === key) return;
		this.told.set(plugin, key);
		this.o.host.standbyState(plugin, state, until);
	}

	/** Opens or closes the microphone as the rules say, and tells everyone what changed. */
	private update() {
		const wanted = !this.away && this.listeners().length > 0 && !pausedNow(this.o.settings(), this.now());
		if (wanted && !this.mic && !this.retry && !this.missing) this.startMic();
		if (!wanted) this.stopMic();
		const watching = !!this.away || this.listeners().length > 0;
		if (watching && !this.tick) this.tick = setInterval(() => this.check(), 1000);
		else if (!watching) this.tick = void clearInterval(this.tick);
		(this.tick as { unref?: () => void } | undefined)?.unref?.();

		const uid = !this.away && this.state() === "listening" ? standbyInput(this.facts!)!.uid : null;
		if (uid !== this.open && !this.silentSince) {
			this.open = uid;
			this.soundAt = this.now();
			if (uid) this.mic?.open(uid);
			else this.mic?.close();
		}
		if (!this.open) this.setLevel(0);
		for (const plugin of this.asked.keys()) this.tell(plugin, this.state(plugin));
		const view = this.view();
		const shown = JSON.stringify(view);
		if (shown === this.shown) return;
		this.shown = shown;
		this.o.log?.(`standby: ${view.state}${view.device ? ` with ${view.device}` : ""}${view.app ? ` (${view.app})` : ""}`);
		this.o.changed(view);
	}

	/** Once a second: a pause that ran out, and a microphone that gives no sound. */
	private check() {
		const now = this.now();
		if (this.away && !this.talking.size && now - this.awayAt > STANDBY_AWAY_MS) this.leave("No sound came from it");
		if (this.wanted()) this.wantedAt = now;
		else if (this.away && now - this.wantedAt > STANDBY_ABSENT_MS) this.leave("Nothing waits for a call any more");
		if (this.silentSince && now - this.silentSince > REOPEN_MS) this.silentSince = 0;
		else if (this.open && now - this.soundAt > (this.o.silentMs ?? STANDBY_SILENT_MS)) {
			this.mic?.close();
			this.open = null;
			this.silentSince = now;
		}
		this.update();
	}

	private setLevel(level: number) {
		if (level === this.level) return;
		this.level = level;
		this.o.level?.(level);
	}

	private audio(pcm: string) {
		if (!this.open) return;
		if (this.o.level) this.setLevel(pcmLevel(pcm));
		// macOS gives exact zeros, not an error, for a microphone it withholds.
		if (/[^A=]/.test(pcm)) this.soundAt = this.now();
		for (const plugin of this.listeners()) this.o.host.standbyAudio(plugin, pcm);
	}

	private startMic() {
		this.mic = this.o.start({
			facts: (facts) => {
				// A different set of microphones, or a new permission, is worth another try at once.
				if (JSON.stringify([facts.inputs, facts.permission, facts.lid]) !== JSON.stringify([this.facts?.inputs, this.facts?.permission, this.facts?.lid])) this.silentSince = 0;
				this.facts = facts;
				this.update();
			},
			audio: (pcm) => this.audio(pcm),
			failed: (uid, status) => {
				this.o.log?.(`standby: ${uid} couldn't be opened (${status})`);
				if (this.open !== uid) return;
				this.open = null;
				this.silentSince = this.now();
				this.update();
			},
			gone: () => {
				this.o.log?.("standby: the helper ended; starting it again");
				this.mic = this.open = this.facts = null;
				this.retry = setTimeout(() => {
					this.retry = undefined;
					this.update();
				}, RETRY_MS);
				(this.retry as { unref?: () => void }).unref?.();
				this.update();
			},
		});
		if (this.mic) return;
		this.missing = true;
		this.o.log?.("standby: no helper in this build");
	}

	private stopMic() {
		clearTimeout(this.retry);
		this.retry = undefined;
		this.mic?.stop();
		this.mic = this.open = this.facts = null;
		this.silentSince = 0;
	}

	stop() {
		clearInterval(this.tick);
		this.tick = undefined;
		this.stopMic();
	}
}
