import { describe, expect, test } from "bun:test";
import type { Node } from "../src/shared/formatted";
import { installContext, stepText } from "../src/ui/lib/install";
import { shortcutVoiceLink, voiceComposerOf, voiceLink, voiceLinkSteps, voiceRequest, voiceTarget, type VoiceCandidate } from "../src/ui/lib/voice-link";

const composer = (id: string, voice: boolean): Node => ({ type: "composer", id, single: true, action: { id: "ask", label: "Ask" }, ...(voice ? { voice: {} } : {}) }) as Node;
const floating = (...children: Node[]): Node => ({ type: "floating", mode: "bar", children }) as Node;
const talks = floating({ type: "text", text: "Hi" } as Node, composer("ask", true));
const types = floating(composer("ask", false));
const plugin = (id: string, tree: Node | null, running = true): VoiceCandidate => ({ id, name: id[0]!.toUpperCase() + id.slice(1), running, tree });

describe("voice link address", () => {
	test("bare for the plugin used last, or naming one", () => {
		expect(voiceLink("https://mac.tail.ts.net:47380")).toBe("https://mac.tail.ts.net:47380/?voice");
		expect(voiceLink("https://mac.tail.ts.net:47380/", "agent")).toBe("https://mac.tail.ts.net:47380/?voice=agent");
		expect(voiceLink("http://localhost:5174", "a b")).toBe("http://localhost:5174/?voice=a%20b");
	});

	test("a Shortcut's address opens in Safari whatever the default browser", () => {
		expect(shortcutVoiceLink("https://mac.tail.ts.net:47380")).toBe("x-safari-https://mac.tail.ts.net:47380/?voice");
		expect(shortcutVoiceLink("https://mac.tail.ts.net:47380/", "agent")).toBe("x-safari-https://mac.tail.ts.net:47380/?voice=agent");
	});

	test("reads what an address asks for, with other parameters around it", () => {
		expect(voiceRequest("?voice")).toEqual({ plugin: null });
		expect(voiceRequest("?voice=")).toEqual({ plugin: null });
		expect(voiceRequest("?voice=agent")).toEqual({ plugin: "agent" });
		expect(voiceRequest("?install&voice=agent")).toEqual({ plugin: "agent" });
		expect(voiceRequest("?voice=%20agent%20")).toEqual({ plugin: "agent" });
		expect(voiceRequest("")).toBeNull();
		expect(voiceRequest("?install")).toBeNull();
		expect(voiceRequest("?voices")).toBeNull();
		// Round trip.
		expect(voiceRequest(new URL(voiceLink("https://m", "x/y")).search)).toEqual({ plugin: "x/y" });
	});
});

describe("voice composer", () => {
	test("finds the composer that takes voice, at any depth", () => {
		expect(voiceComposerOf(talks)?.id).toBe("ask");
		expect(voiceComposerOf(floating({ type: "stack", children: [composer("deep", true)] } as Node))?.id).toBe("deep");
		expect(voiceComposerOf(types)).toBeNull();
		expect(voiceComposerOf(null)).toBeNull();
	});
});

describe("voice target", () => {
	test("the plugin used last comes first", () => {
		expect(voiceTarget([plugin("agent", talks), plugin("notes", talks)], null, "notes")).toEqual({ kind: "start", plugin: "notes", composer: "ask" });
		expect(voiceTarget([plugin("agent", talks), plugin("notes", talks)], null, null)).toEqual({ kind: "start", plugin: "agent", composer: "ask" });
		expect(voiceTarget([plugin("agent", talks), plugin("notes", talks)], null, "gone")).toEqual({ kind: "start", plugin: "agent", composer: "ask" });
	});

	test("passes over plugins that don't take voice or don't run", () => {
		expect(voiceTarget([plugin("notes", types), plugin("off", talks, false), plugin("agent", talks)], null, "notes")).toEqual({ kind: "start", plugin: "agent", composer: "ask" });
	});

	test("waits for a running plugin's tree ahead of it, until the wait is over", () => {
		const list = [plugin("agent", null), plugin("notes", talks)];
		expect(voiceTarget(list, null, "agent")).toEqual({ kind: "wait" });
		expect(voiceTarget(list, null, "agent", true)).toEqual({ kind: "start", plugin: "notes", composer: "ask" });
		// A tree behind the choice doesn't hold it.
		expect(voiceTarget([plugin("agent", talks), plugin("notes", null)], null, "agent")).toEqual({ kind: "start", plugin: "agent", composer: "ask" });
		// A stopped plugin never sends one, so it isn't waited for.
		expect(voiceTarget([plugin("agent", null, false), plugin("notes", talks)], null, "agent")).toEqual({ kind: "start", plugin: "notes", composer: "ask" });
	});

	test("says why when nothing takes voice", () => {
		expect(voiceTarget([], null, null)).toEqual({ kind: "none", reason: "no plugin here takes voice" });
		expect(voiceTarget([plugin("notes", types)], null, null)).toEqual({ kind: "none", reason: "none of your plugins takes voice right now" });
		expect(voiceTarget([plugin("agent", null)], null, null, true)).toEqual({ kind: "none", reason: "none of your plugins takes voice right now" });
	});

	test("a named plugin is that one or none, opened when it's there", () => {
		const list = [plugin("agent", talks), plugin("notes", types), plugin("off", null, false), plugin("slow", null)];
		expect(voiceTarget(list, "agent", "notes")).toEqual({ kind: "start", plugin: "agent", composer: "ask" });
		expect(voiceTarget(list, "notes", null)).toEqual({ kind: "none", reason: "Notes doesn't take voice", open: "notes" });
		expect(voiceTarget(list, "off", null)).toEqual({ kind: "none", reason: "Off isn't running", open: "off" });
		expect(voiceTarget(list, "slow", null)).toEqual({ kind: "wait" });
		expect(voiceTarget(list, "slow", null, true)).toEqual({ kind: "none", reason: "Slow didn't answer", open: "slow" });
		expect(voiceTarget(list, "nope", null)).toEqual({ kind: "none", reason: "no plugin “nope” here takes voice" });
	});
});

describe("voice link steps", () => {
	const ua = {
		iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1",
		ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15",
		android: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36",
		mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
	};

	test("an iPhone gets the Shortcut, the Action button and the Lock Screen", () => {
		const steps = voiceLinkSteps(installContext(ua.iphone, 5))!;
		const text = steps.map((s) => stepText(s.text)).join("\n");
		expect(text).toContain("Open URLs");
		expect(text).toContain("Action button");
		expect(text).toContain("Lock Screen");
		// The last step is a first run during setup: pairing and the microphone, not when it's needed.
		const last = steps.at(-1)!;
		expect(stepText(last.text)).toBe("Run it once now: unlock, pair Safari, and set its microphone to Allow");
		expect(stepText(last.hint!)).toContain("Settings app → Apps → Safari → Microphone (under Settings for Websites) → Allow");
		expect(stepText(last.hint!)).not.toContain("Website Settings");
		expect(stepText(steps[0]!.hint!)).toContain("x-safari-https://");
		expect(stepText(last.hint!)).toContain("Pair a device");
	});

	test("an iPad has no Action button", () => {
		const text = voiceLinkSteps(installContext(ua.ipad, 5))!.map((s) => stepText(s.text)).join("\n");
		expect(text).not.toContain("Action button");
		expect(text).toContain("Control Center");
	});

	test("nothing to set up elsewhere", () => {
		expect(voiceLinkSteps(installContext(ua.android, 5))).toBeNull();
		expect(voiceLinkSteps(installContext(ua.mac, 0))).toBeNull();
	});
});
