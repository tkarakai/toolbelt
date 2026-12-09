// The page's value catalogs (`tagCatalogs`, capability `ui.rich-tag-picker`) and the `tags` keys
// that name them. Pure: shared by the SDK, the host and the renderer.
import type { Node, TagCatalog, TagKey } from "./protocol";

type Catalogs = Record<string, TagCatalog> | undefined;

/**
 * The values a `tags` key takes: its own `values`, or, when it leaves them out and names a
 * catalog (capability `ui.catalog-values`), every value that catalog details, in its order.
 */
export const keyValues = (k: TagKey, catalogs: Catalogs): string[] | undefined =>
	k.values ?? (k.catalog && catalogs?.[k.catalog] ? Object.keys(catalogs[k.catalog].details) : undefined);

/** Calls `visit` on every `tags` field in the tree (forms in rows' drawers and dialogs too). */
function eachTagsField(v: unknown, visit: (f: { keys: TagKey[] }) => void): void {
	if (!v || typeof v !== "object") return;
	if (Array.isArray(v)) return v.forEach((x) => eachTagsField(x, visit));
	const o = v as Record<string, unknown>;
	if (o.type === "tags" && Array.isArray(o.keys)) visit(o as { keys: TagKey[] });
	for (const [k, child] of Object.entries(o)) if (k !== "tagCatalogs" && child && typeof child === "object") eachTagsField(child, visit);
}

/**
 * Drops the page's catalogs that no `tags` key in the tree names. A catalog is only how keys'
 * values are drawn, so a screen whose drawers and dialogs are closed needn't send it: a catalog
 * of a thousand tasks is some 20,000 values of the screen's 50,000.
 */
export function withoutUnusedCatalogs<T>(tree: T): T {
	const page = tree as { tagCatalogs?: Record<string, TagCatalog> } | null;
	if (!page || typeof page !== "object" || !page.tagCatalogs) return tree;
	const named = new Set<string>();
	eachTagsField(tree, (f) => f.keys.forEach((k) => k.catalog && named.add(k.catalog)));
	const ids = Object.keys(page.tagCatalogs);
	if (ids.every((id) => named.has(id))) return tree;
	const kept = Object.fromEntries(ids.filter((id) => named.has(id)).map((id) => [id, page.tagCatalogs![id]]));
	const { tagCatalogs: _, ...rest } = page;
	return (Object.keys(kept).length ? { ...rest, tagCatalogs: kept } : rest) as T;
}

/**
 * The tree with `values` filled in on each `tags` key that leaves them out for its catalog's
 * (`ui.catalog-values`), for readers that go by `values` alone: hosts without the capability
 * (the SDK fills them in before sending) and agents (the host fills them in for them). Copies
 * only what changes.
 */
export function withCatalogValues(tree: Node): Node {
	const catalogs = (tree as { tagCatalogs?: Record<string, TagCatalog> }).tagCatalogs;
	if (!catalogs) return tree;
	const walk = (v: unknown): unknown => {
		if (!v || typeof v !== "object") return v;
		if (Array.isArray(v)) {
			const next = v.map(walk);
			return next.some((x, i) => x !== v[i]) ? next : v;
		}
		const o = v as Record<string, unknown>;
		let out: Record<string, unknown> | null = null;
		if (o.type === "tags" && Array.isArray(o.keys)) {
			const keys = (o.keys as TagKey[]).map((k) => (k.values === undefined && k.catalog && catalogs[k.catalog] ? { ...k, values: keyValues(k, catalogs) } : k));
			if (keys.some((k, i) => k !== (o.keys as TagKey[])[i])) out = { ...o, keys };
		}
		for (const [k, child] of Object.entries(o)) {
			if (k === "tagCatalogs" || k === "keys" || !child || typeof child !== "object") continue;
			const next = walk(child);
			if (next !== child) (out ??= { ...o })[k] = next;
		}
		return out ?? o;
	};
	return walk(tree) as Node;
}
