// A paired device standing by for a call word in the Mac's place (docs/architecture.md, "Standby
// microphone"; src/ui/lib/voice.ts holds the microphone): the button beside a composer's
// microphone, the line that says it listens, and a dark screen while the device lies there. A
// browser hears only while its page is in front, so the screen stays on.
import { useContext, useEffect, useState } from "react";
import { Ear, EarOff, X } from "lucide-react";
import type { StandbyView } from "../shared/standby";
import { remoteClient } from "@/lib/device";
import { useStandby } from "@/lib/store";
import { SurfaceContext } from "@/lib/uistate";
import { startStandby, stopStandby, useStandbyHere, useTalking, useVoiceLevel } from "@/lib/voice";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useSidebar } from "@/components/ui/sidebar";
import { ShortcutTooltip } from "@/components/shortcut-tooltip";

/** Untouched this long while it listens, the screen goes dark. */
const DARK_MS = 60_000;
/** The words on the dark screen move this often, so they don't burn in. */
const DRIFT_MS = 60_000;

const listen = (v: StandbyView | null) => void startStandby((v?.plugins ?? []).map((p) => p.id));
const callWords = (v: StandbyView | null) => (v?.plugins ?? []).map((p) => `“${p.label}”`).join(", ");

/** The call words this device can listen for beside this composer: its plugin's is among them. */
function useOffered() {
	const v = useStandby();
	const plugin = useContext(SurfaceContext).split("/")[0];
	return remoteClient && v?.plugins.some((p) => p.id === plugin) ? callWords(v) : null;
}

/** Beside a composer's microphone: this device listens for the call word from now on. */
export function ListenButton() {
	const words = useOffered();
	const v = useStandby();
	const here = useStandbyHere();
	if (!words || here.phase === "on") return null;
	const label = `Listen for ${words}`;
	return (
		<ShortcutTooltip label={label}>
			<Button
				variant="ghost"
				size="icon-sm"
				aria-label={label}
				disabled={here.phase === "starting"}
				onMouseDown={(e) => e.preventDefault()}
				onClick={() => listen(v)}
				className="shrink-0 rounded-full text-muted-foreground"
			>
				<Ear />
			</Button>
		</ShortcutTooltip>
	);
}

/** A dot that swells with what the microphone hears, so the person sees that it does. */
function Hearing({ dim }: { dim?: boolean }) {
	const level = useVoiceLevel();
	return (
		<span aria-hidden="true" className="grid size-4 shrink-0 place-items-center">
			<i style={{ scale: 1 + level }} className={cn("size-2 rounded-full transition-[scale] duration-100", dim ? "bg-violet-400/70" : "bg-violet-500 dark:bg-violet-300")} />
		</span>
	);
}

function Line({ words, className }: { words: string; className?: string }) {
	const here = useStandbyHere();
	const talking = useTalking();
	const v = useStandby();
	const elsewhere = v?.state === "talking";
	if (talking || (here.phase === "off" && !here.stopped)) return null;
	const on = here.phase === "on";
	return (
		<div role="status" className={cn("flex min-w-0 items-center gap-2 rounded-full border bg-popover py-1 pr-1 pl-2.5 text-[13px] text-popover-foreground", on && "border-violet-500/45", className)}>
			{here.phase === "off" ? <EarOff className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : <Hearing />}
			<span className="min-w-0 flex-1 leading-tight">
				{here.phase === "off" ? (
					<>
						<span className="font-medium">Stopped listening</span>
						<span className="block truncate text-xs text-muted-foreground">{here.stopped}</span>
					</>
				) : (
					<span className="block truncate font-medium">{!on || !words ? "Starting to listen…" : elsewhere ? "Listens again after the conversation" : `Listening for ${words}`}</span>
				)}
			</span>
			{here.phase === "off" && words && (
				<Button size="sm" variant="ghost" onClick={() => listen(v)} className="shrink-0 rounded-full bg-violet-500/12 text-violet-600 hover:bg-violet-500/20 dark:text-violet-300">
					Listen again
				</Button>
			)}
			{here.phase === "off" ? (
				<Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={() => stopStandby()} className="shrink-0 rounded-full text-muted-foreground">
					<X />
				</Button>
			) : (
				<Button size="sm" variant="ghost" onClick={() => stopStandby()} className="shrink-0 rounded-full text-muted-foreground">
					Stop
				</Button>
			)}
		</div>
	);
}

/** Above a composer: that this device listens, with Stop, or why it stopped. */
export function StandbyLine({ className }: { className?: string }) {
	const words = useOffered();
	return words ? <Line words={words} className={className} /> : null;
}

/** On a paired device's page: the line at the bottom while no sheet covers it, and the dark screen. */
export function StandbyHere() {
	const v = useStandby();
	const here = useStandbyHere();
	const talking = useTalking();
	const { isMobile } = useSidebar();
	const [dark, setDark] = useState(false);
	const waits = here.phase === "on" && !talking;
	useEffect(() => {
		if (!waits) return setDark(false);
		let timer = setTimeout(() => setDark(true), DARK_MS);
		const touched = () => {
			clearTimeout(timer);
			timer = setTimeout(() => setDark(true), DARK_MS);
		};
		const events = ["pointerdown", "keydown", "wheel", "touchmove"] as const;
		events.forEach((e) => window.addEventListener(e, touched, { capture: true, passive: true }));
		return () => {
			clearTimeout(timer);
			events.forEach((e) => window.removeEventListener(e, touched, { capture: true }));
		};
	}, [waits]);
	const words = callWords(v);
	return (
		<>
			{/* Under a phone's sheet, whose composer has the line itself; beside the round button. */}
			<div className={cn("pointer-events-none fixed z-40 flex", isMobile ? "right-20 left-4 bottom-[calc(var(--mobile-tab-bar,env(safe-area-inset-bottom))+0.75rem)]" : "inset-x-0 bottom-4 justify-center")}>
				<Line words={words} className="pointer-events-auto max-w-full shadow-lg" />
			</div>
			{dark && <DarkScreen words={words} onWake={() => setDark(false)} />}
		</>
	);
}

function DarkScreen({ words, onWake }: { words: string; onWake: () => void }) {
	const [step, setStep] = useState(0);
	useEffect(() => {
		const timer = setInterval(() => setStep((s) => s + 1), DRIFT_MS);
		return () => clearInterval(timer);
	}, []);
	return (
		<button
			type="button"
			autoFocus
			aria-label={`Listening for ${words}. Show ToolBelt`}
			onClick={onWake}
			className="fixed inset-0 z-[80] cursor-default bg-black text-white/55 outline-none animate-in fade-in-0 duration-1000 motion-reduce:animate-none"
		>
			<span style={{ top: `${32 + ((step * 7) % 36)}%`, left: `${50 + (((step * 5) % 13) - 6)}%` }} className="absolute flex w-[80vw] max-w-sm -translate-1/2 flex-col items-center gap-3 text-center">
				<Hearing dim />
				<span className="text-base">{words ? `Listening for ${words}` : "Starting to listen…"}</span>
				<span className="text-xs text-white/35">Tap to show ToolBelt</span>
			</span>
		</button>
	);
}
