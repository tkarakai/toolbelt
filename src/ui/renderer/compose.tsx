// Writing in place (capabilities `ui.composer` and `ui.row-pane`): a Markdown box that sends on
// ⌘↵ and cancels on Esc, the `composer` node built on it, and the inline Markdown field of a
// drawer's property sheet (formatted text that turns into an editor). Typing stays here; the
// plugin hears what was sent or committed.
import { createContext, forwardRef, lazy, Suspense, useContext, useEffect, useRef, useState, type ClipboardEvent } from "react";
import type { Field } from "../../shared/protocol";
import type { Node } from "../../shared/formatted";
import { cn } from "@/lib/utils";
import { Icon } from "@/lib/icon";
import { isTyping, useUIState } from "@/lib/uistate";
import { overlayOpen } from "@/lib/keyboard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { KeyHint } from "@/components/key-hint";
import { ArrowUp, Pencil } from "lucide-react";
import { FloatingSurface } from "./floating-context";
import { ListenButton } from "../StandbyHere";
import { BackToTalking, MicButton, VOICE_TYPING_PLACEHOLDER, VoiceStrip, useComposerVoice } from "./voice";
import { touchPrimary } from "@/lib/device";
import { Markdown, type Emit } from "./Render";
import { ReadOnly } from "./read-only";
import { payloadFor } from "../../shared/actions";
import { pastedLines } from "./pasted-lines";

/** The row whose drawer pane holds what's rendered (its events carry it as `rowId`). */
export const PaneRow = createContext<string | undefined>(undefined);

export type MarkdownBoxHandle = { focus(): void; set(text: string): void; text(): string };

export type BoxProps = {
	value: string;
	label: string;
	placeholder?: string;
	autoFocus?: boolean;
	/** The height it keeps while empty and unfocused, in lines. */
	rows?: number;
	/** ⌘↵. */
	onSubmit?: (text: string) => void;
	/** Esc. Without it, Esc is left to whatever holds the box. */
	onCancel?: () => void;
	onBlur?: (text: string) => void;
	onChange?: (text: string) => void;
	onFocus?: () => void;
	className?: string;
};

const LazyBox = lazy(() => import("./editor").then((m) => ({ default: m.MarkdownBox })));

/**
 * Markdown styled as it's typed (as in a Markdown `textarea`), with send and cancel keys. The
 * editor (editor.tsx) loads on first use; until then an empty box of the same size holds its place.
 */
export const MarkdownBox = forwardRef<MarkdownBoxHandle, BoxProps>(function MarkdownBox(props, ref) {
	const fallback = (
		<div
			style={{ minHeight: `${(props.rows ?? 1) * 1.55 + 1}rem` }}
			className={cn("rounded-lg border border-input bg-background dark:bg-input/30", props.className)}
		/>
	);
	return (
		<Suspense fallback={fallback}>
			<LazyBox ref={ref} {...props} />
		</Suspense>
	);
});

/**
 * Back to the list the box belongs to: from a drawer, the table beside it; else the screen's
 * list. The keyboard then carries on where it was.
 */
export function leaveToCollection(from: Element | null) {
	const drawer = from?.closest("[data-inspector]");
	const table = drawer?.parentElement?.querySelector<HTMLElement>("[data-table-focus]");
	if (table) return table.focus({ preventScroll: true });
	document.querySelector<HTMLElement>("[data-navigation-collection]")?.focus({ preventScroll: true });
}

/** The `composer` node: write, send, and the box is empty and ready for the next one. */
export function Composer({ node, emit }: { node: Extract<Node, { type: "composer" }>; emit: Emit }) {
	const row = useContext(PaneRow);
	const [draft, setDraft] = useUIState(`composer:${node.id}:${row ?? ""}`, "");
	const [focused, setFocused] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const box = useRef<MarkdownBoxHandle>(null);
	const input = useRef<HTMLInputElement>(null);
	const send = (text: string) => {
		if (!text.trim() || node.action.disabled) return;
		emit(node.action.id, payloadFor({ kind: "action", action: node.action.id, composer: node.id, text: text.trim() }));
		setDraft("");
		box.current?.set("");
	};
	// `lines` (ui.composer-lines): a paste of several lines into a one-line box is sent at once,
	// with its line breaks and indents, instead of being run together on one line.
	const pasteLines = (e: ClipboardEvent<HTMLInputElement>) => {
		if (!node.lines || node.action.disabled) return;
		const target = e.currentTarget;
		const text = pastedLines(draft, e.clipboardData.getData("text/plain"), target.selectionStart ?? draft.length, target.selectionEnd ?? draft.length);
		if (text === undefined) return;
		e.preventDefault();
		emit(node.action.id, payloadFor({ kind: "action", action: node.action.id, composer: node.id, text }));
		setDraft("");
	};
	// Its key focuses it while the keyboard is on this surface and nothing is being typed.
	useEffect(() => {
		if (!node.key) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== node.key || e.metaKey || e.ctrlKey || e.altKey || isTyping(e) || !root.current?.getClientRects().length) return;
			const pane = root.current.closest<HTMLElement>("[data-keyboard-pane]");
			if (pane && pane.dataset.keyboardActive !== "true") return;
			if (overlayOpen()) return;
			e.preventDefault();
			if (node.single) input.current?.focus();
			else box.current?.focus();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [node.key, node.single]);
	const hint = node.key ? <KeyHint keys={node.key.toUpperCase()} /> : null;
	// In a floating window the composer is a raised tray over the bottom of the conversation, with
	// a send button (a phone has no ⌘↵).
	const floating = useContext(FloatingSurface);
	// Voice (`ui.voice`, floating windows): the strip replaces the box while a conversation is on.
	const voice = useComposerVoice(floating ? node : null);
	const [typing, setTyping] = useState(false);
	useEffect(() => {
		if (!voice?.mine) setTyping(false);
	}, [voice?.mine]);
	// Typing during a conversation: the box says it adds to the conversation (the plugin's
	// placeholder is for a new question), and it takes the keyboard.
	const inConversation = !!voice?.mine && typing;
	useEffect(() => {
		if (!inConversation) return;
		if (node.single) input.current?.focus();
		else box.current?.focus();
	}, [inConversation, node.single]);
	const placeholder = inConversation && !node.action.disabled ? VOICE_TYPING_PLACEHOLDER : (node.placeholder ?? node.action.label);
	const mic = floating && node.voice ? (voice?.mine ? <BackToTalking onClick={() => setTyping(false)} /> : <><ListenButton /><MicButton node={node} /></>) : null;
	if (voice && ((voice.mine && !typing) || voice.elsewhere))
		return (
			<div ref={root} data-pane-id={node.id} data-floating-composer>
				<VoiceStrip node={node} here={voice} emit={emit} mobile={touchPrimary} onType={() => setTyping(true)} />
			</div>
		);
	if (floating && node.voice?.only)
		return (
			<div ref={root} data-pane-id={node.id} data-floating-composer className="flex items-center gap-2 rounded-2xl border bg-muted py-1.5 pr-1.5 pl-3 shadow-[0_6px_20px_-8px_rgb(0_0_0/0.3)]">
				<span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{node.placeholder ?? node.voice.label ?? "Tap the microphone to start"}</span>
				<ListenButton />
				<MicButton node={node} large />
			</div>
		);
	const sendButton = (text: () => string) => (
		<Button
			size="icon-sm"
			aria-label={node.action.label}
			disabled={!draft.trim() || node.action.disabled}
			onMouseDown={(e) => e.preventDefault()}
			onClick={() => send(text())}
			className="shrink-0 rounded-full transition-opacity duration-200"
		>
			<ArrowUp />
		</Button>
	);
	const tray = cn(
		"rounded-2xl border bg-muted shadow-[0_6px_20px_-8px_rgb(0_0_0/0.3)] transition-[border-color,box-shadow] duration-200 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/40",
		// Still in the voice conversation: the strip's violet edge.
		inConversation && "border-violet-500/45 focus-within:border-violet-500/60 focus-within:ring-violet-500/20",
	);
	if (node.single && floating)
		return (
			<div ref={root} data-pane-id={node.id} data-floating-composer className={cn("flex items-center gap-2 py-1.5 pr-1.5 pl-3", tray)}>
				<Icon name={node.action.icon ?? "sparkles"} aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
				<input
					ref={input}
					value={draft}
					disabled={node.action.disabled}
					aria-label={node.action.label}
					placeholder={placeholder}
					autoComplete="off"
					enterKeyHint="send"
					onChange={(e) => setDraft(e.target.value)}
					onPaste={pasteLines}
					onFocus={() => setFocused(true)}
					onBlur={() => setFocused(false)}
					onKeyDown={(e) => {
						if (e.nativeEvent.isComposing) return;
						if (e.key === "Enter") (e.preventDefault(), send(draft));
						else if (e.key === "Escape" && draft) (e.preventDefault(), e.stopPropagation(), setDraft(""));
					}}
					// 16 px on a phone, so iOS doesn't zoom in on focus.
					className="h-8 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground disabled:opacity-60 sm:text-sm"
				/>
				{!focused && !draft && hint}
				{mic}
				{sendButton(() => draft)}
			</div>
		);
	if (node.single)
		return (
			<div ref={root} data-pane-id={node.id} className="relative">
				<Icon name={node.action.icon ?? "plus"} className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
				<Input
					ref={input}
					value={draft}
					aria-label={node.action.label}
					placeholder={node.placeholder ?? node.action.label}
					onChange={(e) => setDraft(e.target.value)}
					onPaste={pasteLines}
					onFocus={() => setFocused(true)}
					onBlur={() => setFocused(false)}
					onKeyDown={(e) => {
						if (e.nativeEvent.isComposing) return;
						if (e.key === "Enter") (e.preventDefault(), send(draft));
						else if (e.key === "Escape" || (e.key === "ArrowDown" && !e.shiftKey)) {
							e.preventDefault();
							e.stopPropagation();
							if (e.key === "Escape" && draft) setDraft("");
							else leaveToCollection(root.current);
						}
					}}
					className="h-8 pr-16 pl-8 text-sm"
				/>
				<span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2">{focused ? (draft.trim() ? <KeyHint keys="↵" /> : null) : hint}</span>
			</div>
		);
	const open = focused || !!draft;
	if (floating)
		return (
			<div ref={root} data-pane-id={node.id} data-floating-composer className={cn("flex flex-col p-1", tray)}>
				<MarkdownBox
					ref={box}
					value={draft}
					label={node.action.label}
					placeholder={placeholder}
					rows={open ? 2 : 1}
					onChange={setDraft}
					onSubmit={send}
					onCancel={() => leaveToCollection(root.current)}
					onFocus={() => setFocused(true)}
					onBlur={() => setFocused(false)}
					className="max-h-[40dvh] overflow-y-auto border-0 bg-transparent text-base focus-within:ring-0 sm:text-sm dark:bg-transparent"
				/>
				<div className="flex items-center justify-end gap-2 pr-0.5 pl-2.5">
					<span className={cn("mr-auto truncate max-sm:hidden text-xs text-muted-foreground transition-opacity duration-200", open ? "opacity-100" : "opacity-0")}>Markdown · ⌘↵ to send</span>
					{mic}
					{sendButton(() => box.current?.text() ?? draft)}
				</div>
			</div>
		);
	return (
		<div ref={root} data-pane-id={node.id} className="space-y-1.5">
			<MarkdownBox
				ref={box}
				value={draft}
				label={node.action.label}
				placeholder={node.placeholder ?? node.action.label}
				rows={open ? 3 : 1}
				onChange={setDraft}
				onSubmit={send}
				onCancel={() => leaveToCollection(root.current)}
				onFocus={() => setFocused(true)}
				onBlur={() => setFocused(false)}
			/>
			<div className={cn("flex items-center justify-end gap-2 overflow-hidden transition-[height,opacity] duration-200", open ? "h-7 opacity-100" : "h-0 opacity-0")}>
				<span className="mr-auto truncate text-xs text-muted-foreground">Markdown · Esc to leave</span>
				<Button size="xs" aria-keyshortcuts="Meta+Enter" disabled={!draft.trim() || node.action.disabled} tabIndex={open ? 0 : -1} onMouseDown={(e) => e.preventDefault()} onClick={() => send(box.current?.text() ?? draft)}>
					{node.action.icon && <Icon name={node.action.icon} />}
					{node.action.label}
					<KeyHint keys="⌘↵" />
				</Button>
			</div>
		</div>
	);
}

/**
 * The inline Markdown field's box, read or being edited: the Markdown editor's own (a composer's
 * box, editor.tsx `MarkdownBox`: border, fill, 0.5 rem × 0.625 rem padding, 14 px at 1.55, one line
 * tall at least), so opening it to edit changes nothing but the caret. Filled, it keeps room on the
 * right for the edit button, in the editor too.
 */
const MARKDOWN_BOX = "min-h-[2.55rem] w-full rounded-lg border border-input bg-background px-2.5 py-2 text-left text-sm leading-[1.55] dark:bg-input/30";

/**
 * A Markdown `textarea` in an inline form: the formatted text, which becomes an editor on click.
 * Its links open in the browser, so a filled field also has an edit button (top right, level with
 * the first line) that is always a way in, even when a link fills the box: shown on hover or focus,
 * always on touch screens, with a finger-sized hit area. Tab reaches the edit button, then each
 * link. Empty, the whole box is the button (↵ or Space). Leaving the editor or ⌘↵ commits; Esc
 * puts the text back.
 */
export function InlineMarkdown({ id, field, onChange }: { id: string; field: Extract<Field, { type: "textarea" }>; onChange: (v: string) => void }) {
	const readOnly = useContext(ReadOnly);
	const [editing, setEditing] = useState(false);
	const opener = useRef<HTMLElement | null>(null);
	const setOpener = (el: HTMLElement | null) => {
		opener.current = el;
	};
	const done = useRef(false);
	const filled = !!field.value.trim();
	const name = field.label || "text";
	const edit = () => {
		done.current = false;
		setEditing(true);
	};
	const finish = (text: string | null, refocus: boolean) => {
		if (done.current) return;
		done.current = true;
		if (text !== null && text !== field.value) onChange(text);
		setEditing(false);
		if (refocus) setTimeout(() => opener.current?.focus({ preventScroll: true }));
	};
	// Read-only (an approval's View details): only the formatted text, never an editor.
	if (readOnly)
		return (
			<div id={id} className={MARKDOWN_BOX}>
				{filled ? <Markdown text={field.value} className="space-y-2" /> : <span className="text-muted-foreground">{field.placeholder || "Empty"}</span>}
			</div>
		);
	if (editing)
		return (
			<MarkdownBox
				value={field.value}
				label={field.label || "Text"}
				placeholder={field.placeholder}
				rows={Math.min(field.rows ?? 4, 8)}
				autoFocus
				onSubmit={(t) => finish(t, true)}
				onCancel={() => finish(null, true)}
				onBlur={(t) => finish(t, false)}
				className={cn("w-full", filled && "[&_.cm-line]:pr-9!")}
			/>
		);
	if (!filled)
		return (
			<div
				ref={setOpener}
				id={id}
				role="button"
				tabIndex={0}
				aria-label={`Edit ${name}`}
				onClick={edit}
				onKeyDown={(e) => {
					if ((e.key === "Enter" || e.key === " ") && !e.metaKey && !e.altKey && !e.ctrlKey) {
						e.preventDefault();
						edit();
					}
				}}
				className={cn(MARKDOWN_BOX, "cursor-text outline-none transition-[border-color,box-shadow] duration-200 hover:border-ring/60 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50")}
			>
				<span className="text-muted-foreground">{field.placeholder || "Add text…"}</span>
			</div>
		);
	return (
		<div
			onClick={(e) => {
				if ((e.target as HTMLElement).closest("a, button")) return;
				edit();
			}}
			className={cn(
				MARKDOWN_BOX,
				"group/md relative cursor-text pr-9 transition-[border-color,box-shadow] duration-200 hover:border-ring/60 has-[[data-edit]:focus-visible]:border-ring has-[[data-edit]:focus-visible]:ring-3 has-[[data-edit]:focus-visible]:ring-ring/50",
			)}
		>
			<button
				ref={setOpener}
				id={id}
				type="button"
				data-edit
				aria-label={`Edit ${name}`}
				title={`Edit ${name}`}
				onClick={edit}
				className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md text-muted-foreground opacity-0 outline-none transition-[opacity,background-color,color] duration-200 ease-out group-hover/md:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-60 pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
			>
				<Pencil className="size-3.5" aria-hidden />
			</button>
			<Markdown text={field.value} className="space-y-2" />
		</div>
	);
}
