// An agent asking to make changes (docs/agent-interface.md, Approvals): one sheet on a phone, a
// dialog on wider screens, drawn by ToolBelt from what it resolved and from the plugin's own
// description (its approval preview's summary, when it has one). The headline is what happens
// ("Settle") to what ("#79 Milk", its number first), then the item's facts on chips, those that change ringed, then
// each change as "field → new value". Details (beside the summary on a wide screen, below it on
// a phone) has each value before and after, what doesn't change, and what ToolBelt itself checked,
// with View details for what each item showed when the agent asked. A batch (`run_batch`) shows
// its steps in order and is allowed or denied as a whole.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, Bot, Check, ChevronLeft, ChevronRight, ChevronUp, Info, LoaderCircle, Minus, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { AllowButton } from "@/components/allow-button";
import { Icon } from "@/lib/icon";
import { agentsRequest, approvalDetails } from "@/lib/store";
import { cn } from "@/lib/utils";
import { allowAnswer, approvalChoices, changeSentence, defaultChoice, denyAnswer, type ApprovalChoice } from "@/lib/approval-choice";
import { dotClass, pillClass } from "./renderer/colors";
import { Markdown, ReadOnlyDetails, TagPill } from "./renderer/Render";
import { MarkNote } from "./renderer/read-only";
import type { ApprovalDetails, ChangePreview, ChangeRequest, ChangeStep, ChangeTarget, PlacedMark, TargetSuffix, ViewApproval } from "../shared/agents";
import type { PreviewSummary, SummaryChange, SummaryChip, SummaryChoice, SummaryRow, SummarySubject } from "../shared/protocol";

async function run(request: Parameters<typeof agentsRequest>[0]) {
	try {
		await agentsRequest(request);
	} catch (error) {
		toast.error(error instanceof Error ? error.message : String(error));
	}
}

/** Seconds left until `at`, ticking. */
export function useSecondsLeft(at: number | undefined) {
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		if (!at) return;
		const t = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(t);
	}, [at]);
	return at ? Math.max(0, Math.ceil((at - now) / 1000)) : 0;
}

/** What a change does, in a sentence, by its declared effect. */
const EFFECT_TEXT: Record<ChangeStep["effect"], (plugin: string) => string> = {
	view: () => "It changes only the agent’s own copy of the screen.",
	write: (plugin) => `It changes your data in ${plugin}.`,
	external: (plugin) => `It reaches outside ${plugin}: it may open an app or website, start a process or send something.`,
	destructive: () => "It deletes something, or can’t be undone.",
};

type Tone = NonNullable<PreviewSummary["tone"]>;
/** A tone's tile (icon on a tint) and text color. */
const TONE: Record<Tone, { pill: Parameters<typeof pillClass>[0]; text: string; icon: string }> = {
	add: { pill: "success", text: "text-emerald-700 dark:text-emerald-300", icon: "plus" },
	change: { pill: "warning", text: "text-amber-800 dark:text-amber-300", icon: "pencil" },
	remove: { pill: "danger", text: "text-red-700 dark:text-red-300", icon: "minus" },
	danger: { pill: "danger", text: "text-red-700 dark:text-red-300", icon: "trash-2" },
};

/** The tints of what changes: amber for a new value, green for an addition, red for a removal. */
const TINT = {
	set: "bg-amber-500/14 dark:bg-amber-400/14",
	add: "bg-emerald-500/14 dark:bg-emerald-400/14",
	remove: "bg-red-500/12 dark:bg-red-400/14",
	removeText: "text-red-700 dark:text-red-300",
};

/** The summary the plugin gave, once it has described the step. */
const summaryOf = (step: ChangeStep) => (step.preview?.state === "ready" ? step.preview.summary : undefined);

/** A step's tone: the summary's, else by its effect. */
const toneOf = (step: ChangeStep): Tone => summaryOf(step)?.tone ?? (step.effect === "destructive" ? "danger" : "change");

/** "2 tasks", "3 items". */
const count = (n: number, noun?: string) => `${n} ${n === 1 ? "item" : (noun ?? "items")}`;

/** An item's own number ("#12"), in a quiet mono chip; `small` in rows and card headers. */
const Ref = ({ children, small, fresh, className }: { children?: ReactNode; small?: boolean; fresh?: boolean; className?: string }) => (
	<span
		className={cn(
			"inline-block shrink-0 rounded-md border font-mono leading-none font-medium tracking-normal whitespace-nowrap text-muted-foreground",
			small ? "bg-card px-[5px] py-[3px] text-xs" : "px-1.5 py-1 text-[0.8125rem]",
			fresh && "border-transparent bg-emerald-500/14 font-sans font-semibold text-emerald-700 dark:bg-emerald-400/14 dark:text-emerald-300",
			className,
		)}
	>
		{children}
	</span>
);

/**
 * Which of a series an item is ("Dec 2026"), after its name, as its table row shows it: the number
 * before the name, this after it.
 */
const Series = ({ suffix, className }: { suffix?: TargetSuffix; className?: string }) => (suffix ? <TagPill tag={suffix} plain className={className} /> : null);

/**
 * Which of a series an item is, as its row shows it after its title: its target's, found by its
 * number, else its title. None for a new item.
 */
function suffixOf(step: ChangeStep, item: { title: string; ref?: string; new?: boolean; suffix?: TargetSuffix }): TargetSuffix | undefined {
	if (item.suffix || item.new) return item.suffix;
	return (item.ref ? step.targets.find((t) => t.ref === item.ref) : undefined)?.suffix ?? step.targets.find((t) => t.title === item.title && (!item.ref || !t.ref))?.suffix;
}

/** The verb on its tone, after its icon on a tinted tile: "Settle", "Add a label". */
function Verb({ step, label }: { step: ChangeStep; label: string }) {
	const tone = TONE[toneOf(step)];
	return (
		<div className={cn("flex min-w-0 items-center gap-[7px] text-[0.90625rem] leading-tight font-semibold", tone.text)}>
			<span aria-hidden className={cn("flex size-6 shrink-0 items-center justify-center rounded-[7px]", pillClass(tone.pill))}>
				<Icon name={summaryOf(step)?.icon ?? tone.icon} className="size-[15px]" />
			</span>
			<span className="min-w-0 truncate">{label}</span>
		</div>
	);
}

/** The headline's name: large and bold, with its number; smaller for a batch's steps. */
const Title = ({ children, small }: { children: ReactNode; small?: boolean }) => (
	<p className={cn("min-w-0 font-bold tracking-[-0.022em] text-balance break-words text-foreground", small ? "mt-1.5 text-lg leading-[1.18]" : "mt-2 text-[1.4375rem] leading-[1.18]")}>{children}</p>
);

const WILL: Record<NonNullable<SummaryChip["will"]>, { ring: string; dot: string; word: string }> = {
	change: { ring: "shadow-[inset_0_0_0_1.5px_var(--color-amber-500)]", dot: "bg-amber-500", word: "changes" },
	add: { ring: "shadow-[inset_0_0_0_1.5px_var(--color-emerald-500)]", dot: "bg-emerald-500", word: "is added" },
	remove: { ring: "shadow-[inset_0_0_0_1.5px_var(--color-red-500)]", dot: "bg-red-500", word: "is removed" },
};

/** A fact on a chip: an icon or a color dot, a muted label, the text; ringed when the change alters it. */
export function Chip({ chip, fresh, outlined }: { chip: SummaryChip; fresh?: boolean; /** In a table cell: on the card's color, with a border. */ outlined?: boolean }) {
	const will = chip.will ? WILL[chip.will] : null;
	return (
		<span
			className={cn("inline-flex max-w-full min-w-0 items-center gap-[5px] rounded-lg px-2 py-1 text-[0.8125rem] leading-[18px] whitespace-nowrap text-foreground", outlined ? "border bg-card py-[3px]" : fresh ? "bg-emerald-500/14 dark:bg-emerald-400/14" : "bg-muted", will?.ring)}
			title={will ? `${chip.label ? `${chip.label} ` : ""}${chip.text} ${will.word}` : undefined}
		>
			{chip.color ? <span aria-hidden className={cn("size-[7px] shrink-0 rounded-full", dotClass(chip.color))} /> : chip.icon ? <Icon name={chip.icon} aria-hidden className={cn("size-3.5 shrink-0", fresh && !outlined ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground")} /> : null}
			{chip.label && <span className="shrink-0 font-normal text-muted-foreground">{chip.label}</span>}
			<span className={cn("min-w-0 truncate", chip.muted && "text-muted-foreground")}>{chip.text}</span>
			{will && <span aria-hidden className={cn("ml-0.5 size-1.5 shrink-0 rounded-full", will.dot)} />}
		</span>
	);
}

const Chips = ({ chips, fresh, label, className }: { chips: SummaryChip[]; fresh?: boolean; label: string; className?: string }) =>
	chips.length ? (
		<ul aria-label={label} className={cn("mt-3 flex min-w-0 flex-wrap gap-1.5", className)}>
			{chips.map((c, i) => (
				<li key={i} className="flex max-w-full min-w-0">
					<Chip chip={c} fresh={fresh} />
				</li>
			))}
		</ul>
	) : null;

const GLYPH: Record<SummaryChange["kind"], { icon: typeof Plus; pill: Parameters<typeof pillClass>[0]; word: string }> = {
	set: { icon: ArrowRight, pill: "warning", word: "becomes" },
	add: { icon: Plus, pill: "success", word: "adds" },
	remove: { icon: Minus, pill: "danger", word: "removes" },
};

/** A long value (a description): light Markdown, faded out after a few lines in the summary. */
const Long = ({ text, clamp }: { text: string; clamp?: boolean }) => (
	<div className={cn("min-w-0 font-normal", clamp && "max-h-[7.4em] overflow-hidden [mask-image:linear-gradient(black_55%,transparent)]")}>
		<Markdown light text={text} className="space-y-1.5 text-[0.90625rem] leading-[1.45]" />
	</div>
);

/** What changes, as "field → new value" under a rule (the value before is in the details). */
export function Changes({ changes, label = "What changes", ruled = true }: { changes: SummaryChange[]; label?: string; ruled?: boolean }) {
	if (!changes.length) return null;
	return (
		<dl aria-label={label} className={cn("grid min-w-0 gap-[9px]", ruled ? "mt-3.5 border-t pt-3" : "mt-3")}>
			{changes.map((c, i) => {
				const g = GLYPH[c.kind];
				return (
					<div key={i} className="grid min-w-0 grid-cols-[82px_minmax(0,1fr)] items-start gap-2.5">
						<dt className="truncate pt-0.5 text-[0.8125rem] text-muted-foreground">{c.field}</dt>
						<dd className="flex min-w-0 items-start gap-[7px] text-base leading-[1.3] font-semibold">
							<span aria-label={g.word} className={cn("flex size-5 shrink-0 items-center justify-center rounded-md", pillClass(g.pill))}>
								<g.icon className="size-[13px]" strokeWidth={2.6} aria-hidden />
							</span>
							{c.long && c.to ? (
								<Long text={c.to} clamp />
							) : (
								<span className={cn("flex min-w-0 items-center gap-1.5 break-words", c.kind === "remove" && TINT.removeText)}>
									{c.color && <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dotClass(c.color))} />}
									{c.icon && !c.color && <Icon name={c.icon} aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
									<span className="min-w-0 break-words">{c.to ?? (c.kind === "remove" ? "Removed" : "Nothing")}</span>
								</span>
							)}
						</dd>
					</div>
				);
			})}
		</dl>
	);
}

/**
 * What was picked in the dialog that decides how far the change reaches (`agent.summary-choices`):
 * the dialog's question, the answer in bold with what it does, and what it reaches under it, nested
 * as the rows are, in red when they go too.
 */
export function Choices({ choices, ruled = true }: { choices?: SummaryChoice[]; ruled?: boolean }) {
	if (!choices?.length) return null;
	return (
		<div className={cn("grid min-w-0 gap-3.5", ruled ? "mt-3.5 border-t pt-3" : "mt-3")}>
			{choices.map((c, i) => {
				const danger = c.tone === "danger";
				return (
					<section key={i} aria-label={c.question} className="min-w-0">
						<p className="text-[0.8125rem] leading-snug break-words text-muted-foreground">{c.question}</p>
						<div className="mt-1.5 flex min-w-0 items-start gap-[7px]">
							<span aria-hidden className={cn("mt-px flex size-5 shrink-0 items-center justify-center rounded-md", pillClass(danger ? "danger" : c.tone === "change" ? "warning" : "muted"))}>
								{danger ? <X className="size-[13px]" strokeWidth={2.6} /> : <Check className="size-[13px]" strokeWidth={2.6} />}
							</span>
							<div className="min-w-0">
								<p className={cn("text-base leading-[1.3] font-semibold break-words", danger && TINT.removeText)}>{c.answer}</p>
								{c.description && <p className="mt-0.5 text-[0.8125rem] leading-snug break-words text-muted-foreground">{c.description}</p>}
							</div>
						</div>
						{c.items?.length ? (
							<ul aria-label={`What ${c.answer} reaches`} className="mt-2 ml-[27px] grid gap-1">
								{c.items.map((it, j) => (
									<li key={j} className={cn("flex min-w-0 items-center gap-1.5 text-sm leading-tight", danger && TINT.removeText)} style={it.depth ? { paddingLeft: `${Math.min(it.depth, 8) * 18}px` } : undefined}>
										{it.ref && <Ref small>{it.ref}</Ref>}
										<span className="min-w-0 truncate" title={it.title}>
											{it.title}
										</span>
										<Series suffix={it.suffix} />
									</li>
								))}
								{c.more ? <li className="text-xs text-muted-foreground">and {c.more} more</li> : null}
							</ul>
						) : null}
					</section>
				);
			})}
		</div>
	);
}

/** Several items: one row each, its number, its name in bold, then which of a series it is. */
const SubjectRows = ({ step, subjects, fresh }: { step: ChangeStep; subjects: { title: string; ref?: string; new?: boolean; suffix?: TargetSuffix }[]; fresh?: boolean }) => (
	<ul aria-label="Items" className="mt-3 grid gap-1.5">
		{subjects.map((s, i) => (
			<li key={i} className="flex min-w-0 items-center gap-2 rounded-[10px] bg-muted px-2.5 py-2 text-sm">
				{s.ref && (
					<Ref small fresh={fresh || s.new}>
						{s.ref}
					</Ref>
				)}
				<span className="min-w-0 truncate font-semibold" title={s.title}>
					{s.title}
				</span>
				<Series suffix={suffixOf(step, s)} />
				<span aria-hidden className="flex-1" />
			</li>
		))}
	</ul>
);

/** The chips several items share, or none when they differ. */
function sharedContext(subjects: SummarySubject[]): SummaryChip[] | null {
	const first = JSON.stringify(subjects[0]?.context ?? []);
	return subjects.every((s) => JSON.stringify(s.context ?? []) === first) ? (subjects[0]?.context ?? []) : null;
}

/** A closing line under what changes (what it means for the rest). */
const Scope = ({ children }: { children: ReactNode }) => (
	<p className="mt-3 flex items-start gap-2 rounded-[10px] bg-muted px-[11px] py-[9px] text-[0.84375rem] leading-[1.4]">
		<Info aria-hidden className="mt-px size-[15px] shrink-0 text-muted-foreground" />
		<span className="min-w-0 break-words">{children}</span>
	</p>
);

/** What a fill sets, by its fields: "Labels", "Labels and Due", "Labels, Due and 2 more"; else the form's name. */
function fillWhat(step: ChangeStep) {
	const names = [...new Set((step.fields?.values ?? []).map((v) => v.label).filter(Boolean))];
	if (!names.length) return step.label;
	if (names.length === 1) return names[0]!;
	if (names.length === 2) return `${names[0]} and ${names[1]}`;
	return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/** A step's verb without a summary: the action's label, or "Change <fields>" for a fill. */
const verbOf = (step: ChangeStep) => (step.kind === "fill" ? `Change ${fillWhat(step)}` : step.label);

/** The headline's top: the verb, then the item (its number, then its name) or how many. */
export function StepHead({ step, pluginName, small }: { step: ChangeStep; pluginName: string; small?: boolean }) {
	const summary = summaryOf(step);
	if (summary) {
		const many = summary.subjects.length > 1;
		const one = summary.subjects[0];
		return (
			<div className="min-w-0">
				<Verb step={step} label={summary.verb} />
				{(many || one) && (
					<Title small={small}>
						{!many && one?.ref && (
							<Ref fresh={one.new} className="mr-2 align-[4px]">
								{one.ref}
							</Ref>
						)}
						{many ? count(summary.subjects.length, summary.noun) : one!.title}
						{!many && one && <Series suffix={suffixOf(step, one)} className="ml-2 align-[5px] tracking-normal" />}
					</Title>
				)}
			</div>
		);
	}
	const row = step.rowCount === 1 ? step.targets[0] : undefined;
	const name = row ? row.title : step.rowCount === 0 ? step.fields?.title : undefined;
	return (
		<div className="min-w-0">
			<Verb step={step} label={verbOf(step)} />
			<Title small={small}>
				{row?.ref && (
					<Ref className="mr-2 align-[4px]">
						{row.ref}
					</Ref>
				)}
				{name ?? (step.rowCount > 1 ? count(step.rowCount) : pluginName)}
				{row && <Series suffix={row.suffix} className="ml-2 align-[5px] tracking-normal" />}
			</Title>
		</div>
	);
}

/** A batch's step that waits for an earlier one to change its row: when it runs, and what happens if it can't. */
function AfterNote({ step }: { step: ChangeStep }) {
	if (step.after === undefined) return null;
	return (
		<p className="mt-2 text-xs text-muted-foreground">
			Runs once step {step.after} has changed it. If it can’t run then, it and the steps after it don’t run; the steps before it stay done.
		</p>
	);
}

/**
 * Under the headline: the items (one row each when there are several), their facts on chips and
 * what changes, from the plugin's summary; else what ToolBelt resolved (the rows' titles, the
 * values it sets, the plugin's question) and the plugin's prose.
 */
export function StepPeek({ step, pluginName, small }: { step: ChangeStep; pluginName: string; /** A batch's step: no rule above what changes. */ small?: boolean }) {
	const summary = summaryOf(step);
	if (summary) {
		const many = summary.subjects.length > 1;
		const one = summary.subjects[0];
		const shared = many ? sharedContext(summary.subjects) : null;
		const fresh = summary.subjects.every((s) => s.new);
		return (
			<div className="min-w-0">
				{many && <SubjectRows step={step} subjects={summary.subjects} fresh={fresh} />}
				{many && !shared ? (
					<ul className="mt-3 space-y-2">
						{summary.subjects.map((s, i) =>
							s.context?.length ? (
								<li key={i} className="min-w-0">
									<span className="block truncate text-xs text-muted-foreground">{[s.ref, s.title, suffixOf(step, s) && `· ${suffixOf(step, s)!.text}`].filter(Boolean).join(" ")}</span>
									<Chips chips={s.context} fresh={s.new} label={`About ${s.title}`} className="mt-1" />
								</li>
							) : null,
						)}
					</ul>
				) : (
					<Chips chips={(many ? shared : one?.context) ?? []} fresh={fresh} label={many ? "About them" : "About it"} />
				)}
				<Choices choices={summary.choices} ruled={!small} />
				<Changes changes={summary.changes} ruled={!small} />
				{summary.scope && <Scope>{summary.scope}</Scope>}
				<AfterNote step={step} />
			</div>
		);
	}
	const shown = step.targets.slice(0, 5);
	const more = step.rowCount - shown.length;
	const changes: SummaryChange[] = (step.fields?.values ?? []).map((f) => ({ field: f.label, kind: "set", to: f.value || "empty" }));
	return (
		<div className="min-w-0">
			{step.rowCount > 1 && (
				<>
					<SubjectRows step={step} subjects={shown} />
					{more > 0 && <p className="mt-1.5 text-xs text-muted-foreground">and {more} more</p>}
				</>
			)}
			<Changes changes={changes} ruled={!small} label={step.kind === "fill" ? "It sets" : (step.fields?.title ?? "What it sets")} />
			<AfterNote step={step} />
			{step.confirm && (
				<p className="mt-3 rounded-[10px] border px-3 py-2 text-sm">
					<span className="block text-xs font-medium text-muted-foreground">{pluginName} asks</span>
					<span className="break-words">{step.confirm}</span>
				</p>
			)}
			{step.preview && (
				<div className="mt-3">
					<PreviewNote preview={step.preview} plugin={pluginName} />
				</div>
			)}
		</div>
	);
}

/** The whole headline of a step: its top and what's under it. */
export function StepSummary({ step, pluginName, small }: { step: ChangeStep; pluginName: string; small?: boolean }) {
	return (
		<div className="min-w-0">
			<StepHead step={step} pluginName={pluginName} small={small} />
			<StepPeek step={step} pluginName={pluginName} small={small} />
		</div>
	);
}

/**
 * The plugin's description when there's no summary to draw: "<Plugin> is describing this change…"
 * until it answers, then its light Markdown under "<Plugin> says", with the marks that point at
 * nothing on screen; or that it couldn't describe it, with the action's own description and the
 * plugin's reason where there are.
 */
export function PreviewNote({ preview, plugin }: { preview: ChangePreview; plugin: string }) {
	if (preview.state === "describing")
		return (
			<p aria-live="polite" className="flex items-center gap-2 text-sm text-muted-foreground">
				<LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
				{plugin} is describing this change…
			</p>
		);
	if (preview.state === "unavailable")
		return (
			<div aria-live="polite" className="space-y-1 rounded-[10px] bg-muted px-3 py-2 text-sm animate-in fade-in-0 duration-200 ease-out">
				<p className="text-muted-foreground">{plugin} couldn’t describe this change</p>
				{preview.describe && <p className="break-words">{preview.describe}</p>}
				{preview.reason && <p className="break-words text-muted-foreground">{preview.reason}</p>}
			</div>
		);
	if (!preview.text && !preview.unmatched.length) return null;
	return (
		<div aria-live="polite" className="rounded-[10px] border px-3 py-2 animate-in fade-in-0 duration-200 ease-out">
			<span className="block text-xs font-medium text-muted-foreground">{plugin} says</span>
			{preview.text && <Markdown light text={preview.text} className="mt-0.5 space-y-2" />}
			{preview.unmatched.length > 0 && (
				<ul aria-label="Other changes" className="mt-2 space-y-1 border-t pt-2">
					{preview.unmatched.map((m, i) => (
						<li key={i} className="min-w-0">
							<MarkNote mark={m} className="mt-0" lead />
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

const DASH = <span className="font-normal text-muted-foreground">—</span>;
const TABLE = "w-full table-fixed border-separate border-spacing-0 text-sm";
const CELL = "border-t p-2.5 align-top leading-[1.35] break-words";
const LABEL_CELL = "w-24 text-[0.8125rem] text-muted-foreground";

/**
 * Each change before and after, one row per field: Now muted, After bold on its tint (a removal's
 * old value red). A long value spans the row: the new text first, the old one folded under Now.
 */
function NowAfter({ changes }: { changes: SummaryChange[] }) {
	const headed = changes.some((c) => !c.long);
	return (
		<div className="overflow-hidden rounded-xl border">
			<table className={TABLE}>
				{headed && (
					<thead>
						<tr className="text-left text-xs leading-none text-muted-foreground">
							<th className="w-24 bg-muted px-2.5 py-[9px] font-medium">
								<span className="sr-only">Field</span>
							</th>
							<th className="bg-muted px-2.5 py-[9px] font-medium">Now</th>
							<th className="bg-muted px-2.5 py-[9px] font-medium">After</th>
						</tr>
					</thead>
				)}
				<tbody className={cn(!headed && "[&>tr:first-child>td]:border-t-0")}>
					{changes.map((c, i) =>
						c.long ? (
							<tr key={i}>
								<td colSpan={3} className="border-t p-0">
									<div className="grid grid-cols-[88px_minmax(0,1fr)]">
										<div className="p-2.5 text-[0.8125rem] text-muted-foreground">{c.kind === "remove" ? c.field : `New ${c.field.toLowerCase()}`}</div>
										<div className={cn("p-2.5", c.kind === "remove" ? cn(TINT.remove, TINT.removeText) : c.kind === "add" ? TINT.add : TINT.set)}>{c.to ? <Long text={c.to} /> : <span className="text-sm text-muted-foreground">Empty</span>}</div>
										{c.from !== undefined && c.kind !== "remove" && (
											<>
												<div />
												<details className="group px-2.5 pb-2.5">
													<summary className="mt-0.5 flex cursor-pointer list-none items-center gap-1 text-[0.8125rem] text-muted-foreground [&::-webkit-details-marker]:hidden">
														<ChevronRight aria-hidden className="size-3.5 transition-transform duration-200 ease-out group-open:rotate-90 motion-reduce:transition-none" />
														Now
													</summary>
													<div className="mt-1.5 text-muted-foreground">{c.from ? <Long text={c.from} /> : <span className="text-sm">Empty</span>}</div>
												</details>
											</>
										)}
									</div>
								</td>
							</tr>
						) : (
							<tr key={i}>
								<td className={cn(CELL, LABEL_CELL)}>{c.field}</td>
								<td className={cn(CELL, c.kind === "remove" ? cn(TINT.remove, TINT.removeText) : "text-muted-foreground")}>{c.kind === "add" ? DASH : c.kind === "remove" ? c.to : (c.from ?? <span className="text-muted-foreground">Not set</span>)}</td>
								<td className={cn(CELL, c.kind === "remove" ? "text-muted-foreground" : cn("font-semibold", c.kind === "add" ? TINT.add : TINT.set))}>{c.kind === "remove" ? "Removed" : (c.to ?? "Nothing")}</td>
							</tr>
						),
					)}
				</tbody>
			</table>
		</div>
	);
}

/** One card per item: its number, then its name in bold, on a muted header, then `children`. */
function SubjectCard({ subject, suffix, children }: { subject: SummarySubject; /** Which of a series it is. */ suffix?: TargetSuffix; children: ReactNode }) {
	return (
		<section className="overflow-hidden rounded-xl border bg-card">
			<header className="flex items-start gap-2.5 border-b bg-muted py-[9px] pr-2.5 pl-3">
				{subject.ref && (
					<Ref small className="mt-px">
						{subject.ref}
					</Ref>
				)}
				<h5 className="min-w-0 flex-1 text-[0.90625rem] leading-[1.3] font-semibold tracking-[-0.005em] text-pretty text-foreground">
					{subject.title}
					<Series suffix={suffix} className="ml-1.5 align-[2px] tracking-normal" />
				</h5>
			</header>
			{children}
		</section>
	);
}

/** A fact's value: its chips, a description's light Markdown, or its words (quiet when it says there is none). */
function FactValue({ row }: { row: SummaryRow }) {
	if (row.chips?.length)
		return (
			<span className="flex min-w-0 flex-wrap gap-1.5 font-normal">
				{row.chips.map((c, i) => (
					<Chip key={i} chip={c} outlined />
				))}
			</span>
		);
	if (row.long) return <Long text={row.value} />;
	return row.muted ? <span className="font-normal text-muted-foreground">{row.value}</span> : <>{row.value}</>;
}

/** A new item's facts: one row per value, each on the green of an addition. */
function NewFacts({ subject }: { subject: SummarySubject }) {
	const rows = (subject.details ?? []).flatMap((g) => g.rows);
	if (!rows.length) return null;
	return (
		<table className={TABLE}>
			<tbody className="[&>tr:first-child>td]:border-t-0">
				{rows.map((r, i) => (
					<tr key={i}>
						<td className={cn(CELL, LABEL_CELL, "pl-3")}>{r.label}</td>
						<td className={cn(CELL, "font-semibold", TINT.add)}>
							<FactValue row={r} />
						</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}

/** What stays as it is, by group: a small muted title, then label and value lines between dashed rules. */
function Facts({ subject }: { subject: SummarySubject }) {
	const groups = subject.details ?? [];
	if (!groups.length) return null;
	return (
		<div className="grid gap-0.5">
			{groups.map((g, i) => (
				<div key={i} className="mt-2.5 min-w-0 first:mt-2">
					{g.title && <h5 className="mb-1 text-[0.78125rem] leading-tight font-medium text-muted-foreground">{g.title}</h5>}
					<dl>
						{g.rows.map((r, j) => (
							<div key={j} className={cn("grid min-w-0 gap-2.5 border-t border-dashed py-1.5 text-sm leading-[1.4] first:border-t-0", r.label ? "grid-cols-[78px_minmax(0,1fr)]" : "grid-cols-1")}>
								{r.label && <dt className="truncate text-[0.8125rem] text-muted-foreground">{r.label}</dt>}
								<dd className="min-w-0 break-words">
									<FactValue row={r} />
								</dd>
							</div>
						))}
					</dl>
				</div>
			))}
		</div>
	);
}

/** A section of the details: its heading, an optional quiet line under it, then `children`. */
const Section = ({ title, sub, children }: { /** None under the arrow line, which says what the section is. */ title?: ReactNode; sub?: ReactNode; children: ReactNode }) => (
	<section className="mt-[18px] first:mt-0 [p+&]:mt-0">
		{title && <h4 className="mb-2 flex items-center gap-2 text-sm leading-tight font-semibold text-foreground">{title}</h4>}
		{sub && <p className="-mt-0.5 mb-2 text-[0.8125rem] text-muted-foreground">{sub}</p>}
		{children}
	</section>
);

/**
 * A step's details. First what the agent did on the plugin's own screen, as ToolBelt resolved it
 * ("Claude filled in OnTrack's New task form and wants to press Save."), with Look beside it to
 * see that form or row as the agent has it (View details), on a quiet strip. Then what the plugin
 * described, led in by an arrow line ("which adds this task", "which changes these 3 tasks",
 * "which adds to this task", "which deletes this task"): each change before and after, the new items' facts and what stays
 * as it is. A step that reaches outside the plugin says so under that. An item's number always
 * comes before its name. A batch's step
 * is headed "n. <verb>".
 */
export function StepDetails({ step, pluginName, client = "The agent", onLook, index }: { step: ChangeStep; pluginName: string; /** The agent asking, as the header names it. */ client?: string; onLook?: (target: string | null) => void; /** Its place in a batch (from 1). */ index?: number }) {
	const summary = summaryOf(step);
	const subjects = summary?.subjects ?? [];
	const fresh = subjects.filter((s) => s.new);
	const kept = subjects.filter((s) => !s.new && s.details?.length);
	const many = subjects.length > 1;
	// Only new items: their cards say everything, so there's no before and after.
	const creating = fresh.length > 0 && fresh.length === subjects.length;
	const changes = creating ? [] : (summary?.changes ?? []);
	const made = fresh.length > 1 ? `The new ${summary?.noun ?? "items"}` : `The new ${summary?.item ?? "item"}`;
	// What the agent did on the plugin's own screen, as ToolBelt resolved it, and the way to see that screen.
	const B = ({ children }: { children: ReactNode }) => <span className="font-medium text-foreground">{children}</span>;
	const shown = step.targets.slice(0, 50);
	// A row's own number: the one its row shows, else the plugin's summary's for the same item.
	const refOf = (t: { title: string; ref?: string }) => t.ref ?? subjects.find((x) => !x.new && x.title === t.title)?.ref;
	// Its number's pill.
	const refPill = (t: ChangeTarget, className?: string) => (refOf(t) ? <Ref small className={className}>{refOf(t)}</Ref> : null);
	const on =
		step.rowCount === 1 && shown[0] ? (
			<>
				{" "}
				on {refPill(shown[0], "mr-1 align-[1px]")}
				<B>{shown[0].title}</B>
				<Series suffix={shown[0].suffix} className="ml-1 align-[1px]" />
			</>
		) : step.rowCount > 1 ? (
			<>
				{" "}
				on <B>{count(step.rowCount, summary?.noun)}</B>
			</>
		) : null;
	// The one thing to look at: the dialog, or the single row.
	const target = step.dialogDetails ? null : step.rowCount === 1 && shown[0]?.details ? shown[0].id : undefined;
	const ran = (
		<div className="space-y-2.5 text-[0.8125rem] leading-[1.45] text-muted-foreground">
			<div className="flex min-w-0 items-center gap-2.5 rounded-[10px] bg-muted py-2 pr-2 pl-3">
				<p className="min-w-0 flex-1 break-words">
					{step.kind === "fill" ? (
						<>
							<B>{client}</B> wants to change <B>{fillWhat(step)}</B>
							{on} in {pluginName}.
						</>
					) : step.fields ? (
						<>
							<B>{client}</B> filled in {pluginName}’s <B>{step.fields.title ?? "dialog"}</B> form{on} and wants to press <B>{step.label}</B>.
						</>
					) : (
						<>
							<B>{client}</B> wants to press <B>{step.label}</B>
							{on} in {pluginName}.
						</>
					)}
					{step.granted && <> Your grant for changes in {pluginName} already covers it.</>}
				</p>
				{target !== undefined && onLook && (
					<Button size="xs" variant="outline" className="h-7 shrink-0 gap-0.5 rounded-lg bg-card pr-1.5 pl-2.5 text-[0.8125rem] font-medium text-foreground shadow-xs dark:border-foreground/20 dark:bg-foreground/10 dark:hover:bg-foreground/15" aria-label={target === null ? `Look at what ${client} filled in` : `Look at what ${client} sees`} onClick={() => onLook(target)}>
						Look
						<ChevronRight aria-hidden className="size-3.5 text-muted-foreground" />
					</Button>
				)}
			</div>
			{summary && step.confirm && (
				<p className="rounded-[10px] border px-3 py-2 text-sm text-foreground">
					<span className="block text-xs font-medium text-muted-foreground">{pluginName} asks</span>
					<span className="break-words">{step.confirm}</span>
				</p>
			)}
			{step.rowCount > 1 && shown.length > 0 && (
				<ul aria-label="What it acts on" className="overflow-hidden rounded-xl border bg-card text-sm text-foreground">
					{shown.map((t) => (
						<li key={t.id} className="flex min-h-10 min-w-0 items-center gap-2 border-t py-1 pr-1.5 pl-3 first:border-t-0">
							{refPill(t)}
							<span className="min-w-0 truncate" title={t.title}>
								{t.title}
							</span>
							<Series suffix={t.suffix} />
							<span aria-hidden className="flex-1" />
							{t.marks ? <span className={cn("shrink-0 rounded-full px-1.5 text-[0.6875rem] leading-4 font-medium", pillClass("warning"))}>{t.marks === 1 ? "1 change" : `${t.marks} changes`}</span> : null}
							{t.details && onLook && (
								<Button size="xs" variant="ghost" className="shrink-0 text-muted-foreground hover:text-foreground" aria-label={`Look at ${t.title} as ${client} sees it`} onClick={() => onLook(t.id)}>
									Look
									<ChevronRight aria-hidden className="size-3.5" />
								</Button>
							)}
						</li>
					))}
					{step.rowCount > shown.length && <li className="border-t px-3 py-1.5 text-xs text-muted-foreground">and {step.rowCount - shown.length} more</li>}
				</ul>
			)}
		</div>
	);
	// What the press leads to, as the plugin described it: the arrow line stands for the first section's heading.
	const these = (n: number) => (n > 1 ? `these ${n} ${summary?.noun ?? "items"}` : `this ${summary?.item ?? "item"}`);
	const tone = toneOf(step);
	const deleting = !changes.length && !fresh.length && kept.length > 0 && (step.effect === "destructive" || tone === "danger" || tone === "remove");
	// Only additions (an update, a label, a relation) add to the item; only removals take from it.
	const only = (kind: SummaryChange["kind"]) => changes.every((c) => c.kind === kind);
	// What a choice that deletes more takes with them (`agent.summary-choices`): "which deletes these 6 tasks".
	const goingToo = (summary?.choices ?? []).filter((c) => c.tone === "danger").reduce((n, c) => n + (c.items?.length ?? 0) + (c.more ?? 0), 0);
	const leads = creating ? `which adds ${these(fresh.length)}` : changes.length ? `which ${only("add") ? "adds to" : only("remove") ? "removes from" : "changes"} ${these(subjects.length)}` : deleting ? `which deletes ${these(kept.length + goingToo)}` : undefined;
	const lead = leads && (
		<p className="mt-2.5 mb-2 ml-3 flex items-center gap-1.5 text-[0.8125rem] leading-tight text-muted-foreground">
			<ArrowDown aria-hidden className={cn("size-3.5 shrink-0", TONE[tone].text)} strokeWidth={2.5} />
			{leads}
		</p>
	);
	// Only reaching outside the plugin is said in words; a deletion shows as the item that goes.
	const warning = step.effect === "external" && <p className="mt-2 ml-3 text-[0.8125rem] leading-[1.45] text-muted-foreground">{EFFECT_TEXT.external(pluginName)}</p>;
	const sections: ReactNode[] = [];
	if (summary && changes.length > 0)
		sections.push(
			<Section key="changes" title={lead ? undefined : "What changes"} sub={many ? "The same for each" : undefined}>
				<NowAfter changes={changes} />
				{summary.scope && <Scope>{summary.scope}</Scope>}
			</Section>,
		);
	if (fresh.length > 0)
		sections.push(
			<Section key="new" title={creating ? undefined : made}>
				<div className="grid gap-2.5">
					{fresh.map((s, i) => (
						<SubjectCard key={i} subject={s} suffix={suffixOf(step, s)}>
							<NewFacts subject={s} />
						</SubjectCard>
					))}
				</div>
				{!changes.length && summary!.scope && <Scope>{summary!.scope}</Scope>}
			</Section>,
		);
	if (kept.length > 0)
		sections.push(
			<Section key="kept" title={deleting ? undefined : "Unchanged"}>
				{kept.length === 1 && subjects.length === 1 && !deleting ? (
					<Facts subject={kept[0]!} />
				) : (
					<div className="grid gap-2.5">
						{kept.map((s, i) => (
							<SubjectCard key={i} subject={s} suffix={suffixOf(step, s)}>
								<div className="px-3 pb-2.5">
									<Facts subject={s} />
								</div>
							</SubjectCard>
						))}
					</div>
				)}
			</Section>,
		);
	// What was picked in the dialog, under what it acts on (`agent.summary-choices`).
	if (summary?.choices?.length)
		sections.push(
			<Section key="choices" title="Picked in the dialog">
				<div className="rounded-[10px] border bg-card px-3 pb-3">
					<Choices choices={summary.choices} ruled={false} />
				</div>
			</Section>,
		);
	return (
		<div>
			{index && <h4 className="mb-2 text-sm leading-tight font-semibold text-foreground">{`${index}. ${summary?.verb ?? verbOf(step)}`}</h4>}
			{ran}
			{sections.length > 0 && lead}
			{sections[0]}
			{warning}
			{sections.slice(1)}
		</div>
	);
}

/** Seconds as the countdown shows them: "47s", or "4:05" from 100 seconds up. */
const clock = (s: number) => (s >= 100 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `${s}s`);

/** A ring that empties as the agent's wait runs out, with the time left ("47s"; "4:05" while the details are open). */
function CountdownRing({ left, total }: { left: number; total: number }) {
	const r = 8;
	const c = 2 * Math.PI * r;
	const part = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0;
	return (
		<span className="ml-auto flex shrink-0 items-center gap-[5px] font-mono text-xs leading-none font-medium text-muted-foreground tabular-nums" aria-live="off" title={`It waits ${clock(left)} for your answer`}>
			<svg viewBox="0 0 20 20" className="size-[18px] -rotate-90" aria-hidden>
				<circle cx="10" cy="10" r={r} fill="none" strokeWidth="3" className="stroke-border" />
				<circle cx="10" cy="10" r={r} fill="none" strokeWidth="3" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - part)} className={cn("stroke-foreground transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:transition-none", left <= 10 && "stroke-destructive")} />
			</svg>
			<span>
				{left >= 100 ? <b className="font-semibold text-foreground">{clock(left)}</b> : <><b className="font-semibold text-foreground">{left}</b>s</>}
				<span className="sr-only"> left to answer</span>
			</span>
		</span>
	);
}

/** What View details shows: a step's target row (its id), or its dialog (null). */
type Looking = { step: number; target: string | null };

/**
 * An agent asking to make one change or a batch of them. Everything is what ToolBelt resolved in
 * the agent's copy of the screen and what the plugin says about it, never the agent's words. Allow
 * answers for every step at once; its menu offers "Allow changes in <plugin>" for this session, an
 * hour or today only when every step is a plain write. Details opens beside the summary on a wide
 * screen; on a phone the sheet grows and Details takes the place of what's under the headline.
 */
export function ChangeApprovalDialog({ approval }: { approval: ViewApproval & { change: ChangeRequest } }) {
	const c = approval.change;
	// Keyed by the approval: every dialog starts on "Allow once", details closed.
	const [choice, setChoice] = useState<ApprovalChoice>(defaultChoice({ kind: "change" }));
	const [open, setOpen] = useState(false);
	const [looking, setLooking] = useState<Looking | null>(null);
	// While the details are open the agent keeps waiting, up to `latest`: count down to that, not
	// to an end that each look moves on.
	const inspecting = (open || looking !== null) && approval.latest !== undefined;
	const until = inspecting ? Math.max(approval.latest!, approval.expires) : approval.expires;
	const left = useSecondsLeft(until);
	const total = Math.max(1, Math.round((until - approval.at) / 1000));
	const deny = () => void run(denyAnswer(approval.id));
	const allow = () => void run(allowAnswer(approval.id, "change", choice));
	const choices = approvalChoices({ kind: "change", grantable: c.grantable });
	const destructive = c.effect === "destructive";
	const several = c.steps.length > 1;
	const first = c.steps[0]!;
	const headline = several ? `${c.steps.length} changes in ${c.pluginName}` : (summaryOf(first)?.verb ?? first.label);
	const body = useRef<HTMLDivElement>(null);
	const toggle = () => {
		setOpen((o) => !o);
		if (open) body.current?.scrollTo({ top: 0 });
	};
	// While details are open, the agent waits longer for the answer.
	useInspecting(approval.id, open || looking !== null);
	// On a phone, Details takes the place of what's under the headline.
	const peek = open && "phone:hidden";
	const asks = (
		<div className="flex min-w-0 items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
			<Bot aria-hidden className="size-[15px] shrink-0" />
			<span className="min-w-0 truncate">
				<span className="font-semibold text-foreground">{approval.client}</span> asks to change {c.pluginName}
			</span>
			<CountdownRing left={left} total={total} />
		</div>
	);
	return (
		<Dialog open onOpenChange={(o) => !o && looking === null && deny()}>
			<DialogContent
				showCloseButton={false}
				aria-describedby={`approval-${approval.id}-what`}
				className={cn(
					"flex max-h-[min(44rem,calc(100svh-2rem))] flex-col gap-0 overflow-hidden rounded-2xl p-0 transition-[max-width,max-height] duration-200 ease-out motion-reduce:transition-none phone:rounded-t-[26px]!",
					open ? "sm:max-w-[min(56.25rem,calc(100%-2rem))] phone:max-h-[calc(100svh-50px)]!" : "sm:max-w-lg phone:max-h-[calc(100svh-130px)]!",
				)}
			>
				<button type="button" aria-label={open ? "Hide details" : "Show details"} aria-expanded={open} onClick={toggle} className="hidden w-full shrink-0 pt-2 pb-1 phone:block">
					<span aria-hidden className="mx-auto mb-1.5 block h-[5px] w-[38px] rounded-full bg-border" />
				</button>
				{/* On a phone the header stays put while the sheet's content scrolls under it. */}
				<div className="hidden shrink-0 px-[18px] pb-1 phone:block">{asks}</div>
				<div ref={body} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain sm:flex-row sm:overflow-hidden">
					<div className={cn("flex min-w-0 flex-col transition-[width] duration-200 ease-out motion-reduce:transition-none sm:min-h-0 sm:max-w-full sm:shrink-0", open ? "sm:w-[27.5rem]" : "sm:w-[32rem]")}>
						<div className="px-[22px] pt-[18px] phone:hidden">{asks}</div>
						<DialogTitle icon={null} className="sr-only">
							{headline}
						</DialogTitle>
						<DialogDescription id={`approval-${approval.id}-what`} className="sr-only">
							{several ? `Allow or deny all ${c.steps.length} at once. ` : ""}
							{EFFECT_TEXT[c.effect](c.pluginName)}
						</DialogDescription>
						<div className="min-h-0 flex-1 px-[22px] pt-4 pb-[18px] phone:px-[18px] phone:pt-3.5 phone:pb-3.5 sm:overflow-y-auto">
							{several ? (
								<>
									<p aria-hidden className="text-xl leading-tight font-[650] tracking-[-0.015em] text-foreground">
										{c.steps.length} changes in {c.pluginName}
									</p>
									<ol aria-label="The changes, in the order they run" className={cn("mt-1.5", peek)}>
										{c.steps.map((s, i) => (
											<li key={i} className="grid min-w-0 grid-cols-[24px_minmax(0,1fr)] gap-2.5 border-t pt-4 first:border-t-0 first:pt-1 [&+li]:mt-4">
												<span aria-hidden className="mt-0.5 flex size-[22px] items-center justify-center rounded-full bg-muted font-mono text-xs leading-none font-semibold text-foreground tabular-nums">
													{i + 1}
												</span>
												<div className="min-w-0">
													<StepHead step={s} pluginName={c.pluginName} small />
													<StepPeek step={s} pluginName={c.pluginName} small />
												</div>
											</li>
										))}
									</ol>
								</>
							) : (
								<>
									<StepHead step={first} pluginName={c.pluginName} />
									<div className={cn(peek || undefined)}>
										<StepPeek step={first} pluginName={c.pluginName} />
									</div>
								</>
							)}
						</div>
					</div>
					{open && (
						<aside
							aria-label="Details"
							className="min-w-0 flex-1 px-[22px] py-[18px] animate-in fade-in-0 duration-200 ease-out motion-reduce:animate-none sm:min-h-0 sm:overflow-y-auto sm:border-l sm:bg-[color-mix(in_oklab,var(--muted)_40%,var(--card))] phone:px-[18px] phone:pt-0"
						>
							<p className="mb-[18px] flex items-baseline gap-2 text-[0.9375rem] leading-tight font-semibold phone:hidden">
								Details <span className="text-[0.8125rem] font-normal text-muted-foreground">as it is in {c.pluginName} now</span>
							</p>
							{c.steps.map((s, i) => (
								<div key={i} className="mt-[18px] first:mt-0">
									<StepDetails step={s} pluginName={c.pluginName} client={approval.client} index={several ? i + 1 : undefined} onLook={(target) => setLooking({ step: i, target })} />
								</div>
							))}
						</aside>
					)}
				</div>
				{choice !== "once" && (
					<p aria-live="polite" className="border-t px-4 py-2 text-sm break-words text-muted-foreground">
						{changeSentence(choice, approval.client, c.pluginName, c.steps.length)}
					</p>
				)}
				<div className={cn("flex items-center gap-2 border-t px-4 py-3 phone:grid phone:gap-2.5 phone:px-4 phone:pt-2.5 phone:pb-[max(1.875rem,env(safe-area-inset-bottom))]", !open && "phone:border-t-transparent")}>
					<Button
						variant="ghost"
						aria-expanded={open}
						onClick={toggle}
						className="ml-auto h-[38px] gap-1.5 rounded-[10px] bg-muted px-3.5 text-sm hover:bg-muted/70 phone:h-[34px] phone:pr-2.5 phone:pl-[9px] dark:hover:bg-muted/70"
					>
						<ChevronRight aria-hidden className={cn("size-4 transition-transform duration-200 ease-out motion-reduce:transition-none phone:hidden", open && "rotate-180")} />
						<ChevronUp aria-hidden className={cn("hidden size-4 transition-transform duration-200 ease-out motion-reduce:transition-none phone:block", open && "rotate-180")} />
						{open ? (
							<>
								<span className="phone:hidden">Hide details</span>
								<span className="hidden phone:inline">Less</span>
							</>
						) : (
							"Details"
						)}
					</Button>
					{/* Enter answers with Allow, except for a destructive change, where Deny keeps the focus. */}
					<div className="flex min-w-0 items-center gap-2 phone:grid phone:w-full phone:grid-cols-[104px_minmax(0,1fr)]">
						<Button
							variant="outline"
							autoFocus={destructive}
							onClick={deny}
							className="h-[38px] rounded-[10px] border-destructive/30 bg-destructive/5 px-3.5 text-sm text-destructive hover:bg-destructive/10 hover:text-destructive phone:h-[46px] phone:rounded-xl phone:text-[0.9375rem] dark:border-destructive/35 dark:bg-destructive/10 dark:hover:bg-destructive/20"
						>
							Deny
						</Button>
						<AllowButton choices={choices} choice={choice} onChoose={setChoice} onAllow={allow} heading={`Allow changes in ${c.pluginName} for…`} destructive={destructive} autoFocus={!destructive} changes={c.steps.length} size="large" className="phone:w-full" />
					</div>
				</div>
			</DialogContent>
			<DetailsPanel approval={approval} looking={looking} onLook={setLooking} onClose={() => setLooking(null)} left={left} />
		</Dialog>
	);
}

/** How often open details tell the core the person is still looking (ms): the agent waits longer. */
const INSPECTING_EVERY_MS = 10_000;

function useInspecting(id: string, on: boolean) {
	useEffect(() => {
		if (!on) return;
		const tell = () => void agentsRequest({ operation: "inspecting", id }).catch(() => {});
		tell();
		const t = setInterval(tell, INSPECTING_EVERY_MS);
		return () => clearInterval(t);
	}, [on, id]);
}

/**
 * View details: what a step's target's details drawer, or its dialog, showed when the agent asked,
 * read only, over the approval dialog (a full-height sheet on a phone). Fetched only when opened.
 * With several targets, previous and next step through them. While it's open the agent waits
 * longer (up to 5 minutes from when it asked); Esc or Back goes back to the approval without
 * answering it.
 */
function DetailsPanel({ approval, looking, onLook, onClose, left }: { approval: ViewApproval & { change: ChangeRequest }; looking: Looking | null; onLook: (l: Looking) => void; onClose: () => void; left: number }) {
	const open = looking !== null;
	// The last target stays while the panel animates away.
	const last = useRef<Looking>({ step: 0, target: null });
	if (looking) last.current = looking;
	const at = looking ?? last.current;
	const step = approval.change.steps[at.step] ?? approval.change.steps[0]!;
	const key = `${at.step}\n${at.target ?? "\0dialog"}`;
	const [fetched, setFetched] = useState<Record<string, ApprovalDetails | null>>({});
	// Marks arrive with the plugin's preview: what was fetched before it is fetched again.
	const described = approval.change.steps.map((s) => s.preview?.state ?? "").join();
	useEffect(() => setFetched({}), [described]);
	useEffect(() => {
		if (!open || key in fetched) return;
		let live = true;
		approvalDetails(approval.id, at.target ?? undefined, at.step)
			.then((d) => live && setFetched((f) => ({ ...f, [key]: d })))
			.catch(() => live && setFetched((f) => ({ ...f, [key]: null })));
		return () => void (live = false);
	}, [open, key, fetched, approval.id, at.target, at.step]);
	const browsable = step.targets.filter((t) => t.details);
	const index = at.target === null ? -1 : browsable.findIndex((t) => t.id === at.target);
	const title = at.target === null ? (step.fields?.title ?? step.label) : (browsable[index]?.title ?? at.target);
	const details = fetched[key];
	// One dialog at every width (a phone gets it as a full-height sheet: `[data-full-sheet]` in
	// index.css), so crossing the phone width while it's open keeps it open.
	return (
		<Dialog open={open} onOpenChange={(o) => !o && onClose()}>
			<DialogContent data-full-sheet showCloseButton={false} className="flex max-h-[80vh] flex-col gap-0 overflow-hidden p-0 ease-out data-closed:duration-150 sm:max-w-3xl">
				<div className="flex shrink-0 items-start gap-2 border-b px-3 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-4">
					<Button variant="ghost" size="sm" className="-ml-1 shrink-0" onClick={onClose}>
						<ArrowLeft />
						Back
					</Button>
					<div className="min-w-0 flex-1 pt-0.5">
						<DialogTitle icon={null} className="text-base leading-snug font-semibold text-foreground">
							{title}
						</DialogTitle>
						<DialogDescription className="mt-0.5 flex flex-col text-xs text-muted-foreground sm:flex-row sm:flex-wrap sm:gap-x-2">
							<span>As it was when {approval.client} asked</span>
							<span aria-hidden className="hidden sm:inline">
								·
							</span>
							<span className="tabular-nums">It waits {clock(left)} for your answer</span>
						</DialogDescription>
					</div>
					{index >= 0 && browsable.length > 1 && (
						<div className="flex shrink-0 items-center gap-0.5">
							<Button variant="ghost" size="icon-sm" aria-label="Previous item" disabled={index === 0} onClick={() => onLook({ step: at.step, target: browsable[index - 1]!.id })}>
								<ChevronLeft />
							</Button>
							<span className="min-w-12 text-center text-xs text-muted-foreground tabular-nums" aria-live="polite">
								{index + 1} of {browsable.length}
							</span>
							<Button variant="ghost" size="icon-sm" aria-label="Next item" disabled={index === browsable.length - 1} onClick={() => onLook({ step: at.step, target: browsable[index + 1]!.id })}>
								<ChevronRight />
							</Button>
						</div>
					)}
				</div>
				<div className="flex min-h-0 flex-1 flex-col bg-background">
					{details === undefined ? (
						<p className="px-4 py-6 text-sm text-muted-foreground">Loading…</p>
					) : details === null ? (
						<p className="px-4 py-6 text-sm text-muted-foreground">These details aren’t available any more.</p>
					) : (
						<>
							<WholeMarks marks={details.marks} />
							<ReadOnlyDetails key={key} details={details} surface={`approval:${approval.id}`} />
							{details.cut && <p className="shrink-0 border-t px-4 py-2 text-xs text-muted-foreground">Shortened: this was longer than ToolBelt keeps for an approval.</p>}
						</>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
}

/** What a mark on the whole item says when it carries no values. */
const WHOLE: Record<PlacedMark["kind"], string> = { change: "This item changes", remove: "This item is removed", add: "This item is added" };

/** Marks on the whole item (it goes, say), above its details. */
function WholeMarks({ marks }: { marks?: PlacedMark[] }) {
	const whole = (marks ?? []).filter((m) => "whole" in m.at);
	if (!whole.length) return null;
	return (
		<ul aria-label="What changes" className="shrink-0 space-y-1 border-b px-4 py-2">
			{whole.map((m, i) => (
				<li key={i} className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-xs">
					{"whole" in m.at && m.at.label && <span className="text-muted-foreground">{m.at.label}</span>}
					<MarkNote mark={m.from === undefined && m.to === undefined && !m.note ? { ...m, note: WHOLE[m.kind] } : m} className="mt-0 w-auto flex-1" />
				</li>
			))}
		</ul>
	);
}
