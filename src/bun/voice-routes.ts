// Voice sessions (capability `ui.voice`) and the views holding them: the app's window, popover and
// paired devices (src/bun/index.ts) and the browser preview's tabs (scripts/preview.ts) route the
// same way. A session belongs to the view that tapped the microphone: its audio, ducking, flushing
// and end go there alone, and only that view may send audio, playback reports or a stop for it.
// Every view hears `held` when a plugin's microphone is taken or released, and a view that connects
// later hears where it is held. Tapping the microphone where another view holds it moves the
// session (PluginHost.voiceStart): the other view hears `end` with why.
import type { PersonActor, PluginHost, VoiceOut } from "./host";
import { VOICE_RATE, voiceDevice } from "./host";
import type { VoiceToView } from "../shared/rpc";
import type { VoiceStopReason } from "../shared/protocol";

type Held<V> = { view: V; plugin: string; surface: string; composer: string; device: string };

export class VoiceRoutes<V> {
  private sessions = new Map<string, Held<V>>();

  constructor(
    private readonly host: Pick<PluginHost, "voiceStart" | "voiceOwner">,
    private readonly opts: {
      /** Send to one view, if it's still connected. */
      send(view: V, message: VoiceToView): void;
      /** Send to every view. */
      broadcast(message: VoiceToView): void;
    },
  ) {}

  /** The `voiceStart` request from `view` (acting as `actor`). */
  start(view: V, actor: PersonActor, params: { plugin: string; surface: string; composer: string }): { session: string; rate: number } | { refused: string } {
    const { plugin, surface, composer } = params ?? ({} as typeof params);
    if (typeof plugin !== "string" || typeof surface !== "string" || typeof composer !== "string") return { refused: "that isn't a composer" };
    let started: { session: string } | { refused: string };
    try {
      started = this.host.voiceStart(plugin, surface, composer, actor);
    } catch (error) {
      return { refused: error instanceof Error ? error.message : String(error) };
    }
    if ("refused" in started) return started;
    this.sessions.set(started.session, { view, plugin, surface, composer, device: voiceDevice(actor) });
    this.opts.broadcast({ op: "held", plugin, surface, composer, session: started.session, device: voiceDevice(actor) });
    return { session: started.session, rate: VOICE_RATE };
  }

  /** A view's `voiceAudio`, `voicePlayed`, `voiceMute` or `voiceStop` message; others' sessions are ignored. */
  message(view: V, name: string, payload: unknown) {
    const p = payload as Record<string, unknown> | null;
    if (!p || typeof p !== "object" || typeof p.session !== "string") return;
    const session = p.session;
    if (this.sessions.get(session)?.view !== view) return;
    const owner = this.host.voiceOwner(session);
    if (name === "voiceAudio") {
      if (typeof p.pcm !== "string") return;
      try {
        owner?.voiceAudio(session, p.pcm);
      } catch {} // a malformed chunk from a view is dropped, not the plugin's fault
    } else if (name === "voicePlayed") {
      const { clip, outcome, startedAt, endedAt, at } = p;
      if (typeof clip !== "string" || (outcome !== "played" && outcome !== "stopped") || typeof endedAt !== "number" || typeof at !== "number" || !Number.isFinite(endedAt) || !Number.isFinite(at)) return;
      // Onto this Mac's clock: a phone's clock can be off by seconds.
      const skew = Date.now() - at;
      owner?.voicePlayed(session, clip, outcome, typeof startedAt === "number" && Number.isFinite(startedAt) ? Math.round(startedAt + skew) : undefined, Math.round(endedAt + skew));
    } else if (name === "voiceMute") {
      if (typeof p.on === "boolean") owner?.voiceMute(session, p.on);
    } else if (name === "voiceStop") {
      owner?.voiceStop(session, p.reason === "lost" ? "lost" : "person");
      this.release(session);
    }
  }

  /** The plugin's voice message (host listener `voice`): to the view holding the session. */
  fromPlugin(message: VoiceOut) {
    const held = this.sessions.get(message.session);
    if (!held) return;
    const { type, ...rest } = message;
    this.opts.send(held.view, { op: type.slice("voice-".length), ...rest } as VoiceToView);
    if (type === "voice-end") this.release(message.session);
  }

  /** A view that just connected hears where each microphone is held, as the others did. */
  replay(view: V) {
    for (const [session, held] of this.sessions) this.opts.send(view, { op: "held", plugin: held.plugin, surface: held.surface, composer: held.composer, session, device: held.device });
  }

  /** A view closed or disconnected: the sessions it held end. */
  viewClosed(view: V, reason: VoiceStopReason = "lost") {
    for (const [session, held] of [...this.sessions]) {
      if (held.view !== view) continue;
      this.host.voiceOwner(session)?.voiceStop(session, reason);
      this.release(session);
    }
  }

  private release(session: string) {
    const held = this.sessions.get(session);
    if (!held) return;
    this.sessions.delete(session);
    this.opts.broadcast({ op: "held", plugin: held.plugin, surface: held.surface, composer: held.composer, session: null, device: null });
  }
}
