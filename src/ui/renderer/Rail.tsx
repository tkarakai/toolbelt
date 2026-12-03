// The rail of a timeline: a dim vertical line through its entries, from the first entry's dot to
// the last's, and a dot for each. History's records sit on it, and so do a drawer section's
// items (a list's items, each other node), so a section reads as belonging to its heading.
import { createContext } from "react";
import { cn } from "@/lib/utils";

/** Where an entry sits on the rail: the first starts the line at its dot, the last ends it there. */
export type RailPlace = { first: boolean; last: boolean };

/** Where each field of a form sits on its run of sub-fields (`Field.indent`), or null for one that isn't. */
export function subFieldPlaces(fields: readonly { indent?: boolean }[]): (RailPlace | null)[] {
	return fields.map((f, i) => (f.indent ? { first: !fields[i - 1]?.indent, last: !fields[i + 1]?.indent } : null));
}

/** Set by a drawer section for a list it holds: the list puts each item on the section's rail. */
export const RailContext = createContext<RailPlace | null>(null);

/**
 * An entry's piece of the rail, inside a `relative` entry padded `pl-7`: the line through it and
 * its dot (filled for the `current` entry: what the drawer shows; `dot`: the entry's own fill and
 * shape, as a history record's says who made it).
 */
export function RailMarks({ first, last, current, gap, planned, plannedNext, dot }: RailPlace & { current?: boolean; gap?: string; planned?: boolean; plannedNext?: boolean; dot?: string }) {
	const solid = "w-px bg-border";
	const dashed = "w-0 border-l border-dashed border-muted-foreground/50";
	return (
		<>
			{/* `gap`: how far the line reaches past the entry, across the space before the next. A
			    planned entry (not there yet) has a dashed line, and so has the stretch leading to it. */}
			{plannedNext && !last && !planned ? (
				<>
					<span aria-hidden className={cn("absolute top-0 left-[0.6875rem] h-[1.05rem]", solid, first && "top-3.5 h-0")} />
					<span aria-hidden className={cn("absolute top-[1.05rem] bottom-0 left-[0.6875rem]", dashed, gap)} />
				</>
			) : (
				<span aria-hidden className={cn("absolute top-0 bottom-0 left-[0.6875rem]", planned ? dashed : solid, !last && gap, first && "top-3.5", last && "bottom-auto h-3.5")} />
			)}
			<span
				aria-hidden
				className={cn("absolute top-[0.8rem] left-2 size-2 rounded-full ring-4 ring-background", planned ? "border border-dashed border-muted-foreground bg-background" : current ? "bg-foreground" : (dot ?? "bg-muted-foreground/50"))}
			/>
		</>
	);
}
