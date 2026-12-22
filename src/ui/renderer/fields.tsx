// Form fields beyond one-line text, switches and selects (capability `ui.rich-fields`):
// several lines with optional live Markdown styling, a local date with an optional time, a
// theme color, a searchable choice and key/value pills. The `options` list editor
// (capability `ui.options-field`) is in OptionsField.tsx. Typing stays here; the plugin hears
// committed values (blur, ⌘↵, a pick).
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { ArrowUpRight, Check, ChevronDown, ChevronsUpDown, Loader2, Plus, Sparkles, X } from "lucide-react";
import { HUES, TAG_SEARCH_LIMITS, type Field, type Hue, type Tag, type TagCatalog, type TagKey, type TagSearchAnswer, type TagValue } from "../../shared/protocol";
import { Icon } from "@/lib/icon";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { dotClass, pillClass, pillTint, shadeStyle, textClass } from "./colors";
import { freshCommit, pickerFilter, pickerSections, USE_ITEM, pillIcon, pillRemovable, pillText, searchedSection, TAG_ADD_EVENT, tagSearchQuery, type PickerRow, type Sent } from "./pure";
import { SurfaceContext } from "@/lib/uistate";
import { rpc } from "@/lib/store";
import { ENTERING, enterStyle } from "./row-motion";
import { ReadOnly } from "./read-only";
import { Compact } from "./cells";
import { keyValues } from "../../shared/catalogs";

/** The page's value catalogs (`ui.rich-tag-picker`), for the `tags` fields on it (its rows' panes and its dialog). */
export const TagCatalogs = createContext<Record<string, TagCatalog> | undefined>(undefined);

type Of<T extends Field["type"]> = Extract<Field, { type: T }>;

/** Fields drawn under their label, across the form's width. */
export const WIDE_FIELDS = new Set<Field["type"]>(["environment", "textarea", "tags", "color", "options"]);
/** Whether a field is drawn under its label, across the form's width: a wide type, or a select drawn as cards. */
export const isWide = (f: Field) => WIDE_FIELDS.has(f.type) || (f.type === "select" && f.appearance === "cards");

/**
 * A field's commit, sent only when it's new (pure.ts `freshCommit`): ↵ or ⌘↵ and the blur that
 * follows send the value once, and blurring again without typing sends nothing.
 */
export function useCommit<T>(value: T, onChange: (v: T) => void): (next: T) => void {
	const sent = useRef<Sent<T>>(null);
	return (next) => {
		if (!freshCommit(next, value, sent.current)) return;
		sent.current = { over: value, value: next };
		onChange(next);
	};
}

// ── several lines ───────────────────────────────────────────────────────

/** Markdown styled as it's typed (editor.tsx, loaded on first use). */
const MarkdownEditor = lazy(() => import("./editor").then((m) => ({ default: m.MarkdownEditor })));

export function TextAreaField({ id, field, onChange }: { id: string; field: Of<"textarea">; onChange: (v: string) => void }) {
	if (field.markdown)
		return (
			<Suspense fallback={<div style={{ minHeight: `${(field.rows ?? 6) * 1.55 + 1}rem` }} className="rounded-lg border border-input dark:bg-input/30" />}>
				<MarkdownEditor id={id} field={field} onChange={onChange} />
			</Suspense>
		);
	return <PlainTextArea id={id} field={field} onChange={onChange} />;
}

function PlainTextArea({ id, field, onChange }: { id: string; field: Of<"textarea">; onChange: (v: string) => void }) {
	const [v, setV] = useState(field.value);
	useEffect(() => setV(field.value), [field.value]);
	const send = useCommit(field.value, onChange);
	const commit = () => send(v);
	return (
		<Textarea
			id={id}
			value={v}
			placeholder={field.placeholder}
			style={{ minHeight: `${(field.rows ?? 4) * 1.5 + 1}rem` }}
			onChange={(e) => setV(e.target.value)}
			onBlur={commit}
			onKeyDown={(e) => e.key === "Enter" && e.metaKey && commit()}
		/>
	);
}

// ── color ───────────────────────────────────────────────────────────────

export function ColorField({ id, field, onChange }: { id: string; field: Of<"color">; onChange: (v: Hue) => void }) {
	const group = useRef<HTMLDivElement>(null);
	const move = (by: number) => {
		const next = HUES[(HUES.indexOf(field.value) + by + HUES.length) % HUES.length]!;
		onChange(next);
		requestAnimationFrame(() => group.current?.querySelector<HTMLElement>(`[data-hue="${next}"]`)?.focus());
	};
	return (
		<div
			ref={group}
			id={id}
			role="radiogroup"
			aria-label={field.label}
			className="flex flex-wrap gap-1.5"
			onKeyDown={(e) => {
				if (e.key === "ArrowRight" || e.key === "ArrowDown") (e.preventDefault(), move(1));
				if (e.key === "ArrowLeft" || e.key === "ArrowUp") (e.preventDefault(), move(-1));
			}}
		>
			{HUES.map((hue) => {
				const on = hue === field.value;
				return (
					<button
						key={hue}
						type="button"
						role="radio"
						aria-checked={on}
						aria-label={hue}
						title={hue}
						data-hue={hue}
						tabIndex={on ? 0 : -1}
						onClick={() => !on && onChange(hue)}
						className={cn("flex size-6 items-center justify-center rounded-full ring-offset-2 ring-offset-background transition-shadow duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring", dotClass(hue), on && "ring-2 ring-foreground")}
					>
						{on && <Check className="size-3.5 text-white drop-shadow" />}
					</button>
				);
			})}
		</div>
	);
}

// ── searchable choice ───────────────────────────────────────────────────

/** What a picker's footer button makes (a `tags` field's `create`): sent with the typed search. */
type Create = { label: string; onCreate: (text: string) => void };

/**
 * A list to pick from, with "Use …" for typed text when any text is allowed (after the matches),
 * and with `create`, a button under the list (outside it, so ↵ still picks the highlighted match).
 * `initial` starts the search with text typed before the picker opened.
 */
function Picker({ options, value, freeform, placeholder, onPick, create, initial = "" }: { options: { value: string; label: string; sub?: string; swatch?: CSSProperties; pill?: string }[]; value: string; freeform: boolean; placeholder: string; onPick: (v: string) => void; create?: Create; initial?: string }) {
	const [query, setQuery] = useState(initial);
	const typed = query.trim();
	const exact = options.some((o) => o.value === typed || o.label.toLowerCase() === typed.toLowerCase());
	return (
		<Command filter={pickerFilter}>
			<CommandInput
				autoFocus
				placeholder={placeholder}
				value={query}
				onValueChange={setQuery}
				// Text typed before it opened: carry on typing after it.
				onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
			/>
			<CommandList>
				<CommandEmpty>{freeform ? "Type to use any value" : "No matches"}</CommandEmpty>
				{options.length > 0 && (
					<CommandGroup>
						{options.map((o) => (
							<CommandItem key={o.value} value={`${o.label} ${o.sub ?? ""} \u0002${o.value}`} onSelect={() => onPick(o.value)}>
								<Check className={cn("size-3.5", o.value === value ? "opacity-100" : "opacity-0")} />
								{o.swatch || o.pill ? (
									// A shaded or colored value: shown as the pill it will be.
									<span style={o.swatch} className={cn("min-w-0 truncate rounded px-1.5 py-0.5 text-xs font-medium", !o.swatch && o.pill)}>{o.label}</span>
								) : null}
								<span className={cn("min-w-0 flex-1 truncate", (o.swatch || o.pill) && "sr-only")}>{o.label}</span>
								{o.sub && <span className="truncate text-xs text-muted-foreground">{o.sub}</span>}
							</CommandItem>
						))}
					</CommandGroup>
				)}
				{freeform && typed && !exact && (
					<CommandGroup>
						<CommandItem value={`${USE_ITEM}${typed}`} onSelect={() => onPick(typed)}>
							<Plus className="size-3.5" /> Use “{typed}”
						</CommandItem>
					</CommandGroup>
				)}
			</CommandList>
			{create && (
				<div className="border-t p-1">
					<Button type="button" variant="ghost" size="sm" onClick={() => create.onCreate(typed)} className="h-8 w-full justify-start gap-2 px-2 font-normal">
						<Plus className="size-3.5" />
						<span className="shrink-0">{create.label}</span>
						{typed && <span className="min-w-0 truncate text-muted-foreground">“{typed}”</span>}
					</Button>
				</div>
			)}
		</Command>
	);
}

/**
 * A popover's first focus on its search, with the caret after the text typed before it opened
 * (the popover's own first focus selects that text, and the next key would replace it).
 */
const caretAtEnd = (e: Event) => {
	const input = (e.target as HTMLElement | null)?.querySelector<HTMLInputElement>("input");
	if (!input) return;
	e.preventDefault();
	input.focus();
	input.setSelectionRange(input.value.length, input.value.length);
};

/** A key that types a character (not Space, which opens the picker as a press does). */
export const typesText = (e: React.KeyboardEvent) => e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey && !e.nativeEvent.isComposing;

export function ComboboxField({ id, field, onChange, className }: { id: string; field: Of<"combobox">; onChange: (v: string) => void; className?: string }) {
	const [open, setOpen] = useState(false);
	// What was typed on the closed field: the picker opens searching for it.
	const [initial, setInitial] = useState("");
	// Keys typed before the picker has drawn (fast typing) still reach the trigger: they add up.
	const opening = useRef("");
	useEffect(() => {
		if (open) opening.current = "";
	}, [open]);
	const current = field.options.find((o) => o.value === field.value);
	const shown = current?.label ?? field.value;
	return (
		<Popover open={open} onOpenChange={(o) => (setOpen(o), o || setInitial(""))}>
			<PopoverTrigger asChild>
				<Button
					id={id}
					type="button"
					variant="outline"
					role="combobox"
					aria-expanded={open}
					aria-label={field.label}
					className={cn("w-64 justify-between font-normal", className)}
					onKeyDown={(e) => {
						if (open || !typesText(e)) return;
						e.preventDefault();
						opening.current += e.key;
						setInitial(opening.current);
						setOpen(true);
					}}
				>
					<span className={cn("truncate", !shown && "text-muted-foreground")}>{shown || field.placeholder || "Choose…"}</span>
					<ChevronsUpDown className="opacity-50" />
				</Button>
			</PopoverTrigger>
			<PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="end" onOpenAutoFocus={caretAtEnd}>
				<Picker
					options={field.options}
					value={field.value}
					freeform={!!field.freeform}
					initial={initial}
					placeholder="Search…"
					onPick={(v) => {
						setOpen(false);
						if (v !== field.value) onChange(v);
					}}
				/>
			</PopoverContent>
		</Popover>
	);
}

// ── rich tag pickers ────────────────────────────────────────────────────

/** A pill in a rich picker row (an id before the title, a label on the second line). */
function RowPill({ tag }: { tag: Tag }) {
	const shaded = shadeStyle(tag.color, tag.shade);
	return (
		<span style={shaded} className={cn("inline-flex h-4 shrink-0 items-center gap-1 rounded px-1.5 text-[10.5px] leading-none font-medium whitespace-nowrap", !shaded && pillClass(tag.color))}>
			{tag.icon && <Icon name={tag.icon} className="size-2.5" />}
			{tag.text}
		</span>
	);
}

/** How long the typing rests before a picker asks the plugin's search (`ui.tag-search`). */
const TAG_SEARCH_PAUSE_MS = 250;
/** Answers a picker keeps, the most recent, so going back to a query shows its answer at once. */
const TAG_SEARCH_KEPT = 20;

/**
 * The plugin's search of a catalog with `search` (`ui.tag-search`) for what the person typed:
 * asked once the typing rests on a long enough query, answered by the host (null: nothing to add,
 * failed or too late). `waiting` while the query's answer is to come; answers of earlier queries
 * are kept for going back to them and never shown for another query.
 */
function useTagSearch(catalogId: string | undefined, searchable: boolean, typed: string): { answer: TagSearchAnswer | null; waiting: boolean } {
	const where = useContext(SurfaceContext);
	const slash = where.indexOf("/");
	const query = searchable && catalogId && slash > 0 ? tagSearchQuery(typed) : null;
	const kept = useRef(new Map<string, TagSearchAnswer | null>());
	const [, answered] = useState(0);
	const [asking, setAsking] = useState<string | null>(null);
	useEffect(() => {
		if (!query || !catalogId || kept.current.has(query)) return;
		let live = true;
		const timer = setTimeout(() => {
			setAsking(query);
			// The host gives up after its own wait; this one covers a connection that never answers.
			const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), TAG_SEARCH_LIMITS.ms + 500));
			Promise.race([rpc.request.tagSearch({ plugin: where.slice(0, slash), surface: where.slice(slash + 1), catalog: catalogId, query }), late])
				.catch(() => null)
				.then((answer) => {
					kept.current.delete(query);
					kept.current.set(query, answer);
					for (const old of kept.current.keys()) if (kept.current.size > TAG_SEARCH_KEPT) kept.current.delete(old);
					if (!live) return;
					setAsking(null);
					answered((n) => n + 1);
				});
		}, TAG_SEARCH_PAUSE_MS);
		return () => {
			live = false;
			clearTimeout(timer);
			setAsking(null);
		};
	}, [query, catalogId, where]);
	if (!query) return { answer: null, waiting: false };
	return { answer: kept.current.get(query) ?? null, waiting: asking === query && !kept.current.has(query) };
}

/**
 * A key's values as rich rows (`ui.rich-tag-picker`): each as its catalog draws it, Suggested
 * first with why, then the catalog's groups, then what the key can't take, dimmed with why
 * (`pickerSections`). Typing folds them into one list ranked by match; over a catalog with
 * `search` (`ui.tag-search`), the plugin's own search adds the values it finds that the words
 * didn't, in a group of their own after them (`searchedSection`). ↵ picks; with `onPickKeep`, ⌘↵
 * picks and keeps the picker open for the next one.
 */
function RichPicker({ k, catalog, placeholder, onPick, onPickKeep, create }: { k: TagKey; catalog?: TagCatalog; placeholder: string; onPick: (v: string) => void; onPickKeep?: (v: string) => void; create?: Create }) {
	const [query, setQuery] = useState("");
	const typed = query.trim();
	const values = useMemo(() => keyValues(k, catalog && k.catalog ? { [k.catalog]: catalog } : undefined) ?? [], [k, catalog]);
	const matched = useMemo(() => pickerSections(values, catalog, k.suggested, k.unavailable, typed), [values, catalog, k, typed]);
	const search = useTagSearch(k.catalog, catalog?.search === true, typed);
	const searched = useMemo(() => (typed ? searchedSection(matched, values, catalog, k.unavailable ?? {}, search.answer) : null), [matched, values, catalog, k, typed, search.answer]);
	const sections = useMemo(() => (searched ? [...matched, searched] : matched), [matched, searched]);
	// Items are keyed by position: cmdk compares values as given, and a value is any text.
	const rows = sections.flatMap((s) => s.rows);
	const idOf = (r: PickerRow) => `v${rows.indexOf(r)}`;
	const firstPickable = rows.find((r) => r.unavailable === undefined);
	const [active, setActive] = useState("");
	useEffect(() => setActive(firstPickable ? idOf(firstPickable) : ""), [typed, matched]);
	// The search's rows arriving after the words found nothing: the keyboard starts on the first.
	useEffect(() => {
		if (!active && firstPickable) setActive(idOf(firstPickable));
	}, [searched]);
	const pickActive = (keep: boolean) => {
		const r = rows[Number(active.slice(1))];
		if (!r || r.unavailable !== undefined) return false;
		(keep && onPickKeep ? onPickKeep : onPick)(r.value);
		return true;
	};
	return (
		<Command
			shouldFilter={false}
			loop
			value={active}
			onValueChange={setActive}
			onKeyDown={(e) => {
				if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && onPickKeep && pickActive(true)) e.preventDefault();
			}}
		>
			<CommandInput autoFocus placeholder={placeholder} value={query} onValueChange={setQuery} />
			{/* No scrollbar of its own: the app shows a slim one only while it scrolls (scroll-activity.ts). */}
			<CommandList className="max-h-[min(22rem,50vh)]">
				{!search.waiting && <CommandEmpty>No matches</CommandEmpty>}
				{sections.map((s) => (
					<CommandGroup
						key={s.id}
						// The search's group comes after the person paused: it fades in (row-motion.ts).
						{...(s.searched && { className: ENTERING, style: enterStyle })}
						heading={
							s.label ? (
								<span className="flex items-center gap-1.5 text-[10px] tracking-[0.07em] uppercase">
									{s.suggested && <Sparkles className="size-3 text-amber-500" />}
									<span className={cn(s.suggested && "text-foreground")}>{s.label}</span>
									{s.rows.length > 0 && <span className="ml-auto tracking-normal tabular-nums">{s.rows.length}</span>}
								</span>
							) : undefined
						}
					>
						{s.note && <div className="px-2 pt-0.5 pb-1.5 text-[11px] leading-snug text-muted-foreground">{s.note}</div>}
						{s.rows.map((r) => {
							const d = r.detail;
							return (
								<CommandItem
									key={r.value}
									value={idOf(r)}
									disabled={r.unavailable !== undefined}
									onSelect={() => onPick(r.value)}
									className="grid grid-cols-[1.125rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 rounded-md py-1.5 data-[disabled=true]:opacity-45 [&>svg:last-child]:hidden"
								>
									<span className="flex size-[1.125rem] items-center justify-center">{d?.icon && <Icon name={d.icon} className={cn("size-3.5", d.iconTone ? textClass(d.iconTone) : "text-muted-foreground")} />}</span>
									<span className="flex min-w-0 items-center gap-1.5">
										{d?.prefix && <RowPill tag={d.prefix} />}
										<span className="truncate font-medium">{d?.title ?? r.value}</span>
									</span>
									{r.unavailable !== undefined ? (
										<span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] whitespace-nowrap text-muted-foreground">{r.unavailable}</span>
									) : (
										d?.meta && <span className={cn("text-xs whitespace-nowrap tabular-nums", d.metaTone ? textClass(d.metaTone) : "text-muted-foreground")}>{d.meta}</span>
									)}
									{(r.reason || d?.sub || d?.tags?.length) && (
										<span className="col-start-2 col-end-4 flex min-w-0 items-center gap-1.5 overflow-hidden text-[11px] whitespace-nowrap text-muted-foreground">
											{r.reason ? (
												<span className="flex min-w-0 items-center gap-1 text-foreground/80">
													<Sparkles className="size-3 shrink-0 text-amber-500" />
													<span className="truncate">{r.reason}</span>
												</span>
											) : (
												<>
													{d?.sub && <span className="truncate">{d.sub}</span>}
													{d?.tags?.map((t) => <RowPill key={t.text} tag={t} />)}
												</>
											)}
										</span>
									)}
								</CommandItem>
							);
						})}
					</CommandGroup>
				))}
				{search.waiting && (
					<div role="status" style={enterStyle} className={cn(ENTERING, "flex items-center gap-2 px-3 py-2 text-[11px] text-muted-foreground")}>
						<Loader2 className="size-3 animate-spin" />
						Searching…
					</div>
				)}
			</CommandList>
			<div className="flex items-center gap-3 border-t px-2.5 py-1.5 text-[11px] text-muted-foreground">
				<span className="flex items-center gap-1">
					<kbd className="rounded bg-foreground/10 px-1 font-mono text-[10px]">↵</kbd> add
				</span>
				{onPickKeep && (
					<span className="flex items-center gap-1">
						<kbd className="rounded bg-foreground/10 px-1 font-mono text-[10px]">⌘↵</kbd> add, keep open
					</span>
				)}
				{create && (
					<button type="button" onClick={() => create.onCreate(typed)} className="ml-auto flex min-w-0 items-center gap-1 rounded px-1 py-0.5 text-foreground hover:bg-foreground/10">
						<Plus className="size-3 shrink-0" />
						<span className="shrink-0">{create.label}</span>
						{typed && <span className="min-w-0 truncate text-muted-foreground">“{typed}”</span>}
					</button>
				)}
			</div>
		</Command>
	);
}

// ── key/value pills ─────────────────────────────────────────────────────

const anyText = (k: TagKey) => !!k.freeform || !k.values?.length;
/** A value's color: its own (`TagKey.colors`) or its key's. */
const valueColor = (k: TagKey, v?: string) => (v !== undefined && k.colors?.[v]) || k.color;
/** A key's values as picker options, each shown as its pill when the key shades or colors values. */
const valueOptions = (k: TagKey) => (k.values ?? []).map((v) => ({ value: v, label: v, swatch: shadeStyle(valueColor(k, v), k.shades?.[v]), pill: k.colors?.[v] && pillTint(k.colors[v]) }));

export function TagsField({ id, field, onChange, onOpen, onCreate }: { id: string; field: Of<"tags">; onChange: (v: TagValue[]) => void; onOpen?: (tag: TagValue) => void; onCreate?: (key: string, text: string) => void }) {
	const [tags, setTags] = useState(field.value);
	useEffect(() => setTags(field.value), [JSON.stringify(field.value)]);
	const commit = (next: TagValue[]) => (setTags(next), onChange(next));
	const keyOf = (key: string) => field.keys.find((k) => k.key === key);
	const readOnly = useContext(ReadOnly);
	// In an `options` grid's cell, Add is its plus alone once the field says something beside it.
	const compact = useContext(Compact);
	// What the field reads while it holds no pill (`placeholder`, capability `ui.tag-placeholder`).
	const empty = !tags.some((t) => keyOf(t.key)) && field.placeholder ? <span data-tags-placeholder className={cn("text-muted-foreground", compact ? "text-xs" : "text-sm")}>{field.placeholder}</span> : null;
	// Read-only: its pills alone, with nothing to change, remove or add (an `addOnly` field is only an Add button: nothing).
	if (readOnly) {
		if (field.addOnly) return null;
		return (
			<div id={id} role="group" aria-label={field.label} className="flex flex-wrap items-center gap-1.5">
				{tags.map((tag) => {
					const k = keyOf(tag.key);
					return k ? <TagPill key={`${tag.key}\u0000${tag.value ?? ""}`} k={k} tag={tag} bare={field.keys.length === 1} /> : null;
				})}
				{empty ?? (!tags.some((t) => keyOf(t.key)) && <span className="text-sm text-muted-foreground">None</span>)}
			</div>
		);
	}
	// `appearance: "select"` (`ui.tag-select`): its one key's one value as a dropdown's trigger.
	const selectKey = tagSelectKey(field);
	if (selectKey) return <TagSelect id={id} label={field.label} k={selectKey} tag={tags.find((t) => t.key === selectKey.key)} onSet={(v) => commit([{ key: selectKey.key, value: v }])} />;
	// `addOnly`: only the Add button. Every key stays on offer, and a pick is sent on its own.
	if (field.addOnly) {
		const add = (key: string, value?: string) => onChange([keyOf(key)!.flag ? { key } : { key, value: value ?? "" }]);
		return (
			<div id={id} role="group" aria-label={field.label} data-tags-field className="flex flex-wrap items-center gap-1.5">
				{field.keys.length > 0 ? <AddTag keys={field.keys} onAdd={add} create={onCreate && field.create && { label: field.create.label, onCreate }} label={field.add?.label} primary={field.add?.primary} keepOpen /> : <span className="text-sm text-muted-foreground">No keys to add</span>}
			</div>
		);
	}
	// Sets the value of the pill at `at`, or adds one; a key that isn't `multiple` has one pill.
	const set = (key: string, value?: string, at?: number) => {
		const k = keyOf(key)!;
		const entry: TagValue = k.flag ? { key } : { key, value: value ?? "" };
		const i = at ?? (k.multiple ? -1 : tags.findIndex((x) => x.key === key));
		// A `multiple` key holds each value once: picking one it has keeps the list as it is.
		if (k.multiple && tags.some((x, n) => n !== i && x.key === key && x.value === entry.value)) return;
		commit(i < 0 ? [...tags, entry] : tags.map((x, n) => (n === i ? entry : x)));
	};
	const unused = field.keys.filter((k) => k.multiple || !tags.some((x) => x.key === k.key));
	return (
		<div id={id} role="group" aria-label={field.label} data-tags-field className="flex flex-wrap items-center gap-1.5">
			{tags.map((tag, i) => {
				const k = keyOf(tag.key);
				if (!k) return null;
				return <TagPillEditor key={k.multiple ? `${tag.key}\u0000${tag.value ?? ""}` : tag.key} k={k} tag={tag} bare={field.keys.length === 1} onSet={(v) => set(tag.key, v, i)} onOpen={onOpen && (() => onOpen(tag))} onRemove={pillRemovable(field.required, tags.length) ? () => commit(tags.filter((_, n) => n !== i)) : undefined} />;
			})}
			{empty}
			{unused.length > 0 && <AddTag keys={unused} onAdd={set} create={onCreate && field.create && { label: field.create.label, onCreate }} bare={compact && (tags.length > 0 || !!empty) ? `Add to ${field.label}` : undefined} />}
			{!tags.length && !unused.length && <span className="text-sm text-muted-foreground">No keys to add</span>}
		</div>
	);
}

/**
 * The key a `tags` field drawn as a dropdown picks a value of (`appearance: "select"`, capability
 * `ui.tag-select`): its only key, when that key holds one value. Any other field keeps its pills.
 */
export const tagSelectKey = (field: Of<"tags">): TagKey | null => {
	const k = field.keys[0];
	return field.appearance === "select" && !field.addOnly && field.keys.length === 1 && k && !k.flag && !k.multiple ? k : null;
};

/**
 * A `tags` field as a dropdown (`ui.tag-select`): a select's trigger showing the value's icon
 * (from the key's catalog) and its words, which opens the key's value picker.
 */
function TagSelect({ id, label, k, tag, onSet }: { id: string; label: string; k: TagKey; tag?: TagValue; onSet: (v: string) => void }) {
	const [open, setOpen] = useState(false);
	const catalogs = useContext(TagCatalogs);
	const catalog = k.catalog ? catalogs?.[k.catalog] : undefined;
	const icon = pillIcon(catalog, tag?.value);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				{/* Drawn as a select's trigger (components/ui/select.tsx), so the two read as the same control. */}
				<button
					type="button"
					id={id}
					role="combobox"
					aria-expanded={open}
					aria-haspopup="dialog"
					aria-label={tag?.value ? `${label}: ${tag.value}` : label}
					data-tags-select
					className="flex h-8 w-44 max-w-full items-center gap-2 rounded-lg border border-input bg-transparent py-2 pr-2 pl-2.5 text-sm whitespace-nowrap outline-none transition-colors select-none hover:bg-accent focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring dark:bg-input/30 dark:hover:bg-accent"
				>
					{icon && <Icon name={icon} aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
					<span className={cn("min-w-0 flex-1 truncate text-left", !tag?.value && "text-muted-foreground")}>{tag?.value || "Choose…"}</span>
					<ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
				</button>
			</PopoverTrigger>
			<PopoverContent className={cn("p-0", catalog ? "w-[21rem] max-w-[calc(100vw-1rem)]" : "w-64")} align="start">
				{catalog ? (
					<RichPicker k={k} catalog={catalog} placeholder={`${k.label}…`} onPick={(v) => (setOpen(false), onSet(v))} />
				) : (
					<Picker options={valueOptions(k)} value={tag?.value ?? ""} freeform={anyText(k)} placeholder={`${k.label}…`} onPick={(v) => (setOpen(false), onSet(v))} />
				)}
			</PopoverContent>
		</Popover>
	);
}

/** A pill's icon (its value's, from the key's catalog), before its words. */
function PillIcon({ name }: { name?: string }) {
	return name ? <Icon name={name} aria-hidden className="size-3 shrink-0" /> : null;
}

/** A pill as the read-only mode draws it: its icon and text in its colors, nothing to press. `bare`: the field's only key, so the value alone. */
function TagPill({ k, tag, bare }: { k: TagKey; tag: TagValue; bare: boolean }) {
	const catalogs = useContext(TagCatalogs);
	const color = valueColor(k, tag.value);
	const shaded = tag.value === undefined ? undefined : shadeStyle(color, k.shades?.[tag.value]);
	return (
		<span style={shaded} title={pillText(k, tag.value, bare)} className={cn("inline-flex h-5 max-w-full items-center gap-1 overflow-hidden whitespace-nowrap rounded-md px-2 text-xs font-medium", !shaded && pillClass(color ?? "default"))}>
			<PillIcon name={pillIcon(k.catalog ? catalogs?.[k.catalog] : undefined, tag.value)} />
			<span className="truncate">{pillText(k, tag.value, bare)}</span>
		</span>
	);
}

/** A pill part that follows a link: underlined on hover and focus. */
const LINK = "flex h-full items-center gap-1 pl-2 outline-none hover:underline focus-visible:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function TagPillEditor({ k, tag, bare, onSet, onOpen, onRemove }: { k: TagKey; tag: TagValue; bare: boolean; onSet: (v: string) => void; onOpen?: () => void; onRemove?: () => void }) {
	const [open, setOpen] = useState(false);
	const catalogs = useContext(TagCatalogs);
	const catalog = k.catalog ? catalogs?.[k.catalog] : undefined;
	const text = pillText(k, tag.value, bare);
	const icon = pillIcon(catalog, tag.value);
	const color = valueColor(k, tag.value);
	const shaded = tag.value === undefined ? undefined : shadeStyle(color, k.shades?.[tag.value]);
	return (
		// 20 px: clearly shorter than the controls beside it, so a row of them reads as values, not buttons.
		// One line however narrow the column: the value shortens with an ellipsis, then the key.
		<span style={shaded} className={cn("inline-flex h-5 max-w-full items-center overflow-hidden whitespace-nowrap rounded-md text-xs font-medium", !shaded && pillClass(color ?? "default"))}>
			{k.flag ? (
				onOpen ? (
					// `open`: a flag has no value to change, so its whole text is the link.
					<button type="button" onClick={onOpen} aria-label={`Open ${text}`} title={text} className={cn(LINK, "min-w-0")}>
						<span className="truncate">{text}</span>
						<ArrowUpRight className="size-3 shrink-0 opacity-60" />
					</button>
				) : (
					<span className="truncate pl-2" title={text}>{text}</span>
				)
			) : (
				<>
					<Popover open={open} onOpenChange={setOpen}>
						<PopoverTrigger asChild>
							<button type="button" aria-label={`Change ${k.label}`} title={onOpen ? undefined : text} className={cn("flex h-full min-w-0 items-center gap-1 rounded-l-md pl-2 outline-none hover:underline focus-visible:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", onOpen && "pr-1", onOpen && !bare && "max-w-[45%] shrink-[3]")}>
								<PillIcon name={icon} />
								{/* With `open`, the key picks another value and the value is the link; a bare pill picks by its icon, or a chevron. */}
								{onOpen ? (bare ? !icon && <ChevronsUpDown aria-hidden className="size-3 shrink-0 opacity-60" /> : <span className="truncate">{`${k.label}:`}</span>) : <span className="truncate">{text}</span>}
							</button>
						</PopoverTrigger>
						<PopoverContent className={cn("p-0", catalog ? "w-[21rem] max-w-[calc(100vw-1rem)]" : "w-64")} align="start">
							{catalog ? (
								<RichPicker k={k} catalog={catalog} placeholder={`${k.label}…`} onPick={(v) => (setOpen(false), onSet(v))} />
							) : (
								<Picker options={valueOptions(k)} value={tag.value ?? ""} freeform={anyText(k)} placeholder={`${k.label}…`} onPick={(v) => (setOpen(false), onSet(v))} />
							)}
						</PopoverContent>
					</Popover>
					{onOpen && (
						<button type="button" onClick={onOpen} aria-label={`Open ${tag.value ?? ""}`} title={tag.value ?? ""} className={cn(LINK, "min-w-0 pl-0")}>
							<span className="truncate">{tag.value ?? ""}</span>
							<ArrowUpRight className="size-3 shrink-0 opacity-60" />
						</button>
					)}
				</>
			)}
			{/* A required field's last pill has no ×: it is changed, never emptied. */}
			{onRemove ? (
				<button type="button" aria-label={`Remove ${k.label}`} onClick={onRemove} className="flex h-full shrink-0 items-center rounded-r-md px-1.5 opacity-70 outline-none hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
					<X className="size-3" />
				</button>
			) : (
				<span aria-hidden className="pr-2" />
			)}
		</span>
	);
}

/**
 * + Add: a key, then its value. With `create`, the value picker also offers making a new one
 * (`ui.tag-create`). `label` and `primary` dress the button (`ui.tag-add-button`).
 */
function AddTag({ keys, onAdd, create, label, primary, keepOpen, bare }: { keys: TagKey[]; onAdd: (key: string, value?: string) => void; create?: { label: string; onCreate: (key: string, text: string) => void }; label?: string; primary?: boolean; keepOpen?: boolean; /** Its plus alone, named by this (an `options` grid's cell). */ bare?: string }) {
	const [open, setOpen] = useState(false);
	// The chosen key by name, so a render that changes its values (after an add that kept the picker open) shows them.
	const [keyId, setKeyId] = useState<string | null>(null);
	const key = keyId === null ? null : (keys.find((k) => k.key === keyId) ?? null);
	const setKey = (k: TagKey | null) => setKeyId(k?.key ?? null);
	const catalogs = useContext(TagCatalogs);
	const catalog = key?.catalog ? catalogs?.[key.catalog] : undefined;
	// `Action.focusKey`: an action elsewhere opens this picker, at a key's values when it's on
	// offer, and at that action's button (`from`) rather than here.
	const trigger = useRef<HTMLButtonElement | null>(null);
	const [triggerEl, setTriggerEl] = useState<HTMLButtonElement | null>(null);
	const from = useRef<HTMLElement | null>(null);
	const anchor = useMemo(() => ({ get current() { return from.current?.isConnected ? from.current : trigger.current; } }) as RefObject<HTMLElement>, []);
	const offered = useRef(keys);
	offered.current = keys;
	useEffect(() => {
		const el = triggerEl;
		if (!el) return;
		const onAsk = (e: Event) => {
			const detail = (e as CustomEvent<{ key?: string; anchor?: HTMLElement }>).detail;
			const k = offered.current.find((x) => x.key === detail?.key);
			from.current = detail?.anchor ?? null;
			setKey(k && !k.flag ? k : null);
			setOpen(true);
		};
		el.addEventListener(TAG_ADD_EVENT, onAsk);
		return () => el.removeEventListener(TAG_ADD_EVENT, onAsk);
	}, [triggerEl]);
	const setTrigger = useCallback((el: HTMLButtonElement | null) => {
		trigger.current = el;
		setTriggerEl(el);
	}, []);
	return (
		<Popover open={open} onOpenChange={(o) => (o && (from.current = null), setOpen(o), !o && setKey(null))}>
			{/* Always the anchor (so the trigger keeps its element): the asking button, else the trigger. */}
			<PopoverAnchor virtualRef={anchor} />
			<PopoverTrigger asChild>
				<Button
					ref={setTrigger}
					data-tag-add
					type="button"
					variant={primary ? "default" : "outline"}
					size="sm"
					aria-label={bare}
					title={bare}
					className={cn("h-7 gap-1 text-xs", primary ? "rounded-md px-2.5 shadow-xs" : "border-dashed", bare && "size-6 p-0")}
				>
					<Plus className="size-3.5" /> {!bare && (label ?? "Add")}
				</Button>
			</PopoverTrigger>
			<PopoverContent
				className={cn("p-0", catalog ? "w-[21rem] max-w-[calc(100vw-1rem)]" : "w-64")}
				align={from.current ? "end" : "start"}
				// Opened from another button, the keyboard goes back there.
				onCloseAutoFocus={(e) => {
					const back = from.current;
					if (back?.isConnected) {
						e.preventDefault();
						back.focus({ preventScroll: true });
					}
				}}
			>
				{key && catalog ? (
					<RichPicker
						k={key}
						catalog={catalog}
						placeholder={`${key.label}…`}
						onPick={(v) => (setOpen(false), setKey(null), onAdd(key.key, v))}
						{...(keepOpen && { onPickKeep: (v: string) => onAdd(key.key, v) })}
						create={create && { label: create.label, onCreate: (text) => (setOpen(false), setKey(null), create.onCreate(key.key, text)) }}
					/>
				) : key ? (
					<Picker options={valueOptions(key)} value="" freeform={anyText(key)} placeholder={`${key.label}…`} onPick={(v) => (setOpen(false), setKey(null), onAdd(key.key, v))}
						create={create && { label: create.label, onCreate: (text) => (setOpen(false), setKey(null), create.onCreate(key.key, text)) }}
					/>
				) : (
					<Command>
						<CommandInput placeholder="Add…" />
						<CommandList>
							<CommandEmpty>No matches</CommandEmpty>
							<CommandGroup>
								{keys.map((k) => (
									<CommandItem key={k.key} value={`${k.label} \u0002${k.key}`} onSelect={() => (k.flag ? (setOpen(false), onAdd(k.key)) : setKey(k))}>
										<span className={cn("size-2 rounded-full", dotClass(k.color ?? (k.colors ? "rainbow" : "default")))} />
										{k.label}
									</CommandItem>
								))}
							</CommandGroup>
						</CommandList>
					</Command>
				)}
			</PopoverContent>
		</Popover>
	);
}
