// A composer's voice (capability `ui.voice`): the microphone button beside the box, and the voice
// strip in its place while a conversation is on (src/ui/lib/voice.ts holds the audio). The plugin
// says what the conversation is doing (`voice.state`, `hint`, `words`, `note`); the strip shows it
// on every screen, and the screen holding the microphone adds its level and End.
import { useContext, useMemo } from "react";
import { Keyboard, Mic, MicOff } from "lucide-react";
import type { VoiceState } from "../../shared/protocol";
import type { Node } from "../../shared/formatted";
import { payloadFor } from "../../shared/actions";
import { cn } from "@/lib/utils";
import { SurfaceContext } from "@/lib/uistate";
import { muteVoice, startVoice, stopVoice, useVoice, useVoiceLevel, type VoiceHere } from "@/lib/voice";
import { Button } from "@/components/ui/button";
export { voiceComposerOf } from "@/lib/voice-link";
import { ShortcutTooltip } from "@/components/shortcut-tooltip";

type ComposerNode = Extract<Node, { type: "composer" }>;
type Emit = (name: string, payload?: unknown) => void;

/** The plugin and surface a composer is rendered on (SurfaceContext is "plugin/surface"). */
function useWhere() {
	const where = useContext(SurfaceContext);
	return useMemo(() => {
		const i = where.indexOf("/");
		return i < 0 ? null : { plugin: where.slice(0, i), surface: where.slice(i + 1) };
	}, [where]);
}

/** Whether a composer's voice conversation shows here: held by this screen or another. */
export function useComposerVoice(node: ComposerNode | undefined | null): (VoiceHere & { plugin: string; surface: string }) | null {
	const where = useWhere();
	const here = useVoice(where?.plugin ?? "", where?.surface ?? "", node?.voice ? node.id : "");
	if (!node?.voice || !where) return null;
	return { ...here, ...where };
}

/** A composer's placeholder while the person types during its voice conversation (the plugin's is for a new question). */
export const VOICE_TYPING_PLACEHOLDER = "Add to the conversation…";

/** The microphone button beside a composer's box. */
export function MicButton({ node, keys, large }: { node: ComposerNode; keys?: string; large?: boolean }) {
	const where = useWhere();
	if (!node.voice || !where) return null;
	const label = node.voice.label ?? "Talk";
	return (
		<ShortcutTooltip label={label} keys={keys}>
			<Button
				variant="ghost"
				size="icon-sm"
				aria-label={label}
				disabled={node.action.disabled}
				onMouseDown={(e) => e.preventDefault()}
				onClick={() => void startVoice(where.plugin, where.surface, node.id)}
				className={cn("shrink-0 rounded-full bg-violet-500/12 text-violet-600 hover:bg-violet-500/20 hover:text-violet-700 dark:text-violet-300 dark:hover:text-violet-200", large && "size-9")}
			>
				<Mic />
			</Button>
		</ShortcutTooltip>
	);
}

const LABELS: Record<VoiceState, [string, string]> = {
	listening: ["Listening", "Talk any time"],
	holding: ["Still listening…", "Take your time"],
	thinking: ["Thinking", "Talk to interrupt"],
	speaking: ["Speaking", "Talk to interrupt"],
	waiting: ["Waiting for you", ""],
};

/** Five bars following the level; still while the screen isn't the one listening. */
function Level({ live, state }: { live: boolean; state?: VoiceState }) {
	const level = useVoiceLevel();
	const quiet = !live || state === "waiting" || state === "thinking";
	const shape = [0.45, 0.8, 1, 0.7, 0.5];
	return (
		<span aria-hidden="true" className="flex h-6 w-8 shrink-0 items-center justify-center gap-[3px]">
			{shape.map((k, i) => (
				<i
					key={i}
					style={{ height: quiet ? 4 : Math.max(4, Math.round(4 + level * k * 18)) }}
					className={cn("block w-1 rounded-full", state === "speaking" ? "border-[1.5px] border-violet-500 dark:border-violet-300" : "bg-violet-500 dark:bg-violet-300", quiet && "opacity-50", state === "holding" && "animate-pulse")}
				/>
			))}
		</span>
	);
}

/**
 * The voice strip, in place of a composer's box while a conversation is on: the words heard so
 * far, the plugin's note, the level, what it's doing, and End (on the screen holding the
 * microphone). `onType` switches back to the box without ending the conversation.
 */
export function VoiceStrip({ node, here, emit, mobile, onType, compact }: { node: ComposerNode; here: VoiceHere; emit: Emit; mobile?: boolean; onType?: () => void; compact?: boolean }) {
	const v = node.voice!;
	const where = useWhere();
	const state = here.mine ? (here.starting ? undefined : (v.state ?? "listening")) : v.state;
	const [defaultLabel, defaultHint] = here.muted ? ["Muted", "Unmute to talk"] : state ? LABELS[state] : here.starting ? ["Starting…", ""] : ["", ""];
	const label = here.mine ? defaultLabel : `Listening on ${here.elsewhere}`;
	const hint = here.mine ? (here.muted ? defaultHint : (v.hint ?? defaultHint)) : state ? defaultLabel : "";
	return (
		<div className="flex flex-col gap-1.5" data-voice-strip>
			{v.words && <p className="px-1 text-sm text-muted-foreground" aria-live="polite">{v.words}</p>}
			{v.note && (
				<span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground animate-in fade-in-0 duration-200" role="status">
					{v.note.text}
					{v.note.action && (
						<button type="button" className="font-medium text-violet-600 hover:underline dark:text-violet-300" onClick={() => emit(v.note!.action!.id, payloadFor({ kind: "action", action: v.note!.action!.id, composer: node.id }))}>
							{v.note.action.label}
						</button>
					)}
				</span>
			)}
			<div
				className={cn(
					"flex items-center gap-2 rounded-2xl border border-violet-500/45 bg-popover py-1.5 pr-1.5 pl-2.5 shadow-[0_0_0_3px_rgb(139_92_246/0.14)]",
					compact && "rounded-xl py-1",
				)}
			>
				<Level live={here.mine && !here.starting && !here.muted} state={here.muted ? "waiting" : state} />
				<span className="flex min-w-0 flex-1 flex-col leading-tight">
					<span className="truncate text-[13px] font-semibold" aria-live="polite">{label}</span>
					{hint && <span className="truncate text-xs text-muted-foreground">{hint}</span>}
				</span>
				{here.mine && onType && !v.only && (
					<ShortcutTooltip label="Type instead">
						<Button variant="ghost" size="icon-sm" aria-label="Type instead" onMouseDown={(e) => e.preventDefault()} onClick={onType} className="text-muted-foreground">
							<Keyboard />
						</Button>
					</ShortcutTooltip>
				)}
				{here.mine && !here.starting && (
					<ShortcutTooltip label={here.muted ? "Unmute" : "Mute"}>
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label={here.muted ? "Unmute" : "Mute"}
							onMouseDown={(e) => e.preventDefault()}
							onClick={() => muteVoice(!here.muted)}
							className={cn("text-muted-foreground", here.muted && "bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300", mobile && "size-9")}
						>
							{/* What pressing it does: a crossed-out microphone mutes, a plain one unmutes. */}
							{here.muted ? <Mic /> : <MicOff />}
						</Button>
					</ShortcutTooltip>
				)}
				{!here.mine && where && (
					<Button
						size={mobile ? "sm" : "xs"}
						variant="ghost"
						onMouseDown={(e) => e.preventDefault()}
						onClick={() => void startVoice(where.plugin, where.surface, node.id)}
						className={cn("shrink-0 rounded-full bg-violet-500/12 px-3 font-semibold text-violet-600 hover:bg-violet-500/20 hover:text-violet-700 dark:text-violet-300 dark:hover:text-violet-200", mobile && "h-9 px-4")}
					>
						Talk here
					</Button>
				)}
				{here.mine && (
					<Button
						size={mobile ? "sm" : "xs"}
						variant="ghost"
						onMouseDown={(e) => e.preventDefault()}
						onClick={() => stopVoice()}
						className={cn("shrink-0 rounded-full bg-destructive/12 px-3 font-semibold text-destructive hover:bg-destructive/20 hover:text-destructive", mobile && "h-9 px-4")}
					>
						End
					</Button>
				)}
			</div>
		</div>
	);
}

/** While typing during a conversation: the way back to the voice strip (the microphone still listens). */
export function BackToTalking({ onClick }: { onClick: () => void }) {
	return (
		<ShortcutTooltip label="Back to the voice strip">
			<Button variant="ghost" size="xs" onMouseDown={(e) => e.preventDefault()} onClick={onClick} className="shrink-0 gap-1.5 rounded-full bg-violet-500/12 text-violet-600 hover:bg-violet-500/20 dark:text-violet-300">
				<span className="size-1.5 rounded-full bg-violet-500 motion-safe:animate-pulse" />
				<Mic />
				Listening
			</Button>
		</ShortcutTooltip>
	);
}
