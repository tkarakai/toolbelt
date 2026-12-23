// Declared mode (capability `agent.declared-map`; docs/plugins.md, "Declaring the interaction
// map"): a plugin declares what its screens offer once, and draws them from that declaration.
//
//   export const ui = declarePlugin({ purpose, surfaces, actions, forms, dialogs, vocabularies });
//   definePlugin({ declared: ui, render: { "screen:tasks": () => page() }, onEvent });
//
//   ui.toolbar("tasks")                               the page's buttons
//   ui.rowActions("tasks")                            a table's `actions`
//   ui.row("tasks", { id, cells, facts })             a row offering what its facts call for
//   ui.form("task", { values, facts })                a form's fields, in declared order
//   ui.dialog("snooze", { values: { task }, children }) a dialog with its title and submit button
//   ui.sidebarActions("books"), ui.sidebarItem("books", { id, title, facts })  a page sidebar's menu and items
//
// ToolBelt computes the plugin's map for agents from the declaration alone and refuses a render
// that doesn't match it, so the map can't say something the screens don't do.
import { declarationProblem, entryChoices, fillTemplate, passes } from "../shared/declared";
import type {
  Action,
  ActionDeclaration,
  Choice,
  Declarations,
  Dialog,
  DialogDeclaration,
  FactDeclaration,
  Facts,
  FactValue,
  Field,
  Filter,
  FilterDeclaration,
  FormDeclaration,
  FormFieldDeclaration,
  Node,
  Row,
  SidebarDeclaration,
  SidebarItem,
  SurfaceDeclaration,
  TableDeclaration,
  TagKey,
  Vocabularies,
  VocabularyEntry,
  Rule,
  When,
} from "../shared/protocol";

/** A rule as an author writes it: a fact with the value, or the values, that pass. Every fact must pass. */
export type RuleDefinition = Record<string, FactValue | readonly FactValue[]>;

/** A `when` as an author writes it: one rule, or a list of rules of which any one must pass. */
export type WhenDefinition = RuleDefinition | readonly RuleDefinition[];

/**
 * A fact as an author writes it: its values by id, or with labels; or the `vocabulary` whose
 * entry it names (capability `agent.entry-options`), for a field whose choices follow it.
 */
export type FactDefinition = { values?: readonly (string | Choice)[]; vocabulary?: string; label?: string; describe?: string };

/**
 * An action as an author declares it: what `ActionDeclaration` says of it (its effect, label,
 * places, rule, dialog, alternates), and how its button is drawn, which only the SDK uses.
 * `confirm` is the question it asks first.
 */
export type ActionDefinition = Omit<ActionDeclaration, "on" | "when" | "confirm" | "revert"> & {
  on?: string | readonly string[];
  when?: WhenDefinition;
  confirm?: string;
} & Pick<Action, "icon" | "tone" | "inline" | "primary" | "group" | "key" | "focus" | "focusKey" | "input" | "swipe">;

export type FieldDefinition = Omit<FormFieldDeclaration, "when"> & { when?: WhenDefinition };
export type FormDefinition = Omit<FormDeclaration, "fields" | "when"> & { fields?: Record<string, FieldDefinition>; when?: WhenDefinition };
export type TableDefinition = Omit<TableDeclaration, "facts"> & { facts?: Record<string, FactDefinition> };
/** A page sidebar as an author declares it (capability `ui.page-sidebar`): its items' facts by id, or with labels. */
export type SidebarDefinition = Omit<SidebarDeclaration, "facts"> & { facts?: Record<string, FactDefinition> };
export type SurfaceDefinition = Omit<SurfaceDeclaration, "facts" | "tables" | "sidebar"> & { facts?: Record<string, FactDefinition>; tables?: Record<string, TableDefinition>; sidebar?: SidebarDefinition };
/** A dialog as an author declares it; `submit` is the action that finishes it, or several that each have a rule over its facts. */
export type DialogDefinition = Omit<DialogDeclaration, "facts" | "submit"> & { facts?: Record<string, FactDefinition>; submit?: string | readonly string[] };
/** A vocabulary: what it is, and how to read it from the plugin's data now. */
export type VocabularyDefinition = { describe?: string; entries: () => VocabularyEntry[] };

/** Everything a plugin in declared mode declares (`declarePlugin`). */
export type PluginDeclaration = {
  /** What the plugin holds and what else it is good for, one line for agents (at most 200 characters). */
  purpose: string;
  /**
   * How an agent best works in the plugin, in a few sentences (capability `agent.guide`, at most
   * 2000 characters): the order things are made in, what belongs where, and what to ask the person
   * about something new that they didn't say. Hosts without the capability ignore it.
   */
  guide?: string;
  /** `screen:<id>` → the screen: one per screen of the manifest. */
  surfaces: Record<string, SurfaceDefinition>;
  actions: Record<string, ActionDefinition>;
  forms?: Record<string, FormDefinition>;
  dialogs?: Record<string, DialogDefinition>;
  vocabularies?: Record<string, VocabularyDefinition>;
};

/** What a form field takes beyond its declaration when it is drawn: its value, and anything only drawn. */
type FieldExtra = { [K in Field["type"]]: Partial<Extract<Field, { type: K }>> }[Field["type"]] & Record<string, unknown>;

export type FormOptions = {
  /** Field id → its value now. */
  values?: Record<string, unknown>;
  /** The facts of what holds the form (its row, dialog or page): fields whose rule they don't pass are left out. */
  facts?: Facts;
  /**
   * Field id → what is only drawn (placeholder, description, presets, a tags field's `keys` with
   * colors), and the whole field for one kept for the person (`agent: false`).
   */
  fields?: Record<string, FieldExtra>;
  title?: string;
  description?: string;
  appearance?: "inline" | "row";
};

export type DialogOptions = {
  /** Values for the title's `{placeholders}`. */
  values?: Record<string, string | number>;
  facts?: Facts;
  children: Node[];
  /** Changes to the submit button as it is drawn now (`label`, `disabled`, `icon`, the question a `confirm` one asks). */
  submit?: Partial<Action>;
  /** Buttons before the submit button. */
  actions?: Action[];
  description?: string;
  wide?: boolean;
  resizable?: boolean;
};

/** What `declarePlugin` returns: the declaration as it is sent, and the builders that draw from it. */
export type DeclaredPlugin = {
  /** The declaration as the host gets it. */
  readonly declarations: Pick<Declarations, "actions" | "forms" | "purpose" | "guide" | "surfaces" | "dialogs" | "vocabularies">;
  /** The vocabularies as they are now (read once per render pass). */
  vocabularies(): Vocabularies;
  /** Forgets the vocabularies read: the next call reads them again. The SDK calls it before every render pass. */
  refresh(): void;
  /** One action as its button: label (with `values` for its placeholders), icon, key, question, and its alternates as a menu. */
  action(id: string, values?: Record<string, string | number>, extra?: Partial<Action>): Action;
  /** The actions of a page's toolbar whose rule the page's facts pass. */
  toolbar(screen: string, facts?: Facts): Action[];
  /** A table's `actions`: every action declared on its rows. */
  rowActions(table: string, values?: Record<string, string | number>): Action[];
  /** A table's `bulkActions`. */
  bulkActions(table: string): Action[];
  /** The actions every item of a row's list offers (`on: "items:<list>"`), for a `list` node's items or a `timeline`'s `actions` and `edit`. */
  itemActions(list: string, values?: Record<string, string | number>): Action[];
  /** The ids of the actions a row with these facts offers. */
  offers(table: string, facts?: Facts): string[];
  /** A row with its facts, offering exactly the actions whose rule they pass. */
  row(table: string, row: Omit<Row, "actions">): Row;
  /** A page sidebar's `actions`: every action declared on its items (`on: "sidebar:<id>"`; capability `ui.page-sidebar`). */
  sidebarActions(sidebar: string, values?: Record<string, string | number>): Action[];
  /** A page sidebar's item with its facts, offering exactly the actions whose rule they pass. */
  sidebarItem(sidebar: string, item: Omit<SidebarItem, "actions">): SidebarItem;
  /** A form node: its declared fields in order, those whose rule the facts pass. */
  form(id: string, options?: FormOptions): Extract<Node, { type: "form" }>;
  /** A dialog node: its title, facts and submit button. */
  dialog(id: string, options: DialogOptions): Dialog;
  /** A declared filter, with its options (`options` adds counts and dots by value). */
  filter(screen: string, id: string, extra?: Omit<Partial<Filter>, "options"> & { options?: Record<string, Partial<Filter["options"][number]>> }): Filter;
};

const list = <T,>(v: T | readonly T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? [...(v as readonly T[])] : [v as T]);
const wireRule = (rule: RuleDefinition): Rule => Object.fromEntries(Object.entries(rule).map(([fact, v]) => [fact, list(v)]));
const wireWhen = (when: WhenDefinition | undefined): { when?: When } => (when ? { when: Array.isArray(when) ? when.map(wireRule) : wireRule(when as RuleDefinition) } : {});
const wireFacts = (facts: Record<string, FactDefinition> | undefined): { facts?: Record<string, FactDeclaration> } =>
  facts
    ? {
        facts: Object.fromEntries(
          Object.entries(facts).map(([id, f]) => [id, { ...(f.values ? { values: f.values.map((v) => (typeof v === "string" ? { value: v, label: v } : v)) } : {}), ...(f.vocabulary !== undefined ? { vocabulary: f.vocabulary } : {}), ...(f.label !== undefined ? { label: f.label } : {}), ...(f.describe !== undefined ? { describe: f.describe } : {}) }]),
        ),
      }
    : {};

/** How a button is drawn: kept by the SDK, not sent. */
const DRAWN = ["icon", "tone", "inline", "primary", "group", "key", "focus", "focusKey", "input", "swipe"] as const;

/**
 * Declares everything a plugin's screens offer and returns what draws them. Throws when the
 * declaration doesn't hold together (a place, table, dialog, form, fact or vocabulary it names
 * isn't declared), so a mistake shows when the plugin loads. Pass the result to `definePlugin` as
 * `declared`; the manifest's screens are checked against it there.
 */
export function declarePlugin(declaration: PluginDeclaration): DeclaredPlugin {
  const actions: Record<string, ActionDeclaration> = {};
  for (const [id, a] of Object.entries(declaration.actions)) {
    const { on, when, confirm, ...rest } = a;
    const sent: Record<string, unknown> = { ...rest };
    for (const key of DRAWN) delete sent[key];
    // A composer or an `input` action takes text whether or not the author said so.
    actions[id] = { ...(sent as ActionDeclaration), ...(on !== undefined ? { on: list(on) } : {}), ...wireWhen(when), ...(confirm !== undefined ? { confirm: true } : {}), ...(a.input && !a.text ? { text: true } : {}) };
  }
  const forms: Record<string, FormDeclaration> = Object.fromEntries(
    Object.entries(declaration.forms ?? {}).map(([id, f]) => {
      const { fields, when, ...rest } = f;
      return [id, { ...rest, ...wireWhen(when), ...(fields ? { fields: Object.fromEntries(Object.entries(fields).map(([fid, field]) => [fid, (({ when: w, ...r }) => ({ ...r, ...wireWhen(w) }))(field)])) } : {}) }];
    }),
  );
  const surfaces: Record<string, SurfaceDeclaration> = Object.fromEntries(
    Object.entries(declaration.surfaces).map(([id, s]) => {
      const { facts, tables, sidebar, ...rest } = s;
      return [id, { ...rest, ...wireFacts(facts), ...(tables ? { tables: Object.fromEntries(Object.entries(tables).map(([tid, t]) => [tid, (({ facts: f, ...r }) => ({ ...r, ...wireFacts(f) }))(t)])) } : {}), ...(sidebar ? { sidebar: (({ facts: f, ...r }) => ({ ...r, ...wireFacts(f) }))(sidebar) } : {}) }];
    }),
  );
  const dialogs: Record<string, DialogDeclaration> = Object.fromEntries(
    Object.entries(declaration.dialogs ?? {}).map(([id, d]) => [id, (({ facts, submit, ...rest }) => ({ ...rest, ...(submit !== undefined ? { submit: list(submit) } : {}), ...wireFacts(facts) }))(d)]),
  );
  const declarations: DeclaredPlugin["declarations"] = {
    purpose: declaration.purpose,
    ...(declaration.guide !== undefined ? { guide: declaration.guide } : {}),
    surfaces,
    actions,
    forms,
    dialogs,
    vocabularies: Object.fromEntries(Object.entries(declaration.vocabularies ?? {}).map(([name, v]) => [name, v.describe !== undefined ? { describe: v.describe } : {}])),
  };
  // The manifest's screens aren't known here: every declared surface stands for one.
  const screens = Object.keys(surfaces).filter((s) => s.startsWith("screen:")).map((s) => s.slice("screen:".length));
  const problem = declarationProblem({ views: {}, ...declarations }, screens);
  if (problem) throw new Error(`declarePlugin: ${problem}`);

  let read: Vocabularies | null = null;
  const vocabularies = (): Vocabularies => (read ??= Object.fromEntries(Object.entries(declaration.vocabularies ?? {}).map(([name, v]) => [name, v.entries()])));
  const entries = (name: string): VocabularyEntry[] => vocabularies()[name] ?? [];

  const definition = (id: string): ActionDefinition => {
    if (!Object.hasOwn(declaration.actions, id)) throw new Error(`action ${JSON.stringify(id)} isn't declared`);
    return declaration.actions[id];
  };
  const placed = (place: string) => Object.keys(declaration.actions).filter((id) => actions[id].on?.includes(place));

  const action: DeclaredPlugin["action"] = (id, values, extra) => {
    const a = definition(id);
    const drawn: Record<string, unknown> = {};
    for (const key of DRAWN) if (a[key] !== undefined) drawn[key] = a[key];
    return {
      id,
      label: fillTemplate(a.label ?? id, values),
      ...(drawn as Partial<Action>),
      ...(a.confirm !== undefined ? { confirm: a.confirm } : {}),
      ...(a.alternates?.length ? { menu: a.alternates.map((alt) => action(alt, values)) } : {}),
      ...extra,
    };
  };

  const table = (id: string): TableDefinition => {
    for (const s of Object.values(declaration.surfaces)) if (s.tables && Object.hasOwn(s.tables, id)) return s.tables[id];
    throw new Error(`table ${JSON.stringify(id)} isn't declared`);
  };
  const sidebarDef = (id: string): SidebarDefinition => {
    for (const s of Object.values(declaration.surfaces)) if (s.sidebar?.id === id) return s.sidebar;
    throw new Error(`sidebar ${JSON.stringify(id)} isn't declared`);
  };
  const offers: DeclaredPlugin["offers"] = (id, facts) => placed(`rows:${id}`).filter((a) => passes(actions[a].when, facts));

  const fieldOf = (formId: string, id: string, d: FieldDefinition, o: FormOptions): Field | null => {
    const extra = (o.fields?.[id] ?? {}) as Record<string, unknown>;
    const value = o.values && Object.hasOwn(o.values, id) ? { value: o.values[id] } : {};
    // A field kept for the person is drawn as its extra gives it.
    if (d.type === undefined) return extra.type !== undefined ? ({ id, label: d.label ?? "", ...extra, ...value } as Field) : null;
    const base = { id, label: d.label ?? id };
    const choices = (): { value: string; label: string }[] => {
      const source = d.options;
      if (Array.isArray(source)) return source;
      if (!source || !("vocabulary" in source)) return [];
      // The vocabulary's entries, or the values of the one entry the holder's fact names (`entryFrom`), after its fixed ones (`also`).
      const named = source.entryFrom !== undefined ? entries(source.vocabulary).find((e) => e.id === o.facts?.[source.entryFrom!]) : undefined;
      const own = source.entryFrom !== undefined ? (named ? entryChoices(named) : []) : entries(source.vocabulary).map((e) => ({ value: e.id, label: e.label }));
      const also = source.also ?? [];
      return [...also, ...own.filter((c) => !also.some((a) => a.value === c.value))];
    };
    let built: Record<string, unknown>;
    switch (d.type) {
      case "select":
        built = { ...base, type: "select", value: choices()[0]?.value ?? "", options: choices() };
        break;
      case "combobox":
        built = { ...base, type: "combobox", value: "", options: choices(), ...(d.freeform ? { freeform: true } : {}) };
        break;
      case "switch":
        built = { ...base, type: "switch", value: false };
        break;
      case "datetime":
        built = { ...base, type: "datetime", value: "", ...(d.time === false ? { time: false } : {}) };
        break;
      case "duration":
        built = { ...base, type: "duration", value: d.none !== undefined ? null : 0, ...(d.none !== undefined ? { none: d.none } : {}) };
        break;
      case "recurrence":
        built = { ...base, type: "recurrence", value: null, ...(d.none !== undefined ? { none: d.none } : {}), ...(d.choices?.length ? { choices: d.choices } : {}) };
        break;
      case "tags": {
        const keys: TagKey[] = entries(d.keys!.vocabulary).map((e) => ({ key: e.id, label: e.label, ...(e.flag ? { flag: true } : d.values ? {} : { values: entryChoices(e).map((c) => c.value), ...(e.freeform ? { freeform: true } : {}) }) }));
        // A field that adds to a list is only its Add button where its form saves as it changes (a row's drawer).
        built = { ...base, type: "tags", value: [], keys, ...(d.adds !== undefined && declaration.forms?.[formId]?.effect === "write" ? { addOnly: true } : {}), ...(d.required ? { required: true } : {}) };
        break;
      }
      case "options":
        built = { ...base, type: "options", value: [] };
        break;
      case "color":
        built = { ...base, type: "color", value: "blue" };
        break;
      case "environment":
        built = { ...base, type: "environment", value: [] };
        break;
      case "money":
        // The currency is the plugin's to give (`extra`); empty until then.
        built = { ...base, type: "money", value: null, currency: "USD" };
        break;
      case "number":
        built = { ...base, type: "number", value: null };
        break;
      default:
        built = { ...base, type: d.type, value: "" };
    }
    if (extra.type !== undefined && extra.type !== d.type) throw new Error(`field ${JSON.stringify(id)} of form ${JSON.stringify(formId)} is declared ${d.type}, drawn ${String(extra.type)}`);
    return { ...built, ...extra, ...value } as Field;
  };

  return {
    declarations,
    vocabularies,
    refresh: () => void (read = null),
    action,
    toolbar: (screen, facts) => placed(`toolbar:${screen}`).filter((id) => passes(actions[id].when, facts)).map((id) => action(id)),
    rowActions: (id, values) => (table(id), placed(`rows:${id}`).map((a) => action(a, values))),
    bulkActions: (id) => (table(id), placed(`bulk:${id}`).map((a) => action(a))),
    itemActions: (id, values) => {
      if (!Object.values(declaration.surfaces).some((s) => Object.values(s.tables ?? {}).some((t) => t.lists && Object.hasOwn(t.lists, id)))) throw new Error(`list ${JSON.stringify(id)} isn't declared`);
      return placed(`items:${id}`).map((a) => action(a, values));
    },
    offers,
    row: (id, row) => {
      const t = table(id);
      const facts = (row as Row).facts;
      if (t.facts && Object.keys(t.facts).length && !facts) throw new Error(`a row of table ${JSON.stringify(id)} needs its facts: ${Object.keys(t.facts).join(", ")}`);
      return { ...row, actions: offers(id, facts) };
    },
    sidebarActions: (id, values) => (sidebarDef(id), placed(`sidebar:${id}`).map((a) => action(a, values))),
    sidebarItem: (id, item) => {
      const sb = sidebarDef(id);
      if (sb.facts && Object.keys(sb.facts).length && !item.facts) throw new Error(`an item of sidebar ${JSON.stringify(id)} needs its facts: ${Object.keys(sb.facts).join(", ")}`);
      return { ...item, actions: placed(`sidebar:${id}`).filter((a) => passes(actions[a].when, item.facts)) };
    },
    form: (id, options = {}) => {
      const f = declaration.forms?.[id];
      if (!f || !Object.hasOwn(declaration.forms!, id)) throw new Error(`form ${JSON.stringify(id)} isn't declared`);
      const fields: Field[] = [];
      for (const [fid, d] of Object.entries(f.fields ?? {})) {
        if (!passes(wireWhen(d.when).when, options.facts)) continue;
        const field = fieldOf(id, fid, d, options);
        if (field) fields.push(field);
      }
      for (const fid of Object.keys(options.fields ?? {})) if (!f.fields || !Object.hasOwn(f.fields, fid)) throw new Error(`field ${JSON.stringify(fid)} isn't declared in form ${JSON.stringify(id)}`);
      return { type: "form", id, ...(options.title !== undefined ? { title: options.title } : {}), ...(options.description !== undefined ? { description: options.description } : {}), ...(options.appearance ? { appearance: options.appearance } : {}), fields };
    },
    dialog: (id, o) => {
      const d = declaration.dialogs?.[id];
      if (!d || !Object.hasOwn(declaration.dialogs!, id)) throw new Error(`dialog ${JSON.stringify(id)} isn't declared`);
      // The submit action the dialog's facts call for (one of several has a rule each).
      const submit = list(d.submit)
        .filter((s) => passes(actions[s]?.when, o.facts))
        .map((s) => ({ ...action(s), primary: true, ...o.submit }));
      return {
        id,
        title: fillTemplate(d.title ?? id, o.values),
        ...(o.description !== undefined ? { description: o.description } : {}),
        children: o.children,
        actions: [...(o.actions ?? []), ...submit],
        ...(o.wide ? { wide: true } : {}),
        ...(o.resizable ? { resizable: true } : {}),
        ...(o.facts ? { facts: o.facts } : {}),
      };
    },
    filter: (screen, id, extra = {}) => {
      const s = declaration.surfaces[`screen:${screen}`];
      const f: FilterDeclaration | undefined = s?.filters && Object.hasOwn(s.filters, id) ? s.filters[id] : undefined;
      if (!f) throw new Error(`filter ${JSON.stringify(id)} isn't declared for screen ${JSON.stringify(screen)}`);
      const { options: more, ...rest } = extra;
      const options = (Array.isArray(f.options) ? f.options : entries(f.options.vocabulary).map((e) => ({ value: e.id, label: e.label }))).map((o) => ({ ...o, ...more?.[o.value] }));
      return { id, label: f.label, options, selected: [], ...rest };
    },
  };
}
