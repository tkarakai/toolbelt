// Standing by for a call word (capability `ui.voice-standby`): plugins ask, the person allows each
// once, and this opens the microphone only while the rules in src/shared/standby.ts say so. The
// audio goes to the plugins allowed, which decide what a call is; ToolBelt shows that it listens,
// whatever the plugin shows, and the person can pause it from the menu bar.
import type { PluginHost } from "./host";
import type { StandbyMic, StandbyMicEvents } from "./standby-mic";
import type { VoiceStandbyState } from "../shared/protocol";
import { pausedNow, standbyInput, standbyState, type StandbyFacts, type StandbyRequest, type StandbySettings, type StandbyView } from "../shared/standby";

/** How long the helper waits before it's started again, once it ended by itself (ms). */
const RETRY_MS = 10_000;
/** An open microphone that sends nothing, or only zeros, for this long gives no sound (ms). */
export const STANDBY_SILENT_MS = 6000;
/** ...and is tried again after this long (ms). */
const REOPEN_MS = 30_000;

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
	/** This build has no helper: there's nothing to listen with. */
	private missing = false;
	private told = new Map<string, string>();

	constructor(
		private readonly o: {
			host: Pick<PluginHost, "standbyState" | "standbyAudio">;
			settings(): StandbySettings;
			save(settings: StandbySettings): void;
			start(on: StandbyMicEvents): StandbyMic | null;
			changed(view: StandbyView): void;
			log?(line: string): void;
			now?(): number;
			silentMs?: number;
		},
	) {}

	private now = () => this.o.now?.() ?? Date.now();
	private allowed = (plugin: string) => this.o.settings().allowed.includes(plugin);
	private listeners = () => [...this.asked.keys()].filter(this.allowed);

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
		this.update();
	}

	handle(request: StandbyRequest): StandbyView {
		const s = this.o.settings();
		const { pausedUntil: _, ...unpaused } = s;
		if (request.operation === "allow" && typeof request.plugin === "string") {
			const allowed = s.allowed.filter((p) => p !== request.plugin);
			this.o.save({ ...s, allowed: request.on ? [...allowed, request.plugin] : allowed });
			// "Not now" is an answer: the plugin hears `off`, and asks again when the person does.
			if (!request.on && this.asked.delete(request.plugin)) this.tell(request.plugin, "off");
		} else if (request.operation === "pause" && (request.until === null || Number.isFinite(request.until))) this.o.save({ ...s, pausedUntil: request.until });
		else if (request.operation === "resume") this.o.save(unpaused);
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
			...(state === "listening" && input ? { device: input.name } : {}),
			...(state === "in-use" && this.facts?.users[0] ? { app: this.facts.users[0] } : {}),
			battery: s.battery,
		};
	}

	private state(plugin?: string): VoiceStandbyState {
		const asked = plugin ? this.asked.has(plugin) : this.asked.size > 0;
		const allowed = plugin ? this.allowed(plugin) : this.listeners().length > 0;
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
		const s = this.o.settings();
		const wanted = this.listeners().length > 0 && !pausedNow(s, this.now());
		if (wanted && !this.mic && !this.retry && !this.missing) this.startMic();
		if (!wanted) this.stopMic();
		if (this.listeners().length > 0 && !this.tick) this.tick = setInterval(() => this.check(), 1000);
		else if (this.listeners().length === 0) this.tick = void clearInterval(this.tick);
		(this.tick as { unref?: () => void } | undefined)?.unref?.();

		const uid = this.state() === "listening" ? standbyInput(this.facts!)!.uid : null;
		if (uid !== this.open && !this.silentSince) {
			this.open = uid;
			this.soundAt = this.now();
			if (uid) this.mic?.open(uid);
			else this.mic?.close();
		}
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
		if (this.silentSince && now - this.silentSince > REOPEN_MS) this.silentSince = 0;
		else if (this.open && now - this.soundAt > (this.o.silentMs ?? STANDBY_SILENT_MS)) {
			this.mic?.close();
			this.open = null;
			this.silentSince = now;
		}
		this.update();
	}

	private audio(pcm: string) {
		if (!this.open) return;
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
