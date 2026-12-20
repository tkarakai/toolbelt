// Voice conversations (capability `ui.voice`): validation, the host's sessions against real child
// processes (test/voice-fixtures), the routes between views, and the SDK over the fake host.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PluginHost, voiceComposer, type VoiceOut } from "../src/bun/host";
import { VoiceRoutes } from "../src/bun/voice-routes";
import { LIMITS } from "../src/shared/package";
import { offerings, undeclared } from "../src/shared/actions";
import type { Node, PluginMessage } from "../src/shared/protocol";
import { validateMessage, validateTree, validateVoicePcm } from "../src/shared/validation";
import type { VoiceToView } from "../src/shared/rpc";
import { definePlugin } from "../src/sdk";
import { fakeHost } from "../src/sdk/testing";

const fixtures = join(import.meta.dir, "voice-fixtures");
const data = mkdtempSync(join(tmpdir(), "toolbelt-voice-"));
const b64 = (pcm: Int16Array) => Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64");
const chunk = (op: number) => b64(Int16Array.from([op, 0, 0, 0]));

async function until<T>(check: () => T | undefined | false, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = check();
    if (v) return v;
    await Bun.sleep(20);
  }
  throw new Error("timed out");
}

describe("validation", () => {
  const composer = (voice: unknown): Node => ({ type: "floating", mode: "bar", children: [{ type: "composer", id: "ask", action: { id: "send", label: "Ask" }, voice } as Node] });
  const valid = (m: unknown) => {
    try {
      validateMessage(m);
      return true;
    } catch {
      return false;
    }
  };

  test("a composer's voice: state, hint, words, a note with an action, strip only", () => {
    expect(valid({ type: "render", surface: "floating", instance: "person", tree: composer({}) })).toBe(true);
    expect(valid({ type: "render", surface: "floating", instance: "person", tree: composer({ label: "Talk", state: "holding", hint: "Take your time", words: "Show me the…", note: { text: "Not answered", action: { id: "heard", label: "That was me" } }, only: false }) })).toBe(true);
    expect(valid({ type: "render", surface: "floating", instance: "person", tree: composer({ state: "shouting" }) })).toBe(false);
    expect(valid({ type: "render", surface: "floating", instance: "person", tree: composer({ note: { action: { id: "x", label: "y" } } }) })).toBe(false);
  });

  test("voice messages: base64 audio within the chunk limit, whole rates in range, plain ids", () => {
    const ok = { type: "voice-audio", session: "v1", clip: "c1", pcm: chunk(1), rate: 24000, last: true };
    expect(valid(ok)).toBe(true);
    expect(valid({ ...ok, pcm: "" })).toBe(true);
    expect(valid({ ...ok, pcm: "not base64!" })).toBe(false);
    expect(valid({ ...ok, pcm: "A".repeat(LIMITS.voiceChunk + 4) })).toBe(false);
    expect(valid({ ...ok, rate: 4000 })).toBe(false);
    expect(valid({ ...ok, rate: 22050.5 })).toBe(false);
    expect(valid({ ...ok, session: "has spaces" })).toBe(false);
    expect(valid({ type: "voice-duck", session: "v1", on: true })).toBe(true);
    expect(valid({ type: "voice-duck", session: "v1" })).toBe(false);
    expect(valid({ type: "voice-flush", session: "v1" })).toBe(true);
    expect(valid({ type: "voice-end", session: "v1" })).toBe(true);
    expect(() => validateVoicePcm(chunk(2))).not.toThrow();
    expect(() => validateVoicePcm(42)).toThrow();
  });

  test("a voice note's action is offered and must be declared", () => {
    const tree = composer({ note: { text: "Not answered", action: { id: "heard", label: "That was me" } } });
    expect(offerings(tree).actions.map((a) => a.name)).toEqual(["send", "heard"]);
    expect(undeclared(tree, { actions: { send: {} } })).toContain('action "heard"');
    expect(undeclared(tree, { actions: { send: {}, heard: {} } })).toBeNull();
  });

  test("a conversation's earlier messages: an action offered and checked like any other", () => {
    const tree = { type: "conversation", id: "chat", messages: [], more: { id: "earlier", label: "Show 40 earlier messages" } } as never;
    expect(() => validateTree(tree)).not.toThrow();
    expect(() => validateTree({ type: "conversation", id: "chat", messages: [], more: { label: "no id" } })).toThrow();
    expect(offerings(tree).actions.map((a) => a.name)).toEqual(["earlier"]);
    expect(undeclared(tree, { actions: {} })).toContain('action "earlier"');
  });

  test("a floating window's meter: a ring with a value, a label, a tone and busy; nothing to offer", () => {
    const tree = { type: "floating", mode: "panel", meter: { value: 0.42, label: "Context 42% full", detail: "Summarized past 50%", tone: "warning", busy: true }, children: [] } as never;
    expect(() => validateTree(tree)).not.toThrow();
    expect(() => validateTree({ type: "floating", mode: "bar", meter: { value: 0.1, label: "x", tone: "loud" }, children: [] })).toThrow();
    expect(() => validateTree({ type: "floating", mode: "bar", meter: { label: "no value" }, children: [] })).toThrow();
    expect(offerings(tree).actions).toEqual([]);
  });

  test("voiceComposer finds a composer that takes voice, anywhere in a tree", () => {
    const tree: Node = { type: "floating", mode: "panel", children: [{ type: "stack", children: [{ type: "composer", id: "ask", action: { id: "send", label: "Ask" }, voice: {} }] }] };
    expect(voiceComposer(tree, "ask")?.id).toBe("ask");
    expect(voiceComposer(tree, "other")).toBeNull();
    expect(voiceComposer({ type: "composer", id: "ask", action: { id: "send", label: "Ask" } }, "ask")).toBeNull();
  });
});

describe("the host's voice sessions", () => {
  let host: PluginHost | undefined;
  afterEach(() => host?.stop());

  function start(opts: { voiceSilentMs?: number; voiceMutedMs?: number } = {}) {
    const voice: { plugin: string; message: VoiceOut }[] = [];
    const toasts: string[] = [];
    const trees: { plugin: string; tree: Node }[] = [];
    host = new PluginHost({ dirs: [join(fixtures, "talker"), join(fixtures, "mute")], bun: process.execPath, host: { name: "test", version: "0" }, data, ...opts });
    host.subscribe({ plugins: () => {}, tree: (plugin, _s, tree) => trees.push({ plugin, tree }), toast: (_p, t) => toasts.push(t), voice: (plugin, message) => voice.push({ plugin, message }) });
    host.start();
    return { host, voice, toasts, trees };
  }
  const opened = async (s: ReturnType<typeof start>, plugin: string) => {
    s.host.open(plugin, "floating");
    await until(() => s.trees.find((t) => t.plugin === plugin));
  };

  test("a session starts on a composer that takes voice; audio goes both ways; the plugin ends it", async () => {
    const s = start();
    expect(s.host.voiceStart("talker", "floating", "ask")).toMatchObject({ refused: expect.any(String) }); // nothing shown yet
    await opened(s, "talker");
    expect(s.host.voiceStart("talker", "floating", "nope")).toEqual({ refused: "that composer doesn't take voice" });
    const started = s.host.voiceStart("talker", "floating", "ask", { kind: "person", via: "remote", device: "iPhone" });
    if (!("session" in started)) throw new Error(started.refused);
    const session = started.session;
    await until(() => s.toasts.includes("start ask 16000 remote iPhone"));
    expect(s.host.voiceOwner(session)?.manifest.id).toBe("talker");

    s.host.voiceOwner(session)!.voiceAudio(session, chunk(1));
    const audio = await until(() => s.voice.find((v) => v.message.type === "voice-audio"));
    expect(audio.message).toMatchObject({ type: "voice-audio", session, clip: "c1", rate: 24000, last: true });
    s.host.voiceOwner(session)!.voiceAudio(session, chunk(2));
    await until(() => s.voice.find((v) => v.message.type === "voice-duck"));
    s.host.voiceOwner(session)!.voicePlayed(session, "c1", "played", 1000, 2000);
    await until(() => s.toasts.includes("played c1 played"));
    // Audio for another session, or that isn't audio, goes nowhere.
    s.host.voiceOwner(session)!.voiceAudio("vother", chunk(1));
    expect(() => s.host!.voiceOwner(session)!.voiceAudio(session, "nope!")).toThrow();

    s.host.voiceOwner(session)!.voiceAudio(session, chunk(4));
    await until(() => s.voice.find((v) => v.message.type === "voice-end"));
    expect(s.host.voiceOwner(session)).toBeUndefined();
    // Free again.
    expect(s.host.voiceStart("talker", "floating", "ask")).toMatchObject({ session: expect.any(String) });
  });

  test("talking on another device moves the session there: the first device hears why, the plugin a stop", async () => {
    const s = start();
    await opened(s, "talker");
    const first = s.host.voiceStart("talker", "floating", "ask") as { session: string };
    await until(() => s.toasts.includes("start ask 16000 window"));
    const second = s.host.voiceStart("talker", "floating", "ask", { kind: "person", via: "remote", device: "iPhone" });
    if (!("session" in second)) throw new Error(second.refused);
    expect(s.voice.find((v) => v.message.type === "voice-end")?.message).toEqual({ type: "voice-end", session: first.session, why: "Talking moved to iPhone" });
    await until(() => s.toasts.includes("start ask 16000 remote iPhone"));
    // The plugin heard the first session stop before the second started.
    expect(s.toasts.indexOf("stopped person")).toBeGreaterThan(-1);
    expect(s.toasts.indexOf("stopped person")).toBeLessThan(s.toasts.indexOf("start ask 16000 remote iPhone"));
    expect(s.host.voiceOwner(first.session)).toBeUndefined();
    expect(s.host.voiceOwner(second.session)?.manifest.id).toBe("talker");
    // The first device's late audio goes nowhere.
    s.host.voiceOwner(first.session)?.voiceAudio(first.session, chunk(4));
    expect(s.host.voiceOwner(second.session)).toBeDefined();
  });

  test("a session whose microphone audio stops arriving ends as lost; muted, it waits", async () => {
    const s = start({ voiceSilentMs: 300 });
    await opened(s, "talker");
    const started = s.host.voiceStart("talker", "floating", "ask") as { session: string };
    await until(() => s.toasts.some((t) => t.startsWith("start")));
    // Audio keeps it on.
    for (let i = 0; i < 6; i++) {
      s.host.voiceOwner(started.session)?.voiceAudio(started.session, chunk(0));
      await Bun.sleep(100);
    }
    expect(s.host.voiceOwner(started.session)).toBeDefined();
    // Muted, no audio is expected.
    s.host.voiceOwner(started.session)!.voiceMute(started.session, true);
    await Bun.sleep(600);
    expect(s.host.voiceOwner(started.session)).toBeDefined();
    // Unmuted and silent, it ends.
    s.host.voiceOwner(started.session)!.voiceMute(started.session, false);
    const end = await until(() => s.voice.find((v) => v.message.type === "voice-end"));
    expect(end.message).toEqual({ type: "voice-end", session: started.session, why: "Talking ended: no sound came from the microphone for 0 seconds" });
    await until(() => s.toasts.includes("stopped lost"));
    expect(s.host.voiceOwner(started.session)).toBeUndefined();
  });

  test("a session left muted ends as lost; unmuting in time starts the count again", async () => {
    const s = start({ voiceSilentMs: 60_000, voiceMutedMs: 400 });
    await opened(s, "talker");
    const started = s.host.voiceStart("talker", "floating", "ask") as { session: string };
    await until(() => s.toasts.some((t) => t.startsWith("start")));
    const owner = s.host.voiceOwner(started.session)!;
    owner.voiceMute(started.session, true);
    await Bun.sleep(250);
    // Muting again doesn't move when it was muted; unmuting does.
    owner.voiceMute(started.session, true);
    owner.voiceMute(started.session, false);
    owner.voiceMute(started.session, true);
    await Bun.sleep(250);
    expect(s.host.voiceOwner(started.session)).toBeDefined();
    const end = await until(() => s.voice.find((v) => v.message.type === "voice-end"));
    expect(end.message).toEqual({ type: "voice-end", session: started.session, why: "Talking ended: muted for 0 minutes" });
    await until(() => s.toasts.includes("stopped lost"));
  });

  test("the person ends it: the plugin hears why", async () => {
    const s = start();
    await opened(s, "talker");
    const started = s.host.voiceStart("talker", "floating", "ask") as { session: string };
    await until(() => s.toasts.some((t) => t.startsWith("start")));
    s.host.voiceOwner(started.session)!.voiceStop(started.session, "lost");
    await until(() => s.toasts.includes("stopped lost"));
    expect(s.host.voiceOwner(started.session)).toBeUndefined();
  });

  test("a plugin that exits loses its session: the device hears the end", async () => {
    const s = start();
    await opened(s, "talker");
    const started = s.host.voiceStart("talker", "floating", "ask") as { session: string };
    await until(() => s.toasts.some((t) => t.startsWith("start")));
    s.host.voiceOwner(started.session)!.voiceAudio(started.session, chunk(5));
    await until(() => s.voice.find((v) => v.message.type === "voice-end" && v.message.session === started.session));
    expect(s.host.voiceOwner(started.session)).toBeUndefined();
  });

  test("voice messages have their own budget: a flood stops the plugin", async () => {
    const s = start();
    await opened(s, "talker");
    const started = s.host.voiceStart("talker", "floating", "ask") as { session: string };
    await until(() => s.toasts.some((t) => t.startsWith("start")));
    s.host.voiceOwner(started.session)!.voiceAudio(started.session, chunk(6));
    const info = await until(() => s.host.list().find((p) => p.manifest.id === "talker" && p.state === "crashed"));
    expect(info.error).toBe("Voice message rate exceeds limit");
    // Its session ended with it.
    expect(s.voice.some((v) => v.message.type === "voice-end")).toBe(true);
  });

  test("without ui.voice: sessions are refused, and a voice message stops the plugin", async () => {
    const s = start();
    await opened(s, "mute");
    expect(s.host.voiceStart("mute", "floating", "ask")).toEqual({ refused: "Mute doesn't take voice" });
    s.host.event("mute", "floating", "send", { composer: "ask", text: "hi" });
    const info = await until(() => s.host.list().find((p) => p.manifest.id === "mute" && p.state === "crashed"));
    expect(info.error).toBe("Voice message without the ui.voice capability");
  });
});

describe("voice routes between views", () => {
  type V = { name: string };
  function setup() {
    const sent: { view: string; message: VoiceToView }[] = [];
    const broadcast: VoiceToView[] = [];
    const calls: string[] = [];
    const owner = {
      voiceAudio: (s: string, pcm: string) => calls.push(`audio ${s} ${pcm}`),
      voicePlayed: (s: string, clip: string, outcome: string, startedAt?: number, endedAt?: number) => calls.push(`played ${s} ${clip} ${outcome} ${startedAt} ${endedAt}`),
      voiceMute: (s: string, on: boolean) => calls.push(`mute ${s} ${on}`),
      voiceStop: (s: string, reason: string) => calls.push(`stop ${s} ${reason}`),
    };
    let next = 0;
    const host = {
      voiceStart: (plugin: string) => (plugin === "busy" ? { refused: "already talking on another screen" } : { session: `v${++next}` }),
      voiceOwner: () => owner as never,
    };
    const routes = new VoiceRoutes<V>(host as never, { send: (view, message) => sent.push({ view: view.name, message }), broadcast: (m) => broadcast.push(m) });
    return { routes, sent, broadcast, calls };
  }
  const mac: V = { name: "mac" };
  const phone: V = { name: "phone" };

  test("the view that started a session holds it; every view hears where it is", () => {
    const r = setup();
    expect(r.routes.start(phone, { kind: "person", via: "remote", device: "iPhone" }, { plugin: "agent", surface: "floating", composer: "ask" })).toEqual({ session: "v1", rate: 16000 });
    expect(r.broadcast).toEqual([{ op: "held", plugin: "agent", surface: "floating", composer: "ask", session: "v1", device: "iPhone" }]);
    expect(r.routes.start(mac, { kind: "person", via: "window" }, { plugin: "busy", surface: "floating", composer: "ask" })).toEqual({ refused: "already talking on another screen" });
    // Only the holder's messages count.
    r.routes.message(mac, "voiceAudio", { session: "v1", pcm: "AAAA" });
    r.routes.message(phone, "voiceAudio", { session: "v1", pcm: "AAAA" });
    expect(r.calls).toEqual(["audio v1 AAAA"]);
    // The plugin's audio goes to the holder alone.
    r.routes.fromPlugin({ type: "voice-audio", session: "v1", clip: "c", pcm: "AAAA", rate: 24000 });
    expect(r.sent).toEqual([{ view: "phone", message: { op: "audio", session: "v1", clip: "c", pcm: "AAAA", rate: 24000 } }]);
  });

  test("a view that connects later hears where the microphone is; a host-made end says why", () => {
    const r = setup();
    r.routes.start(mac, { kind: "person", via: "window" }, { plugin: "agent", surface: "floating", composer: "ask" });
    r.routes.replay(phone);
    expect(r.sent).toEqual([{ view: "phone", message: { op: "held", plugin: "agent", surface: "floating", composer: "ask", session: "v1", device: "the Mac" } }]);
    r.routes.fromPlugin({ type: "voice-end", session: "v1", why: "Talking moved to iPhone" });
    expect(r.sent.at(-1)).toEqual({ view: "mac", message: { op: "end", session: "v1", why: "Talking moved to iPhone" } });
    expect(r.broadcast.at(-1)).toMatchObject({ session: null });
    r.routes.replay(phone);
    expect(r.sent).toHaveLength(2);
  });

  test("the holder mutes and unmutes; anything else is ignored", () => {
    const r = setup();
    r.routes.start(phone, { kind: "person", via: "remote" }, { plugin: "agent", surface: "floating", composer: "ask" });
    r.routes.message(phone, "voiceMute", { session: "v1", on: true });
    r.routes.message(mac, "voiceMute", { session: "v1", on: false });
    r.routes.message(phone, "voiceMute", { session: "v1", on: "yes" });
    r.routes.message(phone, "voiceMute", { session: "v1", on: false });
    expect(r.calls).toEqual(["mute v1 true", "mute v1 false"]);
  });

  test("playback times move onto this Mac's clock", () => {
    const r = setup();
    r.routes.start(phone, { kind: "person", via: "remote" }, { plugin: "agent", surface: "floating", composer: "ask" });
    const now = Date.now();
    // The phone's clock runs 5 s behind.
    r.routes.message(phone, "voicePlayed", { session: "v1", clip: "c", outcome: "played", startedAt: now - 5000 - 800, endedAt: now - 5000, at: now - 5000 });
    const [, , , , startedAt, endedAt] = r.calls[0]!.split(" ");
    expect(Math.abs(Number(endedAt) - now)).toBeLessThan(50);
    expect(Math.abs(Number(startedAt) - (now - 800))).toBeLessThan(50);
    r.routes.message(phone, "voicePlayed", { session: "v1", clip: "c", outcome: "loud", endedAt: now, at: now });
    expect(r.calls).toHaveLength(1);
  });

  test("a stop, the plugin's end, or the view closing releases it", () => {
    const r = setup();
    r.routes.start(phone, { kind: "person", via: "remote" }, { plugin: "agent", surface: "floating", composer: "ask" });
    r.routes.message(phone, "voiceStop", { session: "v1", reason: "person" });
    expect(r.calls).toEqual(["stop v1 person"]);
    expect(r.broadcast.at(-1)).toEqual({ op: "held", plugin: "agent", surface: "floating", composer: "ask", session: null, device: null });

    r.routes.start(mac, { kind: "person", via: "window" }, { plugin: "agent", surface: "floating", composer: "ask" });
    expect(r.broadcast.at(-1)).toMatchObject({ session: "v2", device: "the Mac" });
    r.routes.fromPlugin({ type: "voice-end", session: "v2" });
    expect(r.sent.at(-1)).toEqual({ view: "mac", message: { op: "end", session: "v2" } });
    expect(r.broadcast.at(-1)).toMatchObject({ session: null });

    r.routes.start(mac, { kind: "person", via: "window" }, { plugin: "agent", surface: "floating", composer: "ask" });
    r.routes.viewClosed(mac);
    expect(r.calls.at(-1)).toBe("stop v3 lost");
    expect(r.broadcast.at(-1)).toMatchObject({ session: null });
  });
});

describe("the SDK", () => {
  const plugin = (log: string[], slow?: Promise<void>) => ({
    actions: { send: { effect: "write" as const }, slow: { effect: "write" as const } },
    render: { floating: (): Node => ({ type: "floating", mode: "bar", children: [{ type: "composer", id: "ask", action: { id: "send", label: "Ask" }, voice: {} }] }) },
    async onEvent(_s: string, name: string) {
      if (name === "slow") await slow;
    },
    voice: {
      start: (st: { session: string; composer: string; via: string }) => void log.push(`start ${st.session} ${st.composer} ${st.via}`),
      audio: (s: string, pcm: Int16Array, ctx: { voice: { play: Function } }) => {
        log.push(`audio ${s} ${pcm.length} ${pcm[0]}`);
        if (pcm[0] === 9) ctx.voice.play(s, "big", new Int16Array(40000).fill(3), { rate: 24000, last: true });
      },
      played: (p: { clip: string; outcome: string }) => void log.push(`played ${p.clip} ${p.outcome}`),
      mute: (s: string, on: boolean) => void log.push(`mute ${s} ${on}`),
      stop: (s: string, reason: string) => void log.push(`stop ${s} ${reason}`),
    },
  });

  test("voice handlers hear the session, its audio, playback and its end", async () => {
    const log: string[] = [];
    const host = fakeHost(plugin(log) as never);
    await host.hello();
    const session = await host.voiceStart("floating", "ask", { via: "remote", device: "iPhone" });
    host.voiceAudio(session, Int16Array.from([5, 6, 7]));
    host.voicePlayed(session, "c1", "stopped");
    await host.voiceMute(session, true);
    await host.voiceStop(session, "lost");
    expect(log).toEqual([`start ${session} ask remote`, `audio ${session} 3 5`, "played c1 stopped", `mute ${session} true`, `stop ${session} lost`]);
    expect(host.invalid).toEqual([]);
    host.close();
  });

  test("play splits long audio into chunks the host takes, last on the final one", async () => {
    const log: string[] = [];
    const host = fakeHost(plugin(log) as never);
    await host.hello();
    const session = await host.voiceStart("floating", "ask");
    host.voiceAudio(session, Int16Array.from([9]));
    await host.idle();
    const sent = host.voice(session).filter((v) => v.type === "audio");
    expect(sent.length).toBe(2);
    expect(sent.map((v) => (v.type === "audio" ? [v.pcm.length, v.last] : []))).toEqual([[24576, false], [15424, true]]);
    expect(host.invalid).toEqual([]);
    host.close();
  });

  test("a slow event doesn't hold up the audio", async () => {
    const log: string[] = [];
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const host = fakeHost(plugin(log, slow) as never);
    await host.hello();
    const session = await host.voiceStart("floating", "ask");
    const pending = host.event("floating", "slow", undefined, { timeout: 5000 });
    host.voiceAudio(session, Int16Array.from([1]));
    await host.idle();
    expect(log).toContain(`audio ${session} 1 1`);
    release();
    await pending;
    host.close();
  });

  test("without the capability, ctx.voice sends nothing", async () => {
    const host = fakeHost({ render: {} });
    await host.hello(["ui.core"]);
    host.context.voice.play("v1", "c", new Int16Array(10), { rate: 24000, last: true });
    host.context.voice.duck("v1", true);
    host.context.voice.end("v1");
    await host.idle();
    expect(host.messages.filter((m: PluginMessage) => m.type.startsWith("voice-"))).toEqual([]);
    host.close();
  });

  test("definePlugin accepts a voice definition (types)", () => {
    expect(typeof definePlugin).toBe("function");
  });
});
