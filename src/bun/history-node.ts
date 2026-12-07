// The `history` node (capability `ui.history`; docs/architecture.md, "History"): a plugin places
// `{ type: "history", row }` in a row's details and the host fills it with that row's records
// before the tree goes anywhere (the window, the popover, paired devices, agents). Filling keeps
// only the plugin's own keys and replaces `records` and `more` every time, so a plugin can't
// supply records of its own. Records are read masked (sensitive values are stored masked), and
// `revertible` is kept only for the Mac's screens: `forDevice` takes it out for paired devices.
import type { FilledHistory, HistoryNodeActor, HistoryNodeRecord, Node } from "../shared/protocol";
import type { Actor } from "./host";
import type { HistoryRecord } from "./history-records";

/** Records a filled node shows at first; "Show more" pages by record id. */
export const HISTORY_PAGE = 20;

/** A row's newest records (at most `HISTORY_PAGE`), and whether older ones follow. */
export type RowRecords = (row: string) => { records: HistoryRecord[]; more: boolean };

/** Trees `fillHistory` filled (they hold at least one `history` node). */
const filled = new WeakSet<object>();
/** Each filled tree's copy for paired devices, made once. */
const forDevices = new WeakMap<object, Node>();

/** Who made a record, without the agent's session and mode. */
export function nodeActor(actor: Actor): HistoryNodeActor {
	if (actor.kind === "agent") return { kind: "agent", client: actor.client };
	return { kind: "person", via: actor.via, ...(actor.device ? { device: actor.device } : {}) };
}

/** A stored record as a filled node carries it. */
export function nodeRecord(r: HistoryRecord): HistoryNodeRecord {
	return {
		id: r.id,
		seq: r.seq,
		at: r.at,
		by: nodeActor(r.actor),
		kind: r.kind,
		...(r.field !== undefined ? { field: r.field } : {}),
		...(r.from !== undefined ? { from: r.from } : {}),
		...(r.to !== undefined ? { to: r.to } : {}),
		...(r.sensitive ? { sensitive: true as const } : {}),
		...(r.revertible && r.revertedBy === undefined ? { revertible: true as const } : {}),
		...(r.revertedBy !== undefined ? { reverted: true as const } : {}),
		...(r.reverts !== undefined ? { reverts: true as const } : {}),
	};
}

/** A `history` node with the row's records, from the plugin's keys only. */
function fillNode(node: Extract<Node, { type: "history" }>, read: RowRecords): FilledHistory {
	const page = read(node.row);
	return {
		type: "history",
		row: node.row,
		...(typeof node.id === "string" ? { id: node.id } : {}),
		...(typeof node.title === "string" ? { title: node.title } : {}),
		...(typeof node.empty === "string" ? { empty: node.empty } : {}),
		...(typeof node.created === "number" ? { created: node.created } : {}),
		records: page.records.map(nodeRecord),
		more: page.more,
	};
}

/**
 * The tree with every `history` node filled (`read` gives a row's records): the same object when
 * it has none, else a copy of the paths that lead to them. Filling a filled tree again replaces its
 * records, so trees can be refilled when records change.
 */
export function fillHistory(tree: Node, read: RowRecords): Node {
	let any = false;
	const walk = (v: unknown): unknown => {
		if (Array.isArray(v)) {
			let out: unknown[] | null = null;
			for (let i = 0; i < v.length; i++) {
				const next = walk(v[i]);
				if (next !== v[i]) (out ??= v.slice())[i] = next;
			}
			return out ?? v;
		}
		if (!v || typeof v !== "object") return v;
		const o = v as Record<string, unknown>;
		if (o.type === "history" && typeof o.row === "string") {
			any = true;
			return fillNode(o as Extract<Node, { type: "history" }>, read);
		}
		let out: Record<string, unknown> | null = null;
		for (const key in o) {
			const value = o[key];
			if (!value || typeof value !== "object") continue;
			const next = walk(value);
			if (next !== value) (out ??= { ...o })[key] = next;
		}
		return out ?? o;
	};
	const next = walk(tree) as Node;
	if (any) filled.add(next);
	return next;
}

/** Whether a tree holds filled `history` nodes. */
export const hasHistory = (tree: unknown) => !!tree && typeof tree === "object" && filled.has(tree);

/** The `history` nodes of a tree (filled or not). */
export function historyNodes(tree: unknown): Extract<Node, { type: "history" }>[] {
	const out: Extract<Node, { type: "history" }>[] = [];
	const walk = (v: unknown) => {
		if (Array.isArray(v)) return v.forEach(walk);
		if (!v || typeof v !== "object") return;
		const o = v as Record<string, unknown>;
		if (o.type === "history" && typeof o.row === "string") out.push(o as Extract<Node, { type: "history" }>);
		else for (const key in o) if (o[key] && typeof o[key] === "object") walk(o[key]);
	};
	walk(tree);
	return out;
}

/** Records without `revertible`: what a paired device's screen gets (it can't revert). */
export const withoutRevert = (records: HistoryNodeRecord[]) => records.map(({ revertible: _, ...r }) => r);

/**
 * The tree as a paired device gets it: filled `history` nodes without `revertible`, so no Revert
 * buttons (reverting is on the Mac; the history service refuses it from devices anyway). The same
 * tree when it has no `history` node.
 */
export function forDevice<T>(tree: T): T {
	if (!hasHistory(tree)) return tree;
	const kept = forDevices.get(tree as object);
	if (kept) return kept as T;
	const walk = (v: unknown): unknown => {
		if (Array.isArray(v)) return v.map(walk);
		if (!v || typeof v !== "object") return v;
		const o = v as Record<string, unknown>;
		if (o.type === "history" && Array.isArray(o.records)) return { ...o, records: withoutRevert(o.records as HistoryNodeRecord[]) };
		const out: Record<string, unknown> = {};
		for (const key in o) out[key] = o[key] && typeof o[key] === "object" ? walk(o[key]) : o[key];
		return out;
	};
	const copy = walk(tree) as Node;
	forDevices.set(tree as object, copy);
	return copy as T;
}
