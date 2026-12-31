// Whether this device stands by for a call word (docs/architecture.md, "Standby microphone"), the
// same on the Mac and on a paired device listening in its place: the ear beside a composer's
// microphone, a line above it for a few seconds when that changes, and an ear on the way to a closed
// floating window. A paired device's page also says why it stopped, and has a dark screen for while it
// lies there: a browser hears only while its page is in front, so the screen stays on
// (src/ui/lib/voice.ts holds its microphone).
import { useContext, useEffect, useRef, useState } from "react";
import { Ear, EarOff, Laptop, Smartphone, X } from "lucide-react";
import { standbyEar, type StandbyEar, type StandbyView } from "../shared/standby";
import { remoteClient } from "@/lib/device";
import { openUrl, standbyRequest, useStandby, useStandbyLevel } from "@/lib/store";
import { SurfaceContext } from "@/lib/uistate";
import { startStandby, stopStandby, useStandbyHere, useTalking, useVoiceLevel } from "@/lib/voice";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useSidebar } from "@/components/ui/sidebar";
import { ShortcutTooltip } from "@/components/shortcut-tooltip";
import { MICROPHONE_SETTINGS, PauseItems, words as stateWords } from "./Standby";

/** Untouched this long while it listens, the screen goes dark. */
const DARK_MS = 60_000;
/** The words on the dark screen move this often, so they don't burn in. */
const DRIFT_MS = 60_000;
/** The line above a composer shows this long after a change... */
const LINE_MS = 5000;
/** ...once the new state has held for this long: taking over passes through others. */
const SETTLE_MS = 400;

/** This device listens from now on: the person's tap on the ear, or on Listen again. */
const listenHere = (v: StandbyView | null) => void (remoteClient ? startStandby((v?.plugins ?? []).map((p) => p.id)) : standbyRequest({ operation: "resume" }));
/** The call words listened for; on the Mac, of the plugins the person allowed. */
const callWords = (v: StandbyView | null) => (v?.plugins ?? []).filter((p) => remoteClient || p.allowed || v?.away).map((p) => `“${p.label}”`).join(", ");

type Here = { v: StandbyView; ear: StandbyEar; title: string; detail?: string };
/** What this device does for a plugin's call word (any plugin's without one); null: nothing waits for a call. */
function useEar(plugin?: string): Here | null {
	const v = useStandby();
	const here = useStandbyHere();
	if (!v?.plugins.some((p) => (!plugin || p.id === plugin) && (remoteClient || p.allowed || v.away))) return null;
	const ear = standbyEar(v, remoteClient ? here.phase : undefined);
	return { v, ear, ...earWords(v, ear) };
}
function earWords(v: StandbyView, ear: StandbyEar): { title: string; detail?: string } {
	switch (ear) {
		case "on": return { title: `Listening for ${callWords(v)}` };
		case "elsewhere": return { title: `Listening on ${v.away ? (v.device ?? "another device") : "the Mac"}` };
		case "waits": return { title: "Listens again after the conversation" };
		case "starting": return { title: "Starting to listen…" };
		// Why the Mac itself doesn't listen; a paired device only waits for a tap.
		default: return remoteClient ? { title: "Not listening" } : stateWords(v);
	}
}
/** The ear beside this composer: its plugin's. */
const useEarHere = () => useEar(useContext(SurfaceContext).split("/")[0]);

/** How loud this device's microphone is while it stands by. */
const useLevel = remoteClient ? useVoiceLevel : useStandbyLevel;
/** Behind the ear, swelling with what the microphone hears, so the person sees that it does. */
function Glow() {
	const level = useLevel();
	return <span aria-hidden="true" style={{ scale: 1 + level * 0.45 }} className="absolute inset-0 rounded-full bg-violet-500/25 transition-[scale] duration-150 dark:bg-violet-400/30" />;
}

/**
 * Beside a composer's microphone, on every device: filled while this device listens, plain when a
 * tap makes it listen, with a small device when another one does, crossed out when it can't. While
 * it listens, or can't, a tap opens what it does and what the person can do about it.
 */
export function EarButton() {
	const here = useEarHere();
	if (!here) return null;
	const { v, ear, title, detail } = here;
	const menu = ear === "on" || ear === "waits" || ear === "blocked";
	const microphone = ear === "on" && !remoteClient ? v.device : undefined;
	const Where = v.away ? Smartphone : Laptop;
	const tip = ear === "elsewhere" ? { label: title, detail: "Listen here instead" } : ear === "idle" ? { label: `Listen for ${callWords(v)}`, detail: remoteClient ? undefined : [title, detail].filter(Boolean).join(" · ") } : { label: title, detail };
	const button = (
		<Button
			variant="ghost"
			size="icon-sm"
			data-standby-ear={ear}
			aria-label={[tip.label, tip.detail].filter(Boolean).join(". ")}
			disabled={ear === "starting"}
			onMouseDown={(e) => e.preventDefault()}
			onClick={menu ? undefined : () => listenHere(v)}
			className={cn("relative shrink-0 rounded-full text-muted-foreground", ear === "on" && "bg-violet-500 text-white hover:bg-violet-600 hover:text-white aria-expanded:bg-violet-600 aria-expanded:text-white dark:bg-violet-500 dark:hover:bg-violet-400")}
		>
			{ear === "on" && <Glow />}
			{ear === "blocked" ? <EarOff /> : <Ear className={cn("relative", ear === "elsewhere" && "-translate-x-0.5 -translate-y-0.5")} />}
			{ear === "elsewhere" && (
				<span aria-hidden="true" className="absolute -right-0.5 -bottom-0.5 grid size-3.5 place-items-center text-violet-600 dark:text-violet-300">
					<Where className="size-3" strokeWidth={2.5} />
				</span>
			)}
		</Button>
	);
	if (!menu) return <ShortcutTooltip label={tip.label} detail={tip.detail} side="top">{button}</ShortcutTooltip>;
	return (
		<DropdownMenu>
			<ShortcutTooltip label={tip.label} detail={tip.detail} side="top">
				<DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
			</ShortcutTooltip>
			{/* Its presses stay its own: around the button, the ask bar is dragged. */}
			<DropdownMenuContent align="end" side="top" className="w-auto max-w-72 min-w-52" onPointerDown={(e) => e.stopPropagation()}>
				<DropdownMenuLabel>
					<span className="block text-sm text-foreground">{title}</span>
					{(detail ?? microphone) && <span className="mt-0.5 block font-normal">{detail ?? microphone}</span>}
				</DropdownMenuLabel>
				<DropdownMenuSeparator />
				{remoteClient ? (
					<DropdownMenuItem onSelect={() => stopStandby()}>Stop listening</DropdownMenuItem>
				) : (
					<>
						{v.state === "battery" && <DropdownMenuItem onSelect={() => void standbyRequest({ operation: "setBattery", on: true })}>Listen on battery too</DropdownMenuItem>}
						{v.state === "not-allowed" && <DropdownMenuItem onSelect={() => openUrl(MICROPHONE_SETTINGS)}>Open Privacy settings</DropdownMenuItem>}
						<PauseItems />
					</>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** On the way to a closed floating window (its sidebar item, a phone's round button): this device listens for its call word. */
export function useListensFor(plugin: string): string | null {
	const here = useEar(plugin);
	return here?.ear === "on" ? here.title : null;
}

/** A dot that swells with what the microphone hears. */
function Hearing({ dim }: { dim?: boolean }) {
	const level = useLevel();
	return (
		<span aria-hidden="true" className="grid size-4 shrink-0 place-items-center">
			<i style={{ scale: 1 + level }} className={cn("size-2 rounded-full transition-[scale] duration-100", dim ? "bg-violet-400/70" : "bg-violet-500 dark:bg-violet-300")} />
		</span>
	);
}

/** True for a few seconds after what it says changed, and at first when a device listens. */
function useNews(here: Here | null): boolean {
	// About to say (`undefined`) changes nothing yet.
	const key = !here ? null : here.ear === "starting" ? undefined : `${here.ear} ${here.title} ${here.detail ?? ""}`;
	const listening = here?.ear === "on" || here?.ear === "elsewhere";
	const last = useRef<string | null>(null);
	const [news, setNews] = useState<string | null>(null);
	useEffect(() => {
		if (key === null) last.current = null;
		if (!key || key === last.current) return;
		const timer = setTimeout(() => {
			// The first is no news, unless it's that the microphone is open.
			if (last.current !== null || listening) setNews(key);
			last.current = key;
		}, SETTLE_MS);
		return () => clearTimeout(timer);
	}, [key, listening]);
	useEffect(() => {
		if (news === null) return;
		const timer = setTimeout(() => setNews(null), LINE_MS);
		return () => clearTimeout(timer);
	}, [news]);
	return news !== null && news === key;
}

/** `over`: the few seconds' line lies over what's above it, so nothing moves. */
function Line({ here, className, over }: { here: Here | null; className?: string; over?: string }) {
	const { stopped } = useStandbyHere();
	const talking = useTalking();
	const news = useNews(here);
	if (talking) return null;
	const pill = "flex min-w-0 items-center gap-2 rounded-full border bg-popover text-[13px] text-popover-foreground";
	// It stopped by itself: that stays until the person has seen it.
	if (stopped)
		return (
			<div role="status" className={cn(pill, "py-1 pr-1 pl-2.5", className)}>
				<EarOff className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
				<span className="min-w-0 flex-1 leading-tight">
					<span className="font-medium">Stopped listening</span>
					<span className="block truncate text-xs text-muted-foreground">{stopped}</span>
				</span>
				{here && (
					<Button size="sm" variant="ghost" onClick={() => listenHere(here.v)} className="shrink-0 rounded-full bg-violet-500/12 text-violet-600 hover:bg-violet-500/20 dark:text-violet-300">
						Listen again
					</Button>
				)}
				<Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={() => stopStandby()} className="shrink-0 rounded-full text-muted-foreground">
					<X />
				</Button>
			</div>
		);
	if (!here || !news || here.ear === "waits") return null;
	return (
		<div role="status" className={cn(pill, "py-1.5 pr-3.5 pl-2.5 animate-in fade-in-0 duration-200", here.ear === "on" && "border-violet-500/45", className, over)}>
			{here.ear === "on" ? <Hearing /> : here.ear === "elsewhere" ? <Ear className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : <EarOff className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
			<span className="min-w-0 flex-1 truncate">
				<span className="font-medium">{here.title}</span>
				{here.detail && <span className="text-muted-foreground"> · {here.detail}</span>}
			</span>
		</div>
	);
}

/** Above a composer: that this device listens or doesn't any more, for a few seconds; why it stopped by itself, until dismissed. */
export function StandbyLine({ className, over }: { className?: string; over?: string }) {
	const here = useEarHere();
	return here && <Line here={here} className={className} over={over} />;
}

/** On a paired device's page: the same line at the bottom about its own microphone, while no sheet covers it, and the dark screen. */
export function StandbyHere() {
	const any = useEar();
	const v = any?.v ?? null;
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
				<Line here={here.phase === "on" || here.stopped ? any : null} className="pointer-events-auto max-w-full shadow-lg" />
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
