// The `money` and `number` fields (capability `ui.typed-values`, docs/plugins.md, "Typed
// values"): what the person types is read by their region (grouping, decimal mark, a sign or
// parentheses for negatives: `parseMoney`, `parseNumber` in src/shared/formats.ts) and shown by
// it once they leave the field. The plugin hears exact values: whole minor units of a currency,
// or a number, or null when the field is emptied, on leaving it or ↵. A money field's null comes
// with its currency, also when the person picks another beside an empty amount. Text that can't be read
// stays as typed, marked, with a hint of what fits; Esc puts the value back. Read-only, the value
// as text.
import { useContext, useEffect, useId, useRef, useState } from "react";
import type { Field } from "../../shared/protocol";
import { currencyOf, currencySymbol, formatMoney, formatMoneyNumber, formatNumber, parseMoney, parseNumber, regionOf, type Money } from "../../shared/formats";
import { usePreferences } from "@/lib/preferences";
import { cn } from "@/lib/utils";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ReadOnly } from "./read-only";
import { EnterSubmit } from "@/lib/keyboard";

/** ↵ in a one-line field: commit, then in a dialog run its default action when what's typed reads. */
const plainEnter = (e: React.KeyboardEvent) => e.key === "Enter" && !e.nativeEvent.isComposing && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;

type MoneyField = Extract<Field, { type: "money" }>;
type NumberField = Extract<Field, { type: "number" }>;

/** The text a field shows for its value: the region's digits, "" for none. */
const moneyText = (v: Money | null, prefs: ReturnType<typeof usePreferences>) => (v ? formatMoneyNumber(v, prefs) : "");

export function MoneyField({ id, field, onChange, fill }: { id: string; field: MoneyField; onChange: (v: Money | null, currency: string) => void; fill?: boolean }) {
	const prefs = usePreferences();
	const readOnly = useContext(ReadOnly);
	const submit = useContext(EnterSubmit);
	const hint = useId();
	const [currency, setCurrency] = useState(field.value?.currency ?? field.currency);
	const [text, setText] = useState(() => moneyText(field.value, prefs));
	const [bad, setBad] = useState(false);
	// The currency last sent with an empty amount, so leaving the empty field again sends nothing.
	const emptySent = useRef<string | null>(null);
	// A new value from the plugin, or new preferences, shows as the region writes it.
	useEffect(() => {
		emptySent.current = null;
		setCurrency(field.value?.currency ?? field.currency);
		setText(moneyText(field.value, prefs));
		setBad(false);
	}, [field.value?.minor, field.value?.currency, field.currency, prefs]);
	const choices = [field.currency, ...(field.currencies ?? []).filter((c) => c !== field.currency)];

	if (readOnly) return <span id={id} className="text-sm tabular-nums">{field.value ? formatMoney(field.value, prefs) : (field.placeholder ?? "None")}</span>;

	/**
	 * Reads what's typed in `code`, and sends it when it's an amount that changed. An empty amount
	 * sends null with `code`, when the field had an amount or showed another currency.
	 */
	const commit = (code = currency): boolean => {
		if (!text.trim()) {
			setBad(false);
			if (field.value !== null || code !== (emptySent.current ?? field.currency)) {
				emptySent.current = code;
				onChange(null, code);
			}
			return true;
		}
		const minor = parseMoney(text, code, prefs);
		if (minor === null) return (setBad(true), false);
		setBad(false);
		const next = { minor, currency: code };
		setText(moneyText(next, prefs));
		if (!field.value || field.value.minor !== minor || field.value.currency !== code) onChange(next, code);
		return true;
	};
	const symbol = currencySymbol(currency, prefs);
	const after = regionOf(prefs.region).money === "suffix";
	const decimals = currencyOf(currency)?.decimals ?? 2;
	const addon =
		choices.length > 1 ? (
			<Select
				value={currency}
				onValueChange={(code) => {
					setCurrency(code);
					commit(code);
				}}
			>
				<SelectTrigger size="sm" aria-label="Currency" className="h-7 gap-1 border-0 bg-transparent px-1.5 shadow-none dark:bg-transparent">
					<SelectValue>{symbol}</SelectValue>
				</SelectTrigger>
				<SelectContent>
					{choices.map((c) => (
						<SelectItem key={c} value={c}>
							<span className="w-10 font-medium tabular-nums">{c}</span>
							<span className="text-muted-foreground">{currencyOf(c)?.name ?? c}</span>
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		) : (
			<InputGroupText>{symbol}</InputGroupText>
		);
	return (
		<div className={cn("flex flex-col gap-1", fill ? "w-full max-w-sm" : "w-48")}>
			<InputGroup>
				{!after && <InputGroupAddon>{addon}</InputGroupAddon>}
				<InputGroupInput
					id={id}
					inputMode="decimal"
					autoComplete="off"
					className="tabular-nums"
					value={text}
					placeholder={field.placeholder ?? formatMoneyNumber({ minor: 0, currency }, prefs)}
					aria-invalid={bad || undefined}
					aria-describedby={bad ? hint : undefined}
					onChange={(e) => {
						setText(e.target.value);
						if (bad) setBad(parseMoney(e.target.value, currency, prefs) === null && !!e.target.value.trim());
					}}
					onBlur={() => commit()}
					onKeyDown={(e) => {
						if (e.key === "Enter" && !e.nativeEvent.isComposing) {
							if (commit() && submit && plainEnter(e)) (e.preventDefault(), submit());
						} else if (e.key === "Escape" && (bad || text !== moneyText(field.value, prefs))) {
							e.stopPropagation();
							setText(moneyText(field.value, prefs));
							setBad(false);
						}
					}}
				/>
				{after && <InputGroupAddon align="inline-end">{addon}</InputGroupAddon>}
			</InputGroup>
			{bad && (
				<p id={hint} className="text-xs text-destructive motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200">
					{`Enter an amount like ${formatMoneyNumber({ minor: 123456 * 10 ** Math.max(0, decimals - 2), currency }, prefs)}${decimals ? `, with at most ${decimals} decimal${decimals === 1 ? "" : "s"}` : ", without decimals"}.`}
				</p>
			)}
		</div>
	);
}

const numberText = (v: number | null, field: NumberField, prefs: ReturnType<typeof usePreferences>) => (v === null ? "" : formatNumber(v, prefs, field.decimals));

export function NumberField({ id, field, onChange, fill }: { id: string; field: NumberField; onChange: (v: number | null) => void; fill?: boolean }) {
	const prefs = usePreferences();
	const readOnly = useContext(ReadOnly);
	const submit = useContext(EnterSubmit);
	const hint = useId();
	const [text, setText] = useState(() => numberText(field.value, field, prefs));
	const [problem, setProblem] = useState<string | null>(null);
	useEffect(() => {
		setText(numberText(field.value, field, prefs));
		setProblem(null);
	}, [field.value, field.decimals, prefs]);

	if (readOnly) return <span id={id} className="text-sm tabular-nums">{field.value === null ? (field.placeholder ?? "None") : `${formatNumber(field.value, prefs, field.decimals)}${field.unit ? ` ${field.unit}` : ""}`}</span>;

	/** Why `value` doesn't fit the field, or null. */
	const misfit = (value: string): string | null => {
		const n = parseNumber(value, prefs, field.decimals);
		if (n === null)
			return `Enter a number like ${formatNumber(1234.5, prefs, field.decimals ?? 1)}${field.decimals !== undefined ? (field.decimals ? `, with at most ${field.decimals} decimal${field.decimals === 1 ? "" : "s"}` : ", without decimals") : ""}.`;
		if (field.min !== undefined && n < field.min) return `At least ${formatNumber(field.min, prefs)}.`;
		if (field.max !== undefined && n > field.max) return `At most ${formatNumber(field.max, prefs)}.`;
		return null;
	};
	const commit = (): boolean => {
		if (!text.trim()) {
			setProblem(null);
			if (field.value !== null) onChange(null);
			return true;
		}
		const why = misfit(text);
		setProblem(why);
		if (why) return false;
		const n = parseNumber(text, prefs, field.decimals)!;
		setText(numberText(n, field, prefs));
		if (n !== field.value) onChange(n);
		return true;
	};
	return (
		<div className={cn("flex flex-col gap-1", fill ? "w-full max-w-sm" : "w-48")}>
			<InputGroup>
				<InputGroupInput
					id={id}
					inputMode="decimal"
					autoComplete="off"
					className="tabular-nums"
					value={text}
					placeholder={field.placeholder}
					aria-invalid={!!problem || undefined}
					aria-describedby={problem ? hint : undefined}
					onChange={(e) => {
						setText(e.target.value);
						if (problem) setProblem(e.target.value.trim() ? misfit(e.target.value) : null);
					}}
					onBlur={commit}
					onKeyDown={(e) => {
						if (e.key === "Enter" && !e.nativeEvent.isComposing) {
							if (commit() && submit && plainEnter(e)) (e.preventDefault(), submit());
						} else if (e.key === "Escape" && (problem || text !== numberText(field.value, field, prefs))) {
							e.stopPropagation();
							setText(numberText(field.value, field, prefs));
							setProblem(null);
						}
					}}
				/>
				{field.unit && (
					<InputGroupAddon align="inline-end">
						<InputGroupText>{field.unit}</InputGroupText>
					</InputGroupAddon>
				)}
			</InputGroup>
			{problem && (
				<p id={hint} className="text-xs text-destructive motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200">
					{problem}
				</p>
			)}
		</div>
	);
}
