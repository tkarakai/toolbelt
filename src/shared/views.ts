// Views (docs/plugins.md, Views): what a surface instance shows — its search, filters, sort and
// page controls. Pure functions shared by the SDK, which owns each instance's view, and the host,
// which saves the person's and cleans what agents ask for the same way.
import type { Node, ViewDeclaration, ViewState } from "./protocol";

/**
 * The view an instance renders with: its declared defaults overlaid with what the person (or the
 * agent that opened it) chose. `instance` is `PERSON` for every person's screen, `agent:…` for
 * an agent's private one; key per-viewer state such as an open dialog by it.
 */
export type View = {
  readonly instance: string;
  readonly search: string;
  readonly filters: Readonly<Record<string, string[]>>;
  readonly sort: Readonly<Record<string, { key: string; desc: boolean } | null>>;
  readonly controls: Readonly<Record<string, string>>;
  readonly arrange: { order: string[]; grouped: string[] } | null;
  /** Table id → the section ids the person focuses on (`ui.section-focus`; empty: no focus). */
  readonly focus: Readonly<Record<string, string[]>>;
  /**
   * Page sidebar id → the id of the item chosen (`ui.page-sidebar`), or null: none chosen yet, so
   * the first. It may name an item that is gone: render the first then (`selectedOf`).
   */
  readonly sidebar: Readonly<Record<string, string | null>>;
};

const MAX_TEXT = 1000;
const MAX_VALUES = 200;
/** The most sections one focus names. */
export const MAX_FOCUS = 50;

/**
 * A view state reduced to what the declaration has, with values of the right shapes: undeclared
 * ids, values outside a declared filter's or control's `options` and arranged filters that are no
 * longer declared are dropped (a saved view outlives the data it was made from).
 */
export function cleanView(declared: ViewDeclaration | undefined, view: unknown): ViewState {
  const v = view && typeof view === "object" ? (view as Record<string, any>) : {};
  const out: ViewState = {};
  if (!declared) return out;
  const str = (x: unknown) => typeof x === "string" && x.length <= MAX_TEXT;
  const allowed = (options: Record<string, string[]> | undefined, id: string, value: string) => !options || !Object.hasOwn(options, id) || options[id]!.includes(value);
  if (declared.search && str(v.search) && v.search) out.search = v.search;
  for (const [id] of Object.entries(declared.filters ?? {})) {
    const values = v.filters?.[id];
    if (!(Array.isArray(values) && values.length <= MAX_VALUES && values.every(str))) continue;
    const kept = [...new Set<string>(values)].filter((value) => allowed(declared.options?.filters, id, value));
    // A selection whose every value went falls back to the default rather than to "all".
    if (kept.length || !values.length) (out.filters ??= {})[id] = kept;
  }
  for (const [id] of Object.entries(declared.sort ?? {})) {
    const s = v.sort?.[id];
    if (s === null) (out.sort ??= {})[id] = null;
    else if (s && str(s.key) && s.key && typeof s.desc === "boolean") (out.sort ??= {})[id] = { key: s.key, desc: s.desc };
  }
  for (const [id] of Object.entries(declared.controls ?? {}))
    if (str(v.controls?.[id]) && allowed(declared.options?.controls, id, v.controls[id])) (out.controls ??= {})[id] = v.controls[id];
  const a = v.arrange;
  if (declared.arrange && a && Array.isArray(a.order) && Array.isArray(a.grouped) && a.order.every(str) && a.grouped.every(str)) {
    const kept = (id: string) => !declared.filters || Object.hasOwn(declared.filters, id);
    const order = a.order.filter(kept);
    out.arrange = { order, grouped: a.grouped.filter((g: string) => order.includes(g)) };
  }
  for (const key of ["focus", "lastFocus"] as const)
    for (const [id] of Object.entries(declared.focus ?? {})) {
      const ids = v[key]?.[id];
      if (!(Array.isArray(ids) && ids.length <= MAX_FOCUS && ids.every(str))) continue;
      const kept = [...new Set<string>(ids)].filter(Boolean);
      // An empty focus is only worth keeping when the table starts focused.
      if (kept.length || (key === "focus" && declared.focus![id]!.length)) (out[key] ??= {})[id] = kept;
    }
  for (const [id] of Object.entries(declared.sidebar ?? {}))
    if (str(v.sidebar?.[id]) && v.sidebar[id]) (out.sidebar ??= {})[id] = v.sidebar[id];
  return out;
}

/**
 * Why a requested view can't be applied: a filter value or control value outside the declared
 * `options` (null: it can). The SDK refuses such a change instead of dropping the values.
 */
export function viewProblem(declared: ViewDeclaration | undefined, view: unknown): string | null {
  const v = view && typeof view === "object" ? (view as Record<string, any>) : {};
  const options = declared?.options;
  for (const [id, allowed] of Object.entries(options?.filters ?? {})) {
    const values = v.filters?.[id];
    const bad = Array.isArray(values) ? values.find((value) => !allowed.includes(value)) : undefined;
    if (bad !== undefined) return `filter "${id}" has no option ${JSON.stringify(bad)}`;
  }
  for (const [id, allowed] of Object.entries(options?.controls ?? {})) {
    const value = v.controls?.[id];
    if (value !== undefined && !allowed.includes(value)) return `control "${id}" has no option ${JSON.stringify(value)}`;
  }
  return null;
}

/** The declared defaults overlaid with an instance's state. */
export function resolveView(declared: ViewDeclaration | undefined, state: ViewState, instance: string): View {
  return {
    instance,
    search: state.search ?? "",
    filters: { ...(declared?.filters ?? {}), ...(state.filters ?? {}) },
    sort: { ...(declared?.sort ?? {}), ...(state.sort ?? {}) },
    controls: { ...(declared?.controls ?? {}), ...(state.controls ?? {}) },
    arrange: state.arrange ?? declared?.arrange ?? null,
    focus: { ...(declared?.focus ?? {}), ...(state.focus ?? {}) },
    sidebar: { ...(declared?.sidebar ?? {}), ...(state.sidebar ?? {}) },
  };
}

/**
 * The item a page sidebar shows (`ui.page-sidebar`): the one `chosen` names (`view.sidebar[id]`),
 * else the first, as the host draws it. Undefined only for a sidebar without items.
 */
export function selectedOf<T extends { id: string }>(items: readonly T[], chosen: string | null | undefined): T | undefined {
  return items.find((it) => it.id === chosen) ?? items[0];
}

/** A view without its section focus: what an agent's instance keeps, and hosts without the capability get. */
export function withoutFocus(state: ViewState): ViewState {
  const { focus: _focus, lastFocus: _last, ...rest } = state;
  return rest;
}

/**
 * Writes the view into the tree's view controls: the search box, filters, sorted tables,
 * controls, and with `focus` (the host has `ui.section-focus`) each declared table's focus.
 */
export function applyView(tree: Node, view: View, declared: ViewDeclaration | undefined, focus?: { last?: Record<string, string[]> }): Node {
  if (!declared || tree.type !== "page") return tree;
  const page = { ...tree };
  if (page.search && declared.search) page.search = { ...page.search, query: view.search };
  if (page.filters)
    page.filters = page.filters.map((f) =>
      declared.filters && Object.hasOwn(declared.filters, f.id) ? { ...f, selected: view.filters[f.id] ?? [] } : f,
    );
  if (page.controls)
    page.controls = page.controls.map((c) =>
      declared.controls && Object.hasOwn(declared.controls, c.id) && view.controls[c.id] !== undefined ? { ...c, value: view.controls[c.id] } : c,
    );
  // Sorted tables anywhere the page shows them: its children, cards and stacks, and its dialog.
  const sortTables = (nodes: Node[]): Node[] =>
    nodes.map((n) => {
      if (n.type === "table") {
        let t = n;
        if (declared.sort && Object.hasOwn(declared.sort, t.id)) {
          const s = view.sort[t.id];
          const { sort: _old, ...rest } = t;
          t = (s ? { ...rest, sort: s } : rest) as typeof t;
        }
        if (focus && declared.focus && Object.hasOwn(declared.focus, t.id)) {
          const last = focus.last?.[t.id];
          t = { ...t, focus: view.focus[t.id] ?? [], ...(last?.length ? { lastFocus: last } : {}) };
        }
        return t;
      }
      if (n.type === "stack" || n.type === "card") return { ...n, children: sortTables(n.children) };
      return n;
    });
  page.children = sortTables(page.children);
  if (page.dialog) page.dialog = { ...page.dialog, children: sortTables(page.dialog.children) };
  // A declared sidebar (`ui.page-sidebar`) shows the view's item, else its first.
  if (page.sidebar && declared.sidebar && Object.hasOwn(declared.sidebar, page.sidebar.id)) {
    const { selected: _old, ...rest } = page.sidebar;
    const item = selectedOf(rest.items, view.sidebar[rest.id]);
    page.sidebar = item ? { ...rest, selected: item.id } : rest;
  }
  return page;
}

/** The view event an SDK-owned view applies, or null when the plugin handles the event itself. */
export function viewChange(declared: ViewDeclaration | undefined, state: ViewState, name: string, payload: any): ViewState | null {
  if (!declared) return null;
  const p = payload && typeof payload === "object" ? payload : {};
  if (name === "search" && declared.search) return { ...state, search: String(p.query ?? "").slice(0, MAX_TEXT) };
  if (name === "filter" && declared.filters && Object.hasOwn(declared.filters, p.filter))
    return { ...state, filters: { ...state.filters, [p.filter]: Array.isArray(p.values) ? p.values.map(String) : [] } };
  if (name === "filter-arrange" && declared.arrange) {
    // Regrouping changes what the section ids mean: a focus on them goes with it.
    const { focus: _focus, lastFocus: _last, ...rest } = state;
    const cleared = Object.fromEntries(Object.entries(declared.focus ?? {}).filter(([, ids]) => ids.length).map(([id]) => [id, [] as string[]]));
    return { ...rest, ...(Object.keys(cleared).length ? { focus: cleared } : {}), arrange: { order: Array.isArray(p.order) ? p.order.map(String) : [], grouped: Array.isArray(p.grouped) ? p.grouped.map(String) : [] } };
  }
  if (name === "section-focus" && declared.focus && typeof p.table === "string" && Object.hasOwn(declared.focus, p.table)) {
    const sections = [...new Set<string>(Array.isArray(p.sections) ? p.sections.map(String) : [])].filter(Boolean).slice(0, MAX_FOCUS);
    // One focused table per surface: entering on one leaves the others.
    const focus = Object.fromEntries(Object.keys(declared.focus).map((id) => [id, id === p.table ? sections : []]));
    return { ...state, focus, ...(sections.length ? { lastFocus: { ...state.lastFocus, [p.table]: sections } } : {}) };
  }
  if (name === "sidebar-select" && declared.sidebar && typeof p.sidebar === "string" && Object.hasOwn(declared.sidebar, p.sidebar) && typeof p.item === "string" && p.item && p.item.length <= MAX_TEXT)
    return { ...state, sidebar: { ...state.sidebar, [p.sidebar]: p.item } };
  if (name === "sort" && declared.sort && Object.hasOwn(declared.sort, p.table))
    return { ...state, sort: { ...state.sort, [p.table]: p.key === null ? null : { key: String(p.key), desc: p.desc === true } } };
  if (name === "field" && declared.controls && p.form === p.field && Object.hasOwn(declared.controls, p.field))
    return { ...state, controls: { ...state.controls, [p.field]: String(p.value) } };
  return null;
}

