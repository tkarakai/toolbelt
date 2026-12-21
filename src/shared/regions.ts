// Region formats: how numbers, amounts, dates and times look in each region (docs/plugins.md,
// "Language & region"). ToolBelt formats from this table rather than the system's or the
// browser's Intl data, so the same value reads the same in the Mac app, a paired phone, the SDK in
// a plugin and CI on Linux (Intl output differs between ICU versions: spaces, symbols, "￥").
// Month and weekday names are English: English is the only language for now.

export type DateOrder = "mdy" | "dmy" | "ymd";
export type HourCycle = "h12" | "h23";
export type Measurement = "metric" | "us" | "uk";
/** 0 is Sunday, 1 Monday … 6 Saturday, as `Date.getDay()` counts. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type RegionFormat = {
	/** The region's code: ISO 3166 ("HU"), or "001" for the world. */
	code: string;
	/** Its English name. */
	name: string;
	/** The decimal mark. */
	decimal: "." | ",";
	/** What groups thousands: ",", ".", a no-break space, "’". */
	group: string;
	/** Groups of two after the first three ("12,34,567"), as India writes them. */
	indian?: boolean;
	/** Digits a number needs before it's grouped at all: 2 leaves "1234" ungrouped (Spain, Poland). */
	minGroup?: 1 | 2;
	/**
	 * Where an amount's symbol goes: before the number ("€2,000.00"), before it with a space
	 * ("€ 2.000,00") or after it with a space ("2 000,00 Ft"). A code always has a space.
	 */
	money: "prefix" | "prefix-space" | "suffix";
	/** Foreign currencies by their code ("2 000,00 USD") rather than their symbol ("US$"). */
	codes?: boolean;
	/** A short, all-number date: "M/D/YYYY", "DD.MM.YYYY", "YYYY. MM. DD.": D, DD, M, MM, YYYY. */
	short: string;
	/** The order of a date's parts. */
	order: DateOrder;
	hourCycle: HourCycle;
	firstDayOfWeek: Weekday;
	measurement: Measurement;
	/** Its currency. */
	currency: string;
};

/** A no-break space: thousands and an amount's code stay on one line. */
export const NBSP = "\u00a0";

type Spec = Partial<Omit<RegionFormat, "code" | "name" | "order">> & { currency: string };
const R = (code: string, name: string, spec: Spec): RegionFormat => {
	const short = spec.short ?? "DD/MM/YYYY";
	const order: DateOrder = short.indexOf("Y") === 0 ? "ymd" : short.indexOf("M") < short.indexOf("D") ? "mdy" : "dmy";
	return {
		code,
		name,
		decimal: ".",
		group: ",",
		money: "prefix",
		hourCycle: "h23",
		firstDayOfWeek: 1,
		measurement: "metric",
		...spec,
		short,
		order,
	};
};
const S = NBSP;
// Continental Europe's most common shape: "2.000,00 €", "20.12.2026", 24 hours, Monday.
const EU = { decimal: ",", group: ".", money: "suffix", short: "DD.MM.YYYY" } as const;
const SPACED = { decimal: ",", group: S, money: "suffix", short: "DD.MM.YYYY" } as const;

const LIST: RegionFormat[] = [
	R("001", "World", { currency: "USD" }),
	R("AE", "United Arab Emirates", { currency: "AED", hourCycle: "h12" }),
	R("AR", "Argentina", { currency: "ARS", decimal: ",", group: ".", money: "prefix-space", short: "D/M/YYYY" }),
	R("AT", "Austria", { currency: "EUR", decimal: ",", group: S, money: "prefix-space", short: "DD.MM.YYYY" }),
	R("AU", "Australia", { currency: "AUD", hourCycle: "h12" }),
	R("BE", "Belgium", { currency: "EUR", ...EU, short: "DD/MM/YYYY" }),
	R("BG", "Bulgaria", { currency: "EUR", ...SPACED }),
	R("BR", "Brazil", { currency: "BRL", decimal: ",", group: ".", money: "prefix-space", firstDayOfWeek: 0 }),
	R("CA", "Canada", { currency: "CAD", short: "YYYY-MM-DD", hourCycle: "h12", firstDayOfWeek: 0 }),
	R("CH", "Switzerland", { currency: "CHF", group: "’", money: "prefix-space", short: "DD.MM.YYYY" }),
	R("CL", "Chile", { currency: "CLP", decimal: ",", group: ".", short: "DD-MM-YYYY" }),
	R("CN", "China", { currency: "CNY", short: "YYYY/M/D" }),
	R("CO", "Colombia", { currency: "COP", decimal: ",", group: ".", money: "prefix-space", hourCycle: "h12", firstDayOfWeek: 0 }),
	R("CY", "Cyprus", { currency: "EUR", ...EU, short: "DD/MM/YYYY" }),
	R("CZ", "Czechia", { currency: "CZK", ...SPACED, short: "D. M. YYYY" }),
	R("DE", "Germany", { currency: "EUR", ...EU }),
	R("DK", "Denmark", { currency: "DKK", ...EU }),
	R("EE", "Estonia", { currency: "EUR", ...SPACED }),
	R("EG", "Egypt", { currency: "EGP", hourCycle: "h12", firstDayOfWeek: 6 }),
	R("ES", "Spain", { currency: "EUR", ...EU, short: "DD/MM/YYYY", minGroup: 2 }),
	R("FI", "Finland", { currency: "EUR", ...SPACED, short: "D.M.YYYY" }),
	R("FR", "France", { currency: "EUR", ...SPACED, short: "DD/MM/YYYY" }),
	R("GB", "United Kingdom", { currency: "GBP", measurement: "uk" }),
	R("GR", "Greece", { currency: "EUR", ...EU, short: "D/M/YYYY", hourCycle: "h12" }),
	R("HK", "Hong Kong", { currency: "HKD", hourCycle: "h12", firstDayOfWeek: 0 }),
	R("HR", "Croatia", { currency: "EUR", ...EU, short: "DD. MM. YYYY." }),
	R("HU", "Hungary", { currency: "HUF", ...SPACED, short: "YYYY. MM. DD.", codes: true }),
	R("ID", "Indonesia", { currency: "IDR", decimal: ",", group: ".", firstDayOfWeek: 0 }),
	R("IE", "Ireland", { currency: "EUR" }),
	R("IL", "Israel", { currency: "ILS", firstDayOfWeek: 0 }),
	R("IN", "India", { currency: "INR", indian: true, hourCycle: "h12", firstDayOfWeek: 0 }),
	R("IS", "Iceland", { currency: "ISK", ...EU, short: "D.M.YYYY" }),
	R("IT", "Italy", { currency: "EUR", ...EU, short: "DD/MM/YYYY" }),
	R("JP", "Japan", { currency: "JPY", short: "YYYY/MM/DD", firstDayOfWeek: 0 }),
	R("KE", "Kenya", { currency: "KES", hourCycle: "h12", firstDayOfWeek: 0 }),
	R("KR", "South Korea", { currency: "KRW", short: "YYYY. M. D.", hourCycle: "h12", firstDayOfWeek: 0 }),
	R("KZ", "Kazakhstan", { currency: "KZT", ...SPACED }),
	R("LI", "Liechtenstein", { currency: "CHF", group: "’", money: "prefix-space", short: "DD.MM.YYYY" }),
	R("LT", "Lithuania", { currency: "EUR", ...SPACED, short: "YYYY-MM-DD" }),
	R("LU", "Luxembourg", { currency: "EUR", ...EU, short: "DD/MM/YYYY" }),
	R("LV", "Latvia", { currency: "EUR", ...SPACED, short: "DD.MM.YYYY." }),
	R("MT", "Malta", { currency: "EUR" }),
	R("MX", "Mexico", { currency: "MXN", hourCycle: "h12", firstDayOfWeek: 0 }),
	R("MY", "Malaysia", { currency: "MYR", hourCycle: "h12" }),
	R("NG", "Nigeria", { currency: "NGN", hourCycle: "h12" }),
	R("NL", "Netherlands", { currency: "EUR", decimal: ",", group: ".", money: "prefix-space", short: "DD-MM-YYYY" }),
	R("NO", "Norway", { currency: "NOK", ...SPACED }),
	R("NZ", "New Zealand", { currency: "NZD", hourCycle: "h12" }),
	R("PE", "Peru", { currency: "PEN", money: "prefix-space", hourCycle: "h12", firstDayOfWeek: 0 }),
	R("PH", "Philippines", { currency: "PHP", short: "M/D/YYYY", hourCycle: "h12", firstDayOfWeek: 0 }),
	R("PK", "Pakistan", { currency: "PKR", hourCycle: "h12" }),
	R("PL", "Poland", { currency: "PLN", ...SPACED, minGroup: 2, codes: true }),
	R("PT", "Portugal", { currency: "EUR", ...SPACED, short: "DD/MM/YYYY", minGroup: 2 }),
	R("RO", "Romania", { currency: "RON", ...EU, codes: true }),
	R("RS", "Serbia", { currency: "RSD", ...EU, short: "DD.MM.YYYY." }),
	R("RU", "Russia", { currency: "RUB", ...SPACED }),
	R("SA", "Saudi Arabia", { currency: "SAR", hourCycle: "h12", firstDayOfWeek: 0 }),
	R("SE", "Sweden", { currency: "SEK", ...SPACED, short: "YYYY-MM-DD" }),
	R("SG", "Singapore", { currency: "SGD", hourCycle: "h12", firstDayOfWeek: 0 }),
	R("SI", "Slovenia", { currency: "EUR", ...EU, short: "D. M. YYYY" }),
	R("SK", "Slovakia", { currency: "EUR", ...SPACED, short: "D. M. YYYY" }),
	R("TH", "Thailand", { currency: "THB", short: "D/M/YYYY", firstDayOfWeek: 0 }),
	R("TR", "Türkiye", { currency: "TRY", decimal: ",", group: ".", short: "DD.MM.YYYY" }),
	R("TW", "Taiwan", { currency: "TWD", short: "YYYY/M/D", hourCycle: "h12", firstDayOfWeek: 0 }),
	R("UA", "Ukraine", { currency: "UAH", ...SPACED }),
	R("US", "United States", { currency: "USD", short: "M/D/YYYY", hourCycle: "h12", firstDayOfWeek: 0, measurement: "us" }),
	R("VN", "Vietnam", { currency: "VND", ...EU, short: "DD/MM/YYYY" }),
	R("ZA", "South Africa", { currency: "ZAR", decimal: ",", group: S, short: "YYYY/MM/DD", firstDayOfWeek: 0 }),
];

/** Every region format, by code. */
export const REGIONS: Readonly<Record<string, RegionFormat>> = Object.freeze(Object.fromEntries(LIST.map((r) => [r.code, Object.freeze(r)])));

/** The regions, by English name, the world first: for a picker. */
export const REGION_CODES: readonly string[] = Object.freeze(["001", ...LIST.filter((r) => r.code !== "001").sort((a, b) => a.name.localeCompare(b.name, "en")).map((r) => r.code)]);

/** A region's format, or the world's for a region the table doesn't know. */
export const regionOf = (code: unknown): RegionFormat => (typeof code === "string" && Object.hasOwn(REGIONS, code) ? REGIONS[code] : REGIONS["001"]);
