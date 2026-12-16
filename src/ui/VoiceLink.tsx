// The voice link (docs/remote-access.md, "Talking from the Lock Screen"): an address with `?voice`
// opens ToolBelt straight into a voice conversation. The request is taken out of the address at
// startup, so a reload doesn't start talking again, and waits for the Mac's plugins and their
// floating trees (and for pairing, which holds both back). Then it opens the plugin's window or
// sheet and starts talking without a tap where the browser allows it; where it doesn't, one tap on
// Start talking does. Leaving the page before it starts drops the request.
import { useEffect, useState, useSyncExternalStore } from "react";
import { Mic } from "lucide-react";
import { toast } from "sonner";
import { inApp } from "@/lib/device";
import { treeOf, usePluginsKnown, useTreesChanged } from "@/lib/store";
import { startVoice } from "@/lib/voice";
import { VOICE_PARAM, voiceRequest, voiceTarget, type VoiceCandidate } from "@/lib/voice-link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSidebar } from "@/components/ui/sidebar";
import { useFloating } from "./Floating";

const SURFACE = "floating";
/** How long, once the plugin list is in, a plugin's floating tree may take before it's passed over. */
const TREE_WAIT_MS = 15_000;

let pending: { plugin: string | null } | null = null;
let arrived = false;
/** This page was opened to talk: the install card waits for another visit. */
export const arrivedToTalk = () => arrived;
const listeners = new Set<() => void>();
const setPending = (next: typeof pending) => {
	pending = next;
	listeners.forEach((l) => l());
};
const usePending = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => pending);

/** Called once at startup in a browser, before the hash router reads the address. */
export function captureVoiceLink() {
	if (inApp) return;
	const url = new URL(location.href);
	const request = voiceRequest(url.search);
	if (!request) return;
	url.searchParams.delete(VOICE_PARAM);
	history.replaceState(history.state, "", url.pathname + url.search + url.hash);
	arrived = true;
	setPending(request);
	// Someone who leaves before it starts didn't ask to talk later.
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden" && pending) setPending(null);
	});
}

/** Starts the conversation the address asked for; mounted inside the floating windows' provider. */
export function VoiceLink() {
	const request = usePending();
	const f = useFloating();
	const known = usePluginsKnown();
	useTreesChanged();
	const [settled, setSettled] = useState(false);
	// Who the tap dialog names; kept while it closes, so its title doesn't change on the way out.
	const [ask, setAsk] = useState<{ plugin: string; composer: string; name: string } | null>(null);
	const [asking, setAsking] = useState(false);

	// Once the plugins are in, their trees get a while to arrive.
	useEffect(() => {
		if (!request || !known) return;
		const timer = setTimeout(() => setSettled(true), TREE_WAIT_MS);
		return () => clearTimeout(timer);
	}, [request, known]);

	const candidates: VoiceCandidate[] = (f?.plugins ?? []).map((p) => ({
		id: p.manifest.id,
		name: p.manifest.name,
		running: p.state === "running" || p.state === "starting",
		tree: treeOf(p.manifest.id, SURFACE),
	}));
	const { isMobile } = useSidebar();
	const last = (isMobile ? f?.sheet.id : f?.order.at(-1)) ?? null;
	const target = request && known && f ? voiceTarget(candidates, request.plugin, last, settled) : null;

	useEffect(() => {
		// `pending`, not the render's `request`: an effect run twice (StrictMode) acts once.
		if (!target || target.kind === "wait" || !f || !pending) return;
		setPending(null);
		if (target.kind === "none") {
			toast.error(`Can't start talking: ${target.reason}.`);
			if (target.open) f.open(target.open);
			return;
		}
		const { plugin, composer } = target;
		f.open(plugin);
		void startVoice(plugin, SURFACE, composer, { unprompted: true }).then((started) => {
			if (started !== "tap") return;
			setAsk({ plugin, composer, name: f.plugins.find((p) => p.manifest.id === plugin)?.manifest.name ?? "the plugin" });
			setAsking(true);
		});
	});

	return (
		<Dialog open={asking} onOpenChange={setAsking}>
			<DialogContent showCloseButton={false} className="sm:max-w-sm">
				<DialogHeader>
					<DialogTitle icon={<Mic className="size-5" />}>Talk to {ask?.name}?</DialogTitle>
					<DialogDescription>
						Your browser turns on the microphone after a tap. To start talking right away next time, allow the microphone for this site in its settings.
					</DialogDescription>
				</DialogHeader>
				<DialogFooter className="flex-row justify-end">
					<Button variant="outline" onClick={() => setAsking(false)}>
						Not now
					</Button>
					<Button
						autoFocus
						onClick={() => {
							// Straight from the tap: the microphone and the speaker open within its gesture.
							if (ask) void startVoice(ask.plugin, SURFACE, ask.composer);
							setAsking(false);
						}}
					>
						<Mic />
						Start talking
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
