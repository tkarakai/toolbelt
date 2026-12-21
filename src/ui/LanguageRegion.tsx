// Settings → Language & region: the formats ToolBelt and its plugins use (docs/architecture.md,
// "Language & region"). Each preference follows the Mac until the person picks another; "Same as
// Mac" goes back. The Mac's values are read when the tab opens and every minute, never written.
import { useEffect, useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { CURRENCY_CODES, currencyOf, formatDate, formatDateTime, formatMoney, formatNumber, formatQuantity, LANGUAGES, REGION_CODES, regionOf, WEEKDAYS, type Preferences } from "../shared/formats";
import type { PreferenceChange, PreferenceKey, PreferencesState } from "../shared/preferences";
import { rpc, useSettings } from "@/lib/store";
import { setPreferences } from "@/lib/preferences";
import { cn } from "@/lib/utils";
import { SettingsGroup, SettingsRow } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** The value of a choice that follows the Mac. */
const MAC = "\u0000mac";

type Option = { value: string; label: string; sub?: string };

const regionName = (code: string) => regionOf(code).name;
const currencyName = (code: string) => `${code} · ${currencyOf(code)?.name ?? code}`;
const HOUR_CYCLES: Option[] = [
	{ value: "h12", label: "12-hour (3:05 PM)" },
	{ value: "h23", label: "24-hour (15:05)" },
];
const MEASUREMENTS: Option[] = [
	{ value: "metric", label: "Metric" },
	{ value: "us", label: "US" },
	{ value: "uk", label: "UK" },
];
const measurementName = (m: string) => MEASUREMENTS.find((o) => o.value === m)?.label ?? m;
const hourName = (h: string) => (h === "h12" ? "12-hour" : "24-hour");

/** The time zones this WebView knows, with UTC; the current one too if it's missing. */
function timeZones(current: string): string[] {
	let zones: string[] = [];
	try {
		zones = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
	} catch {}
	return [...new Set(["UTC", ...zones, current])].sort((a, b) => (a === "UTC" ? -1 : b === "UTC" ? 1 : a.localeCompare(b)));
}

/** Where a choice's default comes from: the Mac, or the region the person picked when the Mac doesn't set it. */
type Source = "Mac" | "region";

/** A choice with "Same as Mac (…)" (or "Same as region (…)") first: a Select for short lists. */
function Choice({ label, chosen, following, source = "Mac", options, name, onChange, className = "w-56" }: { label: string; chosen: string | undefined; following: string; source?: Source; options: Option[]; name: (value: string) => string; onChange: (value: string | null) => void; className?: string }) {
	return (
		<Select value={chosen ?? MAC} onValueChange={(v) => onChange(v === MAC ? null : v)}>
			{/* The same size as the searchable choices' buttons (`size="sm"`): 0.8rem text, a 14 px chevron. */}
			<SelectTrigger size="sm" aria-label={label} className={cn("pr-2.5 text-[0.8rem] [&_svg]:size-3.5", className)}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				<SelectItem value={MAC}>
					Same as {source} ({name(following)})
				</SelectItem>
				{options.map((o) => (
					<SelectItem key={o.value} value={o.value}>
						{o.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

/** A searchable choice with "Same as Mac (…)" (or "Same as region (…)") first, for long lists (regions, time zones, currencies). */
function SearchChoice({ label, chosen, following, source = "Mac", options, name, onChange, className = "w-56" }: { label: string; chosen: string | undefined; following: string; source?: Source; options: Option[]; name: (value: string) => string; onChange: (value: string | null) => void; className?: string }) {
	const [open, setOpen] = useState(false);
	const pick = (v: string | null) => {
		setOpen(false);
		onChange(v);
	};
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Button variant="outline" size="sm" role="combobox" aria-expanded={open} aria-label={label} className={cn("justify-between font-normal", className)}>
					<span className="min-w-0 truncate">{chosen === undefined ? `Same as ${source} (${name(following)})` : name(chosen)}</span>
					<ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
				</Button>
			</PopoverTrigger>
			<PopoverContent className="w-72 p-0" align="end">
				<Command>
					<CommandInput autoFocus placeholder={`Search ${label.toLowerCase()}…`} />
					<CommandList>
						<CommandEmpty>No matches</CommandEmpty>
						<CommandGroup>
							<CommandItem value={`same as ${source.toLowerCase()} ${name(following)}`} onSelect={() => pick(null)}>
								<Check className={cn("size-3.5", chosen === undefined ? "opacity-100" : "opacity-0")} />
								Same as {source} ({name(following)})
							</CommandItem>
							{options.map((o) => (
								<CommandItem key={o.value} value={`${o.label} ${o.sub ?? ""} \u0002${o.value}`} onSelect={() => pick(o.value)}>
									<Check className={cn("size-3.5", chosen === o.value ? "opacity-100" : "opacity-0")} />
									<span className="min-w-0 flex-1 truncate">{o.label}</span>
									{o.sub && <span className="shrink-0 text-xs text-muted-foreground">{o.sub}</span>}
								</CommandItem>
							))}
						</CommandGroup>
					</CommandList>
				</Command>
			</PopoverContent>
		</Popover>
	);
}

/** How the formats look with these preferences: a number, an amount, a date and a time. */
function Sample({ prefs }: { prefs: Preferences }) {
	const now = useMemo(() => Date.now(), []);
	const items = [
		formatNumber(1234567.89, prefs, 2),
		formatMoney({ minor: 123456, currency: prefs.currency }, prefs),
		formatDate("2026-12-20", prefs, "long"),
		formatDate("2026-12-20", prefs, "short"),
		formatDateTime(now, prefs, "short").split(", ").pop()!,
		formatQuantity({ value: 5, unit: "km" }, prefs),
	];
	return (
		<div className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-3 text-sm tabular-nums text-muted-foreground sm:px-5" aria-label="Examples" aria-live="polite">
			{items.map((t, i) => (
				<span key={i} className="whitespace-nowrap">
					{t}
				</span>
			))}
		</div>
	);
}

export function LanguageRegionSettings() {
	const [settings, reload] = useSettings();
	const [state, setState] = useState<PreferencesState | null>(null);
	// Opening the tab reads the Mac again: what changed in System Settings shows now.
	useEffect(() => void rpc.request.setPreferences({}).then(setState), []);
	useEffect(() => {
		if (settings) setState(settings.preferences);
	}, [settings]);
	const regions = useMemo<Option[]>(() => REGION_CODES.map((code) => ({ value: code, label: regionName(code), sub: code === "001" ? undefined : code })), []);
	const currencies = useMemo<Option[]>(() => CURRENCY_CODES.map((code) => ({ value: code, label: currencyOf(code)?.name ?? code, sub: code })), []);
	const zones = useMemo<Option[]>(() => timeZones(state?.following.timeZone ?? "UTC").map((z) => ({ value: z, label: z.replaceAll("_", " ") })), [state?.following.timeZone]);
	if (!state) return null;
	const change = (key: PreferenceKey, value: unknown) =>
		void rpc.request.setPreferences({ [key]: value } as PreferenceChange).then((next) => {
			setState(next);
			setPreferences(next.effective);
			reload();
		});
	const { chosen, following, effective } = state;
	const source = (key: PreferenceKey): Source => (state.fromRegion?.includes(key) ? "region" : "Mac");
	const weekdays: Option[] = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: WEEKDAYS[d]! }));
	return (
		<>
			<SettingsGroup title="Formats" description="How ToolBelt and its tools write numbers, amounts, dates and times. Each follows your Mac until you pick another.">
				<SettingsRow title="Region" description="Number grouping and decimal mark, the order of dates and the clock.">
					<SearchChoice label="Region" chosen={chosen.region} following={following.region} options={regions} name={regionName} onChange={(v) => change("region", v)} />
				</SettingsRow>
				<SettingsRow title="Clock">
					<Choice label="Clock" chosen={chosen.hourCycle} following={following.hourCycle} source={source("hourCycle")} options={HOUR_CYCLES} name={hourName} onChange={(v) => change("hourCycle", v)} />
				</SettingsRow>
				<SettingsRow title="First day of the week" description="Where weeks start in calendars.">
					<Choice
						label="First day of the week"
						chosen={chosen.firstDayOfWeek === undefined ? undefined : String(chosen.firstDayOfWeek)}
						following={String(following.firstDayOfWeek)}
						source={source("firstDayOfWeek")}
						options={weekdays}
						name={(d) => WEEKDAYS[Number(d)] ?? d}
						onChange={(v) => change("firstDayOfWeek", v === null ? null : Number(v))}
					/>
				</SettingsRow>
				<SettingsRow title="Measurement system" description="UK: metric, with miles for distance and speed.">
					<Choice label="Measurement system" chosen={chosen.measurement} following={following.measurement} source={source("measurement")} options={MEASUREMENTS} name={measurementName} onChange={(v) => change("measurement", v)} />
				</SettingsRow>
				<SettingsRow title="Time zone" description="Where dates and times are shown.">
					<SearchChoice label="Time zone" chosen={chosen.timeZone} following={following.timeZone} options={zones} name={(z) => z.replaceAll("_", " ")} onChange={(v) => change("timeZone", v)} />
				</SettingsRow>
				<SettingsRow title="Currency" description="The one tools use when an amount doesn't say.">
					<SearchChoice label="Currency" chosen={chosen.currency} following={following.currency} source={source("currency")} options={currencies} name={currencyName} onChange={(v) => change("currency", v)} />
				</SettingsRow>
				<Sample prefs={effective} />
			</SettingsGroup>
			<SettingsGroup title="Language">
				<SettingsRow title="Language" description="ToolBelt and its tools are in English for now.">
					<Choice label="Language" chosen={chosen.language} following={following.language} options={LANGUAGES.map((l) => ({ value: l.code, label: l.name }))} name={(c) => LANGUAGES.find((l) => l.code === c)?.name ?? c} onChange={(v) => change("language", v)} />
				</SettingsRow>
			</SettingsGroup>
		</>
	);
}
