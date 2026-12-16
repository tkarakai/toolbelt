// The `recurrence` field (capability `ui.recurrence-field`): a button that reads the repeat rule in
// words ("Every 2 weeks on Monday and Thursday") or the field's none label, and a popover to
// change it. In the popover people can type a rule ("every 2nd tue", "dec 10 yearly"), pick a
// preset, or build one with controls (how often, which days, when it ends), and see the next
// dates it falls on, counted from the field's anchor. The popover edits a draft: the plugin
// hears the rule (or null) once, when it closes with a change; Esc closes it without one. ⌫ on
// the button clears it. A field's `choices` (capability `ui.recurrence-choices`) are answers that
// aren't rules ("As soon as I settle it"): listed first in the popover and in the builder's
// Repeats menu; picking one sends its `value`.
import { useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, CornerDownLeft, Repeat, X } from "lucide-react";
import type { Field } from "../../shared/protocol";
import { describeRecurrence, occurrences, parseRecurrence, RECURRENCE_FREQS, RECURRENCE_LIMITS, WEEKDAYS, type Recurrence, type RecurrenceFreq, type Weekday } from "../../shared/recurrence";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { KeyHint } from "@/components/key-hint";
import { DateTimeField } from "./DateTimeField";
import { ReadOnly } from "./read-only";
import { isoDate } from "./datetime";
import { dayBefore, dayMode, occurrenceLabel, readMonthDays, readWhole, ruleFor, unitWord, weekdayIndex, withDayMode, writeMonthDays, type DayMode } from "./recurrence";

type RecurrenceInput = Extract<Field, { type: "recurrence" }>;
/** What the field holds: a rule, a choice's value, or none. */
type Value = Recurrence | string | null;

const NONE = "__none";
/** The builder's Repeats menu marks a choice's value with this, apart from the frequencies. */
const CHOICE = "choice:";
const FREQ_LABELS: Record<RecurrenceFreq, string> = { daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly" };
const NTHS: { value: number; label: string }[] = [
	{ value: 1, label: "1st" },
	{ value: 2, label: "2nd" },
	{ value: 3, label: "3rd" },
	{ value: 4, label: "4th" },
	{ value: 5, label: "5th" },
	{ value: -1, label: "last" },
];
const same = (a: Value, b: Value) => JSON.stringify(a) === JSON.stringify(b);
/** The rule a value is, when it is one (not a choice, not none). */
const ruleOf = (v: Value): Recurrence | null => (v !== null && typeof v === "object" ? v : null);
/** The choice a value is, when it is one. */
const choiceOf = (field: RecurrenceInput, v: Value) => (typeof v === "string" ? field.choices?.find((c) => c.value === v) : undefined);
/** A value in words: the rule described, or the choice's label. */
export function recurrenceWords(field: RecurrenceInput, v: Value): string | null {
	if (v === null) return null;
	return typeof v === "string" ? (choiceOf(field, v)?.label ?? v) : describeRecurrence(v);
}

export function RecurrenceField({ id, field, onChange, fill }: { id: string; field: RecurrenceInput; onChange: (v: Value) => void; fill?: boolean }) {
	const readOnly = useContext(ReadOnly);
	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState<Value>(field.value);
	// A key typed on the closed button starts the typed rule with it.
	const [seed, setSeed] = useState("");
	// Esc closes without sending the draft.
	const discard = useRef(false);
	const canClear = field.none !== undefined;
	const shown = recurrenceWords(field, field.value);
	const close = (next: Value = draft) => {
		setOpen(false);
		setSeed("");
		const keep = !discard.current;
		discard.current = false;
		if (keep && !same(next, field.value) && (next !== null || canClear)) onChange(next);
	};
	return (
		<div className={cn("flex w-full items-center gap-1", !fill && "max-w-sm")}>
			<Popover
				open={open}
				onOpenChange={(o) => {
					if (o) {
						setDraft(field.value);
						setOpen(true);
					} else close();
				}}
			>
				<PopoverTrigger asChild>
					<Button
						id={id}
						type="button"
						variant="outline"
						role="combobox"
						aria-haspopup="dialog"
						aria-expanded={open}
						aria-label={`${field.label}: ${shown ?? field.none ?? field.placeholder ?? "none"}`}
						className="min-w-0 flex-1 justify-start gap-2 font-normal"
						onKeyDown={(e) => {
							if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
							if ((e.key === "Backspace" || e.key === "Delete") && field.value !== null && canClear) {
								e.preventDefault();
								onChange(null);
							} else if (e.key === "ArrowDown") {
								e.preventDefault();
								setDraft(field.value);
								setOpen(true);
							} else if (e.key.length === 1 && e.key !== " ") {
								e.preventDefault();
								setSeed(e.key);
								setDraft(field.value);
								setOpen(true);
							}
						}}
					>
						<Repeat className="text-muted-foreground" />
						{shown ? <span className="truncate">{shown}</span> : <span className="truncate text-muted-foreground">{field.none ?? field.placeholder ?? "Doesn't repeat"}</span>}
					</Button>
				</PopoverTrigger>
				<PopoverContent align="start" className="w-auto max-w-[calc(100vw-2rem)] p-0" onEscapeKeyDown={() => (discard.current = true)}>
					<RecurrencePanel field={field} draft={draft} seed={seed} onDraft={setDraft} onDone={close} />
				</PopoverContent>
			</Popover>
			{canClear && !readOnly && (
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					aria-label={`Clear ${field.label}`}
					title="Clear (⌫)"
					tabIndex={-1}
					onClick={() => onChange(null)}
					className={cn("text-muted-foreground transition-opacity duration-200", field.value === null && "pointer-events-none opacity-0")}
				>
					<X />
				</Button>
			)}
		</div>
	);
}

/** The popover's content: choices, the typed rule, presets and the builder over a draft value, and the preview. */
export function RecurrencePanel({ field, draft, seed, onDraft, onDone }: { field: RecurrenceInput; draft: Value; seed: string; onDraft: (r: Value) => void; onDone: (r?: Value) => void }) {
	const today = isoDate(new Date());
	const anchor = field.anchor ?? today;
	const anchorDate = anchor.slice(0, 10);
	const [text, setText] = useState(seed);
	const typed = text.trim() ? parseRecurrence(text) : null;
	const canClear = field.none !== undefined;
	const rule = ruleOf(draft);
	const chosen = choiceOf(field, draft);
	// The next dates from the anchor, from today on.
	const next = useMemo(() => (rule ? occurrences(rule, anchor, { after: anchorDate < today ? dayBefore(today) : undefined, limit: 4 }) : []), [rule, anchor, anchorDate, today]);

	return (
		<div className="flex w-[30rem] max-w-full flex-col">
			{/* Choices that aren't rules, first: picking one sends it, like a preset. */}
			{field.choices?.length ? (
				<div role="group" aria-label="Choices" className="flex flex-col gap-0.5 border-b p-1.5">
					{field.choices.map((c) => {
						const on = draft === c.value;
						return (
							<button
								key={c.value}
								type="button"
								aria-pressed={on}
								onClick={() => onDone(c.value)}
								className="flex items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
							>
								<span className="min-w-0 flex-1">
									<span className={cn("block text-sm", on && "font-medium")}>{c.label}</span>
									{c.description && <span className="block text-xs text-muted-foreground">{c.description}</span>}
								</span>
								<Check aria-hidden className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground", !on && "invisible")} />
							</button>
						);
					})}
				</div>
			) : null}
			{/* Typing */}
			<div className="border-b p-2">
				<Input
					autoFocus
					value={text}
					aria-label={`Type ${field.label}`}
					placeholder="Type a rule: every 2nd tue, every other fri, dec 10 yearly…"
					onChange={(e) => setText(e.target.value)}
					onFocus={(e) => {
						const el = e.currentTarget;
						setTimeout(() => el.setSelectionRange(el.value.length, el.value.length), 0);
					}}
					onKeyDown={(e) => {
						if (e.nativeEvent.isComposing) return;
						if (e.key === "Enter" && !e.metaKey) {
							e.preventDefault();
							if (typed) onDone(typed);
							else if (!text.trim()) onDone();
						}
					}}
					className="border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
				/>
				<div aria-live="polite" className="flex h-5 items-center gap-1.5 px-2.5 text-xs text-muted-foreground">
					{text.trim() ? (
						typed ? (
							<>
								<span className="truncate font-medium text-foreground">{describeRecurrence(typed)}</span>
								<KeyHint keys="↵" className="ml-auto" />
							</>
						) : text.trim().length < 4 ? (
							<span>Keep typing: every 2nd tue, quarterly, dec 10 yearly…</span>
						) : (
							<span className="text-destructive">Can't read that rule</span>
						)
					) : (
						<span>Or build it below</span>
					)}
				</div>
			</div>

			<div className="flex min-h-0">
				{field.presets?.length ? (
					<div role="group" aria-label="Quick picks" className="flex w-40 shrink-0 flex-col gap-0.5 border-r p-1.5">
						{field.presets.map((p, i) => (
							<button
								key={i}
								type="button"
								onClick={() => onDone(p.value)}
								className={cn("rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring", same(draft, p.value) && "font-medium")}
							>
								{p.label ?? describeRecurrence(p.value)}
							</button>
						))}
					</div>
				) : null}
				<Builder field={field} draft={draft} anchor={anchorDate} canClear={canClear} onDraft={onDraft} />
			</div>

			{/* Preview and finishing */}
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t p-2">
				<div aria-live="polite" className="min-w-0 flex-1 px-1 text-xs text-muted-foreground">
					{chosen ? (
						(chosen.description ?? chosen.label)
					) : rule ? (
						next.length ? (
							<>
								<span className="font-medium text-foreground">Next:</span> {next.map((d) => occurrenceLabel(d, today)).join(" · ")}
							</>
						) : (
							"No dates ahead"
						)
					) : (
						(field.none ?? "Doesn't repeat")
					)}
				</div>
				<div className="ml-auto flex items-center gap-1.5">
					{canClear && (
						<Button type="button" variant="ghost" size="sm" disabled={draft === null} onClick={() => onDone(null)}>
							Clear
						</Button>
					)}
					<Button type="button" size="sm" onClick={() => onDone()}>
						Done
						<CornerDownLeft className="opacity-60" />
					</Button>
				</div>
			</div>
		</div>
	);
}

/** One labeled row of the builder. */
function Row({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="flex min-h-8 items-center gap-2">
			<span className="w-16 shrink-0 text-xs text-muted-foreground">{label}</span>
			<div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
		</div>
	);
}

/** A small text box for a number or a list that sends what reads on each change. */
function SmallInput({ value, label, read, onValue, className }: { value: string; label: string; read: (text: string) => boolean; onValue: (text: string) => void; className?: string }) {
	const [text, setText] = useState(value);
	const [shownFor, setShownFor] = useState(value);
	if (value !== shownFor) {
		setShownFor(value);
		setText(value);
	}
	const ok = read(text);
	return (
		<Input
			value={text}
			aria-label={label}
			aria-invalid={!ok || undefined}
			className={cn("h-7 tabular-nums", className)}
			onChange={(e) => {
				setText(e.target.value);
				if (read(e.target.value)) onValue(e.target.value);
			}}
			onBlur={() => !ok && setText(value)}
		/>
	);
}

function Builder({ field, draft: value, anchor, canClear, onDraft }: { field: RecurrenceInput; draft: Value; anchor: string; canClear: boolean; onDraft: (r: Value) => void }) {
	// A choice has no rule to build: only the Repeats menu shows.
	const draft = ruleOf(value);
	const set = (patch: Partial<Recurrence>) => draft && onDraft({ ...draft, ...patch });
	const mode: DayMode | undefined = draft && (draft.freq === "monthly" || draft.freq === "yearly") ? dayMode(draft, anchor) : undefined;
	const days = draft?.byDay?.filter((b) => b.nth === undefined).map((b) => b.day) ?? (draft?.freq === "weekly" ? [WEEKDAYS[weekdayIndex(anchor)]!] : []);
	const toggleDay = (day: Weekday) => {
		if (!draft) return;
		const on = days.includes(day) ? days.filter((d) => d !== day) : [...days, day];
		if (!on.length) return;
		const byDay = WEEKDAYS.filter((d) => on.includes(d)).map((d) => ({ day: d }));
		onDraft({ ...draft, byDay: draft.freq === "daily" && on.length === 7 ? undefined : byDay });
	};
	const ends = draft?.until ? "until" : draft?.count ? "count" : "never";
	return (
		<div className="flex min-w-0 flex-1 flex-col gap-1.5 p-3">
			<Row label="Repeats">
				<Select
					value={draft?.freq ?? (typeof value === "string" ? CHOICE + value : NONE)}
					onValueChange={(v) => onDraft(v === NONE ? null : v.startsWith(CHOICE) ? v.slice(CHOICE.length) : ruleFor(v as RecurrenceFreq, anchor, draft))}
				>
					<SelectTrigger size="sm" className="min-w-36 max-w-full" aria-label="Repeats">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{(canClear || value === null) && <SelectItem value={NONE}>{field.none ?? "Doesn't repeat"}</SelectItem>}
						{field.choices?.map((c) => (
							<SelectItem key={c.value} value={CHOICE + c.value}>
								{c.label}
							</SelectItem>
						))}
						{/* A value no choice has any more (the plugin dropped it) still reads as itself. */}
						{typeof value === "string" && !field.choices?.some((c) => c.value === value) && <SelectItem value={CHOICE + value}>{value}</SelectItem>}
						{RECURRENCE_FREQS.map((f) => (
							<SelectItem key={f} value={f}>
								{FREQ_LABELS[f]}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</Row>
			{draft && (
				<>
					<Row label="Every">
						<SmallInput value={String(draft.interval)} label="Every how many" read={(t) => readWhole(t) !== undefined} onValue={(t) => set({ interval: readWhole(t)! })} className="w-14" />
						<span className="text-sm">{unitWord(draft.freq, draft.interval)}</span>
					</Row>
					{/* Days are Weekly's. A daily rule shows them only when it came with some (typed elsewhere,
					    or from a plugin), as the filter they are there: "only on" those days. */}
					{(draft.freq === "weekly" || (draft.freq === "daily" && draft.byDay)) && (
						<Row label={draft.freq === "daily" ? "Only on" : "On"}>
							<div role="group" aria-label="Days of the week" className="flex gap-1">
								{WEEKDAYS.map((d, i) => {
									const on = draft.freq === "daily" ? !draft.byDay || days.includes(d) : days.includes(d);
									const name = new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(undefined, { weekday: "long", timeZone: "UTC" });
									return (
										<button
											key={d}
											type="button"
											aria-pressed={on}
											aria-label={name}
											title={name}
											onClick={() => (draft.freq === "daily" && !draft.byDay ? onDraft({ ...draft, byDay: WEEKDAYS.filter((x) => x !== d).map((x) => ({ day: x })) }) : toggleDay(d))}
											className={cn(
												"flex size-7 items-center justify-center rounded-md border text-xs outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring",
												on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent",
											)}
										>
											{name.slice(0, 2)}
										</button>
									);
								})}
							</div>
						</Row>
					)}
					{draft.freq === "yearly" && (
						<Row label="In">
							<Select value={String(draft.byMonth?.[0] ?? Number(anchor.slice(5, 7)))} onValueChange={(v) => set({ byMonth: [Number(v)] })}>
								<SelectTrigger size="sm" className="w-36" aria-label="Month">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{Array.from({ length: 12 }, (_, i) => (
										<SelectItem key={i} value={String(i + 1)}>
											{new Date(2024, i, 1).toLocaleDateString(undefined, { month: "long" })}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							{(draft.byMonth?.length ?? 0) > 1 && <span className="text-xs text-muted-foreground">and {draft.byMonth!.length - 1} more</span>}
						</Row>
					)}
					{mode && (
						<Row label="On">
							<Select
								value={mode.kind}
								onValueChange={(k) =>
									onDraft(
										withDayMode(
											draft,
											k === "days" ? { kind: "days", days: [Number(anchor.slice(8, 10))] } : k === "nth" ? { kind: "nth", nth: Math.min(5, Math.ceil(Number(anchor.slice(8, 10)) / 7)), day: WEEKDAYS[weekdayIndex(anchor)]! } : { kind: "weekday", pos: -1 },
										),
									)
								}
							>
								<SelectTrigger size="sm" className="w-36" aria-label="Which days">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="days">Day number</SelectItem>
									<SelectItem value="nth">Weekday</SelectItem>
									<SelectItem value="weekday">Business day</SelectItem>
									{mode.kind === "other" && <SelectItem value="other">As typed</SelectItem>}
								</SelectContent>
							</Select>
							{mode.kind === "days" && (
								<SmallInput value={writeMonthDays(mode.days)} label="Days of the month (1, 15, last)" read={(t) => readMonthDays(t) !== undefined} onValue={(t) => onDraft(withDayMode(draft, { kind: "days", days: readMonthDays(t)! }))} className="w-28" />
							)}
							{mode.kind === "nth" && (
								<>
									<NthSelect value={mode.nth} onValue={(nth) => onDraft(withDayMode(draft, { ...mode, nth }))} />
									<Select value={mode.day} onValueChange={(day) => onDraft(withDayMode(draft, { ...mode, day: day as Weekday }))}>
										<SelectTrigger size="sm" className="w-32" aria-label="Weekday">
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											{WEEKDAYS.map((d, i) => (
												<SelectItem key={d} value={d}>
													{new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(undefined, { weekday: "long", timeZone: "UTC" })}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</>
							)}
							{mode.kind === "weekday" && (
								<Select value={String(mode.pos)} onValueChange={(v) => onDraft(withDayMode(draft, { kind: "weekday", pos: Number(v) }))}>
									<SelectTrigger size="sm" className="w-24" aria-label="First or last">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="1">First</SelectItem>
										<SelectItem value="-1">Last</SelectItem>
									</SelectContent>
								</Select>
							)}
						</Row>
					)}
					<Row label="Ends">
						<Select
							value={ends}
							onValueChange={(v) => {
								const { until: _u, count: _c, ...rest } = draft;
								onDraft(v === "until" ? { ...rest, until: occurrences(rest, anchor, { limit: 5 }).at(-1)?.slice(0, 10) ?? anchor } : v === "count" ? { ...rest, count: 10 } : rest);
							}}
						>
							<SelectTrigger size="sm" className="w-28" aria-label="Ends">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="never">Never</SelectItem>
								<SelectItem value="until">On a date</SelectItem>
								<SelectItem value="count">After</SelectItem>
							</SelectContent>
						</Select>
						{ends === "until" && (
							<div className="min-w-0 flex-1">
								<DateTimeField id={`${field.id}-until`} field={{ type: "datetime", id: `${field.id}-until`, label: "Ends on", value: draft.until!, time: false }} onChange={(v) => v && set({ until: v })} />
							</div>
						)}
						{ends === "count" && (
							<>
								<SmallInput value={String(draft.count)} label="How many times" read={(t) => readWhole(t, RECURRENCE_LIMITS.count) !== undefined} onValue={(t) => set({ count: readWhole(t, RECURRENCE_LIMITS.count)! })} className="w-16" />
								<span className="text-sm">times</span>
							</>
						)}
					</Row>
				</>
			)}
		</div>
	);
}

function NthSelect({ value, onValue }: { value: number; onValue: (n: number) => void }) {
	return (
		<Select value={String(value)} onValueChange={(v) => onValue(Number(v))}>
			<SelectTrigger size="sm" className="w-20" aria-label="Which one">
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{NTHS.map((n) => (
					<SelectItem key={n.value} value={String(n.value)}>
						{n.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
