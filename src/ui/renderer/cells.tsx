// What a form shares with the controls it hosts somewhere else than its own rows: an `options`
// grid's cells (capability `ui.options-columns`), and a card's title dot that is one of its
// `color` fields (capability `ui.card-color`).
import { createContext, useState, type ReactElement, type ReactNode } from "react";
import type { Field, Node } from "../../shared/protocol";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Draws the field of this form with the given id, for an `options` grid's cell; null when the form has no such field. */
export const FormCells = createContext<((fieldId: string) => ReactNode) | null>(null);

/** Inside an `options` grid's cell: controls draw a size smaller, and name themselves (no label stands beside them). */
export const Compact = createContext(false);

type Form = Extract<Node, { type: "form" }>;
type Card = Extract<Node, { type: "card" }>;
/** A dialog's forms by id, and the `color` fields its cards' title dots are (`<form>\0<field>`). */
export type Hosted = { forms: Map<string, Form>; colors: Set<string> };
export const HostedColors = createContext<Hosted | null>(null);
export const hostedKey = (form: string, field: string) => `${form}\u0000${field}`;

/** The `color` field a card's title dot is, in `forms`: null when it names none. */
export const cardColorField = (card: Pick<Card, "color">, forms: Map<string, Form>): Extract<Field, { type: "color" }> | null => {
	const f = card.color && forms.get(card.color.form)?.fields.find((x) => x.id === card.color!.field);
	return f?.type === "color" ? f : null;
};

/** Whether a card draws a title dot: it has a title to start, and isn't a button itself (`collapsible`). */
export const drawsTitleDot = (card: Card) => !!(card.color && card.title && !card.collapsible);

/** What a dialog's cards host of its forms (`ui.card-color`). */
export function hostedIn(nodes: Node[]): Hosted {
	const forms = new Map<string, Form>();
	const cards: Card[] = [];
	const walk = (v: unknown) => {
		if (!v || typeof v !== "object") return;
		if (Array.isArray(v)) return v.forEach(walk);
		const o = v as Record<string, unknown>;
		if (o.type === "form" && typeof o.id === "string" && Array.isArray(o.fields)) return void forms.set(o.id, o as Form);
		if (o.type === "card" && o.color) cards.push(o as Card);
		for (const child of Object.values(o)) walk(child);
	};
	walk(nodes);
	const colors = new Set<string>();
	for (const card of cards) if (drawsTitleDot(card) && cardColorField(card, forms)) colors.add(hostedKey(card.color!.form, card.color!.field));
	return { forms, colors };
}

/** The ids of a form's fields that its `options` grids draw in their cells. */
export function cellFields(fields: Field[]): Set<string> {
	const ids = new Set<string>();
	for (const f of fields) if (f.type === "options" && f.columns?.length) for (const o of f.value) for (const id of Object.values(o.cells ?? {})) ids.add(id);
	// A grid isn't a cell, and neither is a field no grid of this form can draw.
	for (const f of fields) if (f.type === "options") ids.delete(f.id);
	return new Set(fields.filter((f) => ids.has(f.id)).map((f) => f.id));
}

/**
 * An explanation that shows on hover and focus, and on a tap too (a tooltip alone never opens
 * under a finger): a column head's, a dash's.
 */
export function Hint({ text, children }: { text: string; children: ReactElement }) {
	const [open, setOpen] = useState(false);
	return (
		<Tooltip open={open} onOpenChange={setOpen}>
			<TooltipTrigger
				asChild
				// A press would close it (Radix's own handlers); it opens it instead.
				onPointerDown={(e) => e.preventDefault()}
				onClick={(e) => {
					e.preventDefault();
					setOpen(true);
				}}
			>
				{children}
			</TooltipTrigger>
			<TooltipContent className="max-w-72 text-pretty leading-relaxed">{text}</TooltipContent>
		</Tooltip>
	);
}
