// Declared table sections and the sections nested in them: sub-sections (capability
// `ui.sub-sections`, one level) and deeper levels (capability `ui.nested-sections`, up to
// `MAX_SECTION_DEPTH`). A row joins a nested section with `group: "<id>"` (or a path starting
// with it); the renderer, drag and drop and the selection handoff all see it under its
// ancestors, as the path `[top, …, id, …]`.
import { MAX_SECTION_DEPTH, type GroupLabel, type Row, type Section } from "./protocol";

export { MAX_SECTION_DEPTH };

/** A group level's key: its `id`, else its label. */
export const groupKey = (label: GroupLabel): string => (typeof label === "string" ? label : (label.id ?? label.label));

/** Each declared section's ancestors, outermost first (empty for a top-level section). */
export function sectionAncestors(sections: Section[] | undefined): Map<string, Section[]> {
	const out = new Map<string, Section[]>();
	const visit = (list: Section[], above: Section[]) => {
		for (const s of list) {
			out.set(s.id, above);
			if (s.sections) visit(s.sections, [...above, s]);
		}
	};
	visit(sections ?? [], []);
	return out;
}

/** Every declared section at any depth, each before the sections nested in it. */
export const flatSections = (sections: Section[] | undefined): Section[] => (sections ?? []).flatMap((s) => [s, ...flatSections(s.sections)]);


/**
 * A row's group as a path from the top: a group starting with a nested section's id gets that
 * section's ancestors in front (`"snoozed"` → `["progressing", "snoozed"]`). Other groups are
 * unchanged.
 */
export function sectionGroup<G = GroupLabel>(group: string | G[] | undefined, ancestors: Map<string, Section[]>): (G | string)[] {
	const path: (G | string)[] = group === undefined ? [] : typeof group === "string" ? [group] : group;
	const above = path.length ? ancestors.get(groupKey(path[0]! as GroupLabel)) : undefined;
	return above?.length ? [...above.map((s) => s.id), ...path] : path;
}

/** A group header a table draws: its path of group keys from the top, its label, and whether it takes `groupAdd`. */
export type TableGroup = { path: string[]; label: string; add: boolean };

/**
 * Every group header of a table, as the renderer draws them: each declared section at any depth,
 * then each level of the rows' groups, in order of first appearance. A section or group with
 * `add: false` takes no `groupAdd`, and neither do the groups inside it (capability `ui.group-add`).
 */
export function tableGroups(sections: Section[] | undefined, rows: Row[]): TableGroup[] {
	const out = new Map<string, TableGroup>();
	const declare = (list: Section[], above: string[], add: boolean) => {
		for (const s of list) {
			const path = [...above, s.id];
			const group = { path, label: s.label, add: add && s.add !== false };
			out.set(path.join("\u0000"), group);
			declare(s.sections ?? [], path, group.add);
		}
	};
	declare(sections ?? [], [], true);
	const parents = sectionAncestors(sections);
	for (const row of rows) {
		const path: string[] = [];
		let add = true;
		for (const level of sectionGroup(row.group, parents)) {
			path.push(groupKey(level));
			const key = path.join("\u0000");
			let group = out.get(key);
			if (!group) {
				group = { path: [...path], label: typeof level === "string" ? level : level.label, add: add && !(typeof level === "object" && level.add === false) };
				out.set(key, group);
			}
			add = group.add;
		}
	}
	return [...out.values()];
}

/**
 * How many leading levels of a path (from `sectionGroup`) name declared sections: the top
 * level, then each level that is declared inside the one before it.
 */
export function sectionDepth(path: GroupLabel[], ancestors: Map<string, Section[]>): number {
	if (!path.length) return 0;
	let depth = 1;
	while (depth < path.length) {
		const above = ancestors.get(groupKey(path[depth]!));
		if (!above || above.length !== depth || above.some((s, i) => s.id !== groupKey(path[i]!))) break;
		depth++;
	}
	return depth;
}

/**
 * The section a row is in, as drops name it ("" without a group): its sub-section's id inside
 * one of the table's declared `sections`, else its top-level group key.
 */
export function rowSection(row: { group?: Row["group"]; [key: string]: unknown }, sections?: Section[]): string {
	const parents = sectionAncestors(sections);
	const path = sectionGroup(row.group, parents);
	const depth = sectionDepth(path, parents);
	return depth ? groupKey(path[depth - 1]!) : "";
}

/** A table's rows and sections reduced to a section focus (`ui.section-focus`). */
export type Focused<R = Row> = {
	/** The focused sections the table has, outermost only, in declared order. */
	shown: Section[];
	/**
	 * The table's sections without the branches outside the focus. Sections around a focused one
	 * stay, so every section keeps its place in the tree (its group key, its rows' paths).
	 */
	sections: Section[];
	/** Sections in `sections` whose headers aren't drawn: what they hold shows in their place. */
	bare: string[];
	rows: R[];
};

/**
 * What a table shows while the person focuses on some of its sections: those sections with
 * everything nested in them, in declared order, and their rows. A focused id the table doesn't
 * declare is left out, as is one inside another focused section. The sections around a focused
 * one show no header, and neither does a single focused section whose rows all sit in its
 * sub-sections: its header would only repeat the focus. Focused sections start open.
 */
export function focusSections<R extends Pick<Row, "group"> = Row>(sections: Section[] | undefined, rows: R[], focus: string[]): Focused<R> {
	const parents = sectionAncestors(sections);
	const wanted = new Set(focus);
	const shown = flatSections(sections).filter((s) => wanted.has(s.id) && !parents.get(s.id)!.some((a) => wanted.has(a.id)));
	const top = new Set(shown.map((s) => s.id));
	const kept = rows.filter((row) => {
		const path = sectionGroup(row.group, parents);
		return path.slice(0, sectionDepth(path, parents)).some((level) => top.has(groupKey(level)));
	});
	const bare: string[] = [];
	const prune = (list: Section[]): Section[] =>
		list.flatMap((s) => {
			if (top.has(s.id)) return [s.collapsed ? { ...s, collapsed: false } : s];
			const inner = prune(s.sections ?? []);
			if (!inner.length) return [];
			bare.push(s.id);
			return [{ ...s, collapsed: false, sections: inner }];
		});
	const pruned = prune(sections ?? []);
	const only = shown.length === 1 ? shown[0]! : undefined;
	if (only?.sections?.length && !kept.some((row) => rowSection(row, sections) === only.id)) bare.push(only.id);
	return { shown, sections: pruned, bare, rows: kept };
}
