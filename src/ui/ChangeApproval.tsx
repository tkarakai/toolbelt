// An agent asking to make changes (docs/agent-interface.md, Approvals): one sheet on a phone, a
// dialog on wider screens, drawn by ToolBelt from what it resolved and from the plugin's own
// description (its approval preview's summary, when it has one). The headline is what happens
// ("Settle") to what ("Milk #79"), then the item's facts on chips, those that change ringed, then
// each change as "field → new value". Details (beside the summary on a wide screen, below it on
// a phone) has each value before and after, what doesn't change, and what ToolBelt itself checked,
// with View details for what each item showed when the agent asked. A batch (`run_batch`) shows
// its steps in order and is allowed or denied as a whole.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Bot, ChevronLeft, ChevronRight, LoaderCircle, Minus, PanelRightClose, PanelRightOpen, Plus, ChevronDown, ChevronUp } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { AllowButton } from "@/components/allow-button";
import { Icon } from "@/lib/icon";
import { agentsRequest, approvalDetails } from "@/lib/store";
import { cn } from "@/lib/utils";
import { allowAnswer, approvalChoices, changeSentence, defaultChoice, denyAnswer, type ApprovalChoice } from "@/lib/approval-choice";
import { dotClass, pillClass } from "./renderer/colors";
import { Markdown, ReadOnlyDetails } from "./renderer/Render";
import { MarkNote } from "./renderer/read-only";
import type { ApprovalDetails, ChangePreview, ChangeRequest, ChangeStep, PlacedMark, ViewApproval } from "../shared/agents";
import type { PreviewSummary, SummaryChange, SummaryChip, SummarySubject } from "../shared/protocol";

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

/** The summary the plugin gave, once it has described the step. */
const summaryOf = (step: ChangeStep) => (step.preview?.state === "ready" ? step.preview.summary : undefined);

/** A step's tone: the summary's, else by its effect. */
const toneOf = (step: ChangeStep): Tone => summaryOf(step)?.tone ?? (step.effect === "destructive" ? "danger" : "change");

/** "2 tasks", "3 items". */
const count = (n: number, noun?: string) => `${n} ${n === 1 ? "item" : (noun ?? "items")}`;

/** An item's own number ("#12"), quiet beside its name. */
const Ref = ({ children, className }: { children: ReactNode; className?: string }) => (
	<span className={cn("inline-block shrink-0 rounded-md border px-1.5 py-px align-middle font-mono text-xs leading-5 font-normal tracking-normal text-muted-foreground", className)}>{children}</span>
);

/** The verb, on its tone: "Settle", "Add a label". */
function Verb({ step, label, small }: { step: ChangeStep; label: string; small?: boolean }) {
	const tone = TONE[toneOf(step)];
	return (
		<div className={cn("flex min-w-0 items-center gap-2 font-medium", tone.text, small ? "text-sm" : "text-[0.9375rem]")}>
			<span aria-hidden className={cn("flex shrink-0 items-center justify-center rounded-md", pillClass(tone.pill), small ? "size-5" : "size-6")}>
				<Icon name={summaryOf(step)?.icon ?? tone.icon} className={small ? "size-3" : "size-3.5"} />
			</span>
			<span className="min-w-0 truncate">{label}</span>
		</div>
	);
}

const WILL: Record<NonNullable<SummaryChip["will"]>, { ring: string; dot: string; word: string }> = {
	change: { ring: "border-amber-500/70 ring-1 ring-amber-500/30", dot: "bg-amber-500", word: "changes" },
	add: { ring: "border-emerald-500/70 ring-1 ring-emerald-500/30", dot: "bg-emerald-500", word: "is added" },
	remove: { ring: "border-red-500/70 ring-1 ring-red-500/30", dot: "bg-red-500", word: "is removed" },
};

/** A fact on a chip: an icon or a color dot, a muted label, the text; ringed when the change alters it. */
export function Chip({ chip, fresh }: { chip: SummaryChip; fresh?: boolean }) {
	const will = chip.will ? WILL[chip.will] : null;
	return (
		<span
			className={cn("inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-xs leading-4", fresh ? "border-emerald-500/30 bg-emerald-500/8" : "bg-background", will?.ring)}
			title={will ? `${chip.label ? `${chip.label} ` : ""}${chip.text} ${will.word}` : undefined}
		>
			{chip.color ? <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dotClass(chip.color))} /> : chip.icon ? <Icon name={chip.icon} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : null}
			{chip.label && <span className="shrink-0 text-muted-foreground">{chip.label}</span>}
			<span className="min-w-0 truncate">{chip.text}</span>
			{will && <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", will.dot)} />}
		</span>
	);
}

const Chips = ({ chips, fresh, label }: { chips: SummaryChip[]; fresh?: boolean; label: string }) =>
	chips.length ? (
		<ul aria-label={label} className="flex min-w-0 flex-wrap gap-1.5">
			{chips.map((c, i) => (
				<li key={i} className="flex min-w-0 max-w-full">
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
	<div className={cn("min-w-0", clamp && "max-h-[7.5em] overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)]")}>
		<Markdown light text={text} className="space-y-1.5 text-sm leading-normal" />
	</div>
);

/** What changes, as "field → new value" (the value before is in the details). */
export function Changes({ changes, label = "What changes" }: { changes: SummaryChange[]; label?: string }) {
	if (!changes.length) return null;
	return (
		<dl aria-label={label} className="grid min-w-0 grid-cols-[minmax(4.5rem,auto)_minmax(0,1fr)] items-start gap-x-3 gap-y-2">
			{changes.map((c, i) => {
				const g = GLYPH[c.kind];
				return (
					<div key={i} className="contents">
						<dt className="truncate pt-0.5 text-sm text-muted-foreground">{c.field}</dt>
						<dd className="flex min-w-0 items-start gap-2">
							<span aria-label={g.word} className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded", pillClass(g.pill))}>
								<g.icon className="size-3" aria-hidden />
							</span>
							{c.long && c.to ? (
								<Long text={c.to} clamp />
							) : (
								<span className={cn("flex min-w-0 items-center gap-1.5 text-[0.9375rem] font-semibold break-words", c.kind === "remove" && "text-red-700 dark:text-red-300")}>
									{c.color && <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dotClass(c.color))} />}
									{c.icon && !c.color && <Icon name={c.icon} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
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

/** Several items: one line each, name and number. */
const SubjectRows = ({ subjects }: { subjects: { title: string; ref?: string }[] }) => (
	<ul aria-label="Items" className="space-y-1">
		{subjects.map((s, i) => (
			<li key={i} className="flex min-w-0 items-center gap-2 rounded-md bg-muted/60 px-2.5 py-1.5">
				<span className="min-w-0 flex-1 truncate text-sm font-medium" title={s.title}>
					{s.title}
				</span>
				{s.ref && <Ref className="bg-background">{s.ref}</Ref>}
			</li>
		))}
	</ul>
);

/** The chips several items share, or none when they differ. */
function sharedContext(subjects: SummarySubject[]): SummaryChip[] | null {
	const first = JSON.stringify(subjects[0]?.context ?? []);
	return subjects.every((s) => JSON.stringify(s.context ?? []) === first) ? (subjects[0]?.context ?? []) : null;
}

/**
 * The headline: the verb, then the item (its name, large, with its number) or how many, its facts
 * on chips and what changes. From the plugin's summary when it gave one; else from what ToolBelt
 * resolved (the action's label, the rows' titles, the values it sets) with the plugin's prose.
 */
export function StepSummary({ step, pluginName, small }: { step: ChangeStep; pluginName: string; small?: boolean }) {
	const summary = summaryOf(step);
	const title = small ? "text-base" : "text-xl";
	if (summary) {
		const many = summary.subjects.length > 1;
		const one = summary.subjects[0];
		const shared = many ? sharedContext(summary.subjects) : null;
		const fresh = summary.subjects.every((s) => s.new);
		return (
			<div className="min-w-0 space-y-3">
				<div className="space-y-1">
					<Verb step={step} label={summary.verb} small={small} />
					{(many || one) && (
						<p className={cn("min-w-0 leading-tight font-semibold tracking-tight break-words text-foreground", title)}>
							{many ? count(summary.subjects.length, summary.noun) : one!.title}
							{!many && one?.ref && <Ref className="ml-2">{one.ref}</Ref>}
						</p>
					)}
				</div>
				{many && <SubjectRows subjects={summary.subjects} />}
				{many && !shared ? (
					<ul className="space-y-1.5">
						{summary.subjects.map((s, i) =>
							s.context?.length ? (
								<li key={i} className="min-w-0 space-y-1">
									<span className="block truncate text-xs text-muted-foreground">{s.ref ? `${s.ref} ${s.title}` : s.title}</span>
									<Chips chips={s.context} fresh={s.new} label={`About ${s.title}`} />
								</li>
							) : null,
						)}
					</ul>
				) : (
					<Chips chips={(many ? shared : one?.context) ?? []} fresh={fresh} label={many ? "About them" : "About it"} />
				)}
				{summary.changes.length > 0 && (
					<div className="border-t pt-3">
						<Changes changes={summary.changes} />
					</div>
				)}
				{summary.scope && <p className="rounded-md bg-muted/60 px-2.5 py-2 text-sm text-muted-foreground">{summary.scope}</p>}
			</div>
		);
	}
	// What ToolBelt resolved, when the plugin gave no summary.
	const verb = step.kind === "fill" ? `Change ${step.label}` : step.label;
	const shown = step.targets.slice(0, 5);
	const more = step.rowCount - shown.length;
	const name = step.rowCount === 1 ? step.targets[0]?.title : step.rowCount === 0 ? step.fields?.title : undefined;
	const changes: SummaryChange[] = (step.fields?.values ?? []).map((f) => ({ field: f.label, kind: "set", to: f.value || "empty" }));
	return (
		<div className="min-w-0 space-y-3">
			<div className="space-y-1">
				<Verb step={step} label={verb} small={small} />
				<p className={cn("min-w-0 leading-tight font-semibold tracking-tight break-words text-foreground", title)}>{name ?? (step.rowCount > 1 ? count(step.rowCount) : pluginName)}</p>
			</div>
			{step.rowCount > 1 && (
				<>
					<SubjectRows subjects={shown} />
					{more > 0 && <p className="text-xs text-muted-foreground">and {more} more</p>}
				</>
			)}
			{changes.length > 0 && (
				<div className="border-t pt-3">
					<Changes changes={changes} label={step.kind === "fill" ? "It sets" : (step.fields?.title ?? "What it sets")} />
				</div>
			)}
			{step.confirm && (
				<p className="rounded-md border px-3 py-2">
					<span className="block text-xs font-medium text-muted-foreground">{pluginName} asks</span>
					<span className="break-words">{step.confirm}</span>
				</p>
			)}
			{step.preview && <PreviewNote preview={step.preview} plugin={pluginName} />}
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
			<div aria-live="polite" className="space-y-1 rounded-md border px-3 py-2 text-sm animate-in fade-in-0 duration-200 ease-out">
				<p className="text-muted-foreground">{plugin} couldn’t describe this change</p>
				{preview.describe && <p className="break-words">{preview.describe}</p>}
				{preview.reason && <p className="break-words text-muted-foreground">{preview.reason}</p>}
			</div>
		);
	if (!preview.text && !preview.unmatched.length) return null;
	return (
		<div aria-live="polite" className="rounded-md border px-3 py-2 animate-in fade-in-0 duration-200 ease-out">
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

const DASH = <span className="text-muted-foreground">—</span>;

/** Each change before and after. A long value shows the new text first, the old one folded. */
function NowAfter({ changes }: { changes: SummaryChange[] }) {
	const short = changes.filter((c) => !c.long);
	const long = changes.filter((c) => c.long);
	return (
		<div className="space-y-2">
			{short.length > 0 && (
				<table className="w-full table-fixed border-separate border-spacing-0 overflow-hidden rounded-lg border text-sm">
					<thead>
						<tr className="bg-muted/60 text-left text-xs text-muted-foreground">
							<th className="w-24 px-2.5 py-1.5 font-medium">
								<span className="sr-only">Field</span>
							</th>
							<th className="px-2.5 py-1.5 font-medium">Now</th>
							<th className="px-2.5 py-1.5 font-medium">After</th>
						</tr>
					</thead>
					<tbody>
						{short.map((c, i) => (
							<tr key={i} className="align-top">
								<td className="truncate border-t px-2.5 py-2 text-muted-foreground">{c.field}</td>
								<td className={cn("border-t px-2.5 py-2 break-words", c.kind === "remove" ? "bg-red-500/8 text-red-700 dark:text-red-300" : "text-muted-foreground")}>{c.kind === "add" ? DASH : c.kind === "remove" ? c.to : (c.from ?? <span className="text-muted-foreground">Not set</span>)}</td>
								<td className={cn("border-t px-2.5 py-2 break-words", c.kind === "remove" ? "text-muted-foreground" : cn("font-semibold", c.kind === "add" ? "bg-emerald-500/8" : "bg-amber-500/8"))}>{c.kind === "remove" ? "Removed" : (c.to ?? "Nothing")}</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
			{long.map((c, i) => (
				<div key={i} className="overflow-hidden rounded-lg border">
					<div className="flex items-baseline justify-between gap-2 bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground">
						<span className="font-medium">{c.kind === "remove" ? `${c.field}, removed` : `New ${c.field.toLowerCase()}`}</span>
					</div>
					<div className={cn("px-2.5 py-2", c.kind === "remove" ? "bg-red-500/5" : "bg-amber-500/5")}>{c.to ? <Long text={c.to} /> : <span className="text-sm text-muted-foreground">Empty</span>}</div>
					{c.from !== undefined && c.kind !== "remove" && (
						<details className="group border-t px-2.5 py-1.5">
							<summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground [&::-webkit-details-marker]:hidden">
								<ChevronRight aria-hidden className="size-3.5 transition-transform duration-200 ease-out group-open:rotate-90 motion-reduce:transition-none" />
								Now
							</summary>
							<div className="mt-1.5 text-muted-foreground">{c.from ? <Long text={c.from} /> : <span className="text-sm">Empty</span>}</div>
						</details>
					)}
				</div>
			))}
		</div>
	);
}

/** An item's facts, by group, as label and value lines. */
function Facts({ subject }: { subject: SummarySubject }) {
	const groups = subject.details ?? [];
	if (!groups.length) return null;
	return (
		<div className="space-y-2.5">
			{groups.map((g, i) => (
				<div key={i} className="min-w-0">
					{g.title && <h5 className="mb-1 text-xs font-medium text-muted-foreground">{g.title}</h5>}
					<dl className="divide-y divide-dashed">
						{g.rows.map((r, j) => (
							<div key={j} className={cn("grid min-w-0 gap-x-3 py-1.5 text-sm", r.label ? "grid-cols-[5.5rem_minmax(0,1fr)]" : "grid-cols-1")}>
								{r.label && <dt className="truncate text-muted-foreground">{r.label}</dt>}
								<dd className="min-w-0 break-words">{r.long ? <Long text={r.value} /> : r.value}</dd>
							</div>
						))}
					</dl>
				</div>
			))}
		</div>
	);
}

/** One card per item: its name (bold, left) and number (right) on the header, its facts under it. */
function SubjectCard({ subject, children }: { subject: SummarySubject; children: ReactNode }) {
	return (
		<section className="overflow-hidden rounded-lg border bg-card">
			<header className="flex items-start gap-2.5 border-b bg-muted/60 px-3 py-2">
				<h5 className="min-w-0 flex-1 text-[0.9375rem] leading-snug font-semibold tracking-tight text-pretty text-foreground">{subject.title}</h5>
				{subject.ref && <Ref className="mt-px bg-background">{subject.ref}</Ref>}
			</header>
			<div className="px-3 pt-1 pb-2.5">{children}</div>
		</section>
	);
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
	<section className="space-y-2">
		<h4 className="text-sm font-semibold text-foreground">{title}</h4>
		{children}
	</section>
);

/**
 * A step's details: each change before and after, the new items' facts or the unchanged ones,
 * the plugin's prose, and what ToolBelt itself resolved (the action, where, the rows with View
 * details, the plugin's question and the dialog's values).
 */
export function StepDetails({ step, pluginName, onLook }: { step: ChangeStep; pluginName: string; onLook?: (target: string | null) => void }) {
	const summary = summaryOf(step);
	const text = step.preview?.state === "ready" ? step.preview.text : undefined;
	const fresh = summary?.subjects.filter((s) => s.new && s.details?.length) ?? [];
	const kept = summary?.subjects.filter((s) => !s.new && s.details?.length) ?? [];
	return (
		<div className="space-y-5">
			{summary && summary.changes.length > 0 && (
				<Section title={summary.subjects.length > 1 ? `What changes, for each of the ${summary.subjects.length}` : "What changes"}>
					<NowAfter changes={summary.changes} />
				</Section>
			)}
			{fresh.length > 0 && (
				<Section title={fresh.length > 1 ? "The new items" : "The new item"}>
					<div className="space-y-2.5">
						{fresh.map((s, i) => (
							<SubjectCard key={i} subject={s}>
								<Facts subject={s} />
							</SubjectCard>
						))}
					</div>
				</Section>
			)}
			{kept.length > 0 && (
				<Section title="Unchanged">
					{kept.length === 1 && summary!.subjects.length === 1 ? (
						<Facts subject={kept[0]!} />
					) : (
						<div className="space-y-2.5">
							{kept.map((s, i) => (
								<SubjectCard key={i} subject={s}>
									<Facts subject={s} />
								</SubjectCard>
							))}
						</div>
					)}
				</Section>
			)}
			{summary && text && (
				<Section title={`${pluginName} says`}>
					<Markdown light text={text} className="space-y-2" />
				</Section>
			)}
			<Section title="What ToolBelt checked">
				<div className="space-y-2 text-sm">
					<p className="break-words">
						{step.kind === "run" ? "Runs" : "Changes"} <span className="font-medium">“{step.label}”</span> in {pluginName} › {step.screen}. <span className="text-muted-foreground">{EFFECT_TEXT[step.effect](pluginName)}</span>
						{step.granted && <span className="text-muted-foreground"> Your grant for changes in {pluginName} already covers it.</span>}
					</p>
					{step.targets.length > 0 && (
						<ul aria-label="What it acts on" className="divide-y rounded-lg border">
							{step.targets.slice(0, 50).map((t) => (
								<li key={t.id} className="flex min-h-9 min-w-0 items-center gap-2 py-1 pr-1.5 pl-3">
									<span className="min-w-0 flex-1 truncate" title={t.title}>
										{t.title}
									</span>
									{t.marks ? <span className={cn("shrink-0 rounded-full px-1.5 text-[0.6875rem] leading-4 font-medium", pillClass("warning"))}>{t.marks === 1 ? "1 change" : `${t.marks} changes`}</span> : null}
									{t.details && onLook && (
										<Button size="xs" variant="ghost" className="shrink-0 text-muted-foreground hover:text-foreground" aria-label={`View details of ${t.title}`} onClick={() => onLook(t.id)}>
											View details
										</Button>
									)}
								</li>
							))}
							{step.rowCount > Math.min(50, step.targets.length) && <li className="px-3 py-1.5 text-xs text-muted-foreground">and {step.rowCount - Math.min(50, step.targets.length)} more</li>}
						</ul>
					)}
					{summary && step.fields && step.fields.values.length > 0 && (
						<div className="rounded-lg border px-3 py-2">
							<div className="flex min-h-6 items-center gap-2">
								<span className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">{step.kind === "fill" ? "It sets" : step.fields.title}</span>
								{step.dialogDetails && onLook && (
									<Button size="xs" variant="ghost" className="-mr-1.5 shrink-0 text-muted-foreground hover:text-foreground" aria-label={`View details of ${step.fields.title ?? "the dialog"}`} onClick={() => onLook(null)}>
										View details
									</Button>
								)}
							</div>
							<dl className="mt-1 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1">
								{step.fields.values.map((f, i) => (
									<div key={i} className="contents">
										<dt className="truncate text-muted-foreground">{f.label}</dt>
										<dd className="break-words">{f.value || <span className="text-muted-foreground">empty</span>}</dd>
									</div>
								))}
							</dl>
						</div>
					)}
					{!summary && step.dialogDetails && onLook && (
						<Button size="xs" variant="outline" onClick={() => onLook(null)}>
							View details of {step.fields?.title ?? "the dialog"}
						</Button>
					)}
					{summary && step.confirm && (
						<p className="rounded-lg border px-3 py-2">
							<span className="block text-xs font-medium text-muted-foreground">{pluginName} asks</span>
							<span className="break-words">{step.confirm}</span>
						</p>
					)}
				</div>
			</Section>
		</div>
	);
}

/** A ring that empties as the agent's wait runs out, with the seconds left. */
function CountdownRing({ left, total }: { left: number; total: number }) {
	const r = 6.5;
	const c = 2 * Math.PI * r;
	const part = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0;
	return (
		<span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums" aria-live="off" title={`It waits ${left}s for your answer`}>
			<svg viewBox="0 0 16 16" className="size-4 -rotate-90" aria-hidden>
				<circle cx="8" cy="8" r={r} fill="none" strokeWidth="2.5" className="stroke-muted" />
				<circle cx="8" cy="8" r={r} fill="none" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - part)} className={cn("stroke-foreground transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:transition-none", left <= 10 && "stroke-destructive")} />
			</svg>
			<span>
				{left}s<span className="sr-only"> left to answer</span>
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
 * hour or today only when every step is a plain write. Details opens beside the summary (a wide
 * screen) or under it (a phone).
 */
export function ChangeApprovalDialog({ approval }: { approval: ViewApproval & { change: ChangeRequest } }) {
	const c = approval.change;
	// Keyed by the approval: every dialog starts on "Allow once", details closed.
	const [choice, setChoice] = useState<ApprovalChoice>(defaultChoice({ kind: "change" }));
	const [open, setOpen] = useState(false);
	const [looking, setLooking] = useState<Looking | null>(null);
	const left = useSecondsLeft(approval.expires);
	const total = Math.max(1, Math.round((approval.expires - approval.at) / 1000));
	const deny = () => void run(denyAnswer(approval.id));
	const allow = () => void run(allowAnswer(approval.id, "change", choice));
	const choices = approvalChoices({ kind: "change", grantable: c.grantable });
	const destructive = c.effect === "destructive";
	const several = c.steps.length > 1;
	const first = c.steps[0]!;
	const headline = several ? `${c.steps.length} changes in ${c.pluginName}` : (summaryOf(first)?.verb ?? first.label);
	const body = useRef<HTMLDivElement>(null);
	// While details are open, the agent waits longer for the answer.
	useInspecting(approval.id, open || looking !== null);
	return (
		<Dialog open onOpenChange={(o) => !o && looking === null && deny()}>
			<DialogContent
				showCloseButton={false}
				aria-describedby={`approval-${approval.id}-what`}
				className={cn("flex max-h-[min(44rem,calc(100svh-2rem))] flex-col gap-0 overflow-hidden p-0 transition-[max-width] duration-200 ease-out motion-reduce:transition-none", open ? "sm:max-w-[min(58rem,calc(100%-2rem))]" : "sm:max-w-lg")}
			>
				<div ref={body} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain sm:flex-row sm:overflow-hidden">
					<div className="flex min-w-0 flex-col sm:min-h-0 sm:w-[32rem] sm:max-w-full sm:shrink-0">
						<div className="flex items-center gap-2 px-4 pt-4 pb-3 text-xs text-muted-foreground">
							<Bot aria-hidden className="size-3.5 shrink-0" />
							<span className="min-w-0 flex-1 truncate">
								<span className="font-medium text-foreground">{approval.client}</span> asks to change {c.pluginName}
							</span>
							<CountdownRing left={left} total={total} />
						</div>
						<DialogTitle icon={null} className="sr-only">
							{headline}
						</DialogTitle>
						<DialogDescription id={`approval-${approval.id}-what`} className="sr-only">
							{several ? `Allow or deny all ${c.steps.length} at once. ` : ""}
							{EFFECT_TEXT[c.effect](c.pluginName)}
						</DialogDescription>
						<div className="min-h-0 flex-1 px-4 pb-4 sm:overflow-y-auto">
							{several ? (
								<ol aria-label="The changes, in the order they run" className="divide-y">
									{c.steps.map((s, i) => (
										<li key={i} className="flex min-w-0 gap-3 py-4 first:pt-0 last:pb-0">
											<span aria-hidden className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[0.6875rem] font-medium text-muted-foreground tabular-nums">
												{i + 1}
											</span>
											<div className="min-w-0 flex-1">
												<StepSummary step={s} pluginName={c.pluginName} small />
											</div>
										</li>
									))}
								</ol>
							) : (
								<StepSummary step={first} pluginName={c.pluginName} />
							)}
						</div>
					</div>
					{open && (
						<aside aria-label="Details" className="min-w-0 flex-1 border-t bg-muted/20 px-4 py-4 animate-in fade-in-0 duration-200 ease-out sm:min-h-0 sm:overflow-y-auto sm:border-t-0 sm:border-l motion-reduce:animate-none">
							<p className="mb-4 text-sm font-semibold">
								Details <span className="font-normal text-muted-foreground">as it is in {c.pluginName} now</span>
							</p>
							<div className="space-y-6">
								{c.steps.map((s, i) => (
									<div key={i} className="space-y-3">
										{several && (
											<h3 className="flex items-center gap-2 border-b pb-1.5 text-sm font-semibold">
												<span className="text-muted-foreground tabular-nums">{i + 1}.</span>
												{summaryOf(s)?.verb ?? s.label}
											</h3>
										)}
										<StepDetails step={s} pluginName={c.pluginName} onLook={(target) => setLooking({ step: i, target })} />
									</div>
								))}
							</div>
						</aside>
					)}
				</div>
				{choice !== "once" && (
					<p aria-live="polite" className="border-t px-4 py-2 text-sm break-words text-muted-foreground">
						{changeSentence(choice, approval.client, c.pluginName, c.steps.length)}
					</p>
				)}
				<div className="flex flex-wrap items-center gap-2 border-t bg-muted/50 px-4 py-3 phone:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
					<Button
						variant="ghost"
						aria-expanded={open}
						className="mr-auto text-muted-foreground hover:text-foreground"
						onClick={() => {
							setOpen((o) => !o);
							if (open) body.current?.scrollTo({ top: 0 });
						}}
					>
						<span className="contents sm:hidden">{open ? <ChevronDown /> : <ChevronUp />}</span>
						<span className="hidden sm:contents">{open ? <PanelRightClose /> : <PanelRightOpen />}</span>
						{open ? "Hide details" : "Details"}
					</Button>
					{/* Enter answers with Allow, except for a destructive change, where Deny keeps the focus. */}
					<div className="flex min-w-0 items-center gap-2 phone:grid phone:w-full phone:grid-cols-[6.5rem_minmax(0,1fr)]">
						<Button variant="outline" autoFocus={destructive} onClick={deny} className="border-destructive/30 bg-destructive/5 text-destructive hover:bg-destructive/10 hover:text-destructive dark:border-destructive/35 dark:bg-destructive/10 dark:hover:bg-destructive/20">
							Deny
						</Button>
						<AllowButton choices={choices} choice={choice} onChoose={setChoice} onAllow={allow} heading={`Allow changes in ${c.pluginName} for…`} destructive={destructive} autoFocus={!destructive} changes={c.steps.length} className="phone:w-full" />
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
							<span className="tabular-nums">It waits {left}s for your answer</span>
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
