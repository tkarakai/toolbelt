// Test plugin (capabilities `preferences`, `ui.typed-values`): payments shown with typed values
// (amounts, dates, moments, numbers and quantities) that ToolBelt formats by the person's
// preferences, and a form with a money field, a number field and a date (its calendar's week
// starts on the person's first day). A field's value is toasted as
// the plugin got it (with the currency picked beside an empty amount); the amount keeps its currency; `prefs` toasts `ctx.preferences`. Also the preview's typed-value demo
// (`PREVIEW_PLUGIN_DIRS=test/fixtures/typed-values`).
import { definePlugin, typed, type Money, type Node } from "../../../../src/sdk";

const payments = [
	{ id: "rent", what: "Rent", amount: typed.money(200000, "EUR"), due: "2026-12-20", paid: Date.UTC(2026, 11, 18, 15, 5), distance: 5 },
	{ id: "fees", what: "Bank fees", amount: typed.money(-1250, "USD"), due: "2027-01-05", paid: Date.UTC(2026, 11, 1, 8, 30), distance: 12.5 },
	{ id: "lunch", what: "Lunch in Tokyo", amount: typed.money(1800, "JPY"), due: "2026-11-30", paid: Date.UTC(2026, 10, 30, 3, 0), distance: 0.8 },
];
let amount: Money | null = { minor: 4999, currency: "USD" };
let currency = "USD";
let count: number | null = 3;
let due = "2026-12-24";

definePlugin({
	actions: { prefs: { effect: "view" } },
	forms: { entry: { effect: "write" } },
	render: {
		"screen:main": (): Node => ({
			type: "page",
			summary: typed.text`${typed.number(payments.length)} payments, last on ${typed.date("2026-12-20")}`,
			actions: [{ id: "prefs", label: "Preferences" }],
			children: [
				{ type: "stats", items: [{ label: "Total", value: typed.money(198750, "EUR") }, { label: "Distance", value: typed.quantity(18.3, "km", { decimals: 1 }) }, { label: "Rate", value: typed.number(1234.5678, 2) }] },
				{
					type: "table",
					id: "payments",
					columns: [
						{ key: "what", title: "What" },
						{ key: "amount", title: "Amount", align: "right" },
						{ key: "due", title: "Due" },
						{ key: "paid", title: "Paid" },
						{ key: "distance", title: "Distance", align: "right" },
					],
					rows: payments.map((p) => ({
						id: p.id,
						cells: { what: { text: p.what, sub: typed.text`due ${typed.date(p.due, "long")}` }, amount: p.amount, due: typed.date(p.due), paid: typed.dateTime(p.paid, "short"), distance: typed.quantity(p.distance, "km") },
						pane: [{ type: "details", items: [{ label: "Amount", value: p.amount }, { label: "Paid", value: typed.dateTime(p.paid, "long") }] }],
					})),
				},
				{ type: "text", text: typed.text`Budget left: ${typed.money(123456789, "HUF")}` },
				{
					type: "form",
					id: "entry",
					title: "New payment",
					fields: [
						{ type: "money", id: "amount", label: "Amount", value: amount, currency, currencies: ["USD", "EUR", "HUF", "JPY"].filter((c) => c !== currency) },
						{ type: "number", id: "count", label: "Kilometres", value: count, decimals: 1, unit: "km", min: 0, max: 1000 },
						{ type: "datetime", id: "due", label: "Due", value: due },
					],
				},
			],
		}),
	},
	onEvent(_surface, name, payload, ctx) {
		if (name === "prefs") return ctx.toast(`prefs ${ctx.preferences.region} ${ctx.preferences.currency}`);
		const p = payload as { field?: string; value?: unknown; currency?: string };
		if (p.field === "amount") {
			amount = p.value as Money | null;
			currency = amount?.currency ?? p.currency ?? currency;
		}
		if (p.field === "count") count = p.value as number | null;
		if (p.field === "due") due = p.value as string;
		ctx.toast(`got ${p.field} ${JSON.stringify(p.value)}${p.currency ? ` in ${p.currency}` : ""}`);
		ctx.invalidate();
	},
});
