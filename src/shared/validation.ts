import { isLocalDate, RECURRENCE_LIMITS, recurrenceProblem } from "./recurrence";
import { LIMITS, SECRET_NAME } from "./package";
import { currencyOf, DATE_STYLES, isTyped, localDateParts, TYPED_LIMITS } from "./formats";
import { SERVICE_ERRORS, SERVICE_ID, SERVICE_METHOD } from "./services";
import { DECLARED_LIMITS, FIELD_TYPES, HISTORY_LIMITS, LINE_LIMITS, LINE_URGENCIES, MAX_SECTION_DEPTH, MAX_SIDEBAR_ITEMS, PREVIEW_LIMITS, RECORD_LIMITS, RESERVED_EVENTS, SUMMARY_LIMITS, TAG_SEARCH_LIMITS, type Declarations, type Line, type LineAction, type Node, type PluginMessage, type RecordChange } from "./protocol";

type Schema = (value: unknown, path: string) => void;
const fail = (path: string): never => {
  throw new Error(`Invalid protocol value at ${path}`);
};
const text: Schema = (v, p) => {
  if (typeof v !== "string") fail(p);
};
const bool: Schema = (v, p) => {
  if (typeof v !== "boolean") fail(p);
};
const number: Schema = (v, p) => {
  if (typeof v !== "number" || !Number.isFinite(v)) fail(p);
};
const timestamp: Schema = (v, p) => {
  number(v, p);
  if (Math.abs(v as number) > 8.64e15) fail(p);
};
const any: Schema = () => {};
const optional =
  (schema: Schema): Schema =>
  (v, p) => {
    if (v !== undefined) schema(v, p);
  };
const array =
  (schema: Schema): Schema =>
  (v, p) => {
    if (!Array.isArray(v)) fail(p);
    (v as unknown[]).forEach((x, i) => schema(x, `${p}[${i}]`));
  };
const enumeration =
  (...values: unknown[]): Schema =>
  (v, p) => {
    if (!values.includes(v)) fail(p);
  };
const object =
  (properties: Record<string, Schema>): Schema =>
  (v, p) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) fail(p);
    for (const [key, schema] of Object.entries(properties))
      schema((v as any)[key], `${p}.${key}`);
  };
const record =
  (schema: Schema): Schema =>
  (v, p) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) fail(p);
    for (const [key, x] of Object.entries(v as Record<string, unknown>))
      schema(x, `${p}.${key}`);
  };
const union =
  (...schemas: Schema[]): Schema =>
  (v, p) => {
    for (const schema of schemas) {
      try {
        schema!(v, p);
        return;
      } catch {}
    }
    fail(p);
  };
const literal = (value: unknown): Schema => enumeration(value);
const tone = enumeration(
  "default",
  "muted",
  "success",
  "warning",
  "danger",
  "info",
);
const hue = enumeration(
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
  "slate",
  "stone",
);
const color = union(tone, hue);
/** A whole number JavaScript holds exactly (an amount in minor units). */
const safeInteger: Schema = (v, p) => {
  if (!Number.isSafeInteger(v)) fail(p);
};
/** An ISO 4217 code from ToolBelt's table (src/shared/currencies.ts). */
const currencyCode: Schema = (v, p) => {
  if (!currencyOf(v)) fail(p);
};
/** Digits after the decimal mark: 0 to 10. */
const decimals: Schema = (v, p) => {
  if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 10) fail(p);
};
const unitText: Schema = (v, p) => {
  text(v, p);
  if (!(v as string).trim() || (v as string).length > TYPED_LIMITS.unit) fail(p);
};
const dateStyle = optional(enumeration(...DATE_STYLES));
/**
 * A typed value (capability `ui.typed-values`, src/shared/formats.ts): an amount, a date, a
 * moment, a number, a quantity, or text with those inside it (`text`, one level).
 */
const typedValueAt =
  (nested: boolean): Schema =>
  (v, p) => {
    if (!isTyped(v)) fail(p);
    const t = v as { typed: string };
    const typed = literal(t.typed);
    switch (t.typed) {
      case "money":
        return object({ typed, minor: safeInteger, currency: currencyCode })(v, p);
      case "date":
        return object({ typed, date: (x, at) => (localDateParts(x) ? undefined : fail(at)), style: dateStyle })(v, p);
      case "datetime":
        return object({ typed, at: timestamp, style: dateStyle })(v, p);
      case "number":
        return object({ typed, value: number, decimals: optional(decimals) })(v, p);
      case "quantity":
        return object({ typed, value: number, unit: unitText, decimals: optional(decimals), fixed: optional(bool) })(v, p);
      case "text": {
        if (nested) fail(`${p}.typed`);
        object({ typed, parts: array(union((x, at) => (typeof x === "string" && x.length <= TYPED_LIMITS.part ? undefined : fail(at)), typedValueAt(true))) })(v, p);
        const parts = (v as { parts: unknown[] }).parts;
        if (!parts.length || parts.length > TYPED_LIMITS.parts) fail(`${p}.parts`);
        return;
      }
    }
    fail(`${p}.typed`);
  };
const typedValue = typedValueAt(false);
/** Text, or a typed value in its place (capability `ui.typed-values`). */
const display = union(text, typedValue);
/** One key, or `alt+`/`shift+` (in that order) before a key or an arrow name. */
export const ACTION_KEY = /^(?:.|(?:alt\+(?:shift\+)?|shift\+)(?:[^+\s]|up|down|left|right))$/u;
/**
 * A toast button's shortcut: ⌘, optionally ⇧, and a letter. Letters the system or the host
 * already own with ⌘ (clipboard, select all, find, hide, minimize, close, quit) are refused.
 */
export const TOAST_KEY = /^cmd\+(?:shift\+)?(?![acfhmqvwx]$)[a-z]$/u;
const dotColor = union(color, literal("rainbow"));
const dot = union(
  dotColor,
  object({
    color: dotColor,
    label: optional(text),
    pulse: optional(bool),
    dim: optional(bool),
  }),
);
const segment = object({ color: optional(color), hollow: optional(bool) });
const actionFields = {
  id: text,
  label: text,
  icon: optional(text),
  tone: optional(enumeration("default", "destructive")),
  confirm: optional(text),
  inline: optional(bool),
  primary: optional(bool),
  disabled: optional(bool),
  group: optional(text),
  checked: optional(bool),
  key: optional((v: unknown, p: string) => {
    text(v, p);
    if (!ACTION_KEY.test(v as string)) fail(p);
  }),
  focus: optional(text),
  focusKey: optional(text),
  input: optional(object({ placeholder: optional(text) })),
  swipe: optional(enumeration("leading", "trailing")),
  showLabel: optional(bool),
};
/** A split button's alternatives: plain actions, one level deep. */
const alternative = object({
  ...actionFields,
  menu: (v, p) => {
    if (v !== undefined) fail(p);
  },
  checked: (v, p) => {
    if (v !== undefined) fail(p);
  },
});
const action: Schema = (v, p) => {
  object({ ...actionFields, menu: optional(array(alternative)) })(v, p);
  const a = v as { menu?: unknown[]; checked?: unknown };
  if (a.menu !== undefined && a.checked !== undefined) fail(`${p}.menu`);
};
const actions = optional(array(action));
/** A tag shade: 0 (lightest) to 1 (the full color). */
const shade: Schema = (v, p) => {
  number(v, p);
  if ((v as number) < 0 || (v as number) > 1) fail(p);
};
const tag = object({
  text,
  color: optional(color),
  icon: optional(text),
  tooltip: optional(text),
  shade: optional(shade),
  value: optional(text),
  lead: optional(text),
  whenClosed: optional(bool),
});
const tagCatalog = object({
  details: record(
    object({
      title: optional(text),
      prefix: optional(tag),
      icon: optional(text),
      iconTone: optional(tone),
      meta: optional(text),
      metaTone: optional(tone),
      sub: optional(text),
      tags: optional(array(tag)),
      group: optional(text),
      search: optional(text),
    }),
  ),
  groups: optional(array(object({ id: text, label: text }))),
  search: optional(bool),
});
const textStyle = object({ color: optional(color), bold: optional(bool), italic: optional(bool) });
const mark = object({ icon: text, tooltip: text, color: optional(color) });
const cell = union(
  text,
  number,
  literal(null),
  typedValue,
  object({
    text: display,
    sub: optional(display),
    mono: optional(bool),
    tone: optional(tone),
    style: optional(textStyle),
    dot: optional(dot),
    strong: optional(text),
    prefix: optional(tag),
    suffix: optional(tag),
    tags: optional(array(tag)),
    marks: optional(array(mark)),
    chips: optional(array(text)),
    badge: optional(bool),
    spark: optional(array(number)),
    at: optional(timestamp),
    icon: optional(text),
  }),
);
const target = object({
  id: text,
  label: text,
  sub: optional(text),
  icon: optional(text),
});
const detail = object({
  label: text,
  value: display,
  mono: optional(bool),
  tone: optional(tone),
  section: optional(text),
  copy: optional(bool),
  dot: optional(dot),
  actions,
  actionRow: optional(text),
  target: optional(text),
  markdown: optional(bool),
});
const stat = object({
  label: text,
  value: display,
  spark: optional(array(number)),
  tone: optional(tone),
});
const group = union(
  text,
  object({
    id: optional(text),
    label: text,
    strong: optional(text),
    sub: optional(text),
    tag: optional(text),
    summary: optional(
      object({ label: text, value: display, description: optional(text), column: optional(text) }),
    ),
    muted: optional(bool),
    icon: optional(text),
    add: optional(literal(false)),
  }),
);
/** A holder's facts: text or true/false values, by fact id. */
const facts: Schema = (v, p) => {
  record(union(text, bool))(v, p);
  if (Object.keys(v as object).length > 64) fail(p);
};
const row: Schema = (v, p) =>
  object({
    id: text,
    cells: record(cell),
    group: optional(union(text, array(group))),
    open: optional(bool),
    actions: optional(array(text)),
    details: optional(array(detail)),
    stats: optional(array(stat)),
    children: optional(array(row)),
    context: optional(text),
    tray: optional(bool),
    dot: optional(dot),
    targets: optional(record(array(target))),
    unread: optional(bool),
    pane: optional(array(node)),
    lazyPane: optional(bool),
    facts: optional(facts),
  })(v, p);
const pixels: Schema = (v, p) => {
  number(v, p);
  if ((v as number) < 0 || (v as number) > 100_000) fail(p);
};
const column = object({
  key: text,
  title: text,
  align: optional(enumeration("left", "right")),
  grow: optional(union(bool, pixels)),
  shrink: optional(pixels),
  mono: optional(bool),
  width: optional(union(pixels, literal("content"))),
  priority: optional(number),
  minWidth: optional(pixels),
  maxWidth: optional(pixels),
  optional: optional(bool),
  fold: optional(bool),
  resizable: optional(bool),
  reorderable: optional(bool),
  sortable: optional(bool),
  sortDesc: optional(bool),
});
const sectionFields = {
  id: text,
  label: text,
  icon: optional(text),
  empty: optional(text),
  collapsed: optional(bool),
  muted: optional(bool),
  order: optional(enumeration("manual", "fixed", false)),
  dropLabel: optional(text),
  dropIcon: optional(text),
  pill: optional(object({ color: optional(color), shade: optional(shade) })),
  more: optional(action),
  add: optional(literal(false)),
};
/** Nested sections (`Section.sections`) go at most `MAX_SECTION_DEPTH` levels deep, counting the top. */
const sectionAt = (depth: number): Schema => (v, p) => {
  if (depth > MAX_SECTION_DEPTH) fail(p);
  object({ ...sectionFields, sections: optional(array(sectionAt(depth + 1))) })(v, p);
};
/** A table's sections: every section id appears once, at whatever depth. */
const sections: Schema = (v, p) => {
  array(sectionAt(1))(v, p);
  const seen = new Set<string>();
  const visit = (list: { id: string; sections?: { id: string }[] }[], at: string) =>
    list.forEach((s, i) => {
      if (seen.has(s.id)) fail(`${at}[${i}].id`);
      seen.add(s.id);
      if (s.sections) visit(s.sections, `${at}[${i}].sections`);
    });
  visit(v as { id: string }[], p);
};
const empty = object({
  title: text,
  description: optional(text),
  icon: optional(text),
});
const option = object({ value: text, label: text, description: optional(text), tone: optional(tone) });
const environment = object({
  key: text,
  value: text,
  selected: bool,
  secret: bool,
  stored: optional(bool),
});
/** A secret's name (`SECRET_NAME`). */
const secretName: Schema = (v, p) => {
  text(v, p);
  if (!SECRET_NAME.test(v as string)) fail(p);
};
const count: Schema = (v, p) => {
  number(v, p);
  if (!Number.isInteger(v) || (v as number) < 0) fail(p);
};
const rowCount: Schema = (v, p) => {
  number(v, p);
  if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 40) fail(p);
};
/** The longest duration a `duration` field holds: 999 days, in minutes. */
export const MAX_MINUTES = 999 * 24 * 60;
/** Whole minutes, 0 to `MAX_MINUTES`. */
const minutes: Schema = (v, p) => {
  number(v, p);
  if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > MAX_MINUTES) fail(p);
};
const nullableMinutes: Schema = (v, p) => (v === null ? undefined : minutes(v, p));
/** A repeat rule (`Recurrence`); the failure names the part that's wrong. */
const recurrence: Schema = (v, p) => {
  const problem = recurrenceProblem(v);
  if (problem) fail(`${p} (${problem})`);
};
/**
 * A `recurrence` field's choices that aren't rules (`ui.recurrence-choices`): at most
 * `RECURRENCE_LIMITS.choices`, each with a value and a label, no two with the same value or label
 * (in any case: agents name a choice by its label).
 */
const recurrenceChoices: Schema = (v, p) => {
  array(object({ value: text, label: text, description: optional(text) }))(v, p);
  const list = v as { value: string; label: string }[];
  if (!list.length || list.length > RECURRENCE_LIMITS.choices) fail(p);
  const values = new Set<string>();
  const labels = new Set<string>();
  list.forEach((c, i) => {
    if (!c.value || values.has(c.value)) fail(`${p}[${i}].value`);
    const label = c.label.trim().toLowerCase();
    if (!label || labels.has(label)) fail(`${p}[${i}].label`);
    values.add(c.value);
    labels.add(label);
  });
};
/** "" (no date), a real local date, or a date and time. */
const localDateTime: Schema = (v, p) => {
  text(v, p);
  if (v === "") return;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T([01]\d|2[0-3]):([0-5]\d))?$/.exec(v as string);
  if (!m) fail(p);
  const [y, mo, d] = [Number(m![1]), Number(m![2]), Number(m![3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) fail(p);
};
const optionHead = object({ label: text, tooltip: optional(text) });
const field: Schema = (v, p) => {
  const base = { id: text, label: text, description: optional(text), autofocus: optional(bool), indent: optional(bool) };
  switch ((v as any)?.type) {
    case "environment":
      object({
        ...base,
        type: literal("environment"),
        value: array(environment),
        secretPrefix: optional(secretName),
      })(v, p);
      // Keychain-backed entries never carry their value in a tree.
      if ((v as any).secretPrefix !== undefined)
        (v as any).value.forEach((e: { secret: boolean; value: string }, i: number) => {
          if (e.secret && e.value !== "") fail(`${p}.value[${i}].value`);
        });
      break;
    case "select":
      object({
        ...base,
        type: literal("select"),
        value: text,
        options: array(option),
        appearance: optional(enumeration("cards", "segmented")),
      })(v, p);
      break;
    case "switch":
      object({ ...base, type: literal("switch"), value: bool })(v, p);
      break;
    case "text":
      object({
        ...base,
        type: literal("text"),
        value: text,
        placeholder: optional(text),
        sensitive: optional(bool),
        heading: optional(bool),
        note: optional(text),
        secret: optional(secretName),
        stored: optional(bool),
      })(v, p);
      if ((v as any).secret !== undefined && ((v as any).value !== "" || (v as any).heading)) fail(`${p}.value`);
      break;
    case "textarea":
      object({
        ...base,
        type: literal("textarea"),
        value: text,
        placeholder: optional(text),
        markdown: optional(bool),
        rows: optional(rowCount),
      })(v, p);
      break;
    case "datetime":
      object({
        ...base,
        type: literal("datetime"),
        value: localDateTime,
        time: optional(bool),
        placeholder: optional(text),
        presets: optional(array(object({ label: text, value: localDateTime }))),
      })(v, p);
      if ((v as any).time === false && (v as any).value.includes("T")) fail(`${p}.value`);
      ((v as any).presets ?? []).forEach((x: { value: string }, i: number) => {
        if (x.value === "" || ((v as any).time === false && x.value.includes("T"))) fail(`${p}.presets[${i}].value`);
      });
      break;
    case "color":
      object({ ...base, type: literal("color"), value: hue })(v, p);
      break;
    case "combobox":
      object({
        ...base,
        type: literal("combobox"),
        value: text,
        options: array(object({ value: text, label: text, sub: optional(text) })),
        freeform: optional(bool),
        placeholder: optional(text),
      })(v, p);
      break;
    case "tags": {
      object({
        ...base,
        type: literal("tags"),
        open: optional(action),
        create: optional(action),
        addOnly: optional(bool),
        required: optional(bool),
        placeholder: optional(text),
        appearance: optional(literal("select")),
        add: optional(object({ label: optional(text), primary: optional(bool) })),
        value: array(object({ key: text, value: optional(text) })),
        keys: array(
          object({
            key: text,
            label: text,
            color: optional(color),
            values: optional(array(text)),
            freeform: optional(bool),
            flag: optional(bool),
            shades: optional(record(shade)),
            colors: optional(record(hue)),
            multiple: optional(bool),
            catalog: optional(text),
            suggested: optional(array(object({ value: text, reason: optional(text) }))),
            unavailable: optional(record(text)),
          }),
        ),
      })(v, p);
      const keys = (v as any).keys.map((k: { key: string }) => k.key);
      if (new Set(keys).size !== keys.length) fail(`${p}.keys`);
      // A key appears once, unless it's `multiple` (then once per value).
      const multiple = new Set((v as any).keys.filter((k: { multiple?: boolean }) => k.multiple).map((k: { key: string }) => k.key));
      const used = (v as any).value.map((t: { key: string; value?: string }) => (multiple.has(t.key) ? `${t.key}\u0000${t.value ?? ""}` : t.key));
      if (new Set(used).size !== used.length || (v as any).value.some((t: { key: string }) => !keys.includes(t.key))) fail(`${p}.value`);
      break;
    }
    case "options": {
      object({
        ...base,
        type: literal("options"),
        value: array(object({ key: optional(text), text, color: optional(hue), count: optional(count), cells: optional(record(text)), blank: optional(record(text)) })),
        colors: optional(bool),
        reorder: optional(bool),
        placeholder: optional(text),
        columns: optional(array(object({ id: text, label: text, tooltip: optional(text), align: optional(literal("center")) }))),
        textColumn: optional(optionHead),
        countColumn: optional(optionHead),
      })(v, p);
      const keys = (v as any).value.flatMap((o: { key?: string }) => (o.key === undefined ? [] : [o.key]));
      if (new Set(keys).size !== keys.length) fail(`${p}.value`);
      // A grid's columns have ids of their own, and items name only those.
      const columns = ((v as any).columns ?? []).map((c: { id: string }) => c.id);
      if (new Set(columns).size !== columns.length) fail(`${p}.columns`);
      (v as any).value.forEach((o: { cells?: Record<string, string>; blank?: Record<string, string> }, i: number) => {
        for (const part of ["cells", "blank"] as const) if (Object.keys(o[part] ?? {}).some((c) => !columns.includes(c))) fail(`${p}.value[${i}].${part}`);
      });
      break;
    }
    case "duration": {
      object({
        ...base,
        type: literal("duration"),
        value: nullableMinutes,
        min: optional(minutes),
        max: optional(minutes),
        presets: optional(array(object({ label: optional(text), value: nullableMinutes }))),
        none: optional(text),
      })(v, p);
      const f = v as { value: number | null; min?: number; max?: number; none?: string; presets?: { value: number | null }[] };
      const lo = f.min ?? 0;
      const hi = f.max ?? MAX_MINUTES;
      if (lo > hi) fail(`${p}.max`);
      // `null` means "none", so it needs `none` to name it; numbers stay within the bounds.
      const fits = (m: number | null) => (m === null ? f.none !== undefined : m >= lo && m <= hi);
      if (!fits(f.value)) fail(`${p}.value`);
      (f.presets ?? []).forEach((x, i) => !fits(x.value) && fail(`${p}.presets[${i}].value`));
      break;
    }
    case "recurrence": {
      object({
        ...base,
        type: literal("recurrence"),
        // A choice's value is checked against the choices below.
        value: (x, at) => (x === null || typeof x === "string" ? undefined : recurrence(x, at)),
        anchor: optional((x, at) => (isLocalDate(x, true) ? undefined : fail(at))),
        presets: optional(array(object({ label: optional(text), value: recurrence }))),
        choices: optional(recurrenceChoices),
        none: optional(text),
        placeholder: optional(text),
      })(v, p);
      const f = v as { value: unknown; none?: string; choices?: { value: string }[] };
      // `null` means "none", so it needs `none` to name it; text is one of the choices.
      if (f.value === null ? f.none === undefined : typeof f.value === "string" && !(f.choices ?? []).some((c) => c.value === f.value)) fail(`${p}.value`);
      break;
    }
    case "money": {
      object({
        ...base,
        type: literal("money"),
        value: (x, at) => (x === null ? undefined : object({ minor: safeInteger, currency: currencyCode })(x, at)),
        currency: currencyCode,
        currencies: optional(array(currencyCode)),
        placeholder: optional(text),
      })(v, p);
      // An amount is in the field's currency, or one the person may pick.
      const f = v as { value: { currency: string } | null; currency: string; currencies?: string[] };
      if (f.value && f.value.currency !== f.currency && !(f.currencies ?? []).includes(f.value.currency)) fail(`${p}.value.currency`);
      if (f.currencies && (f.currencies.length > 200 || new Set(f.currencies).size !== f.currencies.length)) fail(`${p}.currencies`);
      break;
    }
    case "number": {
      object({
        ...base,
        type: literal("number"),
        value: (x, at) => (x === null ? undefined : number(x, at)),
        decimals: optional(decimals),
        unit: optional(unitText),
        min: optional(number),
        max: optional(number),
        placeholder: optional(text),
      })(v, p);
      const f = v as { value: number | null; min?: number; max?: number };
      if (f.min !== undefined && f.max !== undefined && f.min > f.max) fail(`${p}.max`);
      if (f.value !== null && ((f.min !== undefined && f.value < f.min) || (f.max !== undefined && f.value > f.max))) fail(`${p}.value`);
      break;
    }
    default:
      fail(p);
  }
};
const filter = object({
  id: text,
  label: text,
  icon: optional(text),
  options: array(
    object({
      value: text,
      label: text,
      dot: optional(dot),
      count: optional(number),
      section: optional(text),
    }),
  ),
  selected: array(text),
  group: optional(bool),
  groupDisabled: optional(text),
  default: optional(object({ values: array(text), label: text })),
});
const dialog: Schema = (v, p) =>
  object({
    id: text,
    title: text,
    description: optional(text),
    children: array(node),
    actions,
    wide: optional(bool),
    resizable: optional(bool),
    facts: optional(facts),
  })(v, p);
/**
 * A page sidebar (`ui.page-sidebar`): at most `MAX_SIDEBAR_ITEMS` items with unique ids, and a
 * `selected` id that is one of them.
 */
const pageSidebar: Schema = (v, p) => {
  object({
    id: text,
    title: optional(text),
    items: array(
      object({
        id: text,
        title: text,
        icon: optional(text),
        count: optional(union(number, display)),
        dot: optional(dot),
        hue: optional(hue),
        actions: optional(array(text)),
        facts: optional(facts),
      }),
    ),
    selected: optional(text),
    actions,
    add: optional(action),
    reorder: optional(bool),
  })(v, p);
  const s = v as { items: { id: string }[]; selected?: string };
  if (s.items.length > MAX_SIDEBAR_ITEMS) fail(`${p}.items`);
  const ids = s.items.map((it) => it.id);
  if (new Set(ids).size !== ids.length) fail(`${p}.items`);
  if (s.selected !== undefined && !ids.includes(s.selected)) fail(`${p}.selected`);
};
const segmented = object({
  type: literal("segmented"), id: text, value: text, label: optional(text),
  options: array(object({ value: text, label: text, icon: optional(text), tooltip: optional(text) })),
});
const choice = object({
  type: literal("choice"), id: text, value: text, label: text, icon: optional(text),
  options: array(object({ value: text, label: text, description: optional(text), section: optional(text) })),
});
const node: Schema = (v, p) => {
  const base = { type: text };
  const children = array(node);
  const schemas: Record<string, Schema> = {
    stack: object({
      ...base,
      direction: optional(enumeration("row", "column")),
      gap: optional(number),
      children,
    }),
    floating: object({
      ...base,
      mode: enumeration("bar", "panel"),
      subtitle: optional(text),
      actions,
      busy: optional(bool),
      meter: optional(object({ value: number, label: text, detail: optional(text), tone: optional(enumeration("default", "warning", "danger")), busy: optional(bool) })),
      suggestions: optional(array(object({ id: text, label: text, icon: optional(text), group: optional(text), meta: optional(text), metaAt: optional(number) }))),
      children,
    }),
    page: object({
      ...base,
      facts: optional(facts),
      search: optional(object({ placeholder: text, query: optional(text) })),
      controls: optional(array(union(segmented, choice))),
      actions,
      summary: optional(display),
      filters: optional(array(filter)),
      highlight: optional(array(text)),
      children,
      dialog: optional(dialog),
      tagCatalogs: optional(record(tagCatalog)),
      sidebar: optional(pageSidebar),
    }),
    table: object({
      ...base,
      id: text,
      columns: array(column),
      rows: array(row),
      actions,
      bulkActions: actions,
      empty: optional(empty),
      sort: optional(object({ key: text, desc: bool })),
      focus: optional(array(text)),
      lastFocus: optional(array(text)),
      overflow: optional(enumeration("hide", "scroll")),
      layoutVersion: optional(number),
      sections: optional(sections),
      groupAdd: optional(action),
      tagOpen: optional(action),
      reorder: optional(bool),
      reorderOnto: optional(text),
      contextSelect: optional(bool),
      paneButtons: optional(bool),
      selectEvents: optional(bool),
      enter: optional(text),
      appearance: optional(enumeration("grid", "document")),
    }),
    list: object({
      ...base,
      id: text,
      items: array(
        object({
          id: text,
          title: text,
          titleStyle: optional(textStyle),
          subtitle: optional(display),
          subtitleMono: optional(bool),
          icon: optional(text),
          dot: optional(dot),
          meta: optional(display),
          metaAt: optional(timestamp),
          actions,
          unread: optional(bool),
          prefix: optional(tag),
          suffix: optional(tag),
          tags: optional(array(tag)),
          current: optional(bool),
          number: optional(text),
          planned: optional(bool),
          railDot: optional(segment),
        }),
      ),
      empty: optional(empty),
      open: optional(action),
      of: optional(text),
      group: optional(text),
      appearance: optional(literal("subject")),
      inset: optional(bool),
    }),
    stats: object({
      ...base,
      items: array(
        object({
          label: text,
          value: display,
          at: optional(timestamp),
          hint: optional(text),
          tone: optional(tone),
        }),
      ),
    }),
    form: object({
      ...base,
      id: text,
      title: optional(text),
      description: optional(text),
      fields: array(field),
      appearance: optional(enumeration("inline", "row")),
    }),
    empty: object({
      ...base,
      title: text,
      description: optional(text),
      icon: optional(text),
    }),
    text: object({ ...base, text: display, tone: optional(tone), mono: optional(bool) }),
    card: (v, p) => {
      object({
        ...base,
        id: optional(text),
        title: optional(text),
        icon: optional(text),
        color: optional(object({ form: text, field: text })),
        description: optional(text),
        tone: optional(tone),
        actions,
        children,
        collapsible: optional(bool),
        boxed: optional(bool),
        open: optional(bool),
        segments: optional(array(segment)),
        descriptionTone: optional(tone),
        descriptionAt: optional(timestamp),
        pinned: optional(array(node)),
      })(v, p);
      // A collapsible card's open state is kept by its id, and its title is what opens it.
      if ((v as any).collapsible) {
        if (!(v as any).id) fail(`${p}.id`);
        if (!(v as any).title) fail(`${p}.title`);
      }
    },
    details: object({
      ...base,
      items: array(
        object({
          label: text,
          value: display,
          mono: optional(bool),
          tone: optional(tone),
        }),
      ),
    }),
    log: object({
      ...base,
      id: text,
      lines: array(
        object({ text, at: optional(timestamp), tone: optional(tone) }),
      ),
      follow: optional(bool),
      empty: optional(text),
    }),
    terminal: object({
      ...base,
      id: text,
      lines: array(text),
      follow: optional(bool),
      empty: optional(text),
    }),
    conversation: object({
      ...base,
      id: text,
      messages: array(
        object({
          role: enumeration("user", "assistant", "tool", "system", "thought"),
          author: optional(text),
          text,
          at: optional(timestamp),
          tool: optional(object({ name: text, detail: optional(text), status: optional(enumeration("running", "done", "failed", "waiting")) })),
        }),
      ),
      empty: optional(text),
      more: optional(action),
      working: optional(bool),
    }),
    timeline: (v, p) => {
      object({
        ...base,
        id: text,
        entries: array(
          object({
            id: text,
            at: timestamp,
            text,
            edited: optional(timestamp),
            author: optional(text),
            title: optional(text),
            actions: optional(array(text)),
          }),
        ),
        actions,
        selected: optional(text),
        empty: optional(empty),
        of: optional(text),
        edit: optional(action),
      })(v, p);
      const ids = (v as any).entries.map((e: { id: string }) => e.id);
      if (new Set(ids).size !== ids.length) fail(`${p}.entries`);
    },
    history: object({
      ...base,
      id: optional(text),
      row: text,
      title: optional(text),
      empty: optional(text),
      created: optional(timestamp),
    }),
    composer: object({
      ...base,
      id: text,
      action,
      placeholder: optional(text),
      single: optional(bool),
      lines: optional(bool),
      key: optional((v: unknown, p: string) => {
        text(v, p);
        if (!/^[a-z0-9]$/.test(v as string)) fail(p);
      }),
      voice: optional(
        object({
          label: optional(text),
          state: optional(enumeration("listening", "holding", "thinking", "speaking", "waiting")),
          hint: optional(text),
          words: optional(text),
          note: optional(object({ text, action: optional(action) })),
          only: optional(bool),
        }),
      ),
    }),
    segmented,
    choice,
    progress: object({
      ...base,
      label: optional(text),
      value: optional((v, p) => {
        number(v, p);
        if ((v as number) < 0 || (v as number) > 1) fail(p);
      }),
      at: optional(timestamp),
      tone: optional(tone),
    }),
    markdown: object({ ...base, text }),
  };
  const schema = Object.hasOwn(schemas, (v as any)?.type)
    ? schemas[(v as any)?.type]
    : undefined;
  if (!schema) fail(`${p}.type`);
  schema!(v, p);
};
function bounded(value: unknown) {
  let count = 0;
  const walk = (v: unknown, depth: number) => {
    if (depth > LIMITS.depth)
      throw new Error(`Protocol complexity limit: nested deeper than ${LIMITS.depth} levels`);
    if (++count > LIMITS.nodes)
      throw new Error(`Protocol complexity limit: more than ${LIMITS.nodes} values`);
    if (v && typeof v === "object") {
      for (const child of Object.values(v)) walk(child, depth + 1);
    } else if (
      v !== null &&
      !["string", "boolean", "number"].includes(typeof v)
    )
      throw new Error("Non-JSON protocol value");
  };
  walk(value, 0);
}
export function validateTree(value: unknown): asserts value is Node {
  bounded(value);
  node(value, "tree");
}
const sortKey = object({ key: text, desc: bool });
const arrangement = object({ order: array(text), grouped: array(text) });
/** A view state (`ViewState`), as plugins report it and hosts send it. */
export const viewState: Schema = object({
  search: optional(text),
  filters: optional(record(array(text))),
  sort: optional(record(union(sortKey, literal(null)))),
  controls: optional(record(text)),
  arrange: optional(arrangement),
  focus: optional(record(array(text))),
  lastFocus: optional(record(array(text))),
  sidebar: optional(record(text)),
});
const viewDeclaration: Schema = object({
  search: optional(bool),
  filters: optional(record(array(text))),
  sort: optional(record(union(sortKey, literal(null)))),
  controls: optional(record(text)),
  arrange: optional(arrangement),
  focus: optional(record(array(text))),
  sidebar: optional(record(union(text, literal(null)))),
  options: optional(object({ filters: optional(record(array(text))), controls: optional(record(array(text))) })),
});
export function validateViewState(value: unknown) {
  bounded(value);
  viewState(value, "view");
}
/** Declared ids: non-empty, at most 256 characters; action ids aren't built-in event names. */
const ids =
  (schema: Schema, reserved: readonly string[] = []): Schema =>
  (v, p) => {
    record(schema)(v, p);
    for (const id of Object.keys(v as object))
      if (!id || id.length > 256 || reserved.includes(id)) fail(`${p}.${id}`);
  };
const shortText: Schema = (v, p) => {
  text(v, p);
  if ((v as string).length > 1000) fail(p);
};
/** A folder in the data folder: relative, `/`-separated, without empty, `.` or `..` parts. */
const dataFolder: Schema = (v, p) => {
  text(v, p);
  const s = v as string;
  if (!s || s.length > HISTORY_LIMITS.path || s.split("/").some((part) => !part || part === "." || part === ".." || part.includes("\0"))) fail(p);
};
const historyDeclaration: Schema = object({
  exclude: optional((v, p) => {
    array(dataFolder)(v, p);
    if ((v as unknown[]).length > HISTORY_LIMITS.exclude) fail(p);
  }),
  snapshots: optional(literal(false)),
});
/** A word of the declared map: a label, a value, an id. */
const word: Schema = (v, p) => {
  text(v, p);
  if ((v as string).length > DECLARED_LIMITS.text) fail(p);
};
const choiceOf: Schema = object({ value: word, label: word });
const rule: Schema = record((v, p) => {
  array(union(word, bool))(v, p);
  if (!(v as unknown[]).length) fail(p);
});
// One rule or a list of them. An empty list, and an empty rule in one, are refused by
// `declarationProblem`, which says why.
const when: Schema = union(rule, array(rule));
const factDeclarations = optional(ids(object({ values: optional(array(choiceOf)), vocabulary: optional(word), label: optional(word), describe: optional(shortText) })));
const purpose: Schema = (v, p) => {
  text(v, p);
  if (!(v as string).trim() || (v as string).length > DECLARED_LIMITS.purpose) fail(p);
};
const vocabularyRef: Schema = (v, p) => {
  object({ vocabulary: word })(v, p);
  if (!(v as { vocabulary: string }).vocabulary) fail(`${p}.vocabulary`);
};
/** A field's choices from a vocabulary: its entries, or with `entryFrom` the values of the entry a fact names; `also` are fixed ones beside them. */
const vocabularyChoices: Schema = (v, p) => {
  object({ vocabulary: word, entryFrom: optional(word), also: optional(array(choiceOf)) })(v, p);
  const ref = v as { vocabulary: string; entryFrom?: string };
  if (!ref.vocabulary) fail(`${p}.vocabulary`);
  if (ref.entryFrom === "") fail(`${p}.entryFrom`);
};
const rowsRef: Schema = (v, p) => {
  object({ rows: word })(v, p);
  if (!(v as { rows: string }).rows) fail(`${p}.rows`);
};
const actionDeclarationFields: Schema = object({
  effect: enumeration("view", "write", "external", "destructive"),
  agent: optional(bool),
  describe: optional(shortText),
  preview: optional(bool),
  revertible: optional(bool),
  revert: optional(bool),
  label: optional(word),
  on: optional(array(word)),
  when: optional(when),
  opens: optional(word),
  alternates: optional(array(word)),
  text: optional(bool),
  confirm: optional(bool),
  adds: optional(word),
});
/** An action's declaration. `revert` is the older spelling of `revertible`: both may be given, but not differently. */
const actionDeclaration: Schema = (v, p) => {
  actionDeclarationFields(v, p);
  const { revertible, revert } = v as { revertible?: boolean; revert?: boolean };
  if (revertible !== undefined && revert !== undefined && revertible !== revert) fail(`${p}.revertible`);
};
const formField: Schema = object({
  agent: optional(bool),
  describe: optional(shortText),
  label: optional(word),
  type: optional(enumeration(...FIELD_TYPES)),
  options: optional(union(array(choiceOf), vocabularyChoices, rowsRef)),
  freeform: optional(bool),
  keys: optional(vocabularyRef),
  values: optional(rowsRef),
  time: optional(bool),
  none: optional(word),
  choices: optional((v, p) => {
    array(object({ value: word, label: word, description: optional(shortText) }))(v, p);
    if ((v as unknown[]).length > RECURRENCE_LIMITS.choices) fail(p);
  }),
  when: optional(when),
  required: optional(bool),
  adds: optional(word),
});
const filterDeclaration: Schema = object({ label: word, options: union(array(choiceOf), vocabularyRef) });
const surfaceDeclaration: Schema = object({
  purpose,
  facts: factDeclarations,
  filters: optional(ids(filterDeclaration)),
  filtersFrom: optional(word),
  controls: optional(ids(filterDeclaration)),
  tables: optional(ids(object({ row: optional(shortText), facts: factDeclarations, forms: optional(array(word)), lists: optional(ids(object({ label: word, item: shortText, describe: optional(shortText) }))) }))),
  forms: optional(array(word)),
  sidebar: optional(object({ id: word, label: word, item: shortText, describe: optional(shortText), facts: factDeclarations, reorder: optional(bool) })),
});
const dialogDeclaration: Schema = object({ title: optional(word), forms: optional(array(word)), submit: optional(array(word)), facts: factDeclarations, agent: optional(bool), describe: optional(shortText) });
const declarations: Schema = object({
  views: record(viewDeclaration),
  history: optional(historyDeclaration),
  actions: ids(actionDeclaration, RESERVED_EVENTS),
  forms: ids(object({ effect: enumeration("view", "write"), agent: optional(bool), fields: optional(ids(formField)), when: optional(when) })),
  purpose: optional(purpose),
  guide: optional((v, p) => {
    text(v, p);
    if (!(v as string).trim() || (v as string).length > DECLARED_LIMITS.guide) fail(p);
  }),
  surfaces: optional(record(surfaceDeclaration)),
  dialogs: optional(ids(dialogDeclaration)),
  vocabularies: optional((v, p) => {
    ids(object({ describe: optional(shortText) }))(v, p);
    if (Object.keys(v as object).length > DECLARED_LIMITS.vocabularies) fail(p);
  }),
});
// The person's own words: as long as they wrote them (a render's limits bound the message).
const vocabularyEntry: Schema = (v, p) => {
  object({ id: text, label: text, values: optional(array(union(text, object({ value: text, label: text })))), freeform: optional(bool), flag: optional(bool), describe: optional(shortText) })(v, p);
  if (((v as { values?: unknown[] }).values?.length ?? 0) > DECLARED_LIMITS.values) fail(`${p}.values`);
};
/** The `vocabularies` message's lists, within `DECLARED_LIMITS`. */
const vocabularies: Schema = (v, p) => {
  record((list, at) => {
    array(vocabularyEntry)(list, at);
    if ((list as unknown[]).length > DECLARED_LIMITS.entries) fail(at);
  })(v, p);
  if (Object.keys(v as object).length > DECLARED_LIMITS.vocabularies) fail(p);
};
/** A plugin's declarations (`Declarations`), as its hello and `declarations` message carry them. */
export function validateDeclarations(value: unknown): asserts value is Declarations {
  bounded(value);
  declarations(value, "declarations");
}
/** An event id or a tag naming one: the host's, at most 128 characters. */
const eventId: Schema = (v, p) => {
  text(v, p);
  if (!v || (v as string).length > 128) fail(p);
};
/** Whether an event result's `data` is JSON within `LIMITS.resultBytes` (undefined: none). */
export function resultDataProblem(data: unknown): string | null {
  if (data === undefined) return null;
  let json: string | undefined;
  try {
    json = JSON.stringify(data);
  } catch {
    json = undefined;
  }
  if (json === undefined) return "its data isn't JSON";
  if (Buffer.byteLength(json) > LIMITS.resultBytes) return `its data is larger than ${LIMITS.resultBytes / 1024} KiB`;
  try {
    bounded(data);
  } catch (error) {
    return protocolReason(error);
  }
  return null;
}
/** Text of at most `max` characters. */
const capped =
  (max: number): Schema =>
  (v, p) => {
    text(v, p);
    if ((v as string).length > max) fail(p);
  };
const LOCATORS = ["row", "form", "field", "timeline", "entry", "list", "item"] as const;
/** An approval preview's mark (`PreviewMark`): a kind, at least one locator, short texts. */
const previewMark: Schema = (v, p) => {
  const id = optional(capped(256));
  const value = optional(capped(PREVIEW_LIMITS.value));
  object({ kind: enumeration("change", "remove", "add"), row: id, column: id, form: id, field: id, timeline: id, entry: id, list: id, item: id, from: value, to: value, note: value })(v, p);
  const m = v as Record<string, unknown>;
  if (!LOCATORS.some((k) => m[k] !== undefined)) fail(p);
};
/** A list of at most `max` items, each `schema`. */
const most =
  (max: number, schema: Schema): Schema =>
  (v, p) => {
    array(schema)(v, p);
    if ((v as unknown[]).length > max) fail(p);
  };
const summaryText = capped(SUMMARY_LIMITS.text);
const summaryIcon = optional(capped(64));
/** A chip of an approval preview's summary (`SummaryChip`). */
const summaryChip: Schema = object({ text: summaryText, label: optional(summaryText), icon: summaryIcon, color: optional(color), will: optional(enumeration("change", "add", "remove")), muted: optional(bool) });
/** A change of a summary (`SummaryChange`): `long` values may be longer. */
const summaryChange: Schema = (v, p) => {
  object({ field: summaryText, kind: enumeration("set", "add", "remove"), icon: summaryIcon, color: optional(color), long: optional(bool) })(v, p);
  const value = optional(capped((v as { long?: boolean }).long ? SUMMARY_LIMITS.long : SUMMARY_LIMITS.text));
  object({ to: value, from: value })(v, p);
};
const summaryRow: Schema = (v, p) => {
  object({ label: optional(summaryText), long: optional(bool), chips: optional(most(SUMMARY_LIMITS.chips, summaryChip)), muted: optional(bool) })(v, p);
  object({ value: capped((v as { long?: boolean }).long ? SUMMARY_LIMITS.long : SUMMARY_LIMITS.text) })(v, p);
};
const summaryGroup: Schema = object({ title: optional(summaryText), rows: most(SUMMARY_LIMITS.rows, summaryRow) });
const summaryChoiceItem: Schema = object({ title: summaryText, ref: optional(capped(32)), suffix: optional(object({ text: capped(64), icon: summaryIcon })), depth: optional((v, p) => {
    count(v, p);
    if ((v as number) > 32) fail(p);
  }) });
/** A choice of a summary (`SummaryChoice`): what was picked in the dialog, and what it reaches. */
const summaryChoice: Schema = object({ question: summaryText, answer: summaryText, description: optional(summaryText), tone: optional(enumeration("danger", "change")), items: optional(most(SUMMARY_LIMITS.items, summaryChoiceItem)), more: optional(count) });
const summarySubject: Schema = object({ title: summaryText, ref: optional(capped(32)), new: optional(bool), context: optional(most(SUMMARY_LIMITS.chips, summaryChip)), details: optional(most(SUMMARY_LIMITS.groups, summaryGroup)) });
/** An approval preview's structured summary (`PreviewSummary`). */
const previewSummary: Schema = object({
  verb: summaryText,
  icon: summaryIcon,
  tone: optional(enumeration("add", "change", "remove", "danger")),
  noun: optional(capped(64)),
  item: optional(capped(64)),
  subjects: most(SUMMARY_LIMITS.subjects, summarySubject),
  changes: most(SUMMARY_LIMITS.changes, summaryChange),
  scope: optional(capped(SUMMARY_LIMITS.long)),
  choices: optional(most(SUMMARY_LIMITS.choices, summaryChoice)),
});
const previewAnswer: Schema = object({ text: optional(capped(PREVIEW_LIMITS.text)), summary: optional(previewSummary), marks: optional(previewMarks), unavailable: optional(shortText) });
function previewMarks(v: unknown, p: string) {
  array(previewMark)(v, p);
  if ((v as unknown[]).length > PREVIEW_LIMITS.marks) fail(p);
}
/**
 * Why an approval preview's answer (`{ text, summary, marks, unavailable }`) isn't one the host
 * takes: prose over `PREVIEW_LIMITS.text` characters, a summary over `SUMMARY_LIMITS`, more than `PREVIEW_LIMITS.marks` marks, a mark without a
 * locator or with text over `PREVIEW_LIMITS.value` characters. Null when it's fine.
 */
export function previewProblem(answer: unknown): string | null {
  try {
    bounded(answer);
    previewAnswer(answer, "preview");
  } catch (error) {
    const reason = protocolReason(error);
    const at = reason.match(/at (preview\S*)/)?.[1] ?? "preview";
    if (at.startsWith("preview.text")) return `its text is longer than ${PREVIEW_LIMITS.text} characters, or isn't text`;
    if (at === "preview.marks") return `it has more than ${PREVIEW_LIMITS.marks} marks, or they aren't a list`;
    if (at.startsWith("preview.summary")) return `${at.slice("preview.".length)} doesn't fit a summary: a verb, subjects (each with a title) and changes (each with a field and a kind: set, add or remove), texts of at most ${SUMMARY_LIMITS.text} characters (${SUMMARY_LIMITS.long} for long values), at most ${SUMMARY_LIMITS.subjects} subjects, ${SUMMARY_LIMITS.changes} changes and ${SUMMARY_LIMITS.chips} chips per subject`;
    if (at.startsWith("preview.marks[")) return `${at.slice("preview.".length)} isn't a mark: it needs a kind (change, remove or add), at least one of row, form, field, timeline, entry, list or item, and from, to and note of at most ${PREVIEW_LIMITS.value} characters`;
    return `it isn't { text, summary, marks } or { unavailable } (${reason})`;
  }
  return null;
}
/** Text cut to `max` characters, the last one an ellipsis. */
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/**
 * The records a result carries (`RecordChange`, per-record history), as the host keeps them: at
 * most `RECORD_LIMITS.records`; each needs a `row` (1–256 characters); `kind` is `change`, `add` or
 * `remove`; `field` is at most 256 characters; `from` and `to` are cut to `RECORD_LIMITS.text`
 * characters with …; `rowTitle` is non-empty text, on one line and cut the same way; `sensitive` is `true` or absent; `revert` is JSON of at most
 * `RECORD_LIMITS.revertBytes`. Unknown keys are dropped. A record that doesn't fit is dropped with
 * a problem saying why; the others are kept. Undefined: none.
 */
export function checkRecords(value: unknown): { records: RecordChange[]; problems: string[] } {
  const records: RecordChange[] = [];
  const problems: string[] = [];
  if (value === undefined) return { records, problems };
  if (!Array.isArray(value)) return { records, problems: ["records isn't a list"] };
  if (value.length > RECORD_LIMITS.records) problems.push(`more than ${RECORD_LIMITS.records} records: the rest were dropped`);
  const id = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= RECORD_LIMITS.id;
  value.slice(0, RECORD_LIMITS.records).forEach((r: unknown, i) => {
    const o = r as Record<string, unknown>;
    const why =
      !o || typeof o !== "object" || Array.isArray(o)
        ? "isn't an object"
        : !id(o.row)
          ? `needs a row of 1–${RECORD_LIMITS.id} characters`
          : o.kind !== undefined && !["change", "add", "remove"].includes(o.kind as string)
            ? "has a kind other than change, add or remove"
            : o.field !== undefined && !id(o.field)
              ? `has a field that isn't 1–${RECORD_LIMITS.id} characters`
              : (o.from !== undefined && typeof o.from !== "string") || (o.to !== undefined && typeof o.to !== "string")
                ? "has a from or to that isn't text"
                : o.rowTitle !== undefined && (typeof o.rowTitle !== "string" || !o.rowTitle.trim())
                  ? "has a rowTitle that isn't text"
                : o.sensitive !== undefined && o.sensitive !== true && o.sensitive !== false
                  ? "has a sensitive that isn't true"
                  : null;
    if (why) return void problems.push(`records[${i}] ${why}`);
    let revert: unknown;
    if (o.revert !== undefined) {
      let json: string | undefined;
      try {
        json = JSON.stringify(o.revert);
      } catch {}
      if (json === undefined) return void problems.push(`records[${i}].revert isn't JSON`);
      if (Buffer.byteLength(json) > RECORD_LIMITS.revertBytes) return void problems.push(`records[${i}].revert is larger than ${RECORD_LIMITS.revertBytes / 1024} KiB`);
      revert = JSON.parse(json);
    }
    records.push({
      row: o.row as string,
      ...(o.rowTitle !== undefined ? { rowTitle: cut((o.rowTitle as string).replace(/\s+/g, " ").trim(), RECORD_LIMITS.text) } : {}),
      ...(o.kind !== undefined ? { kind: o.kind as RecordChange["kind"] } : {}),
      ...(o.field !== undefined ? { field: o.field as string } : {}),
      ...(o.from !== undefined ? { from: cut(o.from as string, RECORD_LIMITS.text) } : {}),
      ...(o.to !== undefined ? { to: cut(o.to as string, RECORD_LIMITS.text) } : {}),
      ...(o.sensitive === true ? { sensitive: true as const } : {}),
      ...(revert !== undefined ? { revert } : {}),
    });
  });
  return { records, problems };
}

/**
 * A plugin's lines (`Line`, capability `ui.lines`) as the host keeps them: at most
 * `LINE_LIMITS.lines`, each with an `id` (1–256 characters, once), a `title` and an `urgency`.
 * `title`, `reason`, `tag`, the note and facts' text are cut to their limits with …; `at` is a
 * finite number; at most `LINE_LIMITS.facts` facts and `LINE_LIMITS.actions` buttons are kept, a
 * button needing an `id` (1–64 characters) and a `label`. Unknown keys are dropped. A line that
 * doesn't fit is dropped with a problem saying why; the others are kept.
 */
export function checkLines(value: unknown): { lines: Line[]; problems: string[] } {
  const lines: Line[] = [];
  const problems: string[] = [];
  if (!Array.isArray(value)) return { lines, problems: ["lines isn't a list"] };
  if (value.length > LINE_LIMITS.lines) problems.push(`more than ${LINE_LIMITS.lines} lines: the rest were dropped`);
  const words = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
  const maybe = (v: unknown) => v === undefined || typeof v === "string";
  const seen = new Set<string>();
  value.slice(0, LINE_LIMITS.lines).forEach((l: unknown, i) => {
    const o = l as Record<string, unknown>;
    const detail = o && typeof o === "object" ? (o.detail as Record<string, unknown> | undefined) : undefined;
    const facts = detail && typeof detail === "object" ? detail.facts : undefined;
    const fact = (f: unknown) => !!f && typeof f === "object" && words((f as { label?: unknown }).label) && typeof (f as { value?: unknown }).value === "string";
    const action = (a: unknown) => {
      const b = a as { id?: unknown; label?: unknown; leaves?: unknown } | null;
      return !!b && typeof b === "object" && typeof b.id === "string" && b.id.length > 0 && b.id.length <= 64 && words(b.label) && (b.leaves === undefined || typeof b.leaves === "boolean");
    };
    const why =
      !o || typeof o !== "object" || Array.isArray(o)
        ? "isn't an object"
        : typeof o.id !== "string" || o.id.length === 0 || o.id.length > LINE_LIMITS.id
          ? `needs an id of 1–${LINE_LIMITS.id} characters`
          : seen.has(o.id)
            ? "has the id of an earlier line"
            : !words(o.title)
              ? "needs a title"
              : !LINE_URGENCIES.includes(o.urgency as Line["urgency"])
                ? `needs an urgency: ${LINE_URGENCIES.join(", ")}`
                : !maybe(o.reason) || !maybe(o.tag) || !maybe(o.screen)
                  ? "has a reason, tag or screen that isn't text"
                  : o.at !== undefined && (typeof o.at !== "number" || !Number.isFinite(o.at))
                    ? "has an at that isn't a time (epoch ms)"
                    : detail !== undefined && (!detail || typeof detail !== "object" || Array.isArray(detail) || !maybe(detail.note) || (facts !== undefined && (!Array.isArray(facts) || !facts.every(fact))))
                      ? "has a detail that isn't { note, facts: [{ label, value }] }"
                      : o.actions !== undefined && (!Array.isArray(o.actions) || !o.actions.every(action))
                        ? "has actions that aren't [{ id, label, leaves }]"
                        : null;
    if (why) return void problems.push(`lines[${i}] ${why}`);
    const id = o.id as string;
    seen.add(id);
    const kept = (facts as { label: string; value: string }[] | undefined)?.slice(0, LINE_LIMITS.facts).map((f) => ({ label: cut(f.label.trim(), LINE_LIMITS.factLabel), value: cut(f.value, LINE_LIMITS.factValue) }));
    const note = typeof detail?.note === "string" && detail.note.trim() ? cut(detail.note.trim(), LINE_LIMITS.note) : undefined;
    const actions = (o.actions as LineAction[] | undefined)?.slice(0, LINE_LIMITS.actions).map((a) => ({ id: a.id, label: cut(a.label.trim(), LINE_LIMITS.actionLabel), ...(a.leaves ? { leaves: true } : {}) }));
    lines.push({
      id,
      title: cut((o.title as string).trim(), LINE_LIMITS.title),
      ...(words(o.reason) ? { reason: cut(o.reason.trim(), LINE_LIMITS.reason) } : {}),
      urgency: o.urgency as Line["urgency"],
      ...(o.at !== undefined ? { at: o.at as number } : {}),
      ...(words(o.tag) ? { tag: cut(o.tag.trim(), LINE_LIMITS.tag) } : {}),
      ...(note !== undefined || kept?.length ? { detail: { ...(note !== undefined ? { note } : {}), ...(kept?.length ? { facts: kept } : {}) } } : {}),
      ...(actions?.length ? { actions } : {}),
      ...(words(o.screen) ? { screen: o.screen } : {}),
    });
  });
  return { lines, problems };
}

/**
 * Lines as people see them, from the ones a plugin sent (`checkLines`): a button stays only while
 * its action is declared and not `destructive` (nothing that deletes or can't be taken back runs
 * from a line; such a button opens the plugin's screen instead, with `leaves`), and `screen` only
 * when it's one of `screens` (unchecked when absent). `problems` says what was dropped.
 */
export function offeredLines(sent: Line[], actions: Declarations["actions"], screens?: string[]): { lines: Line[]; problems: string[] } {
  const problems: string[] = [];
  const lines = sent.map((line) => {
    const name = JSON.stringify(line.id.slice(0, 64));
    const offered = line.actions?.filter((a) => {
      const declared = Object.hasOwn(actions, a.id) ? actions[a.id] : undefined;
      const why = !declared ? "isn't declared in actions" : declared.effect === "destructive" ? "is declared destructive" : null;
      if (why) problems.push(`line ${name} shown without its button: action ${JSON.stringify(a.id)} ${why}`);
      return !why;
    });
    const screen = line.screen !== undefined && (!screens || screens.includes(line.screen)) ? line.screen : undefined;
    if (line.screen !== undefined && screen === undefined) problems.push(`line ${name}: undeclared screen ${JSON.stringify(line.screen.slice(0, 64))}`);
    const { actions: _actions, screen: _screen, ...rest } = line;
    return { ...rest, ...(offered?.length ? { actions: offered } : {}), ...(screen !== undefined ? { screen } : {}) };
  });
  return { lines, problems };
}

/** A voice session or clip id: short, plain. */
const voiceSession: Schema = (v, p) => {
  text(v, p);
  if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(v as string)) fail(p);
};
/** Base64 audio, at most `LIMITS.voiceChunk` characters. */
const voicePcm: Schema = (v, p) => {
  text(v, p);
  const s = v as string;
  if (s.length > LIMITS.voiceChunk || s.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) fail(p);
};
const voiceRate: Schema = (v, p) => {
  number(v, p);
  const r = v as number;
  if (!Number.isInteger(r) || r < LIMITS.voiceRates[0] || r > LIMITS.voiceRates[1]) fail(p);
};
/** Microphone audio from a renderer, checked like the plugin's own (`voice-audio`). */
export function validateVoicePcm(value: unknown) {
  voicePcm(value, "pcm");
}
const serviceCallId: Schema = (v, p) => {
  text(v, p);
  if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(v as string)) fail(p);
};
const serviceId: Schema = (v, p) => {
  text(v, p);
  if (!SERVICE_ID.test(v as string)) fail(p);
};
const serviceMethod: Schema = (v, p) => {
  text(v, p);
  if (!SERVICE_METHOD.test(v as string)) fail(p);
};
/** Why a service call's `params` or its answer's `data` doesn't fit: not JSON, or over `LIMITS.serviceBytes`. */
export function serviceDataProblem(data: unknown): string | null {
  if (data === undefined) return null;
  let json: string | undefined;
  try {
    json = JSON.stringify(data);
  } catch {
    json = undefined;
  }
  if (json === undefined) return "it isn't JSON";
  const bytes = Buffer.byteLength(json);
  return bytes > LIMITS.serviceBytes ? `it is ${bytes} bytes as JSON, over the ${LIMITS.serviceBytes}-byte limit` : null;
}
const serviceData = (key: string): Schema => (v, p) => {
  const problem = serviceDataProblem(v);
  if (problem) throw new Error(`Invalid protocol value at ${p}: ${key} ${problem.replace(/^it /, "")}`);
};
/** Refuses keys other than these: change signals are checked strictly, both ways. */
const only = (keys: string[]): Schema => (v, p) => {
  for (const key of Object.keys(v as object)) if (!keys.includes(key)) fail(`${p}.${key}`);
};
/** A changed id: non-empty text of at most `LIMITS.serviceChangeIdLength` characters. */
const changeId: Schema = (v, p) => {
  text(v, p);
  if ((v as string) === "" || (v as string).length > LIMITS.serviceChangeIdLength) fail(p);
};
/** At most `LIMITS.serviceChangeIds` changed ids. */
const changeIds: Schema = (v, p) => {
  array(changeId)(v, p);
  if ((v as unknown[]).length > LIMITS.serviceChangeIds) fail(p);
};
const changeCaller: Schema = (v, p) => {
  object({
    plugin: (x, q) => (text(x, q), !/^[a-z0-9][a-z0-9-]{0,127}$/.test(x as string) && fail(q)),
    repo: optional((x, q) => (text(x, q), ((x as string) === "" || (x as string).length > 200) && fail(q))),
  })(v, p);
  only(["plugin", "repo"])(v, p);
};
const serviceNotify: Schema = (v, p) => {
  object({ type: literal("service-notify"), service: serviceId, ids: optional(changeIds), caller: optional(changeCaller), call: optional(serviceCallId) })(v, p);
  only(["type", "service", "ids", "caller", "call"])(v, p);
};
/**
 * Why a host `service-change` isn't one a consumer takes (capability `services.changes`), or null:
 * a service id, and either ids (1 to `LIMITS.serviceChangeIds`, each within
 * `LIMITS.serviceChangeIdLength`) or `all: true`, and `yours: true` or nothing; no other keys.
 */
export function serviceChangeProblem(value: unknown): string | null {
  try {
    object({ type: literal("service-change"), service: serviceId, ids: optional(changeIds), all: optional(literal(true)), yours: optional(literal(true)) })(value, "message");
    only(["type", "service", "ids", "all", "yours"])(value, "message");
    const m = value as { ids?: string[]; all?: true };
    if ((m.ids === undefined) === (m.all === undefined) || m.ids?.length === 0) fail("message.ids");
    return null;
  } catch (error) {
    return protocolReason(error);
  }
}

export function validateMessage(
  value: unknown,
): asserts value is PluginMessage {
  bounded(value);
  const v = value as any;
  const schemas: Record<string, Schema> = {
    hello: object({
      type: literal("hello"),
      protocol: number,
      sdk: text,
      capabilities: array(text),
      declarations,
    }),
    ready: object({ type: literal("ready") }),
    prepared: object({
      type: literal("prepared"),
      requestId: text,
      ready: bool,
      reason: optional(text),
    }),
    render: object({ type: literal("render"), surface: text, instance: text, tree: node }),
    view: object({ type: literal("view"), surface: text, instance: text, view: viewState, refused: optional(text) }),
    declarations: object({ type: literal("declarations"), declarations }),
    vocabularies: object({ type: literal("vocabularies"), vocabularies }),
    result: (v, p) => {
      // `records` are checked on their own (`checkRecords`): records that don't fit are dropped, never the result.
      object({ type: literal("result"), id: eventId, handled: bool, error: optional(text), data: any, records: any, conflict: optional(object({ value: any })), unchanged: optional(bool) })(v, p);
      if (resultDataProblem((v as { data?: unknown }).data)) fail(`${p}.data`);
      if (resultDataProblem((v as { conflict?: { value?: unknown } }).conflict?.value)) fail(`${p}.conflict.value`);
    },
    preview: (v, p) => {
      object({ type: literal("preview"), id: eventId })(v, p);
      previewAnswer(v, p);
    },
    badge: object({
      type: literal("badge"),
      value: union(text, number, literal(null)),
    }),
    // Lines are checked on their own (`checkLines`): a line that doesn't fit is dropped, never the plugin.
    lines: object({ type: literal("lines"), lines: any }),
    toast: object({
      type: literal("toast"),
      text,
      tone: optional(enumeration("default", "success", "error")),
      action: optional(
        object({
          id: text,
          label: text,
          payload: optional(any),
          key: optional((v: unknown, p: string) => {
            text(v, p);
            if (!TOAST_KEY.test(v as string)) fail(p);
          }),
        }),
      ),
      event: optional(eventId),
    }),
    clipboard: object({ type: literal("clipboard"), text, event: optional(eventId) }),
    navigate: object({
      type: literal("navigate"),
      screen: text,
      select: optional(text),
      plugin: optional(text),
      event: optional(eventId),
    }),
    moveOn: object({ type: literal("moveOn"), row: text, event: optional(eventId) }),
    secret: (v, p) => {
      object({
        type: literal("secret"),
        requestId: text,
        op: enumeration("get", "has", "set", "delete"),
        name: secretName,
        value: optional(text),
      })(v, p);
      const m = v as { op: string; value?: string; requestId: string };
      if (!m.requestId || m.requestId.length > 128) fail(`${p}.requestId`);
      if ((m.op === "set") !== (m.value !== undefined)) fail(`${p}.value`);
      if (m.value !== undefined && (m.value === "" || Buffer.byteLength(m.value) > LIMITS.secretBytes)) fail(`${p}.value`);
    },
    "voice-audio": object({ type: literal("voice-audio"), session: voiceSession, clip: voiceSession, pcm: voicePcm, rate: voiceRate, last: optional(bool) }),
    "voice-duck": object({ type: literal("voice-duck"), session: voiceSession, on: bool }),
    "voice-flush": object({ type: literal("voice-flush"), session: voiceSession }),
    "voice-end": object({ type: literal("voice-end"), session: voiceSession }),
    "voice-standby": (v, p) => {
      const m = v as { on?: unknown; surface?: unknown; composer?: unknown; label?: unknown };
      if (m?.on !== true) return object({ type: literal("voice-standby"), on: literal(false) })(v, p);
      object({ type: literal("voice-standby"), on: literal(true), surface: text, composer: text, label: text })(v, p);
      for (const key of ["surface", "composer", "label"] as const) {
        const s = m[key] as string;
        if (!s || s.length > (key === "label" ? 60 : 256)) fail(`${p}.${key}`);
      }
    },
    "voice-call": object({ type: literal("voice-call"), session: voiceSession }),
    "service-call": object({ type: literal("service-call"), id: serviceCallId, service: serviceId, method: serviceMethod, params: optional(serviceData("params")) }),
    "service-result": (v, p) => {
      const m = v as { ok?: unknown };
      if (m?.ok === true) object({ type: literal("service-result"), id: serviceCallId, ok: literal(true), data: optional(serviceData("data")) })(v, p);
      else
        object({
          type: literal("service-result"),
          id: serviceCallId,
          ok: literal(false),
          error: object({ code: enumeration(...SERVICE_ERRORS), message: (x, q) => (text(x, q), (x as string).length > 1000 && fail(q)) }),
        })(v, p);
    },
    "service-notify": serviceNotify,
    "tag-search": (v, p) => {
      const short = (most: number): Schema => (x, q) => (text(x, q), (x as string).length > most && fail(q));
      object({ type: literal("tag-search"), id: eventId, values: optional(array(short(1000))), label: optional(short(TAG_SEARCH_LIMITS.label)), note: optional(short(TAG_SEARCH_LIMITS.note)) })(v, p);
      if (((v as { values?: unknown[] }).values?.length ?? 0) > TAG_SEARCH_LIMITS.values) fail(`${p}.values`);
    },
  };
  const schema = Object.hasOwn(schemas, v?.type) ? schemas[v?.type] : undefined;
  if (!schema) fail("message.type");
  schema!(value, "message");
}
export function validateEventPayload(value: unknown) {
  if (Buffer.byteLength(JSON.stringify(value ?? null)) > 64 * 1024)
    throw new Error("Event payload limit");
  bounded(value ?? null);
}

/** Why a plugin message was refused, short enough for the plugin's crash screen. Field paths can
 *  contain plugin-chosen keys, so the reason is capped. */
export function protocolReason(error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error);
  return reason.length > 200 ? `${reason.slice(0, 199)}…` : reason;
}
