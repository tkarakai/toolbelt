// A select drawn as cards (capability `ui.choice-cards`): every option on show, each saying what
// picking it does; or as a segmented control (capability `ui.segmented-field`) for a few short ones.
import { useContext, useRef } from "react";
import type { Field } from "../../shared/protocol";
import { cn } from "@/lib/utils";
import { useSlidingThumb } from "@/lib/sliding-thumb";
import { ReadOnly } from "./read-only";
import { Compact } from "./cells";

/** A picked choice card's outline, tint and dot, in its option's tone (`ui.choice-cards`). */
const CHOICE_TONE: Record<string, { card: string; dot: string }> = {
	default: { card: "border-foreground ring-1 ring-foreground", dot: "border-foreground" },
	muted: { card: "border-foreground ring-1 ring-foreground", dot: "border-foreground" },
	danger: { card: "border-destructive/60 bg-destructive/5 ring-1 ring-destructive/60 dark:bg-destructive/10", dot: "border-destructive" },
	warning: { card: "border-amber-500/70 bg-amber-500/5 ring-1 ring-amber-500/70", dot: "border-amber-500" },
	success: { card: "border-emerald-500/70 bg-emerald-500/5 ring-1 ring-emerald-500/70", dot: "border-emerald-500" },
	info: { card: "border-sky-500/70 bg-sky-500/5 ring-1 ring-sky-500/70", dot: "border-sky-500" },
};

/**
 * A select drawn as cards (`appearance: "cards"`, capability `ui.choice-cards`): a radio group,
 * every option a card with its label and what picking it does. Side by side where two fit, one
 * under another where they don't. Arrow keys move the pick, as in any radio group; a click picks.
 */
export function ChoiceCards({ id, field, onChange }: { id: string; field: Extract<Field, { type: "select" }>; onChange: (v: string) => void }) {
	const readOnly = useContext(ReadOnly);
	const box = useRef<HTMLDivElement>(null);
	// A value no option has (`ui.select-unpicked`, "" by convention): nothing is picked yet, and the first card takes the focus.
	const picked = field.options.some((o) => o.value === field.value) ? field.value : undefined;
	const focusable = picked ?? field.options[0]?.value;
	const pick = (value: string, focus = false) => {
		if (readOnly) return;
		if (value !== field.value) onChange(value);
		if (focus) box.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(value)}"]`)?.focus();
	};
	const step = (from: string, by: number) => {
		const at = field.options.findIndex((o) => o.value === from);
		const next = field.options[(at + by + field.options.length) % field.options.length];
		if (next) pick(next.value, true);
	};
	return (
		<div ref={box} id={id} role="radiogroup" aria-label={field.label} aria-readonly={readOnly || undefined} className="grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
			{field.options.map((o) => {
				const on = o.value === picked;
				const tone = CHOICE_TONE[o.tone ?? "default"] ?? CHOICE_TONE.default!;
				return (
					<button
						key={o.value}
						type="button"
						role="radio"
						aria-checked={on}
						data-value={o.value}
						tabIndex={o.value === focusable ? 0 : -1}
						onClick={() => pick(o.value)}
						onKeyDown={(e) => {
							if (e.key === "ArrowDown" || e.key === "ArrowRight") (e.preventDefault(), step(o.value, 1));
							else if (e.key === "ArrowUp" || e.key === "ArrowLeft") (e.preventDefault(), step(o.value, -1));
						}}
						className={cn(
							"flex min-w-0 items-start gap-2.5 rounded-xl border bg-card p-3 text-left outline-none transition-[border-color,box-shadow,background-color] duration-200 ease-out focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none",
							on ? tone.card : "border-border hover:bg-accent/50",
							readOnly && "cursor-default",
						)}>
						<span aria-hidden className={cn("mt-px size-4 shrink-0 rounded-full border transition-[border-width,border-color] duration-200 ease-out motion-reduce:transition-none", on ? cn("border-[5px]", tone.dot) : "border-[1.5px] border-muted-foreground/40")} />
						<span className="flex min-w-0 flex-col gap-0.5">
							<span className="text-sm leading-snug font-semibold">{o.label}</span>
							{o.description && <span className="text-xs leading-snug text-muted-foreground">{o.description}</span>}
						</span>
					</button>
				);
			})}
		</div>
	);
}

/**
 * A select drawn as a segmented control (`appearance: "segmented"`, capability
 * `ui.segmented-field`): two to four short exclusive choices (In/Out, Fixed/Variable) side by
 * side, the picked one under the sliding selection shape. A radio group: one Tab stop, arrow keys
 * move the pick, Home/End go to the ends. The segments share the width and wrap onto a second row
 * when their labels don't fit (a phone), rather than cutting them off.
 */
export function SegmentedField({ id, field, onChange }: { id: string; field: Extract<Field, { type: "select" }>; onChange: (v: string) => void }) {
	const readOnly = useContext(ReadOnly);
	// In an `options` grid's cell it's a size smaller, and stays on one line.
	const compact = useContext(Compact);
	const box = useRef<HTMLDivElement>(null);
	useSlidingThumb(box, '[role="radio"][aria-checked="true"]');
	const picked = field.options.some((o) => o.value === field.value) ? field.value : undefined;
	const focusable = picked ?? field.options[0]?.value;
	const pick = (value: string, focus = false) => {
		if (focus) box.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(value)}"]`)?.focus();
		if (readOnly || value === field.value) return;
		onChange(value);
	};
	const go = (from: string, key: string) => {
		const at = field.options.findIndex((o) => o.value === from);
		const n = field.options.length;
		const to = key === "Home" ? 0 : key === "End" ? n - 1 : key === "ArrowRight" || key === "ArrowDown" ? (at + 1) % n : (at - 1 + n) % n;
		const next = field.options[to];
		if (next) pick(next.value, true);
	};
	return (
		<div
			ref={box}
			id={id}
			role="radiogroup"
			aria-label={field.label}
			aria-readonly={readOnly || undefined}
			data-slot="segmented"
			data-compact={compact || undefined}
			className={cn("relative isolate flex max-w-full gap-[3px] rounded-lg bg-muted text-muted-foreground", compact ? "p-0.5" : "flex-wrap p-[3px]")}
		>
			<span data-slot="tabs-thumb" role="presentation" className="-z-10" />
			{field.options.map((o) => {
				const on = o.value === picked;
				return (
					<button
						key={o.value}
						type="button"
						role="radio"
						aria-checked={on}
						data-value={o.value}
						title={o.description}
						tabIndex={o.value === focusable ? 0 : -1}
						onClick={() => pick(o.value)}
						onKeyDown={(e) => {
							if (["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) && !e.metaKey && !e.altKey && !e.ctrlKey) (e.preventDefault(), go(o.value, e.key));
						}}
						className={cn(
							"inline-flex min-w-0 flex-[1_1_auto] items-center justify-center rounded-md font-medium whitespace-nowrap outline-none transition-colors duration-200 ease-out focus-visible:ring-[3px] focus-visible:ring-ring motion-reduce:transition-none",
							compact ? "h-[22px] px-2 text-xs" : "h-[26px] px-3 text-sm",
							on ? "text-selected-foreground" : "text-foreground/60 hover:bg-accent hover:text-foreground dark:text-muted-foreground dark:hover:text-foreground",
							readOnly && "cursor-default",
						)}
					>
						{o.label}
					</button>
				);
			})}
		</div>
	);
}
