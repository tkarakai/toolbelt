// The voice link (docs/remote-access.md, "Talking from the Lock Screen"): an address that opens
// ToolBelt straight into a voice conversation, `…/?voice` (the floating plugin the device talked to
// last, else the first that takes voice) or `…/?voice=<plugin id>`. A phone runs it from a Shortcut
// on the Action button, a Lock Screen control or Siri. These are the pure rules; `VoiceLink.tsx`
// applies them.
import type { Node } from "../../shared/formatted";
import type { InstallContext, InstallStep } from "./install";

export const VOICE_PARAM = "voice";

/** The address that starts talking: to the given plugin, or to the one used last. */
export const voiceLink = (origin: string, plugin?: string) =>
	`${origin.replace(/\/+$/, "")}/?${VOICE_PARAM}${plugin ? `=${encodeURIComponent(plugin)}` : ""}`;

/**
 * The voice link for a Shortcut on an iPhone or iPad: `x-safari-https://…` opens it in Safari even
 * when another browser (Chrome) is the default. Safari is where the microphone can stay on Allow;
 * the Home Screen app and other browsers ask again. The scheme is undocumented but works from
 * iOS 17 on (not iOS 16), which the Action button and Lock Screen controls need anyway.
 */
export const shortcutVoiceLink = (origin: string, plugin?: string) => `x-safari-${voiceLink(origin, plugin)}`;

/** What an address asks for: talking (to a plugin, or null for the one used last), or nothing. */
export function voiceRequest(search: string): { plugin: string | null } | null {
	const params = new URLSearchParams(search);
	if (!params.has(VOICE_PARAM)) return null;
	const plugin = params.get(VOICE_PARAM)?.trim();
	return { plugin: plugin || null };
}

/** A floating plugin as the link sees it: whether it runs, and its floating tree once it arrived. */
export type VoiceCandidate = { id: string; name: string; running: boolean; tree: Node | null };

export type VoiceTarget =
	/** A tree that decides it hasn't arrived yet. */
	| { kind: "wait" }
	| { kind: "start"; plugin: string; composer: string }
	/** Nothing to talk to; `reason` finishes "Can't start talking: …". */
	| { kind: "none"; reason: string; open?: string };

type Composer = Extract<Node, { type: "composer" }>;
/** The composer in a tree that takes voice (a floating window's), if any. */
export function voiceComposerOf(tree: Node | null | undefined): Composer | null {
	if (!tree) return null;
	if (tree.type === "composer") return tree.voice ? tree : null;
	const kids = (tree as { children?: Node[] }).children;
	if (Array.isArray(kids))
		for (const c of kids) {
			const hit = voiceComposerOf(c);
			if (hit) return hit;
		}
	return null;
}

/**
 * Which plugin and composer to talk to. `candidates` are the floating plugins in sidebar order;
 * `requested` the link's plugin, `last` the one whose sheet showed last. A named plugin is that
 * one or none; otherwise the one used last comes first, then the others in order, and a running
 * plugin whose tree hasn't arrived holds the choice (`settled` once the wait is over: then it's
 * passed over).
 */
export function voiceTarget(candidates: VoiceCandidate[], requested: string | null, last: string | null, settled = false): VoiceTarget {
	if (requested) {
		const p = candidates.find((c) => c.id === requested);
		if (!p) return { kind: "none", reason: `no plugin “${requested}” here takes voice` };
		if (!p.running) return { kind: "none", reason: `${p.name} isn't running`, open: p.id };
		if (!p.tree) return settled ? { kind: "none", reason: `${p.name} didn't answer`, open: p.id } : { kind: "wait" };
		const composer = voiceComposerOf(p.tree);
		return composer ? { kind: "start", plugin: p.id, composer: composer.id } : { kind: "none", reason: `${p.name} doesn't take voice`, open: p.id };
	}
	const ordered = [...candidates.filter((c) => c.id === last), ...candidates.filter((c) => c.id !== last)];
	for (const p of ordered) {
		if (!p.running) continue;
		if (!p.tree) {
			if (settled) continue;
			return { kind: "wait" };
		}
		const composer = voiceComposerOf(p.tree);
		if (composer) return { kind: "start", plugin: p.id, composer: composer.id };
	}
	return { kind: "none", reason: candidates.length ? "none of your plugins takes voice right now" : "no plugin here takes voice" };
}

/** How to put the link on this device's Action button, Lock Screen or Siri; null where there's no such place. */
export function voiceLinkSteps(context: InstallContext): InstallStep[] | null {
	if (context.device !== "iphone" && context.device !== "ipad") return null;
	const iphone = context.device === "iphone";
	return [
		{ text: "Copy the Shortcut address below", hint: "It starts with **x-safari-https://** so it opens in Safari even when Chrome or another browser is your default." },
		{ text: "In **Shortcuts**, tap [add:New shortcut], add the **Open URLs** action and paste the address", hint: "Name it **Talk to ToolBelt**: Siri runs it by that name." },
		iphone
			? {
					text: "Put it on the **Action button** (Settings → Action Button → Shortcut) or the Lock Screen",
					hint: "For the Lock Screen, touch and hold it, tap **Customize**, then **Lock Screen**, and replace a control at the bottom with **Shortcut**.",
				}
			: { text: "Add it to **Control Center** or the Lock Screen as a **Shortcut** control" },
		{
			text: "**Run it once now:** unlock, pair Safari, and set its microphone to **Allow**",
			hint: "Safari pairs on its own, apart from the Home Screen app: get a code from **Pair a device** on your Mac. For the microphone, open the **Settings** app → **Apps** → **Safari** → **Microphone** (under Settings for Websites) → **Allow**; this lets websites in Safari use it without asking. From then on it opens ToolBelt already listening, without a tap.",
		},
	];
}
