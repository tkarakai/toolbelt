import { test, expect } from "bun:test";
import { protocolReason, resultDataProblem, validateTree, validateMessage, validateViewState } from "../src/shared/validation";
const table = (cell: unknown) => ({
  type: "table",
  id: "test",
  columns: [{ key: "x", title: "X" }],
  rows: [{ id: "a", cells: { x: cell } }],
});
test("decorated cells and nested renderer values reject React-crashing objects", () => {
  for (const cell of [
    { text: {} },
    {},
    { text: "okay", chips: [{}] },
    { text: "okay", tags: [{ text: {} }] },
    { text: "okay", spark: ["bad"] },
    { text: "okay", dot: { color: {} } },
  ])
    expect(() => validateTree(table(cell))).toThrow();
  expect(() =>
    validateTree(
      table({ text: "fine", chips: ["one"], spark: [1, 2], dot: "success" }),
    ),
  ).not.toThrow();
});
test("dots can be a rainbow", () => {
  for (const dot of ["rainbow", { color: "rainbow", label: "Each value its own color" }])
    expect(() => validateTree(table({ text: "Status", dot }))).not.toThrow();
  for (const dot of ["rainbows", { color: "rainbows" }]) expect(() => validateTree(table({ text: "Status", dot }))).toThrow();
});
test("fields and nested action options are checked", () => {
  expect(() =>
    validateTree({
      type: "form",
      id: "x",
      fields: [
        {
          type: "select",
          id: "x",
          label: "X",
          value: "a",
          options: [{ label: {}, value: "a" }],
        },
      ],
    }),
  ).toThrow();
  expect(() =>
    validateTree({
      type: "page",
      children: [],
      actions: [{ id: "a", label: {} }],
    }),
  ).toThrow();
  expect(() =>
    validateTree({ ...table("fine"), bulkActions: [{ id: "a", label: {} }] }),
  ).toThrow();
});
test("protocol metadata, unknown nodes, deep trees and non-finite values reject", () => {
  expect(() =>
    validateMessage({
      type: "hello",
      protocol: 3,
      sdk: "test",
      capabilities: [{}],
    }),
  ).toThrow();
  expect(() =>
    validateTree({ type: "arbitrary-html", html: "<script>" }),
  ).toThrow();
  let node: unknown = { type: "text", text: "hi" };
  for (let i = 0; i < 40; i++) node = { type: "stack", children: [node] };
  expect(() => validateTree(node)).toThrow();
  expect(() => validateTree(table(Infinity))).toThrow();
});
test('inherited object names and out-of-range dates cannot bypass runtime validation',()=>{expect(()=>validateTree({type:'constructor'})).toThrow();expect(()=>validateMessage({type:'constructor'})).toThrow();expect(()=>validateTree({type:'stats',items:[{label:'date',value:'bad',at:1e100}]})).toThrow()});

test("group summary column keys are optional strings", () => {
 const tree = (column: unknown) => ({...table("fine"),rows:[{id:"a",cells:{x:"fine"},group:[{label:"Group",summary:{label:"Total",value:"42",column}}]}]});
 for (const column of [undefined,"x","missing"]) expect(()=>validateTree(JSON.parse(JSON.stringify(tree(column))))).not.toThrow();
 for (const column of [12,{},null]) expect(()=>validateTree(tree(column))).toThrow();
});

test("toolbar controls only accept segmented choices with text explanations", () => {
 const control = {type:"segmented", id:"scope", label:"Scope", value:"work", options:[{value:"work",label:"Work",tooltip:"Commands you started"}]};
 expect(() => validateTree({type:"page", controls:[control], children:[]})).not.toThrow();
 expect(() => validateTree(control)).not.toThrow();
 for (const invalid of [
  {...control, type:"text"},
  {...control, label:{}},
  {...control, options:[{value:"work",label:"Work",tooltip:{}}]},
  {...control, value:false},
 ]) expect(() => validateTree({type:"page", controls:[invalid], children:[]})).toThrow();
 expect(() => validateTree({type:"page",controls:{},children:[]})).toThrow();
});
test("column layout fields and table overflow are checked", () => {
  const withColumn = (column: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ ...table("fine"), columns: [{ key: "x", title: "X", ...column }], ...extra });
  for (const column of [
    { width: 120, minWidth: 40, maxWidth: 300, shrink: 1, resizable: false, reorderable: true },
    { width: "content" },
    { grow: true },
    { grow: 2 },
    { fold: true },
  ])
    expect(() => validateTree(withColumn(column))).not.toThrow();
  expect(() => validateTree(withColumn({}, { overflow: "scroll", layoutVersion: 2 }))).not.toThrow();
  for (const column of [{ width: "auto" }, { width: -1 }, { grow: "yes" }, { minWidth: Infinity }, { shrink: -1 }, { reorderable: 1 }, { fold: "yes" }])
    expect(() => validateTree(withColumn(column))).toThrow();
  expect(() => validateTree(withColumn({}, { overflow: "wrap" }))).toThrow();
});
test("split-button alternatives are one level of plain actions", () => {
  const page = (action: unknown) => ({ type: "page", actions: [action], children: [] });
  const alt = { id: "review", label: "Review first", icon: "eye", key: "r", confirm: "Sure?" };
  expect(() => validateTree(page({ id: "update", label: "Update", menu: [alt] }))).not.toThrow();
  expect(() => validateTree(page({ id: "update", label: "Update", menu: [{ ...alt, menu: [] }] }))).toThrow();
  expect(() => validateTree(page({ id: "update", label: "Update", menu: [{ ...alt, checked: true }] }))).toThrow();
  expect(() => validateTree(page({ id: "update", label: "Update", checked: true, menu: [alt] }))).toThrow();
  expect(() => validateTree(page({ id: "update", label: "Update", menu: [{ id: "x" }] }))).toThrow();
  expect(() => validateTree(page({ id: "update", label: "Update", menu: {} }))).toThrow();
});
test("navigate messages name a screen and optionally an item", () => {
  expect(() => validateMessage({ type: "navigate", screen: "queue" })).not.toThrow();
  expect(() => validateMessage({ type: "navigate", screen: "queue", select: "job-1" })).not.toThrow();
  expect(() => validateMessage({ type: "navigate" })).toThrow();
  expect(() => validateMessage({ type: "navigate", screen: "queue", select: 3 })).toThrow();
});
test("refused trees say which limit or field was wrong", () => {
  let deep: unknown = { type: "text", text: "leaf" };
  for (let i = 0; i < 40; i++) deep = { type: "stack", children: [deep] };
  expect(() => validateTree(deep)).toThrow("nested deeper than 32 levels");
  const wide = { type: "list", id: "l", items: Array.from({ length: 20_000 }, (_, i) => ({ id: String(i), title: "x" })) };
  expect(() => validateTree(wide)).toThrow("more than 50000 values");
  expect(() => validateTree(table({ text: {} }))).toThrow("Invalid protocol value at tree.");
  expect(protocolReason(new Error("short"))).toBe("short");
  expect(protocolReason(new Error("x".repeat(500))).length).toBe(200);
});

const form = (field: unknown) => ({ type: "form", id: "f", fields: [field] });
test("rich fields check their values", () => {
  const good = [
    { type: "textarea", id: "d", label: "D", value: "# hi", markdown: true, rows: 6 },
    { type: "datetime", id: "w", label: "W", value: "" },
    { type: "datetime", id: "w", label: "W", value: "2026-02-28" },
    { type: "datetime", id: "w", label: "W", value: "2026-11-20T09:05" },
    { type: "datetime", id: "w", label: "W", value: "", placeholder: "No due date", autofocus: true, presets: [{ label: "Later", value: "2026-11-20T18:00" }, { label: "Friday", value: "2026-11-20" }] },
    { type: "select", id: "s", label: "S", value: "a", options: [{ value: "a", label: "A" }], indent: true },
    { type: "color", id: "c", label: "C", value: "teal" },
    { type: "combobox", id: "t", label: "T", value: "x", options: [{ value: "1", label: "One", sub: "#1" }], freeform: true },
    { type: "tags", id: "l", label: "L", value: [{ key: "p", value: "High" }, { key: "f" }], keys: [{ key: "p", label: "Priority", color: "orange", values: ["High"] }, { key: "f", label: "Flag", flag: true }] },
  ];
  for (const f of good) expect(() => validateTree(form(f))).not.toThrow();
  const bad = [
    { type: "textarea", id: "d", label: "D", value: "", rows: 0 },
    { type: "datetime", id: "w", label: "W", value: "2026-02-30" },
    { type: "datetime", id: "w", label: "W", value: "2026-11-20T24:00" },
    { type: "datetime", id: "w", label: "W", value: "2026-11-20T10:00", time: false },
    { type: "datetime", id: "w", label: "W", value: "", presets: [{ label: "Never", value: "" }] },
    { type: "datetime", id: "w", label: "W", value: "", time: false, presets: [{ label: "Later", value: "2026-11-20T18:00" }] },
    { type: "datetime", id: "w", label: "W", value: "", presets: [{ label: "Bad", value: "2026-02-30" }] },
    { type: "text", id: "w", label: "W", value: "", autofocus: "yes" },
    { type: "text", id: "w", label: "W", value: "", indent: 1 },
    { type: "color", id: "c", label: "C", value: "magenta" },
    { type: "combobox", id: "t", label: "T", value: "x", options: [{ value: 1, label: "One" }] },
    { type: "tags", id: "l", label: "L", value: [{ key: "zzz" }], keys: [{ key: "p", label: "P" }] },
    { type: "tags", id: "l", label: "L", value: [{ key: "p" }, { key: "p" }], keys: [{ key: "p", label: "P" }] },
    { type: "tags", id: "l", label: "L", value: [], keys: [{ key: "p", label: "P" }, { key: "p", label: "Q" }] },
  ];
  for (const f of bad) expect(() => validateTree(form(f))).toThrow();
});
test("timelines check their entries", () => {
  const tree = {
    type: "timeline",
    id: "updates",
    entries: [
      { id: "1", at: 1_700_000_000_000, text: "**Started**", edited: 1_700_000_100_000, author: "you", title: "Kickoff", actions: ["edit"] },
      { id: "2", at: 1_700_000_200_000, text: "Done" },
    ],
    actions: [{ id: "edit", label: "Edit", key: "e" }, { id: "delete", label: "Delete", tone: "destructive", confirm: "Delete?" }],
    selected: "1",
    empty: { title: "No updates" },
  };
  expect(() => validateTree(tree)).not.toThrow();
  expect(() => validateTree({ ...tree, entries: [] })).not.toThrow();
  expect(() => validateTree({ ...tree, entries: [tree.entries[0], tree.entries[0]] })).toThrow();
  expect(() => validateTree({ ...tree, entries: [{ id: "1", text: "no time" }] })).toThrow();
  expect(() => validateTree({ ...tree, entries: [{ id: "1", at: 1, text: 5 }] })).toThrow();
});
test("detail items can be Markdown and carry a target", () => {
  const table = (details: unknown[]) => ({ type: "table", id: "t", columns: [{ key: "x", title: "X" }], rows: [{ id: "a", cells: { x: "A" }, details }] });
  expect(() => validateTree(table([{ label: "", value: "# Hi", markdown: true, target: "u1", actions: [{ id: "edit", label: "Edit" }] }]))).not.toThrow();
  expect(() => validateTree(table([{ label: "x", value: "y", markdown: "yes" }]))).toThrow();
  expect(() => validateTree(table([{ label: "x", value: "y", target: 1 }]))).toThrow();
});
test("tables accept sections, reorder, select events and unread rows", () => {
  const tree = {
    type: "table",
    id: "t",
    columns: [{ key: "x", title: "X" }],
    rows: [{ id: "a", cells: { x: "A" }, group: "inbox", unread: true }],
    sections: [{ id: "inbox", label: "Inbox", empty: "Nothing new" }, { id: "settled", label: "Settled", collapsed: true, order: "fixed", dropLabel: "Settle", dropIcon: "check" }, { id: "snoozed", label: "Snoozed", order: false }],
    reorder: true,
    selectEvents: true,
  };
  expect(() => validateTree(tree)).not.toThrow();
  expect(() => validateTree({ ...tree, sections: [{ id: "x", label: "X", order: "random" }] })).toThrow();
  expect(() => validateTree({ ...tree, rows: [{ id: "a", cells: { x: "A" }, unread: "yes" }] })).toThrow();
  expect(() => validateTree({ type: "list", id: "l", items: [{ id: "1", title: "T", unread: true }] })).not.toThrow();
  expect(() => validateTree({ type: "list", id: "l", items: [{ id: "1", title: "T", current: true }] })).not.toThrow();
  expect(() => validateTree({ type: "list", id: "l", items: [{ id: "1", title: "T", current: "yes" }] })).toThrow();
  expect(() => validateTree({ type: "list", id: "l", items: [{ id: "n", title: "T", number: "3.", planned: true, actions: [{ id: "make", label: "Make now" }] }] })).not.toThrow();
  expect(() => validateTree({ type: "list", id: "l", items: [{ id: "n", title: "T", planned: "yes" }] })).toThrow();
});
test("sections nest up to MAX_SECTION_DEPTH levels, with ids unique in the table", () => {
  const table = (sections: unknown) => ({ type: "table", id: "t", columns: [{ key: "x", title: "X" }], rows: [{ id: "a", cells: { x: "A" }, group: "snoozed" }], sections });
  const sub = { id: "snoozed", label: "Snoozed", empty: "Nothing snoozed", collapsed: true, order: "fixed", dropLabel: "Snooze", dropIcon: "alarm-clock" };
  expect(() => validateTree(table([{ id: "progressing", label: "Progressing", sections: [{ id: "working", label: "Working" }, sub] }, { id: "settled", label: "Settled", sections: [] }]))).not.toThrow();
  expect(() => validateTree(table([{ id: "progressing", label: "Progressing", sections: [{ ...sub, sections: [{ id: "deeper", label: "Deeper" }] }] }]))).not.toThrow();
  // Ten levels are fine; an eleventh is refused where it starts.
  const chain = (n: number, at = 1): unknown => ({ id: `s${at}`, label: `S${at}`, ...(at < n && { sections: [chain(n, at + 1)] }) });
  expect(() => validateTree(table([chain(10)]))).not.toThrow();
  expect(() => validateTree(table([chain(11)]))).toThrow(`sections${"[0].sections".repeat(10)}[0]`);
  expect(() => validateTree(table([{ id: "a", label: "A", sections: [{ id: "b", label: "B", sections: [{ id: "a", label: "A again" }] }] }]))).toThrow("sections[0].sections[0].sections[0].id");
  expect(() => validateTree(table([{ id: "progressing", label: "Progressing", sections: [{ ...sub, order: "random" }] }]))).toThrow();
  expect(() => validateTree(table([{ id: "progressing", label: "Progressing", sections: { id: "x", label: "X" } }]))).toThrow();
  expect(() => validateTree(table([{ id: "snoozed", label: "Snoozed" }, { id: "progressing", label: "Progressing", sections: [sub] }]))).toThrow("sections[1].sections[0].id");
  expect(() => validateTree(table([{ id: "progressing", label: "Progressing", sections: [sub, sub] }]))).toThrow();
  expect(() => validateTree(table([{ id: "inbox", label: "Inbox" }, { id: "inbox", label: "Inbox again" }]))).toThrow("sections[1].id");
});
test("filters can group and declare a default selection", () => {
  const page = (filter: Record<string, unknown>) => ({ type: "page", children: [], filters: [{ id: "status", label: "Status", options: [{ value: "inbox", label: "Inbox" }], selected: ["inbox"], ...filter }] });
  expect(() => validateTree(page({ group: true, default: { values: ["inbox"], label: "Ongoing" } }))).not.toThrow();
  expect(() => validateTree(page({ group: false, groupDisabled: "Up to 10 levels" }))).not.toThrow();
  expect(() => validateTree(page({ group: "yes" }))).toThrow();
  expect(() => validateTree(page({ default: { values: "inbox", label: "Ongoing" } }))).toThrow();
  expect(() => validateTree(page({ default: { values: [] } }))).toThrow();
});
test("rows can stand in for another row, tables take drops onto rows, and toolbars a choice", () => {
  const table = (extra: Record<string, unknown>, row: Record<string, unknown> = {}) => ({ type: "table", id: "t", columns: [{ key: "x", title: "X" }], rows: [{ id: "c1@inbox", cells: { x: "Parent" }, context: "1", children: [{ id: "2", cells: { x: "Child" } }], ...row }], reorder: true, ...extra });
  expect(() => validateTree(table({ reorderOnto: "Make it a subtask" }))).not.toThrow();
  expect(() => validateTree(table({}, { context: 1 }))).toThrow();
  expect(() => validateTree(table({ reorderOnto: true }))).toThrow();
  const page = (control: Record<string, unknown>) => ({ type: "page", children: [], controls: [{ type: "choice", id: "subtasks", label: "Subtasks", value: "off", options: [{ value: "off", label: "Off" }, { value: "own", label: "Stay in their own group", section: "Subtask hierarchy", description: "Parents show as context" }], ...control }] });
  expect(() => validateTree(page({}))).not.toThrow();
  expect(() => validateTree(page({ label: undefined }))).toThrow();
  expect(() => validateTree(page({ options: [{ value: "off" }] }))).toThrow();
});
test("context rows can be selected, rows carry a leading dot, sections a pill and panes buttons", () => {
  const table = (extra: Record<string, unknown>, row: Record<string, unknown> = {}, section: Record<string, unknown> = {}) => ({ type: "table", id: "t", columns: [{ key: "x", title: "X" }], rows: [{ id: "c1@l1=a", cells: { x: "Parent" }, context: "1", group: "l1=a", ...row }], sections: [{ id: "l1=a", label: "a", ...section }], ...extra });
  expect(() => validateTree(table({ contextSelect: true, paneButtons: true }, { dot: { color: "danger", label: "Overdue" } }, { pill: { color: "orange", shade: 0.5 } }))).not.toThrow();
  expect(() => validateTree(table({}, {}, { pill: {} }))).not.toThrow();
  expect(() => validateTree(table({ contextSelect: "yes" }))).toThrow();
  expect(() => validateTree(table({ paneButtons: 1 }))).toThrow();
  expect(() => validateTree(table({}, { dot: "chartreuse" }))).toThrow();
  expect(() => validateTree(table({}, {}, { pill: { color: "chartreuse" } }))).toThrow();
  expect(() => validateTree(table({}, {}, { pill: { shade: 2 } }))).toThrow();
});
test("a heading field can carry a note, and a cell a prefix pill", () => {
  const cell = (prefix: unknown) => ({ type: "table", id: "t", columns: [{ key: "x", title: "X" }], rows: [{ id: "1", cells: { x: { text: "Plan", prefix } } }] });
  expect(() => validateTree(cell({ text: "#12" }))).not.toThrow();
  expect(() => validateTree(cell("#12"))).toThrow();
  const form = (note: unknown) => ({ type: "form", id: "f", appearance: "inline", fields: [{ type: "text", id: "name", label: "Name", value: "Plan", heading: true, note }] });
  expect(() => validateTree(form("#12"))).not.toThrow();
  expect(() => validateTree(form(12))).toThrow();
});
test("a cell and a list item can carry a suffix pill", () => {
  const cell = (suffix: unknown) => ({ type: "table", id: "t", columns: [{ key: "x", title: "X" }], rows: [{ id: "1", cells: { x: { text: "Pay property tax", prefix: { text: "#31" }, suffix } } }] });
  expect(() => validateTree(cell({ text: "2026", icon: "repeat", tooltip: "Yearly on December 10" }))).not.toThrow();
  expect(() => validateTree(cell("2026"))).toThrow();
  expect(() => validateTree(cell({ text: "2026", color: "chartreuse" }))).toThrow();
  const list = (suffix: unknown) => ({ type: "list", id: "focus", items: [{ id: "31", title: "Pay property tax", suffix }] });
  expect(() => validateTree(list({ text: "2026", icon: "repeat" }))).not.toThrow();
  expect(() => validateTree(list(["2026"]))).toThrow();
});
test("lists can open their items, and tags fields their pills", () => {
  const list = (extra: Record<string, unknown>, item: Record<string, unknown> = {}) => ({ type: "list", id: "children", items: [{ id: "rel:2", title: "Write notes", prefix: { text: "#2" }, tags: [{ text: "High", color: "orange" }], ...item }], ...extra });
  expect(() => validateTree(list({ open: { id: "open-task", label: "Open" } }))).not.toThrow();
  expect(() => validateTree(list({ open: "open-task" }))).toThrow();
  expect(() => validateTree(list({}, { tags: "High" }))).toThrow();
  const form = (open: unknown) => ({ type: "form", id: "f", fields: [{ type: "tags", id: "related", label: "Related", value: [], keys: [{ key: "blocks", label: "Blocks" }], open }] });
  expect(() => validateTree(form({ id: "open-related", label: "Open" }))).not.toThrow();
  expect(() => validateTree(form(true))).toThrow();
});
test("a tags field can offer to create a value", () => {
  const form = (create: unknown) => ({ type: "form", id: "f", fields: [{ type: "tags", id: "related", label: "Related", value: [], keys: [{ key: "blocks", label: "Blocks" }], create }] });
  expect(() => validateTree(form({ id: "new-related", label: "New task" }))).not.toThrow();
  expect(() => validateTree(form("new-related"))).toThrow();
});
test("a list item's subtitle can be set in monospace", () => {
  const list = (subtitleMono: unknown) => ({ type: "list", id: "files", items: [{ id: "a", title: "Config", subtitle: "~/.config/toolbelt", subtitleMono }] });
  expect(() => validateTree(list(true))).not.toThrow();
  expect(() => validateTree(list(false))).not.toThrow();
  expect(() => validateTree(list("yes"))).toThrow();
});

test("a list can be inset", () => {
  const list = (inset: unknown) => ({ type: "list", id: "children", inset, items: [{ id: "rel:2", title: "Write notes" }] });
  expect(() => validateTree(list(true))).not.toThrow();
  expect(() => validateTree(list("yes"))).toThrow();
});
test("a list can be drawn as a dialog's subject", () => {
  const list = (appearance: unknown) => ({ type: "list", id: "subject", appearance, items: [{ id: "t42", title: "Renew passport", prefix: { text: "#42" } }] });
  expect(() => validateTree(list("subject"))).not.toThrow();
  expect(() => validateTree(list("hero"))).toThrow();
});
test("a card in a dialog can stay a box", () => {
  const card = (boxed: unknown) => ({ type: "card", id: "under", title: "6 tasks under it", boxed, children: [] });
  expect(() => validateTree(card(true))).not.toThrow();
  expect(() => validateTree(card("yes"))).toThrow();
});
test("a select can be drawn as cards, each option saying what picking it does, in a tone", () => {
  const form = (field: Record<string, unknown>) => ({ type: "form", id: "f", fields: [{ type: "select", id: "subtasks", label: "What happens to them?", value: "keep", options: [{ value: "keep", label: "Keep them", description: "They move to the top level." }, { value: "delete", label: "Delete them too", description: "7 tasks in all.", tone: "danger" }], ...field }] });
  expect(() => validateTree(form({ appearance: "cards" }))).not.toThrow();
  // Descriptions are drawn in a dropdown too.
  expect(() => validateTree(form({}))).not.toThrow();
  expect(() => validateTree(form({ appearance: "segmented" }))).not.toThrow();
  expect(() => validateTree(form({ appearance: "radio" }))).toThrow();
  expect(() => validateTree(form({ options: [{ value: "keep", label: "Keep", tone: "red" }] }))).toThrow();
  expect(() => validateTree(form({ options: [{ value: "keep", label: "Keep", description: 3 }] }))).toThrow();
});
test("a multiple tag key holds several values, each once", () => {
  const form = (value: unknown[], multiple = true) => ({ type: "form", id: "f", fields: [{ type: "tags", id: "related", label: "Related", value, keys: [{ key: "blocks", label: "Blocks", values: ["#3", "#7"], multiple }] }] });
  expect(() => validateTree(form([{ key: "blocks", value: "#3" }, { key: "blocks", value: "#7" }]))).not.toThrow();
  expect(() => validateTree(form([{ key: "blocks", value: "#3" }, { key: "blocks", value: "#3" }]))).toThrow();
  expect(() => validateTree(form([{ key: "blocks", value: "#3" }, { key: "blocks", value: "#7" }], false))).toThrow();
});
test("action keys are one key, or alt/shift before a key or arrow", () => {
  const withKey = (key: string) => ({ type: "page", actions: [{ id: "a", label: "A", key }], children: [] });
  for (const key of ["j", "alt+up", "alt+shift+down", "shift+s", "alt+1"]) expect(() => validateTree(withKey(key))).not.toThrow();
  for (const key of ["up", "jj", "ctrl+a", "cmd+s", "shift+alt+x", "alt+"]) expect(() => validateTree(withKey(key))).toThrow();
});
test("tables accept the document appearance, and tags a shade from 0 to 1", () => {
  const table = (extra: object, cell: object = { text: "A" }) => ({ type: "table", id: "t", columns: [{ key: "x", title: "X" }], rows: [{ id: "a", cells: { x: cell } }], ...extra });
  expect(() => validateTree(table({ appearance: "document" }))).not.toThrow();
  expect(() => validateTree(table({ appearance: "grid" }))).not.toThrow();
  expect(() => validateTree(table({ appearance: "paper" }))).toThrow();
  for (const shade of [0, 0.5, 1]) expect(() => validateTree(table({}, { text: "A", tags: [{ text: "High", color: "orange", shade }] }))).not.toThrow();
  for (const shade of [-0.1, 1.5, "1", Number.NaN]) expect(() => validateTree(table({}, { text: "A", tags: [{ text: "High", color: "orange", shade }] }))).toThrow();
  const tags = (shades: unknown) => ({ type: "form", id: "f", fields: [{ type: "tags", id: "l", label: "L", value: [], keys: [{ key: "p", label: "P", values: ["High", "Low"], shades }] }] });
  expect(() => validateTree(tags({ High: 1, Low: 0 }))).not.toThrow();
  expect(() => validateTree(tags({ High: 2 }))).toThrow();
});
test("cells and list titles take a text style: a tone or hue, bold and italic", () => {
  const table = (style: unknown) => ({ type: "table", id: "t", columns: [{ key: "x", title: "X" }], rows: [{ id: "a", cells: { x: { text: "A", style } } }] });
  const list = (titleStyle: unknown) => ({ type: "list", id: "l", items: [{ id: "1", title: "T", titleStyle, dot: "danger" }] });
  for (const style of [{ color: "danger" }, { color: "violet", bold: true }, { italic: true }, {}]) {
    expect(() => validateTree(table(style))).not.toThrow();
    expect(() => validateTree(list(style))).not.toThrow();
  }
  for (const style of [{ color: "crimson" }, { bold: "yes" }, { italic: 1 }, "danger"]) {
    expect(() => validateTree(table(style))).toThrow();
    expect(() => validateTree(list(style))).toThrow();
  }
});
test("a collapsible card needs an id and a title, and open is a boolean", () => {
  const card = (extra: Record<string, unknown>) => ({ type: "card", children: [{ type: "text", text: "Hi" }], ...extra });
  expect(() => validateTree(card({ id: "guide", title: "Before you start", collapsible: true }))).not.toThrow();
  expect(() => validateTree(card({ id: "guide", title: "Before you start", collapsible: true, open: true }))).not.toThrow();
  expect(() => validateTree(card({ collapsible: false }))).not.toThrow();
  expect(() => validateTree(card({ title: "Before you start", collapsible: true }))).toThrow(/tree\.id/);
  expect(() => validateTree(card({ id: "guide", collapsible: true }))).toThrow(/tree\.title/);
  expect(() => validateTree(card({ id: "guide", title: "", collapsible: true }))).toThrow();
  expect(() => validateTree(card({ id: "guide", title: "T", collapsible: "yes" }))).toThrow();
  expect(() => validateTree(card({ id: "guide", title: "T", collapsible: true, open: 1 }))).toThrow();
});
test("rows can carry a pane of inline forms, composers and editable timelines", () => {
  const pane = [
    {
      type: "form",
      id: "task",
      appearance: "inline",
      fields: [
        { type: "text", id: "name", label: "", value: "Ship it", heading: true },
        { type: "datetime", id: "due", label: "Due", value: "", placeholder: "No due date" },
        { type: "textarea", id: "desc", label: "", value: "", markdown: true, placeholder: "Add a description…" },
      ],
    },
    {
      type: "card",
      id: "updates",
      title: "Updates",
      children: [
        { type: "composer", id: "update", placeholder: "What changed?", action: { id: "add-update", label: "Add update", icon: "send" } },
        { type: "timeline", id: "u", entries: [{ id: "1", at: 1_700_000_000_000, text: "Hi" }], edit: { id: "edit-text", label: "Edit", key: "e" } },
      ],
    },
  ];
  const tree = (row: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    type: "table",
    id: "t",
    columns: [{ key: "x", title: "X" }],
    rows: [{ id: "a", cells: { x: "A" }, ...row }],
    actions: [{ id: "add-update", label: "Add update", focus: "update" }, { id: "note", label: "Note", input: { placeholder: "Say something" } }],
    ...extra,
  });
  expect(() => validateTree(tree({ pane }, { enter: "add-update" }))).not.toThrow();
  expect(() => validateTree(tree({ pane: [] }))).not.toThrow();
  expect(() => validateTree(tree({ pane: [{ type: "nope" }] }))).toThrow();
  expect(() => validateTree(tree({ pane }, { enter: 1 }))).toThrow();
  expect(() => validateTree({ type: "form", id: "f", appearance: "boxed", fields: [] })).toThrow();
  expect(() => validateTree({ type: "form", id: "f", fields: [{ type: "text", id: "n", label: "N", value: "", heading: "yes" }] })).toThrow();
  expect(() => validateTree({ type: "list", id: "l", items: [{ id: "1", title: "T", actions: [{ id: "a", label: "A", input: { placeholder: 1 } }] }] })).toThrow();
  expect(() => validateTree({ type: "list", id: "l", items: [{ id: "1", title: "T", actions: [{ id: "a", label: "A", focus: 3 }] }] })).toThrow();
});
test("composers check their action, line mode and key", () => {
  const composer = { type: "composer", id: "new", action: { id: "add", label: "Add task" }, placeholder: "New task", single: true, key: "n" };
  expect(() => validateTree(composer)).not.toThrow();
  expect(() => validateTree({ type: "composer", id: "new", action: { id: "add", label: "Add" } })).not.toThrow();
  expect(() => validateTree({ ...composer, action: undefined })).toThrow();
  expect(() => validateTree({ ...composer, key: "shift+n" })).toThrow();
  expect(() => validateTree({ ...composer, single: "yes" })).toThrow();
  expect(() => validateTree({ ...composer, lines: true })).not.toThrow();
  expect(() => validateTree({ ...composer, lines: "yes" })).toThrow();
  expect(() => validateTree({ type: "timeline", id: "u", entries: [], edit: { id: 1, label: "Edit" } })).toThrow();
});

test("a floating root checks its mode, header actions and suggestions", () => {
  const composer = { type: "composer", id: "ask", single: true, action: { id: "send", label: "Ask" } };
  const floating = { type: "floating", mode: "bar", subtitle: "Claude Code", busy: true, actions: [{ id: "new", label: "New chat", icon: "square-pen" }], suggestions: [{ id: "s1", label: "What's overdue?", icon: "calendar-clock" }], children: [composer] };
  expect(() => validateTree(floating)).not.toThrow();
  expect(() => validateTree({ ...floating, mode: "panel", children: [{ type: "conversation", id: "c", messages: [] }, composer] })).not.toThrow();
  expect(() => validateTree({ ...floating, mode: "window" })).toThrow();
  expect(() => validateTree({ ...floating, mode: undefined })).toThrow();
  expect(() => validateTree({ ...floating, suggestions: [{ id: "s1" }] })).toThrow();
  expect(() => validateTree({ ...floating, suggestions: [{ id: "t1", label: "Weekly cleanup", icon: "message-square", group: "Continue", metaAt: 1_700_000_000_000 }, { id: "s1", label: "What's overdue?", group: "Try asking", meta: "⌘1" }] })).not.toThrow();
  expect(() => validateTree({ ...floating, suggestions: [{ id: "t1", label: "x", metaAt: "yesterday" }] })).toThrow();
  expect(() => validateTree({ ...floating, suggestions: [{ id: "t1", label: "x", group: 3 }] })).toThrow();
  expect(() => validateTree({ ...floating, busy: "yes" })).toThrow();
  expect(() => validateTree({ ...floating, children: undefined })).toThrow();
});

test("a toast button may carry a ⌘ shortcut the host doesn't own", () => {
  const toast = (key: unknown) => ({ type: "toast", text: "Settled #3", action: { id: "undo", label: "Undo", ...(key === undefined ? {} : { key }) } });
  for (const key of ["cmd+z", "cmd+shift+z", "cmd+u", undefined]) expect(() => validateMessage(toast(key))).not.toThrow();
  for (const key of ["z", "alt+z", "cmd+", "cmd+1", "cmd+alt+z", "shift+cmd+z", "cmd+zz", "cmd+Z", "cmd+c", "cmd+v", "cmd+q", "cmd+w", 3])
    expect(() => validateMessage(toast(key))).toThrow();
});
test("options fields check their items, and tag keys take per-value colors", () => {
  const good = [
    { type: "options", id: "v", label: "Values", value: [] },
    { type: "options", id: "v", label: "Values", value: [{ key: "1", text: "High", color: "red", count: 3 }, { text: "New" }, { key: "2", text: "Low", count: 0 }], colors: true, reorder: true, placeholder: "Add value" },
    { type: "tags", id: "l", label: "L", value: [], keys: [{ key: "p", label: "P", values: ["High"], colors: { High: "red" } }] },
  ];
  for (const f of good) expect(() => validateTree(form(f))).not.toThrow();
  const bad = [
    { type: "options", id: "v", label: "Values", value: [{ key: "1", text: "A" }, { key: "1", text: "B" }] },
    { type: "options", id: "v", label: "Values", value: [{ text: 1 }] },
    { type: "options", id: "v", label: "Values", value: [{ text: "A", color: "magenta" }] },
    { type: "options", id: "v", label: "Values", value: [{ text: "A", count: -1 }] },
    { type: "options", id: "v", label: "Values", value: [{ text: "A", count: 1.5 }] },
    { type: "options", id: "v", label: "Values", value: [], colors: "yes" },
    { type: "tags", id: "l", label: "L", value: [], keys: [{ key: "p", label: "P", colors: { High: "danger" } }] },
  ];
  for (const f of bad) expect(() => validateTree(form(f))).toThrow();
});
test("a duration field holds whole minutes within its bounds, or null when it names none", () => {
  const form = (extra: Record<string, unknown>) => ({ type: "form", id: "f", fields: [{ type: "duration", id: "after", label: "Stall after", value: 4320, ...extra }] });
  expect(() => validateTree(form({}))).not.toThrow();
  expect(() => validateTree(form({ min: 5, max: 43200, presets: [{ value: 60 }, { label: "A day", value: 1440 }] }))).not.toThrow();
  expect(() => validateTree(form({ value: null, none: "Never", presets: [{ value: null }, { value: 1440 }] }))).not.toThrow();
  expect(() => validateTree(form({ value: null }))).toThrow();
  expect(() => validateTree(form({ value: 1.5 }))).toThrow();
  expect(() => validateTree(form({ value: -1 }))).toThrow();
  expect(() => validateTree(form({ value: "3d" }))).toThrow();
  expect(() => validateTree(form({ min: 5000 }))).toThrow();
  expect(() => validateTree(form({ min: 10, max: 5 }))).toThrow();
  expect(() => validateTree(form({ presets: [{ value: null }] }))).toThrow();
  expect(() => validateTree(form({ max: 60, presets: [{ value: 120 }] }))).toThrow();
});
test("a recurrence field holds a valid repeat rule, or null when it names none", () => {
  const rule = { freq: "weekly", interval: 2, byDay: [{ day: "mo" }, { day: "th" }] };
  const form = (extra: Record<string, unknown>) => ({ type: "form", id: "f", fields: [{ type: "recurrence", id: "repeat", label: "Repeats", value: rule, ...extra }] });
  expect(() => validateTree(form({}))).not.toThrow();
  expect(() => validateTree(form({ anchor: "2026-12-10", presets: [{ value: { freq: "monthly", interval: 1 } }, { label: "Yearly", value: { freq: "yearly", interval: 1 } }] }))).not.toThrow();
  expect(() => validateTree(form({ anchor: "2026-12-10T09:30", value: null, none: "Doesn't repeat", placeholder: "Never" }))).not.toThrow();
  expect(() => validateTree(form({ value: null }))).toThrow();
  expect(() => validateTree(form({ value: { freq: "weekly", interval: 0 } }))).toThrow("interval");
  expect(() => validateTree(form({ value: { freq: "weekly", interval: 1, byDay: [{ day: "mo", nth: 2 }] } }))).toThrow("nth");
  expect(() => validateTree(form({ value: "every week" }))).toThrow();
  expect(() => validateTree(form({ anchor: "2026-02-30" }))).toThrow();
  expect(() => validateTree(form({ presets: [{ value: null }] }))).toThrow();
});
test("filter options can name their section", () => {
  const page = (section: unknown) => ({ type: "page", filters: [{ id: "status", label: "Workflow", options: [{ value: "inbox", label: "Inbox" }, { value: "working", label: "Working on", count: 0, ...(section !== undefined && { section }) }], selected: [] }], children: [] });
  expect(() => validateTree(page("Progressing"))).not.toThrow();
  expect(() => validateTree(page(undefined))).not.toThrow();
  expect(() => validateTree(page(3))).toThrow();
});

test("protocol 3 messages: declarations, results, tags and view refusals", () => {
  const declarations = { views: { "screen:a": { search: true, options: { filters: { s: ["a"] }, controls: { m: ["x"] } } } }, actions: { done: { effect: "write", agent: false, describe: "Marks it done" } }, forms: { settings: { effect: "view" } } };
  const hello = (d: unknown) => ({ type: "hello", protocol: 3, sdk: "t", capabilities: [], declarations: d });
  expect(() => validateMessage(hello(declarations))).not.toThrow();
  expect(() => validateMessage({ type: "hello", protocol: 3, sdk: "t", capabilities: [] })).toThrow("message.declarations");
  for (const reserved of ["field", "search", "filter", "filter-arrange", "sort", "select", "reorder", "dialog-close"])
    expect(() => validateMessage(hello({ ...declarations, actions: { [reserved]: { effect: "write" } } }))).toThrow(`message.declarations.actions.${reserved}`);
  expect(() => validateMessage(hello({ ...declarations, actions: { x: { effect: "dangerous" } } }))).toThrow();
  expect(() => validateMessage(hello({ ...declarations, actions: { x: { effect: "write", describe: "x".repeat(1001) } } }))).toThrow();
  expect(() => validateMessage(hello({ ...declarations, forms: { x: { effect: "external" } } }))).toThrow();
  expect(() => validateMessage(hello({ ...declarations, actions: { [""]: { effect: "write" } } }))).toThrow();
  expect(() => validateMessage({ type: "declarations", declarations })).not.toThrow();
  // history: folders to exclude from snapshots, or snapshots: false.
  for (const history of [{}, { exclude: [] }, { exclude: ["cache", "media/thumbs", ".hidden"] }, { snapshots: false }, { exclude: ["x"], snapshots: false }])
    expect(() => validateMessage(hello({ ...declarations, history }))).not.toThrow();
  for (const history of [{ exclude: [""] }, { exclude: ["/abs"] }, { exclude: ["a/../b"] }, { exclude: ["a//b"] }, { exclude: ["trailing/"] }, { exclude: ["."] }, { exclude: ["x".repeat(257)] }, { exclude: Array.from({ length: 65 }, (_, i) => `d${i}`) }, { exclude: "cache" }, { snapshots: true }, "off"])
    expect(() => validateMessage(hello({ ...declarations, history }))).toThrow("message.declarations.history");

  expect(() => validateMessage({ type: "result", id: "e1", handled: true, data: { ids: ["a"] } })).not.toThrow();
  expect(() => validateMessage({ type: "result", id: "e1", handled: false, error: "refused: no" })).not.toThrow();
  expect(() => validateMessage({ type: "result", id: "", handled: true })).toThrow();
  expect(() => validateMessage({ type: "result", id: "e1", handled: "yes" })).toThrow();
  expect(() => validateMessage({ type: "result", id: "e1", handled: true, data: "x".repeat(64 * 1024) })).toThrow("message.data");
  expect(resultDataProblem(undefined)).toBeNull();
  expect(resultDataProblem({ a: 1 })).toBeNull();
  expect(resultDataProblem(() => 1)).toBe("its data isn't JSON");
  expect(resultDataProblem("x".repeat(64 * 1024))).toBe("its data is larger than 64 KiB");

  for (const type of ["toast", "clipboard", "navigate"]) {
    const base = type === "toast" ? { text: "t" } : type === "clipboard" ? { text: "t" } : { screen: "main" };
    expect(() => validateMessage({ type, ...base, event: "e1" })).not.toThrow();
    expect(() => validateMessage({ type, ...base, event: 3 })).toThrow();
  }
  expect(() => validateMessage({ type: "view", surface: "screen:a", instance: "person", view: { sort: { t: null } }, refused: "the plugin refused this view" })).not.toThrow();
  expect(() => validateViewState({ sort: { t: null } })).not.toThrow();
});
test("a card can carry segments and a description tone, and a list item a rail dot", () => {
  const card = (extra: Record<string, unknown>) => ({ type: "card", id: "children", title: "Children", description: "1 of 3 settled", children: [], ...extra });
  expect(() => validateTree(card({ segments: [{ color: "success" }, {}, { hollow: true }], descriptionTone: "warning" }))).not.toThrow();
  expect(() => validateTree(card({ segments: [] }))).not.toThrow();
  expect(() => validateTree(card({ segments: ["success"] }))).toThrow();
  expect(() => validateTree(card({ segments: [{ color: "chartreuse" }] }))).toThrow();
  expect(() => validateTree(card({ descriptionTone: "red" }))).toThrow();
  const list = (railDot: unknown) => ({ type: "list", id: "children", items: [{ id: "rel:2", title: "Write notes", railDot }] });
  expect(() => validateTree(list({ color: "danger" }))).not.toThrow();
  expect(() => validateTree(list({ hollow: true }))).not.toThrow();
  expect(() => validateTree(list("danger"))).toThrow();
  expect(() => validateTree(list({ hollow: "yes" }))).toThrow();
});
test("a tags field can be add-only, and an action can name the key its focus opens", () => {
  const form = (addOnly: unknown) => ({ type: "form", id: "f", fields: [{ type: "tags", id: "related", label: "Related", value: [], keys: [{ key: "parent", label: "Parent" }], addOnly }] });
  expect(() => validateTree(form(true))).not.toThrow();
  expect(() => validateTree(form("yes"))).toThrow();
  const card = (focusKey: unknown) => ({ type: "card", id: "children", title: "Children", children: [], actions: [{ id: "add-child", label: "Add child…", icon: "plus", focus: "related", focusKey }] });
  expect(() => validateTree(card("~parent"))).not.toThrow();
  expect(() => validateTree(card(7))).toThrow();
});
test("a row action can say which side a swipe reveals it on", () => {
  const swiping = (swipe: unknown) => ({ ...table("x"), actions: [{ id: "settle", label: "Settle", icon: "check", swipe }] });
  expect(() => validateTree(swiping("leading"))).not.toThrow();
  expect(() => validateTree(swiping("trailing"))).not.toThrow();
  expect(() => validateTree(swiping("left"))).toThrow();
  expect(() => validateTree(swiping(true))).toThrow();
  // Split-button alternatives are actions too.
  expect(() => validateTree({ ...table("x"), actions: [{ id: "later", label: "Later", menu: [{ id: "later:day", label: "A day", swipe: "up" }] }] })).toThrow();
});
test("a card can pin nodes and time its description; a tags field can dress its Add; a history node can say when its row was made", () => {
  const card = (extra: Record<string, unknown>) => ({ type: "card", id: "updates", title: "Updates", collapsible: true, children: [], ...extra });
  expect(() => validateTree(card({ description: "Last updated", descriptionAt: 1_765_000_000_000 }))).not.toThrow();
  expect(() => validateTree(card({ descriptionAt: "today" }))).toThrow();
  expect(() => validateTree(card({ descriptionAt: 9e15 }))).toThrow();
  expect(() => validateTree(card({ pinned: [{ type: "composer", id: "update", action: { id: "add-update", label: "Add update" } }] }))).not.toThrow();
  expect(() => validateTree(card({ pinned: [{ type: "nope" }] }))).toThrow();
  expect(() => validateTree(card({ pinned: { type: "text", text: "x" } }))).toThrow();
  const form = (add: unknown) => ({ type: "form", id: "f", fields: [{ type: "tags", id: "related", label: "", value: [], keys: [{ key: "parent", label: "Parent" }], addOnly: true, add }] });
  expect(() => validateTree(form({ label: "Add relationship", primary: true }))).not.toThrow();
  expect(() => validateTree(form({}))).not.toThrow();
  expect(() => validateTree(form({ label: 3 }))).toThrow();
  expect(() => validateTree(form({ primary: "yes" }))).toThrow();
  const history = (created: unknown) => ({ type: "history", row: "1", created });
  expect(() => validateTree(history(1_765_000_000_000))).not.toThrow();
  expect(() => validateTree(history("Nov 27"))).toThrow();
});
test("a page can carry tag catalogs, and a tags key can name one with suggestions and what it can't take", () => {
  const page = (extra: Record<string, unknown>, key: Record<string, unknown> = {}) => ({
    type: "page",
    children: [{ type: "form", id: "f", fields: [{ type: "tags", id: "related", label: "Related", value: [], keys: [{ key: "parent", label: "Parent", values: ["#1 A"], ...key }] }] }],
    ...extra,
  });
  const catalogs = { tasks: { details: { "#1 A": { title: "A", prefix: { text: "#1" }, icon: "circle", iconTone: "info", meta: "Dec 9", metaTone: "danger", sub: "To do", tags: [{ text: "High", color: "orange" }], group: "open", search: "notes" } }, groups: [{ id: "open", label: "Open" }] } };
  expect(() => validateTree(page({ tagCatalogs: catalogs }, { catalog: "tasks", suggested: [{ value: "#1 A", reason: "Named here" }], unavailable: { "#1 A": "Already its parent" } }))).not.toThrow();
  expect(() => validateTree(page({ tagCatalogs: { tasks: { details: { x: { iconTone: "red" } } } } }))).toThrow();
  expect(() => validateTree(page({ tagCatalogs: { tasks: { groups: [] } } }))).toThrow();
  expect(() => validateTree(page({}, { suggested: ["#1 A"] }))).toThrow();
  expect(() => validateTree(page({}, { unavailable: { "#1 A": 3 } }))).toThrow();
});

test("typed values (ui.typed-values): where screens show text, each checked", () => {
  const money = { typed: "money", minor: 200000, currency: "EUR" };
  const good = [
    money,
    { typed: "date", date: "2026-12-20" },
    { typed: "date", date: "2026-12-20T15:05", style: "long" },
    { typed: "datetime", at: 1_800_000_000_000, style: "short" },
    { typed: "number", value: -1234.5, decimals: 2 },
    { typed: "quantity", value: 5, unit: "km", decimals: 1, fixed: true },
    { typed: "text", parts: ["Paid ", money, " on ", { typed: "date", date: "2026-12-20" }] },
  ];
  for (const v of good) {
    expect(() => validateTree(table(v))).not.toThrow();
    expect(() => validateTree(table({ text: v, sub: v }))).not.toThrow();
    expect(() => validateTree({ type: "text", text: v })).not.toThrow();
    expect(() => validateTree({ type: "details", items: [{ label: "Amount", value: v }] })).not.toThrow();
    expect(() => validateTree({ type: "stats", items: [{ label: "Total", value: v }] })).not.toThrow();
    expect(() => validateTree({ type: "list", id: "l", items: [{ id: "a", title: "A", subtitle: v, meta: v }] })).not.toThrow();
  }
  const bad = [
    { typed: "money", minor: 1.5, currency: "EUR" },
    { typed: "money", minor: 2 ** 60, currency: "EUR" },
    { typed: "money", minor: 1, currency: "eur" },
    { typed: "money", minor: 1, currency: "EURO" },
    { typed: "money", minor: 1 },
    { typed: "date", date: "2026-02-30" },
    { typed: "date", date: "20/12/2026" },
    { typed: "date", date: "2026-12-20", style: "full" },
    { typed: "datetime", at: Number.NaN },
    { typed: "datetime", at: "2026-12-20" },
    { typed: "number", value: Number.POSITIVE_INFINITY },
    { typed: "number", value: 1, decimals: 11 },
    { typed: "number", value: 1, decimals: 1.5 },
    { typed: "quantity", value: 1, unit: "" },
    { typed: "quantity", value: 1, unit: "x".repeat(33) },
    { typed: "text", parts: [] },
    { typed: "text", parts: Array.from({ length: 33 }, () => "a") },
    // One level deep: a text's parts are strings and plain typed values.
    { typed: "text", parts: [{ typed: "text", parts: ["a"] }] },
    { typed: "text", parts: [{}] },
    { typed: "unknown", value: 1 },
  ];
  for (const v of bad) expect(() => validateTree(table(v)), JSON.stringify(v)).toThrow();
  // Not where text is a name, an id or a label.
  expect(() => validateTree({ type: "table", id: "t", columns: [{ key: "x", title: money }], rows: [] })).toThrow();
  expect(() => validateTree({ type: "list", id: "l", items: [{ id: "a", title: money }] })).toThrow();
});

test("money and number fields: exact values in their range and currency", () => {
  const good = [
    { type: "money", id: "m", label: "Amount", value: null, currency: "USD" },
    { type: "money", id: "m", label: "Amount", value: { minor: -1250, currency: "USD" }, currency: "USD", placeholder: "0.00", description: "Paid" },
    { type: "money", id: "m", label: "Amount", value: { minor: 1250, currency: "EUR" }, currency: "USD", currencies: ["EUR", "HUF"] },
    { type: "number", id: "n", label: "Count", value: null },
    { type: "number", id: "n", label: "Distance", value: 12.5, decimals: 1, unit: "km", min: 0, max: 100 },
  ];
  for (const f of good) expect(() => validateTree(form(f))).not.toThrow();
  const bad = [
    { type: "money", id: "m", label: "Amount", value: null },
    { type: "money", id: "m", label: "Amount", value: null, currency: "XYZW" },
    { type: "money", id: "m", label: "Amount", value: { minor: 1.5, currency: "USD" }, currency: "USD" },
    { type: "money", id: "m", label: "Amount", value: { minor: 1, currency: "EUR" }, currency: "USD" },
    { type: "money", id: "m", label: "Amount", value: 12.5, currency: "USD" },
    { type: "money", id: "m", label: "Amount", value: null, currency: "USD", currencies: ["EUR", "EUR"] },
    { type: "number", id: "n", label: "N", value: "12" },
    { type: "number", id: "n", label: "N", value: Number.NaN },
    { type: "number", id: "n", label: "N", value: 5, min: 10 },
    { type: "number", id: "n", label: "N", value: null, min: 10, max: 1 },
    { type: "number", id: "n", label: "N", value: null, decimals: -1 },
  ];
  for (const f of bad) expect(() => validateTree(form(f)), JSON.stringify(f)).toThrow();
});
