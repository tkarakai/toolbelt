// Standing by for a call word (capability `ui.voice-standby`): when the microphone may be open, the
// person's say in it, the host's standby sessions against a real child process
// (test/voice-fixtures/sleeper), and the SDK over the fake host.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PluginHost } from "../src/bun/host";
import { pcmLevel, Standby, STANDBY_ABSENT_MS, STANDBY_AWAY_MS } from "../src/bun/standby";
import type { StandbyMicEvents } from "../src/bun/standby-mic";
import type { Node as Shown } from "../src/shared/formatted";
import type { Node } from "../src/shared/protocol";
import { STANDBY_DEFAULTS, standbyEar, standbyInput, standbySettings, standbyState, tomorrow, type StandbyFacts, type StandbySettings, type StandbyView } from "../src/shared/standby";
import { validateMessage } from "../src/shared/validation";
import type { PluginDefinition } from "../src/sdk";
import { fakeHost } from "../src/sdk/testing";
import { callView } from "../src/ui/lib/call";

const mac = { uid: "mac", name: "MacBook Pro Microphone", transport: "bltn" };
const usb = { uid: "usb", name: "Desk Mic", transport: "usb " };
const facts = (over: Partial<StandbyFacts> = {}): StandbyFacts => ({ lid: false, battery: false, locked: false, permission: "allowed", users: [], inputs: [mac], ...over });
const b64 = (...samples: number[]) => Buffer.from(Int16Array.from(samples).buffer).toString("base64");

async function until<T>(check: () => T | undefined | false, ms = 5000): Promise<T> {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		const v = check();
		if (v) return v;
		await Bun.sleep(10);
	}
	throw new Error("timed out");
}

describe("the rules", () => {
	test("the Mac's own microphone with the lid open, else a wired one, never one that costs something", () => {
		expect(standbyInput(facts({ inputs: [usb, mac] }))).toBe(mac);
		expect(standbyInput(facts({ lid: true, inputs: [mac, usb] }))).toBe(usb);
		expect(standbyInput(facts({ lid: true }))).toBeNull();
		for (const transport of ["blue", "blea", "virt", "grup", "ccwd", "ccwl"]) expect(standbyInput(facts({ inputs: [{ uid: "x", name: "x", transport }] }))).toBeNull();
	});

	test("it listens only while everything allows it, and says the first reason that doesn't", () => {
		const state = (f: StandbyFacts | null, over: Partial<Parameters<typeof standbyState>[0]> = {}) => standbyState({ asked: true, allowed: true, settings: STANDBY_DEFAULTS, facts: f, talking: false, now: 1000, ...over });
		expect(state(facts())).toBe("listening");
		expect(state(facts(), { asked: false })).toBe("off");
		expect(state(facts(), { allowed: false })).toBe("asking");
		expect(state(null)).toBe("starting");
		expect(state(facts({ battery: true }))).toBe("battery");
		expect(state(facts({ battery: true }), { settings: { ...STANDBY_DEFAULTS, battery: true } })).toBe("listening");
		expect(state(facts({ locked: true, battery: true }))).toBe("locked");
		expect(state(facts({ users: ["Zoom"] }))).toBe("in-use");
		expect(state(facts({ lid: true }))).toBe("lid-closed");
		expect(state(facts({ inputs: [] }))).toBe("no-microphone");
		expect(state(facts({ permission: "denied" }))).toBe("not-allowed");
		expect(state(facts(), { talking: true })).toBe("talking");
		expect(state(facts(), { settings: { ...STANDBY_DEFAULTS, pausedUntil: null } })).toBe("paused");
		expect(state(facts(), { settings: { ...STANDBY_DEFAULTS, pausedUntil: 1001 } })).toBe("paused");
		expect(state(facts(), { settings: { ...STANDBY_DEFAULTS, pausedUntil: 999 } })).toBe("listening");
	});

	test("the ear says the same on the Mac and on a paired device: this one listens, another does, or why not", () => {
		expect((["listening", "talking", "paused", "battery", "in-use", "locked", "no-sound", "starting"] as const).map((state) => standbyEar({ state }))).toEqual(["on", "waits", "idle", "blocked", "blocked", "blocked", "blocked", "starting"]);
		expect(standbyEar({ state: "listening", away: true })).toBe("elsewhere");
		expect(standbyEar({ state: "talking", away: true })).toBe("elsewhere");
		// What holds the Mac back doesn't hold a paired device.
		expect((["listening", "paused", "battery", "talking"] as const).map((state) => standbyEar({ state }, "off"))).toEqual(["elsewhere", "idle", "idle", "idle"]);
		expect(standbyEar({ state: "listening", away: true }, "off")).toBe("elsewhere");
		expect(standbyEar({ state: "listening", away: true }, "on")).toBe("on");
		expect(standbyEar({ state: "talking", away: true }, "on")).toBe("waits");
		expect(standbyEar({ state: "listening" }, "starting")).toBe("starting");
	});

	test("settings are checked when read, and tomorrow is at 8", () => {
		expect(standbySettings(undefined)).toEqual({ allowed: [], battery: false });
		expect(standbySettings({ allowed: ["a", 4, "a"], battery: "yes", pausedUntil: "soon" })).toEqual({ allowed: ["a"], battery: false });
		expect(standbySettings({ allowed: ["a"], battery: true, pausedUntil: null })).toEqual({ allowed: ["a"], battery: true, pausedUntil: null });
		expect(tomorrow(new Date(2030, 0, 31, 23, 30).getTime())).toBe(new Date(2030, 1, 1, 8).getTime());
	});
});

describe("Standby", () => {
	const all: Standby[] = [];
	afterEach(() => all.splice(0).forEach((s) => s.stop()));

	const phone = { phone: 1 };
	const tablet = { tablet: 1 };
	function setup(saved: Partial<StandbySettings> = {}, over: { silentMs?: number; helper?: boolean } = {}) {
		let settings: StandbySettings = { ...STANDBY_DEFAULTS, ...saved };
		const did: string[] = [];
		const told: string[] = [];
		const heard: string[] = [];
		const views: StandbyView[] = [];
		const ended: string[] = [];
		const levels: number[] = [];
		let mic!: StandbyMicEvents;
		let now = 1_000_000;
		const standby = new Standby({
			host: { standbyState: (p, s) => void told.push(`${p} ${s}`), standbyAudio: (p, pcm, device) => void heard.push(`${p} ${pcm}${device ? ` from ${device}` : ""}`) },
			settings: () => settings,
			save: (s) => void (settings = s),
			start: (on) => {
				if (over.helper === false) return null;
				did.push("start");
				mic = on;
				return { open: (uid) => void did.push(`open ${uid}`), close: () => void did.push("close"), stop: () => void did.push("stop") };
			},
			changed: (v) => void views.push(v),
			ended: (view, why) => void ended.push(`${view === phone ? "phone" : "tablet"}: ${why}`),
			level: (n) => void levels.push(n),
			now: () => now,
			...over,
		});
		all.push(standby);
		return { standby, did, told, heard, views, ended, levels, mic: () => mic, settings: () => settings, pass: (ms: number) => (now += ms) };
	}
	const ask = { surface: "floating", composer: "ask", label: "hey you" };

	test("nothing starts before the person allows it; then it listens and the plugin hears", () => {
		const s = setup();
		s.standby.request("agent", ask);
		expect(s.did).toEqual([]);
		expect(s.told).toEqual(["agent asking"]);
		expect(s.views.at(-1)).toMatchObject({ state: "asking", plugins: [{ id: "agent", label: "hey you", allowed: false }] });

		s.standby.handle({ operation: "allow", plugin: "agent", on: true });
		expect(s.settings().allowed).toEqual(["agent"]);
		s.mic().facts(facts());
		expect(s.did).toEqual(["start", "open mac"]);
		s.mic().audio("AQA=");
		expect(s.heard).toEqual(["agent AQA="]);
		expect(s.views.at(-1)).toMatchObject({ state: "listening", device: "MacBook Pro Microphone" });
		expect(s.told).toEqual(["agent asking", "agent starting", "agent listening"]);
	});

	test("“Not now” is an answer: the plugin hears off, and nothing keeps asking", () => {
		const s = setup();
		s.standby.request("agent", ask);
		s.standby.handle({ operation: "allow", plugin: "agent", on: false });
		expect(s.told.at(-1)).toBe("agent off");
		expect(s.standby.view().plugins).toEqual([]);
	});

	test("the microphone closes for a lock, a call in another app and a conversation, and opens again after", () => {
		const s = setup({ allowed: ["agent"] });
		s.standby.request("agent", ask);
		s.mic().facts(facts());
		s.mic().facts(facts({ locked: true }));
		s.mic().audio("AQA="); // on its way when it closed
		s.mic().facts(facts({ users: ["Zoom"] }));
		expect(s.views.at(-1)).toMatchObject({ state: "in-use", app: "Zoom" });
		s.mic().facts(facts());
		s.standby.conversation("agent", true);
		s.standby.conversation("agent", false);
		expect(s.did).toEqual(["start", "open mac", "close", "open mac", "close", "open mac"]);
		expect(s.heard).toEqual([]);
		// Another microphone takes over at once.
		s.mic().facts(facts({ lid: true, inputs: [mac, usb] }));
		expect(s.did.at(-1)).toBe("open usb");
	});

	test("a pause stops the helper; the time it's paused until is said, and Resume ends it", () => {
		const s = setup({ allowed: ["agent"] });
		s.standby.request("agent", ask);
		s.mic().facts(facts());
		expect(s.standby.handle({ operation: "pause", until: 2_000_000 })).toMatchObject({ state: "paused", until: 2_000_000 });
		expect(s.did.at(-1)).toBe("stop");
		s.standby.handle({ operation: "resume" });
		expect(s.settings()).toEqual({ allowed: ["agent"], battery: false });
		expect(s.did.at(-1)).toBe("start");
		expect(s.standby.handle({ operation: "pause", until: null })).toMatchObject({ state: "paused", until: null });
		// A plugin that stops asking ends it all.
		s.standby.request("agent", null);
		expect(s.standby.view()).toMatchObject({ state: "off", plugins: [] });
	});

	test("a microphone that gives only zeros is closed and said to give no sound", async () => {
		const s = setup({ allowed: ["agent"] }, { silentMs: 100 });
		s.standby.request("agent", ask);
		s.mic().facts(facts());
		s.pass(200);
		s.mic().audio(b64(0, 0, 0));
		await until(() => s.told.at(-1) === "agent no-sound");
		expect(s.did.at(-1)).toBe("close");
		// Another microphone is worth a try at once.
		s.mic().facts(facts({ inputs: [mac, usb] }));
		expect(s.did.at(-1)).toBe("open mac");
		s.mic().failed("mac", -50);
		expect(s.standby.view().state).toBe("no-sound");
	});

	test("a build without the helper says there's nothing to listen with", () => {
		const s = setup({ allowed: ["agent"] }, { helper: false });
		s.standby.request("agent", ask);
		expect(s.told).toEqual(["agent no-microphone"]);
	});

	test("a paired device listens in the Mac's place, whatever the Mac's own rules say, and then the Mac does again", () => {
		const s = setup({ allowed: ["agent"] });
		for (const none of [[], [4], undefined]) expect(s.standby.listen(phone, "iPhone", none)).toEqual({ refused: "no plugin waits for a call" });
		s.standby.request("agent", ask);
		s.mic().facts(facts());
		expect(s.standby.listening()).toBeNull();
		s.standby.message(phone, "standbyAudio", { pcm: "AQA=" }); // not listening
		expect(s.standby.listen(phone, "iPhone", ["agent"])).toEqual({ ok: true });
		expect(s.did).toEqual(["start", "open mac", "stop"]);
		expect(s.views.at(-1)).toMatchObject({ state: "listening", device: "iPhone", away: true });
		s.standby.message(phone, "standbyAudio", { pcm: "AQA=" });
		s.standby.message(tablet, "standbyAudio", { pcm: "AgA=" });
		s.standby.message(phone, "standbyAudio", { pcm: "no!" });
		s.standby.message(phone, "standbyAudio", null);
		expect(s.heard).toEqual(["agent AQA= from iPhone"]);
		expect(s.standby.listening()).toBe(phone);

		// A conversation, there or on the Mac: it waits, and listens again after.
		s.standby.conversation("agent", true);
		expect(s.views.at(-1)).toMatchObject({ state: "talking", device: "iPhone" });
		s.standby.message(phone, "standbyAudio", { pcm: "AQA=" });
		expect(s.heard).toHaveLength(1);
		s.standby.conversation("agent", false);
		expect(s.views.at(-1)?.state).toBe("listening");

		s.standby.message(tablet, "standbyStop", {});
		expect(s.standby.listening()).toBe(phone);
		s.standby.message(phone, "standbyStop", {});
		expect(s.did.at(-1)).toBe("start");
		expect(s.views.at(-1)?.device).toBeUndefined();
		expect(s.ended).toEqual([]);
	});

	test("the tap on the device allows the plugins it named, there only; a pause on the Mac ends it", () => {
		const s = setup({ pausedUntil: null });
		s.standby.request("agent", ask);
		s.standby.listen(phone, "iPhone", ["agent"]);
		expect(s.told.at(-1)).toBe("agent listening");
		s.standby.request("other", { ...ask, label: "hey there" });
		s.standby.message(phone, "standbyAudio", { pcm: "AQA=" });
		expect(s.heard).toEqual(["agent AQA= from iPhone"]);
		expect(s.told.at(-1)).toBe("other asking");
		expect(s.settings().allowed).toEqual([]);

		s.standby.handle({ operation: "pause", until: null });
		expect(s.ended).toEqual(["phone: Paused on the Mac"]);
		expect(s.told.at(-1)).toBe("agent asking");
		expect(s.did).toEqual([]);
	});

	test("Listen on the Mac takes it back from the device, also after a pause", () => {
		const s = setup({ allowed: ["agent"], pausedUntil: null });
		s.standby.request("agent", ask);
		s.standby.listen(phone, "iPhone", ["agent"]);
		s.standby.handle({ operation: "resume" });
		expect(s.ended).toEqual(["phone: Moved to the Mac"]);
		s.mic().facts(facts());
		expect(s.views.at(-1)).toMatchObject({ state: "listening", device: "MacBook Pro Microphone" });
		expect(s.settings().pausedUntil).toBeUndefined();
		s.standby.handle({ operation: "resume" });
		expect(s.ended).toHaveLength(1);
	});

	test("the Mac's level is told when it changes, and falls to nothing when the microphone closes", () => {
		const s = setup({ allowed: ["agent"] });
		s.standby.request("agent", ask);
		s.mic().facts(facts());
		const loud = b64(...Array(960).fill(2048));
		for (const pcm of [b64(1, -1), loud, loud, b64(1, -1), loud]) s.mic().audio(pcm);
		s.mic().facts(facts({ locked: true }));
		s.mic().audio(loud);
		expect(s.levels).toEqual([0.5, 0, 0.5, 0]);
		expect(pcmLevel("")).toBe(0);
		expect(pcmLevel(b64(-32768, 32767))).toBe(1);
	});

	test("one device at a time, until its page is gone, silent, or nothing asks any more", async () => {
		const s = setup({ allowed: ["agent"] });
		s.standby.request("agent", ask);
		s.standby.listen(phone, "iPhone", ["agent"]);
		s.standby.listen(tablet, "iPad", ["agent"]);
		expect(s.ended).toEqual(["phone: Moved to iPad"]);
		s.standby.unlisten(phone);
		expect(s.standby.listening()).toBe(tablet);
		s.standby.unlisten(tablet);
		expect(s.standby.listening()).toBeNull();

		s.standby.listen(phone, "iPhone", ["agent"]);
		s.pass(STANDBY_AWAY_MS + 1);
		await until(() => s.ended.length === 2);
		expect(s.ended[1]).toBe("phone: No sound came from it");
		expect(s.standby.view().state).toBe("starting");

		s.standby.listen(phone, "iPhone", ["agent"]);
		// The plugin, or ToolBelt, restarts: it may ask again.
		s.standby.request("agent", null);
		expect(s.standby.view()).toMatchObject({ state: "starting", away: true });
		s.standby.request("agent", ask);
		expect(s.told.at(-1)).toBe("agent listening");
		s.standby.handle({ operation: "allow", plugin: "agent", on: false });
		expect(s.ended[2]).toBe("phone: Turned off on the Mac");
		s.standby.listen(phone, "iPhone", ["agent"]);
		for (let i = 0; i < 5; i++) {
			s.pass(STANDBY_ABSENT_MS / 4);
			s.standby.message(phone, "standbyAudio", { pcm: "AQA=" });
		}
		await until(() => s.ended.length === 4);
		expect(s.ended[3]).toBe("phone: Nothing waits for a call any more");
	});
});

describe("the host's standby sessions", () => {
	let host: PluginHost | undefined;
	afterEach(() => host?.stop());

	test("standby audio, the call, and what's said until the conversation's own audio begins", async () => {
		const toasts: string[] = [];
		const did: string[] = [];
		let tree: Node | undefined;
		host = new PluginHost({ dirs: [join(import.meta.dir, "voice-fixtures/sleeper")], bun: process.execPath, host: { name: "test", version: "0" }, data: mkdtempSync(join(tmpdir(), "toolbelt-standby-")) });
		host.subscribe({
			plugins: () => {},
			tree: (_p, _s, t) => (tree = t),
			toast: (_p, t) => toasts.push(t),
			standby: (p, asked) => did.push(asked ? `${p} asks for ${asked.label}` : `${p} stops`),
			called: (p, surface, composer) => did.push(`${p} called on ${surface} ${composer}`),
			conversing: (_p, on) => did.push(on ? "talking" : "done"),
		});
		host.start();
		await until(() => did.includes("sleeper asks for hey sleeper"));
		host.open("sleeper", "floating");
		await until(() => tree);

		host.standbyState("sleeper", "listening");
		host.standbyAudio("sleeper", b64(3, 0));
		await until(() => toasts.includes("standby 3"));
		expect(toasts).toEqual(["standby listening", "start standby", "standby 3"]);
		host.standbyAudio("sleeper", b64(9, 0));
		await until(() => did.includes("sleeper called on floating ask"));

		// The panel's microphone takes a moment: standby goes on meanwhile.
		const { session } = host.voiceStart("sleeper", "floating", "ask") as { session: string };
		await until(() => toasts.includes("start call"));
		host.standbyAudio("sleeper", b64(5, 0));
		await until(() => toasts.includes("standby 5"));
		expect(did).not.toContain("talking");
		host.voiceOwner(session)!.voiceAudio(session, b64(6, 0));
		await until(() => toasts.includes("call 6"));
		expect(did.at(-1)).toBe("talking");
		expect(toasts.slice(-2)).toEqual(["stopped standby person", "call 6"]);
		host.voiceOwner(session)!.voiceAudio(session, b64(4, 0));
		await until(() => did.at(-1) === "done");

		// Started by hand, it isn't a call.
		host.voiceStart("sleeper", "floating", "ask");
		await until(() => toasts.includes("start talk"));
		host.stop();
		expect(did).toContain("sleeper stops");
	});

	test("a call heard by a paired device is that device's; another microphone opens another session", async () => {
		const toasts: string[] = [];
		const did: string[] = [];
		let tree: Node | undefined;
		host = new PluginHost({ dirs: [join(import.meta.dir, "voice-fixtures/sleeper")], bun: process.execPath, host: { name: "test", version: "0" }, data: mkdtempSync(join(tmpdir(), "toolbelt-standby-")) });
		host.subscribe({ plugins: () => {}, tree: (_p, _s, t) => (tree = t), toast: (_p, t) => toasts.push(t), standby: () => did.push("asked"), called: () => did.push("called") });
		host.start();
		await until(() => did.includes("asked"));
		host.open("sleeper", "floating");
		await until(() => tree);
		host.standbyAudio("sleeper", b64(3, 0));
		host.standbyAudio("sleeper", b64(5, 0), "iPhone");
		await until(() => toasts.includes("standby 5"));
		expect(toasts).toEqual(["start standby", "standby 3", "stopped standby lost", "start standby", "standby 5"]);

		const phone = { kind: "person", via: "remote", device: "iPhone" } as const;
		for (const [actor, kind] of [[phone, "call"], [{ ...phone, device: "iPad" }, "talk"], [undefined, "talk"]] as const) {
			did.length = toasts.length = 0;
			host.standbyAudio("sleeper", b64(9, 0), "iPhone");
			await until(() => did.includes("called"));
			const { session } = host.voiceStart("sleeper", "floating", "ask", actor) as { session: string };
			await until(() => toasts.includes(`start ${kind}`));
			host.voiceOwner(session)!.voiceStop(session, "person");
		}
	});

	test("a lock ends the standby session; the next audio opens another", async () => {
		const toasts: string[] = [];
		let asked = false;
		host = new PluginHost({ dirs: [join(import.meta.dir, "voice-fixtures/sleeper")], bun: process.execPath, host: { name: "test", version: "0" }, data: mkdtempSync(join(tmpdir(), "toolbelt-standby-")) });
		host.subscribe({ plugins: () => {}, tree: () => {}, toast: (_p, t) => toasts.push(t), standby: () => (asked = true) });
		host.start();
		await until(() => asked);
		host.standbyAudio("sleeper", b64(3));
		host.standbyState("sleeper", "locked");
		host.standbyState("sleeper", "listening");
		host.standbyAudio("sleeper", b64(3));
		await until(() => toasts.filter((t) => t === "standby 3").length === 2);
		expect(toasts).toEqual(["start standby", "standby 3", "stopped standby lost", "standby locked", "standby listening", "start standby", "standby 3"]);
	});
});

describe("plugins", () => {
	const valid = (m: unknown) => {
		try {
			validateMessage(m);
			return true;
		} catch {
			return false;
		}
	};

	test("the messages are checked", () => {
		const on = { type: "voice-standby", on: true, surface: "floating", composer: "ask", label: "hey you" };
		expect(valid(on)).toBe(true);
		expect(valid({ type: "voice-standby", on: false })).toBe(true);
		expect(valid({ ...on, label: "" })).toBe(false);
		expect(valid({ ...on, label: "x".repeat(61) })).toBe(false);
		expect(valid({ ...on, composer: undefined })).toBe(false);
		expect(valid({ type: "voice-call", session: "v1" })).toBe(true);
		expect(valid({ type: "voice-call" })).toBe(false);
	});

	const plugin: PluginDefinition = {
		render: { floating: (): Node => ({ type: "floating", mode: "bar", children: [{ type: "composer", id: "ask", action: { id: "send", label: "Ask" }, voice: {} }] }) },
		actions: { send: { effect: "write" } },
		start: (ctx) => ctx.voice.standby({ surface: "floating", composer: "ask", label: "hey you" }),
		voice: {
			start: (s, ctx) => ctx.toast(`${s.standby ? "standby" : s.called ? "called" : "talk"}`),
			audio: (session, _pcm, ctx) => ctx.voice.call(session),
			standby: (state, until, ctx) => (state === "off" ? ctx.voice.standby(null) : ctx.toast(`${state} ${until}`)),
		},
	};

	test("the fake host stands by, hears the call and says why it doesn't listen", async () => {
		const host = fakeHost(plugin);
		await host.hello();
		expect(host.standby).toEqual({ surface: "floating", composer: "ask", label: "hey you" });
		const session = await host.voiceStart("floating", "ask", { standby: true });
		host.voiceAudio(session, Int16Array.from([1]));
		await host.idle();
		expect(host.calls).toEqual([session]);
		await host.voiceStandby("paused", 5);
		await host.voiceStandby("off");
		expect(host.standby).toBeNull();
		expect(host.messages.flatMap((m) => (m.type === "toast" ? [m.text] : []))).toEqual(["standby", "paused 5"]);
		expect(host.invalid).toEqual([]);
		host.close();
	});
});

test("the call panel shows the exchange going on, with everything else around the composer", () => {
	const composer = { type: "composer", id: "ask", action: { id: "send", label: "Ask" }, voice: {} } as const;
	const messages = [{ role: "user", text: "a" }, { role: "assistant", text: "b" }, { role: "user", text: "c" }, { role: "assistant", text: "d" }] as const;
	const notice = { type: "text", text: "Wait" } as const;
	const tree = { type: "floating", mode: "panel", children: [{ type: "conversation", id: "chat", messages: [...messages], more: { id: "earlier", label: "Earlier" } }, notice, composer] } as Shown;
	const view = callView(tree, "ask");
	expect(view.composer?.id).toBe("ask");
	expect(view.body).toEqual([{ type: "conversation", id: "chat", messages: messages.slice(2) }, notice] as never);
	expect(callView(tree, "other")).toEqual({ composer: null, body: [] });
	expect(callView(null, "ask")).toEqual({ composer: null, body: [] });
});
