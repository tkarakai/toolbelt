// Table cells and drawer section buttons, server-rendered: folded values keep their tone, values
// cut for width end in …, a section's action can carry its label (`ui.section-button-label`), and
// a card's title an icon (`ui.card-icon`).
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import type { Action, Column } from "../src/shared/protocol";
import type { Row } from "../src/shared/formatted";
import { validateTree } from "../src/shared/validation";
import { CAPABILITIES } from "../src/shared/package";
import { textClass } from "../src/ui/renderer/colors";

type RenderModule = typeof import("../src/ui/renderer/Render");

describe("table cells and section buttons", () => {
	const g = globalThis as Record<string, unknown>;
	const added: string[] = [];
	const stub = (name: string, value: unknown) => {
		if (g[name] === undefined) (g[name] = value), added.push(name);
	};
	let R: RenderModule;
	let TooltipProvider: (props: { children: ReactNode }) => ReactNode;
	beforeAll(async () => {
		const el = () => ({ appendChild() {}, setAttribute() {}, style: {}, dataset: {}, styleSheet: null, childNodes: [] });
		stub("location", new URL("http://localhost/"));
		stub("window", globalThis);
		stub("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
		stub("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
		stub("document", { documentElement: { dataset: {}, style: {} }, head: el(), body: el(), createElement: el, createTextNode: () => ({}), getElementsByTagName: () => [el()], addEventListener() {}, removeEventListener() {}, querySelector: () => null });
		stub("navigator", { userAgent: "" });
		stub("addEventListener", () => {});
		// The renderer's store imports Electrobun's view API, from the Hutch devkit (absent on CI).
		mock.module("electrobun/view", () => ({ Electroview: class { static defineRPC = () => ({}) } }));
		R = await import("../src/ui/renderer/Render");
		({ TooltipProvider } = (await import("../src/ui/components/ui/tooltip")) as never);
	});
	afterAll(() => {
		for (const name of added) delete g[name];
	});

	const due: Column = { key: "due", title: "Due", width: 100, fold: true };
	const status: Column = { key: "status", title: "Status", width: 100, fold: true };
	const html = (node: ReactNode) => renderToStaticMarkup(<TooltipProvider>{node}</TooltipProvider>);

	test("a folded value keeps its cell's tone on the second line, and is cut with … when it doesn't fit", () => {
		const row: Row = { id: "1", cells: { due: { text: "Dec 18", tone: "danger" }, status: "Open" } };
		const out = html(<>{R.foldedParts(row, [due, status])}</>);
		const overdue = out.slice(out.indexOf('data-folded="due"'), out.indexOf('data-folded="status"'));
		expect(overdue).toContain(textClass("danger"));
		expect(overdue).toContain("truncate");
		expect(overdue).not.toContain("text-foreground/80");
		// A value without a tone reads as before.
		expect(out.slice(out.indexOf('data-folded="status"'))).toContain("text-foreground/80");
		// A style's color wins over the tone, as in the cell.
		const styled = html(<>{R.foldedParts({ id: "2", cells: { due: { text: "Dec 18", tone: "danger", style: { color: "amber", bold: true } } } }, [due])}</>);
		expect(styled).toContain(textClass("amber"));
		expect(styled).toContain("font-semibold");
	});

	test("a plain value in a column that doesn't wrap is cut with …, with the whole of it on hover", () => {
		const account: Column = { key: "account", title: "Account", width: 170 };
		const cut = html(<R.CellView cell="Studio current account" col={account} />);
		expect(cut).toContain('class="truncate"');
		expect(cut).toContain('title="Studio current account"');
		// A growing column wraps instead.
		const wraps = html(<R.CellView cell="Studio current account" col={{ ...account, width: undefined, grow: true }} />);
		expect(wraps).not.toContain("truncate");
		// A badge is cut inside its pill.
		const badge = html(<R.CellView cell={{ text: "Studio current account", badge: true }} col={account} />);
		expect(badge).toMatch(/<span class="truncate">Studio current account<\/span>/);
	});

	test("a pill with whenClosed shows only while its row is closed, and a prefix can have words before it (ui.row-tray)", () => {
		const name: Column = { key: "name", title: "Name", grow: true };
		const draw = (open: boolean) => html(<R.CellView cell={{ text: "Choose", tags: [{ text: "0/2" }, { text: "Then 2", whenClosed: true }] }} col={name} open={open} />);
		expect(draw(false)).toContain("Then 2");
		expect(draw(true)).not.toContain("Then 2");
		expect(draw(true)).toContain("0/2");
		expect(html(<R.CellView cell={{ text: "Lay", prefix: { text: "#3", lead: "Then" } }} col={name} />)).toMatch(/Then<\/span>.*#3/);
	});

	test("a row's dots can follow its text, after the suffix", () => {
		expect(html(<R.CellView cell={{ text: "Order", suffix: { text: "2026" } }} col={{ key: "name", title: "Name", grow: true }} after={<i>dot</i>} />)).toMatch(/Order.*2026.*<i>dot<\/i>/);
	});

	test("a drawer section's action is an icon with its label as a tooltip, or with showLabel the label written beside the icon", () => {
		const settle: Action = { id: "settle", label: "Settle it", icon: "badge-check", primary: true };
		const icon = html(<R.SectionActionButton action={settle} onClick={() => {}} />);
		expect(icon).toContain('aria-label="Settle it"');
		expect(icon).not.toContain(">Settle it<");
		const labelled = html(<R.SectionActionButton action={{ ...settle, showLabel: true }} onClick={() => {}} />);
		expect(labelled).toContain(">Settle it</span>");
		expect(labelled).toContain('data-variant="default"'); // primary: filled
		expect(labelled).toContain("<svg"); // the icon stays
		const quiet = html(<R.SectionActionButton action={{ ...settle, primary: false, showLabel: true }} onClick={() => {}} />);
		expect(quiet).toContain('data-variant="outline"');
	});

	test("a card's icon sits before its title, in the card's tone or muted (ui.card-icon)", () => {
		expect(CAPABILITIES).toContain("ui.card-icon");
		const toned = html(<R.CardTitleIcon node={{ icon: "percent", tone: "info" }} />);
		expect(toned).toContain("<svg");
		expect(toned).toContain('aria-hidden="true"');
		expect(toned).toContain("data-card-icon");
		for (const c of textClass("info").split(" ")) expect(toned).toContain(c);
		// Without a tone (or with the default one) it's muted, as a section's chevron is.
		for (const tone of [undefined, "default"] as const) expect(html(<R.CardTitleIcon node={{ icon: "percent", tone }} />)).toContain("text-muted-foreground");
		// No icon, nothing drawn.
		expect(html(<R.CardTitleIcon node={{}} />)).toBe("");
		expect(() => validateTree({ type: "card", id: "term-type", title: "Interest rate", icon: "percent", tone: "info", boxed: true, children: [] })).not.toThrow();
		expect(() => validateTree({ type: "card", id: "term-type", title: "Interest rate", icon: 7 as never, children: [] })).toThrow();
	});

	test("showLabel is a valid action field, and hosts list the capability", () => {
		expect(CAPABILITIES).toContain("ui.section-button-label");
		expect(() => validateTree({ type: "card", id: "s", title: "Settles", actions: [{ id: "settle", label: "Settle it", icon: "badge-check", primary: true, showLabel: true }], children: [] })).not.toThrow();
		expect(() => validateTree({ type: "card", id: "s", title: "Settles", actions: [{ id: "settle", label: "Settle it", showLabel: "yes" } as never], children: [] })).toThrow();
	});
});
