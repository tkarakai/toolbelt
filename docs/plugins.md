# Plugin authoring and updates

A ToolBelt plugin is an independently built Bun program with a runtime manifest. It sends
declarative UI trees; ToolBelt renders them in the main window. What it has for the person
right now, it sends as [lines](#lines), which ToolBelt shows in the menu bar popover. The plugin owns its dependencies, data schema, migrations, assets, helpers, tests and
GitHub releases. The host never builds plugin source or installs its dependencies.

Use [SDK Explorer](https://github.com/tkarakai/toolbelt-sdk-demo) for UI/capability examples,
[Processes](https://github.com/tkarakai/toolbelt-ps) for helper/TUI packaging, and
[Upkeep](https://github.com/tkarakai/toolbelt-upkeep) for background work and safe upgrade
preparation. Each repository documents its own architecture and maintenance commands.

## Lines

Lines are what a plugin has for the person right now: a task that is overdue, an update that
needs a password, a coding agent waiting for an answer (capability `ui.lines`, ToolBelt 0.20.0
or newer). ToolBelt gathers every plugin's lines into one sheet, most pressing first: the menu
bar popover, the number beside the menu bar icon, "For you" on a paired device, and (read-only)
`toolbelt_status` for agents. A plugin without lines shows in the popover only as its icon in the
row of tools.

```ts
ctx.lines([
  {
    id: "41",                       // the id your screens use for the same row or item
    title: "Renew developer certificate",
    reason: "Due yesterday",        // why it's here now
    urgency: "late",                // waiting | late | soon | later
    at: dueAt,                      // optional epoch ms: since when, or due when
    tag: "Release",                 // optional, your own label
    detail: { note: "Expires 9 Dec.", facts: [{ label: "Estimate", value: "20 min" }] },
    actions: [{ id: "work", label: "Work" }, { id: "done", label: "Done" }, { id: "edit", label: "Edit…", leaves: true }],
  },
]);
```

- **Push, don't wait to be asked.** Each `ctx.lines(...)` replaces the plugin's whole set; `[]`
  clears it. Call it when something changes (and once in `start`), not on a timer. It returns
  false and sends nothing on a host without `ui.lines`, so declare the capability optional and
  call it freely. Lines end when the plugin stops.
- **Urgency** is the plugin's claim. `waiting`: something is stopped until the person acts.
  `late`: already a problem (overdue, failing, nearly out of something). `soon`: coming up.
  `later`: when they have a minute. ToolBelt orders by it, and the person chooses what gets in
  (Settings → For You), per plugin too. Send only what's worth a look: at most
  `LINE_LIMITS.lines` (20) are kept.
- **`at`** is shown relative to now beside the reason ("12m", "in 56m"). A `soon` line whose `at`
  has passed is shown as `late` without another message.
- **A closed line** shows `title`, `reason` and `tag`. **Opened**, it also shows `detail` (a short
  note and up to six facts: nothing to fill in) and then its buttons, so nothing runs from a
  line the person hasn't opened.
- **Buttons** (at most three; the first is the main one, pressed by ↵) are declared actions.
  Pressing one sends its `id` as an event with surface `"lines"` and `{ rowId }`: the line's id.
  Handle it like the same action from a screen. An action declared `destructive`, or not
  declared, never shows as a button: nothing that deletes or can't be taken back runs from a
  line.
- **Say what happened with a toast.** The toast sent while handling the event shows on the
  handled line instead of the button's label, and its button (Undo) shows there for as long as a
  toast would. An error toast shows under the line, which stays.
- **`leaves: true`** marks a button that finishes somewhere else: ToolBelt draws it with ↗ and
  keeps the line until the plugin drops it. Use it for anything that needs choices or a
  confirmation: call `ctx.navigate(screen, { select: id })` while handling the event and open
  your own dialog, exactly as if the person had started on that screen. From the popover the
  main window opens there; on a paired device the screen opens on that device. An action that
  brings another app forward (`handoffActions`) is a `leaves` button too.
- **`screen`** names the screen that shows the line's row when it isn't the default one: every
  open line has a link that opens that screen with `id` selected (the stable-id handoff below).
- Text over the limits (`LINE_LIMITS`) is cut with …; a line that doesn't fit (no title, an
  unknown urgency, a repeated id) is dropped and logged, never the others.

Test them with the fake host: `host.lines` is what people see, and
`await host.line("41", "done")` presses a button.

`quickView` and the `quick` surface are gone since ToolBelt 0.20.0: the manifest field is
accepted and ignored, and a `quick` render is never asked for. Remove both when the plugin
requires that host.

### Selecting an item from a line or a link

`ctx.navigate(screen, { select })` and a line's link carry a stable item id to the main screen:
matching list and table items are selected and scrolled into view, opening ancestor rows and
groups where needed. Use the same id for the same thing on every screen and in its line; list
and table collection ids may differ. If the item is absent, the screen keeps its selection and
waits for a matching render. The handoff selects only: it never dispatches a plugin action.

## Create a plugin

Create a Bun TypeScript repository and pin a public SDK archive as a dependency. The
following dependency identifies the currently published SDK; freeze it in `bun.lock`:

```json
{
  "type": "module",
  "dependencies": {
    "@toolbelt/sdk": "https://github.com/tkarakai/toolbelt/releases/download/sdk-v0.2.0-dev.5/toolbelt-sdk-0.2.0-dev.5.tgz"
  }
}
```

Use Bun to install dependencies. Import from `@toolbelt/sdk` and its public subpaths, never
from a ToolBelt checkout or copied SDK files. Keep implementation code in the plugin repo.

```ts
import { definePlugin, type Node } from "@toolbelt/sdk";

let count = 0;
const view = (): Node => ({
  type: "page",
  actions: [{ id: "increment", label: "Increment", key: "i" }],
  children: [{ type: "text", text: `Count: ${count}` }],
});

definePlugin({
  actions: { increment: { effect: "write" } },
  render: {
    "screen:main": view,
  },
  onEvent: (_surface, name, _payload, context) => {
    if (name === "increment") {
      count++;
      context.invalidate();
    }
  },
});
```

`render` produces complete trees for open surfaces, once per open instance (see Views).
`invalidate()` coalesces updates and re-renders every instance; unchanged trees are not resent.
Field/action events let the plugin update its model, while selection, typing and scrolling remain
in the renderer. Use stderr for diagnostics; stdout belongs exclusively to the SDK's JSON-lines
transport.

ToolBelt checks each person's event against the tree their screens show before the plugin gets
it, whether it came from the window, the menu bar or a paired device. An action must be offered
where it was used and not `disabled` (a row action on that row, a bulk action on rows the table
shows, a `target` the row offers), a `field` event needs its form and field and a value of the
field's type, and a payload has only the keys that place sends (`EventPayloads` in the protocol
lists them). Anything else is dropped and logged in the plugin's log with the reason, and the
person sees "That item changed. Try again." Plugins can rely on a person's event naming what their
latest render offered; they still validate it against their data, which may have changed since.
A surface the plugin hasn't rendered accepts no events, and a toast button works for 30 minutes
after the toast was sent. Never put an action's meaning in payload keys of your own: the
renderer sends only the keys listed there.

## Actions, forms and events

Every action id a plugin's trees or toasts use, and every form, is declared once, plugin-wide,
with what it does. ToolBelt reads the declarations to know what an action does (agents acting on a
plugin at `act` ask the person before a change), and refuses a tree that uses anything undeclared. Every event for a
`write`, `external` or `destructive` action, and every field of a `write` form, goes in the
host's change journal: who sent it, the action id or `form.field`, the row ids and the outcome,
never values, titles or result data ([architecture.md](architecture.md#change-journal)).

```ts
definePlugin({
  actions: {
    "new-task": { effect: "view" },                 // opens a dialog in this instance
    done: { effect: "write" },
    snooze: { effect: "write", describe: "Hides the task until the date", preview: true, revertible: true },
    "open-in-editor": { effect: "external" },
    delete: { effect: "destructive" },
    reveal: { effect: "view", agent: false },       // never offered to agents
  },
  forms: {
    "task-draft": { effect: "view" },               // a dialog's fields before Save
    "task-pane": {                                  // saves as it changes
      effect: "write",
      fields: { state: { agent: false, describe: "Use Snooze or Done." } }, // the person's
    },
  },
  render: { /* … */ },
});
```

- **Effects.** `view` changes only the instance that sent it: it opens or closes a dialog,
  expands something, or copies to the clipboard. `write` changes the plugin's data. `external`
  reaches outside the plugin: it opens an app or URL, starts a process, runs an update or sends a
  message. `destructive` deletes, or can't be undone. A form is `view` when it edits a draft or
  only this instance (a dialog before its main action) and `write` when each field saves as it
  changes (a row pane, settings). Secret fields stay human-only whatever their form declares.
- `agent: false` keeps an action from agents whatever access the plugin has; `describe` is one
  line for agents when the label isn't enough (at most 1,000 characters).
- `preview: true` lets the plugin describe an agent's run of the action before the person is
  asked to allow it ("Approval previews" below).
- `revertible: true` lets the person revert the action's records from their history: ToolBelt hands
  a record back to `onRevert` ("History" below). `revert: true` is its older spelling, deprecated
  and still accepted; giving both with different values is refused.
- `fields` on a form keeps single fields for the person: `{ agent: false, describe? }` per field
  id. Agents read such a field as "person only" with its `describe`, can't fill it (refused before
  anything is sent, with the `describe`), and `list_screens` names it as not fillable. The person's
  own edits are unchanged. Use it for a field whose change agents should make through an action,
  such as a workflow state that opens a dialog for some values.
- `fields.<id>.describe` without `agent: false` says to agents what a field they may fill means,
  where its label and values don't: which tag of a tags field makes a row a subtask of another,
  that a value which is another row is named in the person's words for it. The plugin's map gives
  it after what the field takes (`Related (tags, …: Parent (…), Child [~parent] (…). parent makes
  this task a subtask of it, …)`), one line, at most 400 characters; reads and the person's screens
  don't show it. Name tags and options by their ids, which the map prints next to a label that
  differs and which stay when the person renames them. Hosts up to 0.34.0 ignore it.
- All of these are additive: hosts without them ignore the keys (a field stays open to agents there).
- **Which ids.** Every action wherever a tree carries one: page toolbar, table row and bulk
  actions, split-button `menu` alternatives, cards, detail items, dialog buttons, list items and
  `list.open`, a `tags` field's `open`, timeline `edit` and entry actions, composers, floating
  title-bar `actions` and `suggestions`, and toast buttons. A table's actions count even while it
  has no rows. Forms: every `form` node's id, and every `segmented` or `choice` control that isn't
  a view control of its surface (declared in `views`); a control that is one needs no form.
- Built-in event names can't be action ids: `field`, `search`, `filter`, `filter-arrange`,
  `sort`, `select`, `reorder` and `dialog-close` (`RESERVED_EVENTS`).
- `actions` and `forms` may be functions of the context, like `views` (a form per row, actions
  built from configuration). The SDK reads them at the handshake, again after `start` resolves
  (sending them only if they changed, before `ready`) and on `ctx.declare()`.
- **The host rejects a render** that uses an undeclared action or form: that instance shows the
  render error, and the plugin's log says which id and where (`action "mend" (toolbar) isn't
  declared in actions`). A toast whose button isn't declared is shown without the button, and the
  log says so. The SDK's `fakeHost` reports both the same way, so a missing declaration shows up
  in tests and development mode the first time the screen renders.

### Row ids

A row is a row on a screen: a table row, list item, timeline entry or tree node, named by the
`id` the plugin gives it. How a row id maps to the plugin's stored data is up to the plugin; the
host only sees the id. Agents, the change journal and selection all hold on to row ids, so treat
them as a contract:

- **Unique within a tree.** Actions, checked rows and the details drawer find rows by id.
- **Stable.** The same thing keeps the same id across renders, restarts and surfaces (a line
  and the main screen use the same id for the same item). An agent reads a screen and acts on a
  row id seconds later; a journal entry names row ids that must still mean something later.
- **Not reused.** When a record is deleted, don't give its id to a different record later. Use
  the record's own durable id (OnTrack uses its task number), not a position or index.

### Designing actions for agents

Agents take the same paths through a plugin as the person, but every step that isn't `view`
asks the person to approve it. Declarations decide how often they're asked, so design them for
**one approval per logical change**:

- **One id, one meaning.** Give an action a different id wherever it does something different.
  An item that opens a dialog and the dialog's button (or a composer) that makes the change are
  two ids: the opener is `view` and the change is `write`. Don't let the effect depend on the
  payload. For example, `add-update` that writes with `text` but opens a dialog without it would
  ask the person just to open the dialog, and again at its Save.
- **Openers, focus moves and drafts are `view`.** These include opening a dialog, a menu or a
  sheet; moving focus into a drawer (`focus`); filling a dialog's form; switching tabs; copying;
  and showing another screen. The approval belongs to the step that changes data: the dialog's
  main action, the composer's send, or the row action that writes.
- **Never under-declare.** An action declared `view` runs for agents without asking. If any path
  through it changes data, reaches outside the plugin (opens an app or URL, runs a command,
  sends something) or deletes, declare that effect. When one id would need two effects, split
  it.
- **Write handlers refuse what they can't write.** An action declared `write` that gets a payload
  it can't act on (no text, a row that's gone) returns `false` (not handled) instead of opening UI.
- **A form's effect is how it saves.** Dialog drafts are `view`, and their Save is the `write`.
  Fields that save as they change (a row pane, settings) are a `write` form, one approval per
  edit unless the person grants more, so put multi-field edits in a dialog when an agent would
  otherwise be asked once per field.
- **Ask for confirmation sparingly.** `confirm` and `destructive` always ask, even under a grant,
  so reserve them for what's hard to undo. A change with Undo (a toast button) can stay `write`.
- **Keep the person-only steps person-only.** Review steps, terminal and shell actions, and
  anything that hands the person's own judgment to the agent get `agent: false`.
- **Say what it does.** Use `describe` when the label alone doesn't tell an agent the effect or
  the parameters (`"Adds an update; its text is \`text\`"`). Agents see labels, ids, effects
  and `describe` in `read_screen` and `list_screens`. The approval shows `describe` too when a
  preview isn't available.
- **Preview what the person can't see from the row.** Declare `preview: true` on actions whose
  effect depends on the payload or the plugin's state: a workflow move, a time to snooze until, a
  removal that takes values with it, the exact commands an update runs. The person reads the
  plugin's own words before allowing it, and View details marks what changes. Skip it where the
  label and the row already say everything.
- **Close a field, not the form.** When a field's change belongs to dedicated actions (choosing
  some values opens a dialog, so filling it would cost two approvals), declare it
  `fields.<id>.agent: false` with a `describe` naming those actions. ToolBelt already marks
  each field an agent fills in View details (from the value shown to the new one), so ordinary
  fields need nothing.

Test the declarations with `fakeHost`. Assert each id's declared effect, check that every
dialog an action opens renders with only `view` steps until its main action, and check that each
`write` handler returns not handled for a payload it can't write. The host's agent scenarios
(`test/agent-scenarios/`) and plugin development mode with `PREVIEW_AGENTS=1` show the
approvals an agent's flow actually raises; count them for the plugin's main tasks.

### Declaring the interaction map

A plugin in **declared mode** says once what its screens offer and draws its screens from that
(`declarePlugin`, capability `agent.declared-map`, required in the manifest; ToolBelt newer than
0.34.1). ToolBelt computes
the plugin's map for agents from the declaration alone (docs/agent-interface.md, "The interaction
map"), and refuses a render that isn't what was declared, so the map can't say something the
screens don't do. A plugin is in declared mode when its declarations have `surfaces`; it then
declares every screen of its manifest. There is no mixing: a plugin declares everything agents
may use, or nothing.

```ts
export const ui = declarePlugin({
  purpose: "Tasks you manage yourself: an Inbox to review, To do, Working on and Settled.",
  surfaces: {
    "screen:tasks": {
      purpose: "Every task, in a section per state; a task's drawer edits it.",
      filters: { archived: { label: "Archive", options: [{ value: "yes", label: "Archived" }] } },
      filtersFrom: "label-filters",
      tables: {
        tasks: {
          row: "A task, titled by its number and name.",
          facts: { state: { values: ["inbox", "todo", "working", "settled"] }, stalling: { describe: "It is stalled now." } },
          forms: ["pane", "related"],
        },
      },
    },
  },
  actions: {
    "new-task": { effect: "view", label: "New task", on: "toolbar:tasks", opens: "task-new", primary: true },
    accept: { effect: "write", label: "Accept", on: "rows:tasks", when: { state: "inbox" }, describe: "Moves it to To do." },
    snooze: { effect: "view", label: "Schedule…", on: "rows:tasks", when: { state: ["todo", "working"] }, opens: "snooze", alternates: ["snooze:tomorrow"] },
    "snooze:tomorrow": { effect: "write", label: "Tomorrow" },
    delete: { effect: "destructive", label: "Delete", on: "rows:tasks", confirm: "Delete this task?" },
    save: { effect: "write" },
  },
  dialogs: { snooze: { title: "Schedule {task}", forms: ["snooze"], submit: "save" } },
  forms: {
    snooze: { effect: "view", fields: { until: { label: "Until", type: "datetime" } } },
    pane: { effect: "write", fields: { labels: { label: "Labels", type: "tags", keys: { vocabulary: "labels" } } } },
  },
  vocabularies: { labels: { describe: "The person's labels", entries: () => labels().map((l) => ({ id: l.key, label: l.name, values: l.values })) } },
});

definePlugin({ declared: ui, render: { "screen:tasks": () => page() }, onEvent });
```

What is declared:

- **`purpose`**, for the plugin and for each screen: one line for agents, at most 200 characters.
  The plugin's says what it holds; agents read it in the list of plugins, before any map.
  ToolBelt tells agents that what a person asks for goes in the plugin that fits it closest "as
  that plugin keeps such things (its map says how)". Say how where the thing is made: in the
  `describe` of the field that names a new row ("Starting or keeping a list means adding one task named for
  the list, now and empty. A reminder or a note to self is one task too"). Without it a small
  model asked to start a shopping list looks for a shopping plugin, asks whether it should be a
  task or what goes on it, or makes something else (a label). In the plugin's `purpose` the
  same words made a model read screens before the map for unrelated requests.
- **`guide`** (capability `agent.guide`, ToolBelt 0.55.0 or newer): how to work in the plugin,
  for agents, at most 4,000 characters. The map gives it after its own rules, as `How to work in
  <Plugin>, as the plugin says: …`, and ToolBelt tells agents to follow it. It is for what no
  single screen, action or field can say: what kind of thing goes where when the plugin keeps
  several (World: "a card, an account or a policy is never a thing of its own" but an arrangement
  between a person and an organization), the order a new one is recorded in (the things it
  names, then the arrangement, then its terms, as steps of one change), what not to do unasked
  ("record what the person said and nothing more"), and what to ask after a change. That last
  one matters for a person who talks to an assistant: ToolBelt tells agents to end with what
  changed and no offer, except where a plugin's guide says what to ask ("after recording, ask
  one short question naming what such an arrangement usually has and the person didn't say: a
  card its limit, due day and rate"). With it a small local model leads a person through a
  card's details one question at a time; without it the person has to know what to say. Keep it
  to rules that hold for every request, each in a sentence, with the plugin's own words for
  things: a model reads it with every message. What one field takes belongs in that field's
  `describe`.
- **Places.** An action is `on` one or more of `toolbar:<screen>`, `rows:<table>`,
  `bulk:<table>`, `details:<table>` (a row's drawer and its parts), `items:<list>` (each item of
  a [list on a row](#lists-on-a-row)), `page:<screen>` (cards,
  sections, lists, composers on the page) and `dialog:<dialog>`. Table ids are unique in a plugin.
  A list on a page whose id is declared as a table counts as that table's rows.
- **Facts and rules.** A table, a dialog and a screen declare the facts their holder carries:
  a fact with `values` takes one of them, one without is true or false. `when` on an action, a
  form or a field names facts and the values that pass (`{ state: ["todo", "working"], archived:
  false }`); every named fact must pass. `when` may also be a list of such rules, and then the
  holder passes when any one of them does: `when: [{ state: "inbox" }, { state: ["snoozed",
  "settled"], accepted: false }]` is "in the Inbox, or Scheduled or Settled and not accepted". A
  list holds plain rules only, at least one, none of them empty (`Invalid declaration: action
  "accept"'s rule is an empty list: give it at least one rule, or leave when out`); a list of one
  is that rule. There are no expressions, comparisons, negation or nesting: a rule that still
  doesn't fit gets a
  true-or-false fact of its own with a `describe` ("stalling: It is stalled now"). A fact declared
  with `vocabulary` instead of `values` names one entry of that vocabulary by its id (the kind of
  the thing a dialog is about): a field's choices can follow it ([below](#choices-that-follow-a-fact)),
  and no rule can name it, since its values are the person's own words. Rows send their
  facts in `Row.facts`, dialogs in `Dialog.facts`, a page in its `facts`. A true-or-false fact
  left out is false, so a long table sends only the ones that are true (facts count toward a
  render's size limits).
- **Actions**: `label` (a template: `"Clear {count} done"`), `on`, `when`, `opens` (the dialog it
  opens), `alternates` (the other ids on its split button: one level, each with a label), `text`
  (it takes text: a composer's action, a button with `input`), `confirm` (it asks first, always),
  next to `effect`, `agent`, `describe`, `preview` and `revertible` as before. Give one id one
  meaning: an action that asks only sometimes is two ids. `when` works in every place: on
  `rows:<table>` and `details:<table>` it reads the row's facts (a drawer's Clear notes only where
  `noted` is true), on `toolbar:` and `page:` the page's, on `dialog:` the dialog's.
- **Dialogs**: `title` (a template), the `forms` it shows, `submit` (the action that finishes it;
  its label may differ per dialog, so declare the action without one or with a template) and
  `facts`. `submit` may list several actions, each with a `when` over the dialog's facts, of which
  the dialog shows the ones that pass: a Save that asks first only when something would be lost is
  two actions, `save` (`when: { loses: false }`) and `save-losing` (`when: { loses: true },
  confirm: …`), and the map says when finishing the dialog asks. A dialog that differs by what it is for gets an id of its own (`task-new`, `task-edit`).
  `agent: false` keeps a dialog for the person: it is then neither mapped nor checked.
- **Forms and fields**: each field's `label` (a template; the map names a field whose label holds
  a live value by its id), `type` and what it takes: `options` (a list,
  `{ vocabulary }`, or `{ vocabulary, entryFrom }` for [the values of one entry](#choices-that-follow-a-fact)), `freeform`, a tags field's `keys: { vocabulary }` and `values: { rows:
  <table> }` when its values are other rows, `time: false`, `none`, a recurrence field's `choices`
  (`ui.recurrence-choices`), `when`, and `required` (`agent.required-fields`): a question with no
  default, which must have a value before the dialog's button runs. A table lists the
  `forms` of its rows' drawers, a screen the forms on its page.
- **Lists on a row**: a table's `lists`, a tags field's or an action's `adds`, and actions on
  `items:<list>` ([below](#lists-on-a-row)).
- **Filters and controls**: a screen's `filters` and `controls` with their options;
  `filtersFrom: <vocabulary>` for filters made from the person's data, one per entry.
- **Vocabularies**: the person's own words (labels, kinds, rooms). The declaration names each with
  a `describe`; `entries()` reads them now, each `{ id, label, values?, freeform?, flag?,
  describe? }`. The SDK reads them before every render pass and sends them when they changed
  (`vocabularies` message); the host keeps the last ones. Up to 32 vocabularies of 500 entries
  with 1,000 values each (`DECLARED_LIMITS`). The words themselves may be any length: a screen
  that shows a long one is still accepted, and the map clips each at 80 characters
  (`DECLARED_LIMITS.word`), which an agent's words for it still match.

Two ways to make the same change are one too many for an agent: pick one and declare the other
`agent: false`. Prefer a drawer's fields over an Edit dialog.

Rendering from the declaration. The builders draw what was declared, so a screen can't drift
from it: `ui.toolbar(screen, facts)`, `ui.rowActions(table)`, `ui.bulkActions(table)`,
`ui.row(table, { id, cells, facts, … })` (it offers exactly the actions its facts call for),
`ui.form(id, { values, facts, fields })` (the declared fields in order, those whose rule passes;
`fields` adds what is only drawn, such as placeholders, and the whole field for one kept for the
person), `ui.dialog(id, { values, facts, children, submit })` (it draws the submit actions its facts call
for), `ui.filter(screen, id, extra)`, `ui.itemActions(list, values)` (the actions of one item of a
list on a row) and
`ui.action(id, values, extra)` for a single button. How a button is drawn (`icon`, `tone`,
`inline`, `primary`, `group`, `key`, `focus`, `input`) is written in the action's declaration and
kept by the SDK; it isn't sent. `declarePlugin` throws when the declaration doesn't hold together
(a place, table, dialog, form, fact, value or vocabulary it names isn't declared), so a mistake
shows when the plugin loads. `declared` replaces `actions` and `forms` in `definePlugin`; `views`
and `history` stay.

What ToolBelt checks (`declarationProblem` and `renderProblem` in `src/shared/declared.ts`, the
same code `fakeHost` runs):

- When the declaration arrives: every screen of the manifest has a surface, and everything it
  names exists. A plugin that fails this doesn't start (`Invalid declaration: …`).
- Every render of a screen. Exactly as declared: a table's action lists, each row's facts and the
  actions it offers (`row "7" of table "tasks" offers "accept", which its facts (state: "todo")
  don't: declared when state is "inbox"`; a list of rules is quoted as `either (state is "inbox")
  or (state is "snoozed" or "settled", accepted is false)`), the toolbar for the page's facts, bulk actions, a
  dialog's title, facts, forms and submit actions (exactly those whose rule passes its facts), each form's fields (type, label, options, `none` and a recurrence field's `choices`, a tags
  field's keys against the vocabulary now, a select's options against the vocabulary's entries or
  the values of the entry its holder's fact names; a field drawn with an empty label keeps its declared
  one), filters and controls, the forms on a page, and a row's drawer when it is sent: with a
  rule, a drawer offers its action exactly when the row's facts pass it (`the drawer of row "c1"
  of table "chores" doesn't offer "clear-notes", which its facts (noted: true) call for`). One way
  only otherwise: actions in `details:` and `page:` places without a rule, and alternates,
  may be absent, but none may appear that isn't declared there. Every action carries its declared
  label, confirmation and text. A node that holds a declared list's items (`of`) is in a drawer
  of the list's table, and each of its items offers exactly the list's actions (`item "rel:7@parent"
  of list "related" (list "parent") lacks action "unrelate", which the declaration has there`). A
  tags field of a form that saves as it changes is drawn as its Add button (`addOnly`) when
  it declares `adds`. Not checked: what is `agent: false`, fields agents can't fill
  (secrets), and surfaces that aren't screens.
- A render that fails is rejected like one with an undeclared id: the screen shows the error, the
  log names it in full (`Rejected a render of screen:tasks: doesn't match the declaration: …`;
  the screen's own message is cut at 200 characters), and the plugin keeps running.

Test it with `fakeHost`: `host.rejected` lists the renders the host would refuse, `host.invalid`
a declaration it would, and `host.vocabularies` what the plugin last sent. Open every screen and
every dialog in a test, with rows in each state, and expect `host.rejected` to stay empty.

Plugins that don't declare `surfaces` keep working: their map is generated from their screens as
before. That path is temporary and goes when the bundled and first-party plugins are migrated;
after that an undeclared plugin is read-only to agents.

#### Choices that follow a fact

Some choices depend on what the dialog is about: the roles of this contract's kind, the sizes of
this product. Declared as fixed options, such a field has to be declared once for every shape it
can take, each with a rule, and the map says it that many times. With capability
`agent.entry-options` (ToolBelt 0.53.0 or newer) it is declared once: its choices are the values
of one entry of a vocabulary, the entry its holder's fact names.

```ts
dialogs: { term: { title: "Add term", forms: ["term"], submit: "save", facts: { kind: { vocabulary: "kinds", label: "the contract's kind" } } } },
forms: { term: { effect: "view", fields: {
  pays: { label: "Pays", type: "select", options: { vocabulary: "kinds", entryFrom: "kind" }, required: true },
  notice: { label: "Notice by", type: "select", options: { vocabulary: "kinds", entryFrom: "kind", also: [{ value: "0", label: "Either party" }] } },
} } },
vocabularies: { kinds: { describe: "The kinds of contract, each with its roles", entries: () => kinds().map((k) => ({ id: k.id, label: k.name, values: k.roles.map((r, i) => ({ value: String(i + 1), label: r.name })) })) } },
```

- **The fact** is declared with `vocabulary` on every holder that lists the form (the dialog, a
  table for its rows' forms, a screen for the forms on its page). Its value is an entry's id:
  `ui.dialog("term", { facts: { kind: contract.kind }, … })`. What it names must be an entry the
  vocabulary has now (`dialog "term" has fact "kind" = "loan", which is no entry of vocabulary
  "kinds" now`). A holder may leave it out while nothing is picked yet: the field then has none of
  the vocabulary's choices, only its `also`.
- **The field** names the vocabulary and the fact (`entryFrom`). `ui.form("term", { facts })`
  draws it with that entry's values, and the host checks a render against the same entry, so two
  dialogs open at once (the person's and an agent's) may show different entries. `also` are fixed
  choices offered beside the entry's, first; it works with a plain `{ vocabulary }` too. A select
  or a combobox takes it; a filter, a control and a tags field's `keys` don't.
- **The person's changes** arrive as any vocabulary's do: `entries()` is read before every render
  and sent when it changed, so a renamed role is in the vocabulary before the dialog that shows it.
- **The map** says the field once, `Pays (one of the values of the contract's kind in the "kinds"
  in Vocabulary)`, and lists each entry with its values in the vocabulary: `Lease (Landlord [1],
  Tenant [2], Leased [3])`. Give the fact a `label` that reads after "the values of". An agent
  passes a choice by its label or its value, as for any select.
- Older hosts read `{ vocabulary, entryFrom }` as the whole vocabulary and refuse the renders:
  require the capability (the manifest's `capabilities.required`) and the host version.

#### Lists on a row

A row may hold a collection of things that each have an identity and actions of their own: a
task's relations, its updates. Declared as a field's value, such a collection reads as something
to set, and an agent sets it to remove from it, which nothing does. A **list** (capability
`agent.lists`, ToolBelt 0.37.0 or newer) says what it is: it is read as a list, never set; a field
or an action adds items to it; and what removes or edits an item is the item's own action.

```ts
surfaces: { "screen:tasks": { tables: { tasks: {
  row: "A task.",
  forms: ["pane", "task-related"],
  lists: { related: { label: "Related", item: "<relation> → <task>", describe: "Parent makes this task a subtask; a task has one Parent at most." } },
} } } },
forms: { "task-related": { effect: "write", fields: { related: { label: "Related", type: "tags", keys: { vocabulary: "relations" }, values: { rows: "tasks" }, adds: "related" } } } },
actions: { unrelate: { effect: "write", label: "Remove relation", on: "items:related" } },
```

- **`lists`** on a table: per list a `label`, `item` (what one item reads as, a short pattern)
  and an optional `describe` for what the label doesn't say (a limit, what an item means, how to
  move one). List ids are unique in a plugin.
- **`adds: <list>`** on a tags field: the field adds what it is sent to the list and holds
  nothing. In a form that saves as it changes, `ui.form` draws it as its Add button (`addOnly`)
  and each item arrives as its own `field` event, `[{ key, value }]`. In a dialog that creates the
  row it is an ordinary tags field: the items queue there and go with the submit, checked with it.
  An action may declare `adds` too (a composer that appends an update): it is on a row of the
  list's table (`details:` or `rows:`).
- **`on: "items:<list>"`**: the action is offered by every item of the list. The event carries
  `rowId` (the row) and `item` (the item's id). Agents pass `row` and `item`, the item by the
  person's words for it; ToolBelt finds it among all the row's items.
- **Rendering.** The node that holds the items names the list: a `list` with `of: "<list>"` (and
  `group` when the row shows the list as several, one per kind: the item then reads `<group> →
  <title>`), or a `timeline` with `of`. Give each list item `ui.itemActions(list)`. Several nodes
  may hold one list's items.

Handlers: adding an item that is there already is [`{ unchanged: true }`](#events-and-results),
not an error and not a silent success. What the list can't take (a second item where one is the
limit) is `InvalidInput` naming the item in the way and what to do first; never replace an item
silently. For an agent ToolBelt sends the additions on a saved row one at a time and reports each:
added, already there, or failed with the plugin's reason.

### Events and results

`onEvent(surface, name, payload, ctx, event)` gets `event` as `{ id, instance, origin, agent?,
view }`: the event's id, the instance that sent it, `origin` `"person"` (any of the person's
screens) or `"agent"` (an agent acting for them, with its client name in `agent`), and that
instance's `View`. Treat an agent's event as the person acting through it: validate it the same
way, and skip hidden side effects (don't mark something read because an agent opened it).

The SDK answers every event with a `result` once `onEvent` settles, so the plugin never sends one
itself. `onEvent` returns:

- nothing: handled;
- `false`: not handled (the plugin doesn't act on this event);
- `{ data }`: handled, with JSON of at most 64 KiB (`LIMITS.resultBytes`) for whoever sent it,
  such as a created task's id or a started job's id;
- `{ unchanged: true }` (capability `event.unchanged`, ToolBelt 0.37.0 or newer): handled, and
  nothing changed because things were already as the event wanted (the relation was there, the
  task already had that state). ToolBelt tells an agent so ("Already so: … Nothing changed.")
  instead of reporting a change, and records nothing in History. Every change ends one of three
  ways: done, already so, or refused. Return it wherever a write finds nothing to do; a request
  the target can't perform is `InvalidInput` saying what to do instead, never a quiet no-op.
  Hosts without the capability read it as handled.

Records made with `ctx.recorded` while it runs ride with a handled result (`records`; "History"
below).

**An agent's change made from a value it read** (capability `agent.field-expect`, ToolBelt 0.27.0
or newer). An agent's `field` event may carry `expect` (`FieldExpect`): the field's whole value the
change was made from and, for a tags field, `keys`, the tags it sets
([agent-interface.md](agent-interface.md#old-values)). Before calling `onEvent`, the SDK renders the
instance again (without its view applied, building only that row's `lazyPane` drawer) and finds the
field by its form, id and row. When the field no longer holds what `expect` says (`sameFieldValue`:
tags as sets, only `keys`' tags when given; other values as JSON with missing, `null` and `""` alike
and text trimmed), the SDK answers not handled with `error` starting `conflict:` and `conflict: {
value }` (the field's value now; no `value` when the field isn't shown anymore) and doesn't call
`onEvent`. Otherwise `onEvent` gets the payload with, for a tags change whose other tags changed
meanwhile, those other tags as they are now. Events are handled one at a time per plugin, so
nothing the person or another agent sends lands between the check and the handler; writes from the
plugin's own timers can. `render` must not change anything (it already runs for every instance
whenever asked). Plugins need no code for it: a plugin on an older SDK gets the host's check
against the tree it last sent instead.

A thrown error becomes the result's `error` (handled, failed); data that isn't JSON or is too
large becomes an error too, and the host refuses an oversized result the same way. A plugin
without `onEvent` answers every event as not handled. View events the SDK applies are answered
by the SDK (a refused view change is not handled, with why in `error`).

**Finish writing before the result.** Make a change durable in your data folder (written, and
renamed into place if you save by write-then-rename) before `onEvent` returns: the SDK sends the
result when it does, and ToolBelt snapshots the data folder after changes on the assumption that a
reported result is on disk ("History" below). Don't defer the write to a timer or a debounce.

The host waits 10 s (`LIMITS.resultMs`) for a result. A plugin that starts longer work returns
early, with ids in `data`, and reports progress through its screens. Without a result in time
the event settles as "no answer in 10 s (the plugin may still act)". Messages are handled one at
a time, so a slow handler delays the plugin's next events: keep handlers short.

**Tags.** Toasts, clipboard text and navigation sent while a handler runs carry its event's id
(`event` on the `toast`, `clipboard` and `navigate` messages); the SDK adds it. Anything sent
later, from a timer or background work, carries none. The host uses the tag to send navigation
to the screen that acted (see "Navigating to a screen"); toasts and clipboard text go to the
person as before.

### Approval previews

An action declared `preview: true` can describe what an agent's run of it would do, before the
person is asked to allow it. ToolBelt asks only when it will ask the person: not for a change a
write grant covers, not in an autonomous session, and not for `view` actions.

```ts
definePlugin({
  actions: { "snooze:tomorrow": { effect: "write", preview: true } },
  onPreview(surface, name, payload, ctx, event) {
    // Same arguments as onEvent; event.origin is "agent".
    const task = tasks.get(payload.rowId);
    if (!task) return { unavailable: "The task changed; read the screen again." };
    return {
      text: `Snoozes **${task.title}** until *Mon 9:00*; it moves from Inbox to Snoozed.`,
      marks: [{ kind: "change", row: task.id, form: "task", field: "state", from: "Inbox", to: "Snoozed" }],
    };
  },
});
```

- **What it returns.** `{ text, marks? }`, `{ summary, text?, marks? }`; `{ unavailable: reason }`
  when it can't describe this payload; or `null` (no preview for it). A thrown error or a missing `onPreview` is the same as
  unavailable without a reason.
- **Text** is light Markdown: bold, italics, `code`, lists and paragraphs, at most 2,000
  characters (`PREVIEW_LIMITS.text`). Links show as their text; images, headings, tables and HTML
  show as plain text. It may quote values the agent supplied, so the dialog labels it
  "<Plugin> says" under what ToolBelt resolved (the action, plugin, screen, targets, `confirm`
  and the dialog's values); it never replaces them. With a summary the dialog draws the summary
  and not the text (agents and older hosts still get it).
- **Summary** (`PreviewSummary`, capability `agent.preview-summary`, ToolBelt 0.26.0 or newer)
  is the change as data, drawn by ToolBelt as the approval's headline and details:

  ```ts
  summary: {
    verb: "Settle", icon: "circle-check", tone: "change", noun: "tasks",
    subjects: [{ title: "Milk", ref: "#79",
      context: [{ label: "Workflow", text: "Ready", icon: "circle-dot", color: "info", will: "change" }],
      details: [{ title: "Notes", rows: [{ label: "Note", value: "Two litres", long: true }] }] }],
    changes: [{ field: "Workflow", kind: "set", from: "Ready", to: "Settled", color: "success" },
              { field: "Label", kind: "add", to: "Couldn't" }],
    scope: "Stays in Groceries.",
  }
  ```

  `verb` heads it (with a lucide `icon` and a `tone`: `add`, `change`, `remove` or `danger`);
  `subjects` are the items it acts on (their title, `ref` such as `#79`, `new` for an item it
  creates, `context` chips for facts the person recognises them by, with `will` on a chip the
  change touches, and `details` groups of label/value rows shown under Details); `changes` are
  what it sets (`set`, with `from` and `to`), adds or removes, the same for every subject; `noun`
  names several subjects ("2 tasks") and `item` one ("The new task"); `scope` is one closing
  line; `choices` (`agent.summary-choices`, below) are what was picked in the dialog that decides
  how far it reaches. A chip or a details row that says there is none ("No due date") is `muted`; a details
  row may carry `chips` drawn in place of its `value` (a task's labels), with `value` still its
  words. `item`, `muted` and row `chips` are drawn by ToolBelt 0.28.0 or newer; older hosts
  ignore them. Leave `ref` off an item that has no number yet (one being created). Chip and change `color` is a
  tone or hue as table cells use. Limits (`SUMMARY_LIMITS`): 50 subjects, 40 changes, 16 chips
  per subject, 8 groups of 24 rows, texts of 200 characters (`long` values 4,000). Write it from
  the plugin's own data, not the agent's words where you can. The agent's result gets it in
  words ("Settle: #79 Milk", "Workflow → Settled"). On a host without the capability the SDK
  sends it as light Markdown text instead, unless `text` is given, so a plugin returns one answer
  for every host.
- **Marks** (at most 50, `PREVIEW_LIMITS.marks`) point at what changes in the details the
  approval keeps for View details. Each has a `kind` (`change`, `remove` or `add`), at least one
  locator as the screen names things (`row`, with `column` for a cell; `form` and `field`;
  `timeline` and `entry`; `list` and `item`), and optional `from`, `to` and `note` (short display
  text, at most 200 characters each, `PREVIEW_LIMITS.value`). A mark whose `row` is a target
  belongs to that target: its field, entry or item in the target's pane, else its `column` as the
  details item of that column's title, else the whole target. Other marks match wherever the
  targets' panes or the dialog have what they name. Matched marks are outlined in View details
  (amber with `from → to` for a change, red and struck through for a removal, green for an
  addition), and each target line shows "n changes". Marks that match nothing are listed under
  the text when they have `from`, `to` or `note`, and dropped otherwise.
- **Side-effect free.** `onPreview` must not change anything, like probe mode. While it runs, the
  SDK ignores `invalidate`, `badge`, `toast`, `copy`, `navigate`, `declare` and secret writes
  (reads still work), logging each once. Don't change the plugin's data either.
- **Timing.** ToolBelt sends the request as the approval opens and shows "<Plugin> is describing
  this change…" until the answer arrives, waiting at most 2 s. Messages are handled in order, so
  a preview waits behind an event that's still running: keep `onPreview` quick.
- **When there's none.** A timeout, an error, no handler or a decline all show the same line,
  "<Plugin> couldn't describe this change", followed by the action's `describe` when it has one
  and the plugin's reason when it gave one.
- **Afterwards.** A preview isn't journaled; the audit records only that one was shown, never its
  text. The agent's tool result includes the text, so it can say what the person was shown.
- **Answers over the limits** are dropped by the SDK (no preview, and the reason in the plugin's
  log); the host refuses them the same way, costing only that preview.
- **Testing.** `fakeHost(plugin).preview(surface, name, payload, { instance?, agent? })` returns
  the answer, and throws when the plugin sent anything else while describing (a render, toast,
  badge, clipboard text, navigation, declarations or a secret write) or when the answer is over
  the limits. Compare the plugin's own state before and after as well.
- **Protocol.** The host sends `{ type: "preview", id, surface, instance, name, payload?, origin:
  "agent", agent }`; the SDK answers `{ type: "preview", id, text?, summary?, marks?, unavailable? }`
  (`summary` only to a host with `agent.preview-summary`). It's additive: no protocol bump, and
  hosts without previews ignore `preview` in declarations.

### Instances opening and closing

`onOpen(surface, ctx, { instance, origin })` and `onClose(surface, ctx, { instance, origin })`
fire for every instance of a surface: the person's (`origin: "person"`) and each agent's
(`"agent"`). `ctx.open` still lists the surfaces with at least one open instance: it already
lists the surface in `onOpen`, and no longer does in `onClose` once its last instance closed.
Start and stop polling by `ctx.open`, and keep per-instance state (an open dialog, a draft) by
`instance`.

## Views

A surface's search, filters, sort and page controls are its *view*. The SDK owns it: declare the
view controls and where they start, and render from the `view` argument.

```ts
definePlugin({
  views: {
    "screen:tasks": {
      search: true,
      filters: { status: ["open"] },        // filter id → starting selection
      sort: { tasks: { key: "due", desc: false } }, // table id → starting sort (null: unsorted)
      controls: { layout: "list" },         // page control id → starting value
    },
  },
  render: {
    "screen:tasks": (ctx, view) => tasksPage(view.search, view.filters.status, view.sort.tasks),
  },
  onEvent: (surface, name, payload, ctx, { instance }) => { /* actions */ },
});
```

- The SDK applies `search`, `filter`, `filter-arrange` (with `arrange` declared), `sort`,
  `section-focus` (with `focus` declared, see [Section focus](#section-focus)) and
  page-control `field` events (form and field are the control's id) for declared ids. They don't
  reach `onEvent`; `onView(surface, view, ctx)` says the view is about to change, before the
  render, and also fires when an instance opens with a view (a saved one, or an agent's). Events
  for undeclared ids reach `onEvent` as before.
- **Allowed values.** `options: { filters: { status: ["open", "done"] }, controls: { layout:
  ["list", "board"] } }` lists the values a filter or control may take. The SDK refuses a change
  with another value, and drops such values from a saved view instead (a filter whose every
  saved value went falls back to its default).
- **Refusing a change.** `onView` may return `false`: the instance keeps its view (an instance
  opening with a view starts from the defaults instead). For either kind of refusal the SDK
  sends the host `view` with the kept view and `refused` (why), renders again, and answers a
  view event as not handled. The host logs it and tells its listeners, so agents learn their
  view was refused.
- **Sorting.** `sort` with `key: null` returns a table to unsorted, also one that starts sorted:
  the view state holds `null` for it (`sort: { tasks: null }`). The SDK fills `sort` for declared
  tables anywhere on the page: in cards, stacks and the page's dialog.
- The SDK fills the tree from the view: the page's `search.query`, each declared filter's
  `selected`, each declared table's `sort` and each declared control's `value`. Filtering the
  data stays the plugin's: render only what the view lets through.
- **Instances.** Each open instance of a surface has its own view and renders separately; data
  and polling stay per surface (`ctx.open` lists surfaces with any open instance). Every person's
  screen (the window, the popover, paired devices) shares one instance, `PERSON` (`"person"`):
  a filter set on a phone shows in the window. AI agents read through instances of their own
  (`agent:…`) that never change what the person sees. `view.instance` names the instance being
  rendered and `onEvent`'s fifth argument the one that sent an event: keep per-viewer state such
  as an open dialog per instance.
- **The host saves the person's view** in `views.json` in the plugin profile and sends it back
  when the person's instance opens, so plugins don't persist view state themselves. The host can
  also set it (an agent showing the person something, the person's Restore).
- The declaration is the screen's view schema for agents: ids and defaults from it, option
  values from the rendered tree. Keep filter option values and column keys stable.
- **Search serves agents too.** A declared search is the screen's own search for agents:
  `search_screens` asks it beside its word search, and a row an agent names by words that fit no
  title is refused with the first rows it lists ([agent-interface.md](agent-interface.md#reading-surfaces)), as is a
  relation's value (a `tags` key whose values name the screen's rows, `#24 Book a dentist
  appointment` or the title alone) that no value fits: the rows it lists that the key takes.
  Each lookup opens an agent instance with the search (filters cleared for a row's name), reads
  its first render and closes it, waiting at most 3 s. List what the search finds in the order to
  offer it, and put rows found by other means than the words (by meaning) in a section of their
  own so agents can tell; an agent reads such an instance once, so results that arrive later
  belong in that first render (render after a short wait for agent instances, as OnTrack does).
- **View controls from data.** `views` may be a function of the context, read at the handshake
  and again after `start` resolves, so data loaded in `start` needs nothing more. When the data it
  comes from changes later (a filter per label, and the person adds a label), call
  `ctx.declare()`: the SDK reads `views`, `actions` and `forms` again, sends the host the new
  declarations (a `declarations` message) and drops each instance's state for ids no longer
  declared, including filters removed from an arrangement.

Protocol 3 messages: the host sends `open`/`close` with `instance` (and `open` with the view to
start from), `view` to set an instance's view and `event` with `id`, `instance`, `origin` and,
for an agent, `agent`. The plugin sends `hello` with `declarations` (`{ views, actions, forms, history? }`),
`declarations` when they change, `render` with `instance`, `view` when an instance's view changes
or a change was refused (`refused`), `result` once per event, and `toast`, `clipboard` and
`navigate` with the `event` they were sent for. The host refuses to install or start plugins
built for another protocol version; an installed one stays listed as needing an update.

A tree the host can't accept (an invalid node or value, more than the complexity limits, an
undeclared asset, action or form) costs only its instance of the surface: the host logs why in the plugin's log,
shows an error in place of that screen, and shows the plugin's next valid tree for it. The
plugin, its other screens and other instances keep working, so an agent's unfiltered view that
grows too large never breaks the person's. Transport, rate and handshake violations, renders
before `ready` and renders of undeclared surfaces still stop the plugin. A render for an instance
that has closed is ignored.

## Language & region

ToolBelt owns the person's language and region preferences: Settings → Language & region, each
following the Mac until the person picks another. ToolBelt formats amounts, dates, numbers and
quantities in one place: the renderer for what screens show, and the SDK's format functions for
text a plugin writes itself (notifications, lines, files, messages). Both use one implementation
(`src/shared/formats.ts`), so the same value reads the same everywhere.

| Preference | Values | Default with the region |
| --- | --- | --- |
| `region` | a region code (`REGION_CODES`: "US", "HU", "DE", …, "001" for the world) | — |
| `hourCycle` | `"h12"` or `"h23"` | the region's clock |
| `firstDayOfWeek` | 0 (Sunday) … 6 (Saturday) | the region's |
| `measurement` | `"metric"`, `"us"` or `"uk"` (metric, with miles for distance and speed) | the region's |
| `timeZone` | an IANA time zone | the Mac's |
| `currency` | an ISO 4217 code | the region's |
| `language` | `"en"` only for now | — |

**The formatting rule:** the region decides how numbers and dates look (grouping, decimal mark,
date order, the clock); the currency supplies only its symbol and decimals. With a US region,
`{ minor: 200000, currency: "EUR" }` reads "€2,000.00"; with a Hungarian one, USD reads
"2 000,00 USD" (Hungary, Poland and Romania write foreign currencies with their codes). A
currency reads with its local symbol in its home region ("$", "Ft") and with the one known abroad
elsewhere ("US$", "CA$"). The formats are ToolBelt's own tables, not the system's, so they are the
same on macOS and Linux: yen is "¥", never the fullwidth "￥"; months and weekdays are English,
"Dec 20, 2026" in the US and "20 Dec 2026" elsewhere; spaces in numbers are no-break spaces
(U+00A0).

### The preferences in a plugin (`preferences`)

With capability `preferences` (ToolBelt 0.49.0 or newer), declared in the manifest, required or
optional, a plugin gets the effective preferences in `hello` and `{ type: "preferences",
preferences }` whenever they change. It needn't say why it wants them.

```json
"capabilities": { "required": ["ui.core"], "optional": ["preferences", "ui.typed-values"] }
```

```ts
import { definePlugin, formatMoney, formatDateTime } from "@toolbelt/sdk";

definePlugin({
  onPreferences: (preferences, ctx) => ctx.lines(linesFor(preferences)), // screens render again by themselves
  onEvent: (surface, name, payload, ctx) => {
    ctx.toast(`Paid ${formatMoney({ minor: 1250, currency: "USD" }, ctx.preferences)}`);
  },
});
```

- `ctx.preferences` (`Preferences`) is set before `start`. On hosts without the capability and
  for plugins that don't declare it, it is `DEFAULT_PREFERENCES` (US English) at the plugin
  process's time zone, and `onPreferences` never runs.
- **"Today" and times of day follow `preferences.timeZone`,** not the plugin process's zone (which
  is the Mac's, and can differ from the zone the person picked in Settings). `ctx.today()` and
  `localToday(prefs?)` give today's date ("YYYY-MM-DD") there, and the format functions given
  preferences read a moment's date and time there. The SDK keeps the preferences it last received as the default for
  the format functions and `reconcile` when they're called without any, so code outside a handler
  agrees with the screens.
- `onPreferences(preferences, ctx)` runs as soon as ToolBelt says so, also while an event is being
  handled; the SDK then renders every open screen again. Re-send what else the plugin wrote with
  them, such as lines.
- On screens, prefer typed values: ToolBelt formats them and redraws every screen at once when a
  preference changes, without asking the plugin.

### Typed values on screens (`ui.typed-values`)

With capability `ui.typed-values` (ToolBelt 0.49.0 or newer), a typed value can stand where a
screen shows text, and the renderer formats it by the person's preferences. Build them with
`typed`:

| Constructor | Value | US English | Hungarian region |
| --- | --- | --- | --- |
| `typed.money(minor, currency)` | `{ typed: "money", minor, currency }`: whole minor units (cents) of an ISO 4217 currency | €2,000.00 | 2 000,00 EUR |
| `typed.date(date, style?)` | `{ typed: "date", date, style? }`: `YYYY-MM-DD`, or with `THH:MM` a local time | Dec 20, 2026 | 20 Dec 2026 |
| `typed.dateTime(at, style?)` | `{ typed: "datetime", at, style? }`: epoch ms, shown at the person's time zone | Dec 20, 2026, 3:05 PM | 20 Dec 2026, 23:05 |
| `typed.number(value, decimals?)` | `{ typed: "number", value, decimals? }`: up to 3 decimals without `decimals` | 1,234.5 | 1 234,5 |
| `typed.quantity(value, unit, { decimals?, fixed? })` | `{ typed: "quantity", value, unit, decimals?, fixed? }` | 3.11 mi (for 5 km) | 5 km |
| ``typed.text`Paid ${amount} on ${date}` `` | `{ typed: "text", parts }`: text with typed values in it, one level deep | Paid €12.50 on Dec 20, 2026 | |

`style` is `"short"` (the region's numeric pattern: 12/20/2026, 2026. 12. 20.), `"medium"` (the
default) or `"long"` (with the weekday). With capability `ui.date-styles` (ToolBelt 0.50.0 or
newer) three more leave the year out or keep only the month: `"day"` ("Dec 28", "28 Dec"),
`"weekday"` ("Mon, Dec 28", "Mon 28 Dec") and `"month"` ("Dec 2026"; a date-time's time is left
out too). For an older host the SDK formats values in these styles by `ctx.preferences` before it
sends the tree, as it does for every typed value on a host without `ui.typed-values`. Quantities in `UNITS` (mm, cm, m, km, in, ft, yd, mi, g,
kg, oz, lb, ml, l, fl oz, pt, gal, °C, °F, km/h, mph) are converted to the person's measurement
system unless `fixed`; other units show as they are.

Typed values go in: a table cell, a cell's `text` and `sub`; a list item's `subtitle` and `meta`;
a row's `stats` values and a group's `summary` value; a `details` item's `value`; a `stats` item's
`value`; a `text` node's `text`; a page's `summary`. Titles, labels, column headers, ids and
lines stay plain text. Hosts without the capability reject trees that hold typed values: the SDK
formats them by `ctx.preferences` before it sends a tree to such a host, so they degrade to
text in the plugin's own preferences.

Agents read typed values as the person does, with the form that can't be misread beside it:
"€2,000.00 (2000.00 EUR)", "Dec 20, 2026 (2026-12-20)", "Dec 20, 2026, 10:05 PM
(2026-12-20T22:05:00Z)" ([agent-interface.md](agent-interface.md)).

### Money and number fields

With `ui.typed-values`, forms take two more field types. They read what the person types by
their preferences (the region's grouping and decimal mark, a sign or parentheses for negatives,
the currency's decimals), show it formatted once the person leaves the field, and send `field`
with an exact value on leaving it or ↵. Text that can't be read stays, marked, with a hint; Esc
puts the value back; emptying the field sends `null`.

A money field's `null` comes with the currency beside the empty amount, `{ form, field, value:
null, currency }`, and so does picking another currency while the amount is empty, so the plugin
can keep the person's pick: render the field again with that `currency` (and the others in
`currencies`). The host refuses a `currency` the field doesn't offer, one beside an amount, or one
on any other field. ToolBelt 0.49.0 sends nothing when only the currency changes.

| Type | Value | Notes |
| --- | --- | --- |
| `money` | `{ minor, currency }` or `null` | `currency` (required) is the field's; `currencies` lists others the person can pick beside the amount (at most 200). The symbol sits where the region puts it. "(1,234.50)" is -123450 cents. More decimals than the currency has (other than zeros) aren't read. |
| `number` | a number or `null` | `decimals` caps the digits after the mark; `unit` is shown beside it; `min` and `max` bound it. |

Agents set them in plain digits with "." as the decimal mark: "1234.50 EUR" (or
`{ amount: "1234.50", currency: "EUR" }`, `{ minor: 123450, currency: "EUR" }`), and "12.5". The
host refuses a value outside the field's currencies or range before the plugin hears it.

### Format functions

The SDK exports the formatting the renderer uses, pure and taking the preferences (any object
with the fields they read):

```ts
formatMoney(amount: Money, prefs): string                    // "€2,000.00"
parseMoney(text: string, currency: string, prefs): number | null // minor units, or null
formatNumber(value: number, prefs, decimals?): string
parseNumber(text: string, prefs, decimals?): number | null
formatDate(date: string, prefs, style?: DateStyle): string    // "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM"
formatDateTime(at: number, prefs, style?: DateStyle): string  // epoch ms at prefs.timeZone
formatTime(at: number, prefs, seconds?): string
formatMonthDay(date, prefs, long?): string                     // "Dec 28", "28 Dec"; date: parts or "YYYY-MM-DD"
formatWeekdayDate(date, prefs, withYear?): string             // "Mon, Dec 28", "Mon 28 Dec"
formatMonth({ year, month }, long?): string                    // "Jan 2027", "January 2027"
formatTimeOfDay(hour, minute, prefs): string                   // "3:05 PM", "15:05"
formatDay(at: number, prefs, now?): string                     // "Dec 28", with the year when not this year's
formatStamp(at: number, prefs, now?): string                   // "3:05 PM" today, "Mon 3:05 PM", "Nov 20, 3:05 PM"
stamp(at, now?, prefs?) / fullStamp(at, prefs?): string        // formatStamp; "Friday, November 20, 2026 at 2:03 PM"
localToday(prefs?, now?): string                               // today, "YYYY-MM-DD", at prefs.timeZone
localDateParts(date: string): DateParts | null                 // "YYYY-MM-DD[THH:MM]" as parts
monthName(month, short?) / weekdayName(day, short?): string    // "December" / "Dec", "Sunday" / "Sun"
formatQuantity({ value, unit, decimals?, fixed? }, prefs): string
formatTyped(value: TypedValue, prefs): string                 // and formatTree(tree, prefs)
plainTyped(value: TypedValue): string                         // "2000.00 EUR", "2026-12-20"
```

`CURRENCIES`, `CURRENCY_CODES` and `currencyOf(code)` are the ISO 4217 table (code, name,
decimals, symbol), the single source for currencies; `REGIONS`, `REGION_CODES` and `regionOf`
the region formats; `UNITS` and `convertQuantity` the units. `relative(at, now, prefs?)` takes
preferences too.

### Testing

`fakeHost(plugin, { preferences })` says hello with `DEFAULT_PREFERENCES` (UTC) or those, and
`host.preferences(change)` changes them as Settings does (`ctx.preferences`, `onPreferences`, a
new render). `host.shown(surface)` is the tree as the person reads it, typed values formatted;
`host.currentPreferences` the preferences now. `preferences: null` is a plugin whose manifest
doesn't declare the capability. To test an older host, say hello without `ui.typed-values`.

## Floating plugins

A floating plugin (capability `ui.floating`, ToolBelt 0.7.0 or newer) has a window over the main
screen instead of, or besides, screens: an in-app chat, a scratchpad, a timer. Declare it in the
manifest and require the capability:

```json
"screens": [],
"floating": { "shortcut": "k" },
"capabilities": { "required": ["ui.core", "ui.composer", "ui.floating"], "optional": [] }
```

`screens` may be empty for a floating plugin; it then has no place in the sidebar's tool list,
nor does a floating plugin whose screens are all settings screens
([screens and their roles](#screens-and-their-roles)).
Floating plugins have their own group in the sidebar, Floating, below the tools, in install
order. `shortcut` is one lowercase letter: ⌘ and that letter opens and focuses the
window from anywhere in the window except Settings, and wins over a screen tab's ⌘ shortcut with
the same letter. Letters ToolBelt keeps for itself (A, B, C, F, H, M, O, Q, V, W, X, Z) are refused.

The plugin renders the `floating` surface, whose tree is a `floating` node:

```ts
render: {
  floating: () => ({
    type: "floating",
    mode: chat.length ? "panel" : "bar",
    subtitle: "Claude Code",
    busy: working,
    actions: [{ id: "new-chat", label: "New chat", icon: "square-pen" }],
    suggestions: [{ id: "ask-overdue", label: "What's overdue?", icon: "calendar-clock" }],
    children: [
      ...(chat.length ? [{ type: "conversation", id: "chat", messages: chat }] : []),
      { type: "composer", id: "ask", single: true, placeholder: "Ask…", action: { id: "ask", label: "Ask" } },
    ],
  }),
},
```

- **`mode: "bar"`** draws an ask bar: the first `composer` child becomes the bar's input (↵
  sends it as usual, with `{ composer, text }`), `suggestions` show above it while it's focused
  and empty (↑/↓ choose, ↵ or a click sends the suggestion's `id` as an action), and other
  children show above the input. Consecutive suggestions with the same `group` show under it as a
  heading (say "Continue" for recent chats, then "Try asking"); `meta` shows at a suggestion's
  right, or `metaAt` a moment relative to now (ToolBelt 0.7.1; older hosts ignore all three).
- **`mode: "panel"`** draws a title bar (the plugin's icon and name, `subtitle`, `actions` as
  icon buttons that send their action ids, and minimize) with the children below it. A
  `conversation`, `log` or `terminal` child takes the space that's left; otherwise the children
  scroll like a page (settings, lists, cards). A last `composer` child floats over the bottom
  either way, as a raised tray with a send button, and the content scrolls under it. A
  conversation's questions show their `at` as a compact time ("14:03", "Mon 14:03", "Nov 20,
  14:03"; the full date on hover), on the first of a run, and each answer its own above it.
  Under each question, everything up to
  the last tool call or thought (tool calls, thoughts, what the agent said between them) folds
  into one line, "Worked for 1m 28s" (from the question's `at` to the answer's), with the answer
  below as plain text; it stays open, shimmering, while the agent works. Every fold opens and
  closes with its height animated. Consecutive calls to one
  tool are one step in plain words ("Read 3 screens") that opens to each call's line and
  `detail`. With capability `ui.conversation-steps` (older hosts refuse these, so test for it) a
  conversation can say `working`, messages can be `thought`s (their `at` gives "Thought for 4s"),
  and a tool's `status` is `running`, `done`, `failed` or `waiting` (for the person's approval,
  shown in amber); without them the host reads the state from the tool's line. A plugin that
  leaves out older messages gives the conversation `more` (capability `ui.conversation-more`;
  older hosts refuse it, so test for it), an action drawn as a button above the
  first message ("Show 40 earlier messages"); when the earlier messages arrive the list keeps its
  place. A floating window's `meter` (capability `ui.floating-meter`; older hosts
  refuse it) draws a small ring before the actions, in the title bar and the ask bar: `value`
  (0–1) fills it clockwise, `tone` (`warning` amber, `danger` red) colors it, `busy` moves a
  highlight around it (a pulse with reduced motion), and `label` with an optional `detail` is
  its tooltip and accessible name. It isn't a button. Forms in a
  floating window put each label above its control, without a card around them.
- Switching modes animates. The window keeps the place it first opened in: a bar grows upward
  from its bottom edge into a panel. Opening grows the window out of its sidebar item's icon, and
  minimizing shrinks it back into it.
- **`busy`** spins the plugin's sidebar item while its window is minimized; when it ends while
  minimized, the item shows a dot until the window opens. The plugin's badge shows on the item too.

ToolBelt owns the window: people drag the title bar (or the bar's grip) to move it and its edges
to resize it (a bar only sideways); − or Esc minimizes it into its sidebar item, and the item or
the shortcut opens it where it was, brings it to the front, or minimizes it when it's already in
front. Windows aren't modal: clicks and keys outside them reach the screen below. Several floating
windows can be open, each on its own; the one used last is on top. Windows stay inside the
ToolBelt window, and where they are and whether they're open is remembered per profile. The
plugin keeps rendering while its window is minimized (the surface stays open while ToolBelt's
window is), so work continues and the sidebar item stays current.

On a phone (paired remote access), floating plugins show one at a time: a button above the tab
bar opens the last one used in a bottom sheet, whose title (the plugin's name) switches between
them. An ask bar's sheet is as tall as its content; a panel's opens over the lower part of the screen
and grows to full height when its grabber is tapped or dragged up. Swiping it down (or Esc, or its
close button) minimizes it, as Esc does on the Mac. While the on-screen keyboard is open the sheet
sits on top of it. The menu-bar
popover's row of tools doesn't list floating plugins: they belong with the
screens they float over. Their [lines](#lines) show there like any plugin's.

A plugin that starts an AI agent can give it ToolBelt's MCP server: `agentCommand()` (from
`TOOLBELT_AGENT_COMMAND`) is `[bun, cli, "--socket", path]` for this ToolBelt; append `"mcp"`
and `"--client", "<name>"` so grants and the audit log name the session
([agent-interface.md](agent-interface.md)). It is undefined when ToolBelt has no CLI to offer.

### The screen in view

With capability `in-view` (ToolBelt 0.34.0 or newer), a plugin learns which screen the person has
open in the main window: what its floating window sits over. An assistant uses it to know what
"this" means. Declare it in the manifest, required or optional; ToolBelt tells only plugins that do:

```json
"capabilities": { "required": ["ui.core", "ui.floating"], "optional": ["in-view"] }
```

```ts
definePlugin({
  onInView: (inView, ctx) => { /* it changed; ctx.inView === inView */ },
  onEvent: (surface, name, payload, ctx) => {
    if (name === "ask") ask(text, ctx.inView); // { plugin: "ontrack", name: "OnTrack", screen: "tasks", title: "Tasks" } or null
  },
});
```

- `ctx.inView` is `{ plugin, name, screen, title }` (`InView`): the plugin's and the screen's
  manifest ids and the names people read. It is `null` while the main window shows none of a
  plugin's screens (Settings other than a plugin's settings screen, History, a paired device's
  For you page), while no window is open,
  on hosts without the capability and for plugins that don't declare it.
- It names the screen in the main area only. Floating windows are never in view, the asking
  plugin's own included; the menu-bar popover doesn't count either. A plugin with screens gets
  its own id when the person has one of them open.
- With several screens (the Mac's window, paired devices), it is the one used last: the screen
  that last changed what it shows or sent a plugin an event. So while a plugin handles an event,
  `ctx.inView` is what the screen that sent it shows. A screen that closes or disconnects hands
  over to the one used before it.
- `onInView(inView, ctx)` runs when it changes, and once after `start` when something is in view.
  It runs as soon as ToolBelt says so, also while an event is being handled, so `ctx.inView` is
  current in a long-running handler.
- ToolBelt says only which screen, never what it shows. To read it, the plugin goes through the
  agent interface like any agent (`agentCommand()`), with what the person allows there.

The host sends `{ type: "in-view", view }` once the plugin is ready and whenever it changes. Test
with `fakeHost`: `inView({ plugin, screen, name?, title? })` or `inView(null)`.

### Voice

With capability `ui.voice` (ToolBelt 0.13.0 or newer), a floating window's `composer` can take
voice: give it `voice` and the person can talk to the plugin instead of typing. ToolBelt owns the
microphone and the speaker on every screen (the Mac's window and paired phones); the plugin owns
the conversation: deciding when the person finished, what they said, what to answer and the voice
it answers in.

```ts
{ type: "composer", id: "ask", single: true, action: { id: "ask", label: "Ask" },
  voice: { state: "holding", hint: "Take your time", words: "Show me the tasks that are due in the…",
           note: { text: "Not answered: “mm-hmm”", action: { id: "heard", label: "That was me" } } } }
```

- **Starting.** A microphone button sits beside the box (and in the ask bar); ⌘⇧ and the window's
  shortcut letter (⌘⇧K for ⌘K) opens the window and starts talking from anywhere but Settings. The
  first time, macOS (or the phone's browser) asks for the microphone. On a paired device, ToolBelt's
  address with `?voice` (or `?voice=<plugin id>`) opens the window and starts talking at once, from a
  phone's Lock Screen through a Shortcut ([remote-access.md](remote-access.md#talking-from-the-lock-screen)).
  ToolBelt plays a short rising tone and the plugin gets `voice.start` with the session, the composer
  and the device.
- **The voice strip** replaces the box while a conversation is on: the level, what it's doing, Mute
  and End. In the minimized bar, the window's buttons stay beside it. `voice.state` says what: `listening`, `holding` (waiting through a pause: "Still
  listening…"), `thinking`, `speaking` or `waiting` (for the person, such as an approval); `hint`
  replaces the strip's second line, `words` shows above it what was heard so far, and `note` a short
  line with an optional action (declared, like every action). The plugin renders these as it goes;
  every screen showing the window shows them. Leave `state` out while no conversation is on.
- **Audio.** The plugin's `voice.audio` gets mono PCM16 at the session's `rate` (16 kHz) about every
  60 ms, captured with echo cancellation, noise suppression and automatic gain (and voice isolation
  where the browser has it). It answers with `ctx.voice.play(session, clip, pcm, { rate, last })`:
  mono PCM16 at any rate from 8 to 48 kHz, played back to back through Web Audio, so echo
  cancellation keeps the answer out of the microphone. A clip (one sentence, say) can come in several
  calls; `last` on its final one, and `voice.played` reports it once it finished (`played`) or was
  cut short (`stopped`), with when it started and ended on the host's clock.
- **Being talked over.** `ctx.voice.duck(session, true)` plays quieter (about −14 dB) while the plugin
  decides whether the person is interrupting; `duck(session, false)` restores it, and
  `ctx.voice.flush(session)` stops playing and drops what's queued.
- **Muting.** Mute pauses the microphone without ending the conversation: no audio is sent, the
  strip says "Muted", and the plugin gets `voice.mute(session, true)`, then `false` on Unmute. A
  plugin that ends a quiet conversation by itself shouldn't count the muted time.
- **Ending.** End, or Esc while talking (a second Esc minimizes as usual), ends the session:
  `voice.stop` with reason `person`. A closed window, a dropped connection, a phone that locks, a
  microphone whose audio stops arriving for 30 s while not muted, or 10 minutes muted gives `lost`. `ctx.voice.end(session)` ends it from the plugin (say, after a quiet spell): ToolBelt
  closes the microphone and plays a falling tone. A plugin that stops or crashes loses its session.
- **One device at a time.** A plugin's microphone is held by the screen that tapped it; the others
  show "Listening on <device>" with **Talk here** instead of End. Talk here, or the microphone
  button, voice link or shortcut on another screen, moves the conversation there: the plugin gets
  `voice.stop` (`person`) for the first session, then `voice.start` for the new one, and the first
  screen says "Talking moved to <device>".
  Minimizing the window keeps the conversation; its sidebar item shows a microphone.
- **Typing.** The strip's keyboard button shows the box again without ending the conversation and
  focuses it; "Listening" brings the strip back. While typing in a conversation the box says "Add to
  the conversation…" in place of the composer's `placeholder` (which is for a new question), and in
  the panel its tray keeps the strip's violet edge.
- `voice.only` draws the strip only, without a text box (recording a voice sample in settings): a
  tray with the placeholder and the microphone until the person taps it.

Voice messages are handled in order among themselves, apart from events: a slow event doesn't hold
up the audio. Keep `voice.audio` quick. The plugin's `voice-*` messages have their own budget
(`LIMITS.voiceMessagesPerSecond`, 100 per second; base64 chunks of at most `LIMITS.voiceChunk`),
outside the 120 messages per second; `ctx.voice.play` splits large buffers for you. Voice messages
from a plugin that doesn't declare `ui.voice` stop it. Older hosts ignore `voice` and show the
plain composer. Test with `fakeHost`: `voiceStart(surface, composer, options?)` returns the session,
`voiceAudio(session, pcm)`, `voicePlayed(session, clip, outcome?)`, `voiceMute(session, on)`, `voiceStop(session, reason?)`, and
`voice(session)` lists what the plugin sent (decoded audio, ducking, flushes, its end).

#### A call word

With capability `ui.voice-standby` (it needs `ui.voice`), a plugin can hear the Mac's microphone
while no conversation is on, to know when the person calls it. ToolBelt opens the microphone, asks
the person once per plugin, shows that it listens and lets them pause it; the plugin decides what a
call is. The person can also let a paired phone listen in the Mac's place while ToolBelt is open on it.
ToolBelt draws an ear beside that composer's microphone on every device, so the plugin needs none.

```ts
start: (ctx) => ctx.voice.standby({ surface: "floating", composer: "ask", label: "your call word" }),
voice: {
  standby(state, until, ctx) { /* "listening", or why not: show it in your settings */ },
  start(s) { if (s.standby) detector.begin(s.session); else talk.begin(s.session, { called: !!s.called }); },
  audio(session, pcm, ctx) { if (detector.hears(session, pcm)) ctx.voice.call(session); /* … */ },
}
```

- **Asking.** `ctx.voice.standby(...)` in every start of the plugin while the person has it on in
  the plugin's settings, `ctx.voice.standby(null)` when they turn it off. `label` (at most 60
  characters) is what ToolBelt says it listens for, as you write it: "your call word" when it was
  recorded and has no spelling, or “hey buddy” with its quotes. The first time, ToolBelt asks the person;
  "Not now", or turning it off in Settings → Listening, gives `off`: say so in your settings and
  ask again only when they turn it on again.
- **States** (`VoiceStandbyState`): `listening`, `asking`, `off`, `paused` (`until`, or until
  resumed), `talking` (a conversation is on, on any device), `starting`, `battery`, `locked`,
  `in-use` (another app uses a microphone), `lid-closed`, `no-microphone`, `no-sound` and
  `not-allowed` (macOS). It changes by itself; there's nothing to retry.
- **Standby sessions.** Each time ToolBelt listens, `voice.start` comes with `standby: true`, then
  `voice.audio` as in a conversation, except that the Mac's is the plain microphone: no echo
  cancellation, noise suppression or gain. A paired device's (`via: "remote"`, `device`) is processed
  as in a conversation. Moving between them ends one session and starts another. It ends with `voice.stop` whenever ToolBelt stops
  listening. It runs for hours: keep it cheap, on the Mac, and keep none of it.
- **The call.** `ctx.voice.call(session)` opens the conversation on `composer`: in the plugin's
  floating window when ToolBelt is in front, else in a small panel under the menu bar icon that shows
  the conversation from the person's last message on; on the paired device, if that heard the call. The plugin gets `voice.start` with
  `called: true`. The standby session's audio goes on until the conversation's own begins (then
  `voice.stop`, `person`), so join the two and what's said right after the call word isn't lost. The
  surface must show the composer with `voice` when it's called, whatever view it was on.
- End a called conversation with `ctx.voice.end` after a quiet spell; ToolBelt listens again.

Older hosts have no standby: check `ctx.capabilities.has("ui.voice-standby")`. Test with `fakeHost`:
`voiceStart(surface, composer, { standby: true })`, `voiceStandby(state, until?)`, `standby` (what the
plugin asked for) and `calls`.

## Manifest

Place `toolbelt.json` at the archive root beside the bundled entrypoint:

```json
{
  "formatVersion": 1,
  "id": "counter",
  "name": "Counter",
  "version": "1.0.0",
  "repo": "example/counter",
  "entry": "index.js",
  "protocol": 3,
  "agent": { "access": "read" },
  "icon": "plus",
  "requires": {
    "host": ">=0.1.0",
    "bun": ">=1.4.4",
    "platforms": ["portable"]
  },
  "capabilities": {
    "required": ["ui.core", "ui.action-key"],
    "optional": []
  },
  "data": { "schema": 1 },
  "screens": [
    { "id": "main", "title": "Counter", "role": "content", "default": true, "shortcut": "c" },
    { "id": "settings", "title": "Settings", "role": "settings" }
  ]
}
```

### Screens and their roles

Every screen says what it is with `role`:

- `"content"`: one of the plugin's tabs in the window. The first content screen with
  `default: true` (or the first content screen) opens first.
- `"settings"`: a page of the plugin's settings. It shows in ToolBelt's Settings, under **Plugin
  settings**, in an entry named after the plugin; several settings screens are tabs in that entry.
  A settings screen can't be the `default` or have a `shortcut`.

Only content screens are tabs: a plugin with a single content screen shows no tabs at all. A
plugin with settings screens gets a cog at the right of its header that opens its entry in
Settings, and Settings → Plugins → Installed links to it from the plugin's details. A plugin with
no content screens, such as a service other plugins use, has no place in the sidebar or the
popover's row of tools: it lives in Settings alone. Its state shows there, and when it stops
working the sidebar's Settings cog shows a red dot and names it. A floating plugin without content
screens keeps its floating item, and its settings screens show in Settings too.

A `navigate`, a line's `screen`, an agent's `show_screen` or a link (`#/<plugin>/<screen>`) to a
settings screen opens it in Settings, as does a link to a plugin without content screens. Plugins
that declare `in-view` hear a settings screen as in view while Settings shows it.

The SDK's packaging (`validatePackage`, `packagePlugin`, `verifyPlugin`) refuses a screen without
a `role`. ToolBelt itself reads a missing role as `content`, so plugins packaged before roles
existed keep their screens as tabs; ToolBelt before 0.46.0 ignores `role` and shows every screen
as a tab.

`tabs` places a plugin's screen tabs when it has more than one content screen: `"header"` (the default) along
the top bar, or `"sidebar"` as a column beside the content, like ToolBelt's Settings. Choose
`sidebar` for many screens or longer titles. Each tab shows its icon and title; its ⌘ shortcut
(the screen's `shortcut`, else ⌥⌘ and its place) shows while ⌘ is held. In a text field, ⌘A, ⌘C, ⌘V,
⌘X and ⌘Z stay with the field (Select All, copy, cut, paste, undo), whatever shortcuts screens and
floating windows take. People can drag the column's edge to resize it or collapse it to a rail
of icons; ToolBelt remembers both for every screen with sidebar tabs, and folds the column to the
rail in a window too narrow for it and the screen beside it. On a phone, `sidebar`
tabs become a list: opening the plugin shows its screens as rows, and choosing one opens it as a
page with a back button (a swipe in from the left edge goes back too); a link or `navigate` to a
screen opens its page directly. `header` tabs sit in a bar along the bottom there. ToolBelt
0.16.0 or newer; older ones ignore `tabs` and show header tabs. It's presentation only, so no
capability is needed.

`repo` must match the distributing GitHub repository. IDs are stable lowercase letters,
digits and dashes; `toolbelt` and `constructor` are reserved. Keep screen IDs stable so
renderer state survives updates. Screen shortcuts are unique lowercase letters. Use semantic
plugin versions; package/protocol/SDK/host/data-schema versions are distinct.

Declare `portable` only for actually portable output. Packages with platform helpers declare
explicit targets; ship every required binary/library. Mac-specific packages target
`darwin-arm64` only: the Toolbelt app ships for Apple silicon, so don't add `darwin-x64`.

CI and release runners follow `requires.platforms`:

- **Portable plugins** run every CI and release job on Linux, including `verify-target` on the
  frozen archive. Linux can't notice names that differ only by letter case or Unicode
  normalization, which would be the same file on a Mac. So the build refuses them, checking
  the tracked files and the archive folder (see `scripts/check-case.ts` in toolbelt-ontrack or
  toolbelt-sdk-demo).
- **`darwin-arm64` plugins** keep a macOS (`macos-15`) job for `verify-target`, and for any CI
  test or build step that runs macOS tools or compiles and runs macOS binaries. Planning,
  plain bundle builds and publishing run on Linux; the SDK skips its in-build check for a
  target that isn't the runner's.
`requires.host` and `requires.bun` are compatible ranges, not SDK equality checks. A plain minimum
(`">=0.55.0"`) reads best: people on an older ToolBelt see the update as "Needs ToolBelt 0.55.0 or
newer", can review it, and can install it once ToolBelt is updated.

Capabilities are `ui.core`, `ui.action-key`, `ui.terminal`, `ui.conversation`, `assets`,
`lifecycle`, `native.handoff`, `ui.split-action`, `navigate`, `ui.rich-fields`, `ui.row-select`,
`ui.row-reorder`, `ui.modifier-keys`, `ui.timeline`, `ui.row-pane`, `ui.composer`, `ui.sub-sections`, `ui.toast-key`, `ui.options-field`, `ui.floating` ([floating plugins](#floating-plugins)),
`ui.voice-standby` ([a call word](#a-call-word)), `ui.collapsible-cards`, `ui.card-segments`, `ui.card-description-at` and `ui.card-pinned` ([collapsible cards](#collapsible-cards)), `ui.list-rail-dot`, `ui.tag-add-only`, `ui.focus-tag-key`, `ui.tag-add-button`, `ui.rich-tag-picker`, `move-on` ([moving on from a row](#moving-on-from-a-row)), `ui.lines` ([lines](#lines)), `ui.lazy-panes` ([drawers sent when asked](#drawers-sent-when-asked-uilazy-panes)), `ui.catalog-values` (a `tags` key's values from its catalog), `ui.history-created` ([the history element](#the-history-element)), `secrets` ([secrets](#secrets)), `ui.voice` ([voice](#voice)), `ui.conversation-more` (a conversation's `more`, [floating plugins](#floating-plugins)), `ui.floating-meter` (a floating window's `meter`, [floating plugins](#floating-plugins)), `ui.conversation-steps` (a conversation's `working`, `thought` messages and a tool's `status`, [floating plugins](#floating-plugins)), `in-view` ([the screen in view](#the-screen-in-view)), `agent.lists` ([lists on a row](#lists-on-a-row)), `event.unchanged` ([events and results](#events-and-results)), `ui.list-subject`, `ui.choice-cards`, `ui.card-boxed`, `ui.recurrence-choices`, `ui.select-unpicked`, `agent.required-fields`, `agent.entry-options`, `agent.guide`, `agent.summary-choices`, `ui.row-swipe` ([swipe actions](#swipe-actions)), `services` ([services](#services)), `ui.composer-lines` ([composers](#composers-and-writing-in-place)), `ui.tag-search` (a catalog the plugin searches, [rich tag pickers](#a-catalog-the-plugin-searches-uitag-search)), `navigate.plugins` ([another plugin's screen](#navigating-to-a-screen)), `services.changes` ([when a provider's data changes](#when-a-providers-data-changes)), `preferences`, `ui.typed-values` and `ui.date-styles` ([language & region](#language--region)), `ui.segmented-field`, `ui.section-button-label` and `ui.card-icon` ([collapsible cards](#collapsible-cards)), `ui.options-columns`, `ui.card-color`, `ui.form-row`, `ui.tag-placeholder` and `ui.tag-select` ([option lists](#option-lists)) and `ui.history`
([the history element](#the-history-element)). Require what cannot be omitted. For optional features, test
`context.capabilities.has(name)` and render a working fallback. Unknown required features
prevent activation; declaring a feature optional does not implement its fallback.
`handoffActions` lists plugin action IDs needing host foreground ordering before focusing
another app, and requires a corresponding `native.handoff` declaration.

`agent: { "access": "none" | "read" | "act" }` (required) sets the most AI agents may do with
the plugin through ToolBelt's agent interface ([agent-interface.md](agent-interface.md)). `none`
hides it from agents, `read` lets them read its screens (each with a view of its own) and show
the person a screen when asked, and `act` also lets them run the screens' actions and fill their
forms, in a private instance of their own, with the person approving changes on ToolBelt's
screens as each action's declared effect requires ([agent-interface.md](agent-interface.md#acting)).
Declare `act` only with complete, accurate `actions` and `forms` declarations. Declare `none` when screens
show data agents shouldn't see (command lines, environment values, credentials). The person can
lower the level, never raise it. Agents read the same trees people see, so keep secrets in the
Keychain ([secrets](#secrets)) or mark them in forms with `sensitive` or `secret` environment
entries; other text reaches agents unchanged, apart from values that look like tokens or passwords.

`services: { "provides": [...], "uses": [...] }` lists the services the plugin provides to other
plugins and uses from them, with the `services` capability ([services](#services)).

`src/shared/package.ts` and `protocol.ts`, exported in the SDK, are authoritative for the
complete metadata/node types and validation limits. Do not infer an API from source comments
that conflict with exported schemas and runtime tests.

## Data, assets and payloads

`dataDir()` is the writable managed directory. Its contents are the plugin's own: any files, in
any format (JSON, SQLite, binary). ToolBelt never interprets them. It treats the folder as opaque
bytes: before an upgrade or migration it copies the whole folder to a recovery snapshot, a failed
one puts the whole copy back, it keeps snapshots of the folder after changes ("History" below), and
removing a plugin with its data deletes the folder and its snapshots. Nothing the host shows or
records (screens, agent reads, the change journal) comes from this folder; it all comes from what
the plugin renders and the events sent to it.

Package files are immutable: read them with
`packageRoot()` or `payload("relative-file")`, not source-relative paths or sibling checkouts.
Do not rely on another plugin's dependencies, `NODE_PATH`, host credentials or developer
machine paths. Bundle ordinary JS dependencies; explicitly package dynamic/native dependencies
and helpers under `payload/` with all required local files.

Declare display assets with a manifest mapping such as
`"assets": {"logo":"assets/logo.svg"}` and reference `asset("logo")`. The host namespaces
references by plugin/version, validates file paths/content and rejects unsafe SVGs. Supported
image formats include PNG, JPEG, GIF, WebP and SVG. Lucide icon names (kebab-case, current names
or aliases such as `history`; unknown names show a box) and `app:`/`file:` Finder icons are
available without extra bundled images. No executable browser assets are supported.

Optional CLI metadata declares `command`, payload `path` and `cleanupScreen`. ToolBelt preserves
payloads but does not automatically run installers or change the user's shell. Plugin screens
own explicit install/cleanup confirmations. A stable launcher resolves the active package in
`plugins/registry.json`, checks enabled/removal state and creates a live PID lease in
`plugins/leases/<id>/` for payload use. Mirror the current Processes implementation and host
lease validation; do not hard-code a disposable immutable version path in installed launchers.
CLI command collisions are rejected. Active helper leases block version/data changes.

## History

ToolBelt keeps snapshots of every plugin's data folder, with no plugin code: after changes made
through its screens, when it starts with files that changed since the last snapshot, and before
an upgrade ([architecture.md](architecture.md#history)). They are kept for 30 days (all of the
last 24 hours, then hourly for a week, then daily), up to a size cap per plugin (1 GB by default),
outside the data folder, and deleted with the plugin's data. The person can restore your plugin's
data to a snapshot from ToolBelt's History screen: ToolBelt asks your plugin to prepare (reason
`restore`), stops it, snapshots the current data, puts the snapshot's files back (except excluded
folders, which stay as they are), runs your migration if the snapshot's data schema is older, starts
it in `probe` mode, then swaps the data and starts it in `active` mode, as an upgrade does. A
snapshot from a newer data schema than the installed version declares isn't offered, nor an older
one it neither `supports` nor migrates. Restores don't touch secrets or anything outside the data
folder, so data that mirrors something outside it can disagree with it afterwards.

Snapshots store pieces, not copies: each file is cut into pieces by its content (SQLite files at
their pages), and a piece shared with an earlier snapshot is stored once, so a 20 MB file with one
changed task costs about one piece per snapshot.

Declare what to leave out with `history`, sent with the other declarations in `hello` and
`declarations`:

```ts
definePlugin({
  history: { exclude: ["cache", "media/thumbs"] }, // folders in dataDir(), never snapshotted
  // or: history: { snapshots: false }              // no snapshots (and no restore)
  render: { /* … */ },
});
```

- `exclude`: folders in the data folder, relative and `/`-separated, at most 64 of at most 256
  characters, without empty, `.` or `..` parts (`HISTORY_LIMITS`). A folder and everything in it is
  left out; changes in it don't count as changes, and a restore leaves it as it is. Each
  snapshot records the exclusions it used.
- `snapshots: false`: for a plugin whose data can't usefully be restored, such as a mirror of
  something outside it.
- It's additive to protocol 3: hosts without snapshots ignore it. The host refuses a hello whose
  `history` is malformed, as it does other declarations, and `fakeHost().history` shows what the
  plugin declared.

### Records and revert

ToolBelt also keeps what each change did, row by row: per-record history. Each record belongs to
one change in the journal, and the person can revert it later, a change at a time (Undo stays for
"oops, not that"; revert is later and chosen). Records are kept 90 days (up to 100 MB per plugin)
outside your data folder, so restoring a snapshot keeps the history of the changes it undoes, and
they're deleted with your data or by **Delete history…**.

**Report what changed** with `ctx.recorded` while handling the event, after making the change:

```ts
definePlugin({
  actions: { "snooze:tomorrow": { effect: "write", revertible: true } },
  onEvent(surface, name, payload, ctx, event) {
    const task = tasks.get(payload.rowId);
    // … make the change and write it, then:
    ctx.recorded({
      row: task.id,
      field: "Snoozed until",              // the field's label, as the person reads it
      from: "—",                           // display text
      to: "Tue 9:00",
      revert: { until: null },             // JSON onRevert gets back
    });
  },
});
```

`RecordChange` is `{ row, rowTitle?, kind?, field?, from?, to?, sensitive?, revert? }`:

- `row`: the row's id as the screen names it (1–256 characters). `kind`: `change` (the default),
  or `add` and `remove` for a whole row, usually without `field`.
- `rowTitle`: what to call the row where no screen names it, such as settings that aren't a row
  of any table (`{ row: "settings", rowTitle: "Upkeep settings", … }`). History shows it in
  entries, record lines, agents' `read_history` and revert messages. A screen's own title for the
  row wins when it has one. One line, cut at 500 characters with …; empty text is refused. Hosts
  before 0.31.0 ignore it and show the row's id.
- `field`: the field's label (at most 256 characters). `from` and `to`: display text, as the person
  reads it (option labels, not values), cut at 500 characters with … (`RECORD_LIMITS`).
- `sensitive: true`: `from` and `to` are kept and shown as `••••••` only; only `revert` keeps the
  value. Never record a secret: ToolBelt refuses records naming a secret field (a Keychain `text`
  or `environment` field) and never records those fields itself.
- `revert`: JSON of at most 16 KB, only for changes you can revert, on actions declared
  `revertible: true`. A record is revertible when it carries `revert`, its action is declared
  `revertible: true` and the action isn't `external`.
- At most 200 records per result. The SDK sends them only when the event is handled (a thrown
  error still counts: the record says what happened before it failed), and ToolBelt keeps them
  only for changes it journals (`write`, `external` or `destructive` actions, `write` forms,
  `reorder`); records of `view` actions are dropped. A record that doesn't fit is dropped and
  logged by the SDK and the host, never the result. `recorded` outside an event handler, or in
  `onPreview`, is ignored and logged once.

**Form fields need nothing.** For a field event of a `write` form, ToolBelt records the change
itself: the drawer row (`""` for a form outside a drawer), the field's label (its id as words for
a field without one: `description` reads "Description"), its value before
(from the screen the edit was made on) and after as display text, and the raw values to revert
it. Edits ToolBelt coalesces in the journal (10 s on one field) make one record, from the first
value to the last. Report records for a field event only when you can say more than the field
does: yours replace ToolBelt's, and aren't revertible.

**Reverting a form field** is generic: ToolBelt opens the row's details in an instance of its own
(`toolbelt:revert:…`; your `onOpen` sees it with origin `agent`, since it isn't the person's
instance) and sets the field back with a normal `field` event from the person. It refuses when the
field shows something else than the record's `to` ("#12's Title changed again since"), or when the
field or the row is gone.

**Reverting an action** goes through you:

```ts
definePlugin({
  onRevert(record, ctx, event) {
    // record: { row, kind, field?, from?, to?, revert, at, seq, name, surface }
    const task = tasks.get(record.row);
    if (!task || task.snoozedUntil === null) throw new InvalidInput(`#${record.row} moved again since.`);
    task.snoozedUntil = record.revert.until;
    save();
    ctx.recorded({ row: task.id, field: "Snoozed until", from: "Tue 9:00", to: "—", revert: { until: task.snoozedUntil } });
  },
});
```

- `record` is what you reported, with `at` (when), `seq` (its journal entry), `name` (the action
  id) and `surface`; `from` and `to` are absent for sensitive records. `event` is `{ id, origin:
  "person" }`.
- Check the row is still as the record left it, put it back, write it, and report what you put
  back with `ctx.recorded`: a revert is a new change, journaled as `toolbelt:revert` with its own
  records, and can itself be reverted.
- `throw new InvalidInput(message)` refuses: nothing changed, and the person reads the message.
  Returning `false`, or having no `onRevert`, refuses too. Any other error is a failed revert,
  which the person sees as such.
- A change with several records (a bulk snooze of five tasks) is reverted as a whole: ToolBelt
  sends each record in turn and reports the ones that didn't go back.
- Only the person reverts, on the Mac or a paired device, from a row's history (below) or the
  History screen; agents can't. Agents read history (`read_history`).
- **Protocol.** The host sends `{ type: "revert", id, record, origin: "person" }` and the SDK
  answers with a `result` for that `id`: handled with `records`, not handled with the refusal in
  `error`, or handled with `error` when it failed. Toasts and records sent while `onRevert` runs
  carry its id. Results carry `records?: RecordChange[]`. All of it is additive to protocol 3:
  hosts without per-record history ignore `records` and `revertible` (their validators ignore
  unknown keys) and never send `revert`. The SDK sends a revertible action as both `revertible:
  true` and `revert: true`, the key older ToolBelt versions read, and ToolBelt reads either, so
  plugins built with older SDKs keep working.
- **Testing.** `fakeHost(plugin).event(…)` resolves with `records`, checked as the host checks
  them (one that doesn't fit lands in `invalid`); `fakeHost(plugin).revert({ row, name, revert,
  … })` sends a revert and resolves the same way; `revertible(action)` says whether the action is
  declared revertible (either spelling).

### The history element

With `ui.history`, place a `history` node in a row's details (its `pane`) and ToolBelt shows that
row's records there:

```ts
render: {
  "screen:main": (ctx) => page({
    rows: tasks.map((t) => ({
      id: t.id,
      cells: { title: t.title },
      pane: [
        taskForm(t),
        // ToolBelt fills it; leave it out where the host doesn't offer ui.history.
        ...(ctx.capabilities.has("ui.history") ? [{ type: "card", title: "History", children: [{ type: "history", row: t.id }] }] : []),
      ],
    })),
  }),
},
```

`{ type: "history", row, id?, title?, empty?, created? }`: `row` is the row's id as your records name it;
`empty` is what it says when the row has none (default "No changes recorded yet."). With
`ui.history-created`, `created` (epoch ms) is when the row was made: once the timeline reaches its
oldest record and no Who filter is on, it ends with a **Created** entry at that time, under its
day like any record, with a hollow dot (who made it isn't recorded). When the oldest record is
the one that added the row itself (an `add` without a field), that record reads "Created"
instead. A row without records shows just that entry. Older hosts ignore `created`. ToolBelt fills
the node before the tree goes anywhere (the window, the popover, paired devices and agents): a
read-only timeline of the row's records, newest first under day headings, 20 at a time with
**Show more**. Each is one line: a dot for who made it (you, a paired device, or an agent, named
and counted in a legend above), the field, the new value and when, with sensitive values masked. A
change's line opens to its old value above the new one. When more than one of them changed the
row, the legend is a filter: picking actors shows only their changes. A revert's records are marked as a revert, and a change put back since says
"Reverted" and can't be reverted again. Each revertible record has **Revert** in its opened line, a ToolBelt action that never
reaches your `onEvent`: it asks the person, then reverts the record as in "Records and revert" and
shows the outcome, or your refusal's message, on the Mac and on paired devices alike. The
timeline updates when records change (a field edit appears once its 10 s journal window closes). The
node renders anywhere, but belongs in a row's details. ToolBelt replaces whatever else the node
carries with the records, so a plugin can't show records of its own through it. Agents read the
records in `read_screen` (with details) and through `read_history`.

The capability is additive to protocol 3: hosts without it don't offer `ui.history` and reject a
render with the node (an unknown node type), so leave it out unless `ctx.capabilities.has("ui.history")`;
`fakeHost(plugin).hello(capabilities)` without it tests that. Records and revert work without
the node; the person then reverts from the History screen.

### Data that snapshots well

These are guidance, not enforcement; a plugin that ignores them costs more disk.

1. Write data in a stable order (keys, rows), and don't compress or encrypt your own data files:
   either scrambles the bytes, so nothing matches between snapshots. ToolBelt compresses pieces.
2. Keep large attachments in files of their own.
3. Exclude caches and anything that can be rebuilt.
4. Finish writing before reporting an event's result ("Events and results").
5. A plugin whose data can't usefully be restored can declare `snapshots: false`.

Save whole files by write-then-rename (or use SQLite, whose database and WAL file are snapshotted
together): a snapshot clones each file whole, so it sees the old file or the new one, never half a
write. Changes your plugin makes on its own (timers, sync) are in the next snapshot.

## Lifecycle and migrations

`definePlugin` supports `start`, `prepare`, `stop`, `onOpen`, `onClose`, `onView` and `onEvent`
(`onOpen` and `onClose` per instance: see "Instances opening and closing").
The SDK sends hello and explicit readiness around startup; the host validates negotiation
before exposing trees. Initialization must distinguish `context.mode`:

- `probe`: load staged data and become ready, without timers that run external work,
  login-shell side effects, updates or other external actions.
- `active`: final runtime activation; start approved background work here.

Accept `prepare(reason, context)` only when it is safe to freeze writes and stop. Reasons
include `upgrade`, `restore` (the person restores your data from a snapshot), `restart`, `remove`,
`host-upgrade` (app update) and `mode-switch` (relaunching into or out of plugin development mode);
treat unknown reasons like a stop. Return
`{ready:false, reason:"..."}` while an operation cannot safely stop. A software update must
not be interrupted just because a plugin package update is available. After accepting,
quiesce application writes. `stop` closes owned resources/helpers; it must never kill observed
jobs or independently launched terminal sessions. Cleanup can be forced after deadlines,
so keep preparation explicit and owned resources identifiable.

Declare `migration: {"entry":"migrate.js"}` for data initialization/schema changes. Build
that entry as part of the package and use `defineMigration`:

```ts
import { defineMigration } from "@toolbelt/sdk";
import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

defineMigration(({ targetDir, progress }) => {
  mkdirSync(targetDir, { recursive: true });
  const state = join(targetDir, "state.json");
  if (!existsSync(state)) writeFileSync(state, JSON.stringify({ count: 0 }));
  progress("State initialized");
});
```

Migration receives transaction ID, from/to package versions and schemas, source directory
and staged target directory. Modify only staged managed data. Keep each migration retry-safe
and do not start the normal plugin from its migration entrypoint. The host snapshots, runs
migration, probes staged readiness, promotes data and awaits final readiness before committing.
Failure restores previous managed data/code. No migration is needed when the current schema
is supported. Optional `data.supports` explicitly lists schemas a package can use without
migration. Deleted data initializes afresh even when publisher trust was retained.

Recovery retains three historical selections/snapshots. Code-only downgrade needs compatible
current data; otherwise matching snapshot restoration warns about data lost since that
snapshot. Directory rollback cannot undo external services, dotfiles or software updates.
Never describe it as a general security sandbox or external rollback mechanism.

## Sandbox mode

ToolBelt sets `TOOLBELT_SANDBOX=1` in a plugin's processes (the plugin itself, its probe and its
migrations) when it is testing the plugin rather than using it. The environment variable is the
contract, so any SDK version can adopt it; SDKs newer than 0.8.0 also offer `context.sandbox`, and
`fakeHost(plugin, { sandbox: true })` sets it in tests.

ToolBelt runs plugins sandboxed when:

- the running plugin development profile is saved as sandboxed (Settings → Plugins → Development, or the debug channel's `sandbox` operation; see
  [plugin-development.md](plugin-development.md#sandbox-mode)),
- the browser preview runs (`bun run preview`), unless started with `PREVIEW_SANDBOX=0`,
- ToolBelt itself is started with `TOOLBELT_SANDBOX=1` on a profile that isn't its own: a
  development profile or a scratch `TOOLBELT_CONFIG_DIR`, as `bun run dev`, evaluation runs and
  tests use.

On the app's own profile (`~/Library/Application Support/Toolbelt`, or ToolBelt Dev's) ToolBelt
ignores `TOOLBELT_SANDBOX` and logs `sandbox: TOOLBELT_SANDBOX=1 ignored on ToolBelt's own profile`,
so the plugins people use never pretend over their real data. Plugins never inherit the variable
from ToolBelt's environment: the host sets it from its own decision, fixed for the process, and
changing it relaunches. A sandboxed profile shows "sandbox" next to its name in the sidebar's footer,
the popover header and the window title; the agent interface's status says so too.

When `TOOLBELT_SANDBOX` is `1`:

- Never run real commands that change the system (package managers, software updates, installers,
  shell or dotfile edits), and don't reach the network, real accounts or services, or read private
  data (mail, messages, documents, keychains beyond the plugin's own secrets).
- Use fakes: fake providers with realistic items and versions, fixtures shipped in the package, and
  scratch data under `dataDir()`. Run only processes the plugin starts itself, never observed or
  adopted ones.
- Keep the plugin's real behavior otherwise (screens, actions, approvals, data, migrations), so
  what is tested is what ships.
- Say so somewhere honest, such as "Sandbox: fake software" in the page summary or a card.

Hosts without sandbox mode never set the variable, and `context.sandbox` is false there.

## Build and validate an archive

A package has no enclosing directory:

```text
toolbelt.json
index.js
migrate.js          # when declared
assets/            # declared display assets
payload/           # optional helpers and local dependencies
LICENSE
NOTICE             # attribution where required
```

A minimal build can use Bun's bundler, copy the manifest/assets/notices, and then call
`validatePackage(outputRoot)` from the SDK. Build every declared executable entry and inspect
dynamic imports. Typecheck, run behavior/fake-host/lifecycle tests, and launch the output
from an extracted temporary directory with no source checkout or ambient `node_modules`.
The SDK's `fakeHost` (`@toolbelt/sdk/testing`) runs a plugin over an in-memory transport with
the host's checks: `hello()`, `open(surface, instance?, view?)`, `closeInstance`, `setView`,
`event(surface, name, payload?, { instance, origin, agent, expect })` (resolving to the result with the
toasts, clipboard text and navigation tagged with it), `tree(surface, instance?)`,
`declarations`, `rejected` (renders the host would reject, with why), `refusals` (refused view
changes), `invalid` (messages that fail validation), `voiceStart`, `voiceAudio`, `voicePlayed`,
`voiceStop`, `voice`, `voiceStandby`, `standby` and `calls` ([voice](#voice)), and the raw `messages`, `send` and `close`.
`close()` stops the plugin as ToolBelt does: once it was said hello to, it's sent `shutdown`
after the events already sent, so its `stop` runs (clearing its timers and reads) before the
reader is released. It resolves when `stop` has finished, or after 2 s if it doesn't, and calling
it again returns the same promise. Close every host a test opens (`afterEach`), or a plugin left
running in the test process keeps writing beside the tests after it.
Use real bounded host integration as well as the in-memory tests for packaging and readiness.

Archive with portable ustar headers and no macOS metadata:

```sh
COPYFILE_DISABLE=1 tar --format=ustar -czf counter-1.0.0-darwin-arm64.tar.gz -C dist/package .
```

Do not include links, special files, PAX/extended headers, duplicate paths or traversal.
Use safe relative paths for entry, migration, CLI and assets. Respect 64 MiB compressed,
256 MiB expanded and 10,000 entry limits. Keep protocol frames/trees/rates within the SDK's
exported limits. Test the exact `.tar.gz` in ToolBelt's [plugin development mode](plugin-development.md)
(ToolBelt 0.4.0 or later), not just the unpacked author folder. Check every screen, its lines in the popover, keyboard actions,
assets, themes, narrow layouts, zoom/motion, prepare refusal and migration failure/recovery.
Mutating tests use disposable resources and temporary homes only.

## Publish and update a plugin

Use the owning repository's exact release runbook:
[Processes](https://github.com/tkarakai/toolbelt-ps/blob/main/docs/releases.md),
[Upkeep](https://github.com/tkarakai/toolbelt-upkeep/blob/main/docs/releases.md), or
[SDK Explorer](https://github.com/tkarakai/toolbelt-sdk-demo/blob/main/docs/releases.md).
Those repos use the shared release CLI from their pinned SDK. Merging a validated release PR authorizes CI publication; local builds do not publish. Host app and SDK publication is in [releases.md](releases.md).

The release tooling probes the package as a ToolBelt version: by default the pinned SDK's
`HOST_VERSION`, the first app release that speaks the SDK's protocol and capabilities. Leave
`hostVersion` out of `release.config.ts` and the `hostVersion` argument of `packagePlugin` out,
so adopting a new SDK moves the probe with it; give one only to probe as another host version.
The manifest's `requires.host` must accept the probed version.

Publish from the plugin's own repository, with frozen dependencies and pinned Bun/actions
in CI. The release must contain the ready-to-run archive plus exactly one
`toolbelt-release.json` descriptor. Its shape is:

```json
{
  "formatVersion": 1,
  "id": "counter",
  "version": "1.0.0",
  "repo": "example/counter",
  "commit": "<full 40-character source commit>",
  "packages": [
    {
      "target": "darwin-arm64",
      "asset": "counter-1.0.0-darwin-arm64.tar.gz",
      "sha256": "<64-character archive SHA-256>",
      "size": 12345
    }
  ]
}
```

Descriptor identity/version must match the archive manifest; target must match the package's
actual support. Avoid overlapping portable/platform choices for the same machine. Asset byte
size/hash must match the uploaded archive and GitHub digest where provided. Upload all assets
to a draft, download and verify those bytes, then publish. Do not overwrite published bytes
under the same plugin version. Source/debug files may be included, but are never host build
inputs. Keep licensing/attribution with redistributed payloads.

For an update:

1. Change behavior in the plugin repo; update its docs/tests and SDK dependency only as needed.
2. Give changed runtime bytes a new semantic plugin version through its release process.
   Update required host/capabilities only when necessary; compatible older hosts continue
   to accept compatible packages.
3. If schema changes, supply the retry-safe migration and supported schema declaration.
   Exercise upgrade, failed migration, busy-operation deferral and matching-data recovery.
4. Build/test/extract the complete archive independently of source and dependencies, then
   publish a new immutable GitHub release with descriptor/hash/target metadata.
5. In ToolBelt, use the plugin's **Check for updates** (or **Check all**) or **Review release**, review the publisher/version/
   compatibility and approve. Stable is default; enable prereleases or select an explicit
   tag when testing such releases. Automatic checks notify; they do not install.

Users can enter `owner/repo` or its public GitHub URL in Settings → Plugins → Add plugin. Private-repository
authentication is not supported. Publisher identity changes are not followed silently.
Disabling retains code/data; removing retains data unless explicit deletion is selected.
Only development profiles accept locally rebuilt same-version packages; normal profiles keep
rejecting changed bytes for an installed version. Updating plugin implementation requires no ToolBelt source changes; only
a newly required public capability needs corresponding host/SDK/renderer support.

### Group summary columns

`GroupLabel.summary.column` optionally names a table column key. The host renders the
summary in that column with the same alignment and horizontal padding as row values,
including on collapsed groups. A hidden or unknown column hides the summary in the table;
the group inspector retains it. Omit `column` to keep a trailing, full-width summary.

### Group headers and the details drawer

Section headers (the first group level) and declared sub-section headers show their label as
text. Deeper group levels, such as folders, show their label as a blue pill, `sub` as a violet
branch pill and the item count as a neutral pill. Tables whose rows have `details`, `stats` or a
`pane` get a details drawer on the right; groups alone don't make one.
Whether it is open is the person's choice per plugin, set with the panel toggle (or ⌥⌘B) and
remembered across selections and restarts. The toggle sits at the end of the header of the card
the table is in, after the card's actions, or at the right end of the pane header for a table that
isn't in a titled card. The drawer has no close
button, and Escape clears the selection without closing it. While open, it shows the selected
row's or group's details, or says that nothing is selected or that the row has no details. The
drawer and its toggle only appear when the table is at least 48 rem wide, and the drawer never
leaves the table less than 26 rem: a drawer made wider is drawn narrower beside a narrower table.
In a card on a scrolling page, the drawer's content stays in view while the page scrolls past a
long table.
Column-bound summaries require ToolBelt 0.2.2 or newer.

Settings shows the installed release separately from the preference used for future update checks. Allowing prereleases includes stable releases too; each available update reports the channel of the release actually discovered. Existing update preferences survive installation. Release review remains required before plugin or migration execution.

For host/API changes, prepare plugin code early, then pin the published SDK URL and lockfile
before the plugin PR’s final CI. Keep the minimum host range explicit; SDK/app/plugin version
numbers do not need to match. Coordinate publication using the
[release sequencing guidance](releases.md#coordinating-app-sdk-and-plugin-changes).
New SDK release tools require deliberate consumer pins and compatible workflow inputs;
they do not update installed plugins automatically.

### Split buttons

`Action.menu` lists alternatives for the same target. Toolbars, cards, dialog footers, bulk
actions and the details drawer draw the action as a split button: the main part runs the
action and a joined chevron opens the alternatives. In the row menu, alternatives appear
indented under their action. List items show them as extra icon buttons. Picking one sends
its own id with the same payload (`rowId`, `rowIds` or `dialog`). It honors its own `confirm`,
`disabled`, `tone`, `icon` and `key`, and its key works on the selected row. Only one level
is allowed: alternatives cannot have `menu` or `checked`, and a switch (`checked`) cannot have
a menu. Hosts without `ui.split-action` ignore `menu` and show only the main button, so make
the main action a safe default or require the capability.

### Swipe actions

`Action.swipe` (capability `ui.row-swipe`, ToolBelt 0.41.0 or newer) puts a table row action
under a sideways swipe on touch screens, the usual phone gesture: `"leading"` for a swipe to the
right (uncovering the row's left end), `"trailing"` for a swipe to the left. The plugin says which
actions belong there; ToolBelt decides how they look and behave:

- A row reveals the swipe actions it offers (its `actions`, or in declared mode the ones whose
  `when` its facts pass), in the table's order, nearest the edge first, at most three a side.
  Disabled actions and switches are left out. Alternatives on a split button's `menu` aren't
  revealed; the button runs the action itself.
- The first action on a side is that side's default: swiping the row all the way runs it, unless
  it's destructive (`tone: "destructive"`), which only reveals.
- A revealed button does what the row menu's item does: `confirm` asks first, `targets` ask which
  one, `focus` goes into the details, a dialog opens. The event is the row action's usual
  `{ rowId }` event, so the plugin needs nothing more.
- The first action is drawn in the primary color, a destructive one in red, the others muted, each
  with its `icon` over its `label`: give swipe actions an icon and a short label.
- Swiping is a shortcut, never the only way: every swipe action stays in the row's ⋯ menu, its
  long-press menu and its details. Mouse, trackpad and keyboard are unchanged, and tables that
  scroll sideways (`overflow: "scroll"` wider than the screen) don't take swipes.

Choose actions that move the row on: on the leading side its next step ("Start working on it",
"Reopen"), on the trailing side finishing or putting it off ("Settle", "Schedule…", "Watch…").
Keep the default safe to run in one gesture, preferably revertible. In declared mode `swipe` is
part of how a button is drawn, like `icon` and `inline`, and stays out of the map agents read.
Older hosts ignore `swipe`, so it needs no fallback.

### Navigating to a screen

`Context.navigate(screen, {select?})` sends `{type: "navigate", screen, select?, event}`, tagged
with the event being handled. The host honors it only for a screen declared in the manifest, only
when it's tagged with an event the host sent within the last 10 s (an action, field, search,
sort, filter, dialog or toast-button event), and once per event. Untagged navigation (from
`start`, a timer or background work) is ignored. Opening or closing a surface isn't an event.
Rejected calls are logged as diagnostics. An honored call goes to the screen that sent the event:
from the window or the menu bar it opens or focuses the main window; from a paired device it
navigates that device only. It shows the screen and selects `select` there through the same
stable-ID handoff as a [line's link](#selecting-an-item-from-a-line-or-a-link). A toast button reaches the plugin as an event with
`surface: "toast"`, so the plugin can respond to it by navigating. In the main window each honored
navigation is a step of its page history: Back returns to the screen the person left, with the
item that was selected there, so a plugin needs no back link of its own.

With `ui.toast-key`, a toast button can have a ⌘ shortcut: `key` is `cmd+`, optionally
`shift+`, then a lowercase letter, such as `"cmd+z"` for Undo. While the toast shows, the main
window shows the key on the button (Undo ⌘Z) and pressing it sends the button's event, as a
click would, and dismisses the toast. The newest toast with that key wins, and it wins over
screen shortcuts. It doesn't fire while focus is in a text field, menu or dialog, so ⌘Z there
still undoes typing. The menu bar popover shows no toasts: the answer to a line's button shows on
that line, where ⌘Z presses its Undo.
Keys the system or host own with ⌘ (A, C, F, H, M, Q, V, W, X) are refused. Older hosts ignore
`key` and show the plain button, so it needs no fallback; mention the key in the toast's text
only when the capability is present.
Without the `navigate` capability, the SDK method returns false and sends nothing.

**Another plugin's screen.** `ctx.navigate(screen, { plugin, select })` (capability
`navigate.plugins`) shows a screen of another plugin and selects `select` there, by the same
rules: tagged with a recent event, once per event, to the view that sent it. The host honors it
only when that plugin is installed and on and declares the screen (a settings screen opens in
Settings); otherwise it logs why and nothing moves. `select` is an id the other plugin uses for
its rows, so take both from a service it provides: a provider whose results a consumer may want to
show should say, in its contract, which screen shows an item and under which id (World's
`subjects` and OnTrack's `tasks` do). Without `navigate.plugins` (ToolBelt before 0.46.0) the SDK
method returns false and sends nothing, so keep the plain link or text as the fallback.

### Moving on from a row

`Context.moveOn(row)` sends `{type: "moveOn", row, event}` (capability `move-on`). Use it when a
change takes the row out of the person's way, such as watching, scheduling or settling a task, so
they are done with it even if it stays in view. Like navigation, the host honors it only when it's
tagged with an event it sent within the last 10 s, and it goes only to the view that sent that
event. It is never honored for an agent's events. There, any table where `row` is selected (or a
context row standing for it, `contextSelect`) moves on:
- where the row's details show beside the table (the drawer) or there are none, the selection goes
  to the row that took its place: the next row after it (and the rows nested under it) in its
  section, else the previous row in that section, else the next or previous row anywhere;
- where details open in a sheet over the list (a phone or touch screen too narrow for the drawer),
  the sheet closes and nothing stays selected, so no other row is selected (and read) unseen.

A row that isn't selected is left alone. Without the capability, the method returns false and sends
nothing, and the plugin's change still happens; only the selection stays where it was. Test kits
list the rows an event moved on from in `movedOn`.

### Secrets

With the `secrets` capability (declare it in `toolbelt.json`, required or optional), ToolBelt keeps
values such as API keys in the macOS login Keychain for the plugin, so they never sit in plugin
settings, render trees, events, logs, agent reads or data backups.

```ts
const key = await ctx.secrets.get("openai/api-key"); // string | null
await ctx.secrets.has("openai/api-key");             // boolean
await ctx.secrets.set("openai/api-key", value);      // save or replace
await ctx.secrets.delete("openai/api-key");          // fine if it doesn't exist
```

Read a value when you use it (for example to put it into a child process's environment) and
don't copy it anywhere. Names are 1–128 letters, digits and `. _ / -` (`SECRET_NAME`); values are
non-empty text up to 16 KiB (`LIMITS.secretBytes`); a plugin keeps at most 256 secrets
(`LIMITS.secrets`) and has at most 16 requests waiting (`LIMITS.secretRequests`). Calls reject
with a reason when the host lacks the capability, the manifest doesn't declare it, the Keychain
refuses, or, for `set` and `delete`, the plugin runs in probe mode. They may be made from
`start()`, before the plugin is ready. A call can wait for the person to answer a macOS Keychain
prompt; the SDK gives up after 150 s.

The person types secrets into the plugin's own forms, and ToolBelt stores them itself:

- A `text` field with `secret: "<name>"` edits that secret. Its `value` must be `""` (validation
  rejects anything else) and it can't be a `heading`. ToolBelt sets `stored` (whether the secret
  exists) on the field before the tree reaches any screen; the field shows a masked box when
  there's nothing stored and "Saved in Keychain" with Replace and Remove when there is. What the
  person types goes to ToolBelt, which writes the Keychain and then sends the plugin a `field`
  event with `{ form, field, secret: "<name>", value: true }` (saved) or `value: false` (removed),
  never the value. A failed write reaches no plugin: ToolBelt shows the person the error.
- An `environment` field with `secretPrefix: "<prefix>"` keeps its `secret` entries' values in the
  Keychain as `<prefix>/<KEY>`. Render those entries with `value: ""` (validation rejects anything
  else); ToolBelt sets each one's `stored`. A secret entry's value is typed into a masked box that
  saves on ↵ or when it loses focus; a saved entry reads "Saved in Keychain" with Replace and its
  name can't be edited (remove the entry and add it again). The lock button keeps a variable in the
  Keychain or in plain settings; names that look secret (`KEY`, `TOKEN`, `SECRET`, `PASSWORD`,
  `AUTH`) start out locked. The plugin's `field` event carries the entries with secret values `""`
  and `stored` set. When the person removes a secret entry, ToolBelt deletes `<prefix>/<KEY>`; it
  never deletes names the field didn't show. A variable kept in the Keychain needs a name without
  `/` that makes a valid secret name with the prefix. Fields without
  `secretPrefix` behave as before (the plugin holds the values).

Pick names that stay stable and unique per thing, such as `agents/<id>/api-key` for a field in a
row's pane: ToolBelt finds the field an event is for by form id, field id and the pane's row.
Trees with secret fields from a plugin that doesn't declare `secrets` are refused like any invalid
tree. A paired phone or tablet can type a new value or remove one (it goes through the Mac's host
the same way) but never receives a value; agents see `•••••• (saved in Keychain)` or `not set`.

The Keychain service is `ToolBelt:<repo>:<plugin id>` (plus `:<profile hash>` outside the official
profile, so ToolBelt Dev, test profiles and plugin development mode have their own), so another
publisher's package with the same id can't read them. Items are labeled
`ToolBelt · <plugin name> · <secret name>` in Keychain Access. Disabling, updating or removing a
plugin keeps its secrets; removing it **with its data** deletes them. This protects secrets from
ending up in plain files, settings exports, logs, screenshots of settings, agent reads and remote
devices. It is not a sandbox: plugins run with your privileges, a plugin can read its own secrets
(and send them anywhere), and software running as you can ask the Keychain too.

### Services

A plugin can provide a service other plugins use through ToolBelt, such as a search index that
finds tasks or notes by meaning, and use services other plugins provide. Declare the `services`
capability (required or optional) and list them in `toolbelt.json`:

```json
"services": {
  "provides": [{ "id": "retrieval", "api": "1.2.0", "title": "Find by meaning",
                 "description": "Keeps an index of what you send it and finds the closest entries." }],
  "uses": [{ "id": "retrieval", "api": "1.0", "purpose": "Find tasks by what they're about" }]
}
```

Ids are lowercase letters, digits, dots and dashes (`SERVICE_ID`); a manifest lists at most 16 of
each. A provider's `api` is `MAJOR.MINOR.PATCH`: a new major breaks callers, a new minor only adds.
A consumer's `api` is the `MAJOR.MINOR` it was written for; a provider serves it when the major is
the same and its minor at least as high (`apiServes`). `title` (at most 60 characters),
`description` (at most 300) and `purpose` (at most 200) are what the person reads when they decide.

Nothing passes until the person allows it. In Settings → Plugins, each plugin's Services section
reads in two directions. Under **Gets from other plugins**, each service it uses picks which
installed provider it may use it from (one per service), or none. Under **Shares with other
plugins**, each service it provides lists the installed plugins that use it, with their `purpose`,
each with a switch that allows it or not: the same permission, set from the provider's side. A
service no installed plugin provides is named from its id (`tasks` reads "Tasks"); ids and API
versions show small, after what the person reads. Stopping a plugin's use, or moving it to another
provider (switching it on at one while another has it), asks whether the provider it leaves should
also delete what it keeps for that plugin. A plugin may use a service it provides itself without
asking. The install review shows what a plugin shares and gets the same way.

Call a service with `ctx.services.call(service, method, params)`; it resolves with the
provider's answer:

```ts
try {
  const hits = await ctx.services.call<Hit[]>("retrieval", "search", { query, limit: 10 });
} catch (e) {
  if (e instanceof ServiceCallError) fallBackToWordSearch(e.code);
}
```

`params` and the answer are JSON of at most 1 MiB each (`LIMITS.serviceBytes`); a plugin has at
most 16 calls waiting (`LIMITS.serviceCalls`); ToolBelt fails a call the provider hasn't answered
in 30 s (`LIMITS.serviceMs`). A failed call rejects with a `ServiceCallError` whose `code` is one
of `SERVICE_ERRORS`:

- ToolBelt's: `unavailable` (the provider allowed isn't running, none is installed, or none
  serves the API version it needs; also every call in probe mode), `unauthorized` (the person
  hasn't allowed it), `undeclared` (not in `services.uses`), `busy` (too many calls waiting),
  `too-large`, `timeout`.
- The provider's: `invalid` (it refused the params), `unknown` (no such method), `failed`, or a
  code it throws itself, such as `busy` or `unavailable`. A provider can't answer `unauthorized`
  or `undeclared`: ToolBelt reports those as `failed`.

`ctx.services.state(service)` says whether it can call a service now: `available` (with the
provider's id, name, version and API), `unauthorized` (a provider is installed but not allowed,
with a `reason` to show that names every installed provider it could be allowed, and one of them,
a running one first, as `provider`) or `unavailable` (with a `reason`). ToolBelt says so once the plugin is
ready and whenever it changes (a provider starts, stops, is updated or removed, or the person
allows or stops allowing it); `onServiceState(service, status, ctx)` is called then. Before
ToolBelt has said, and on hosts without the capability, it reads `unavailable`. The person
decides whether a provider is there, so every use needs a fallback: show what works without it,
and say what the person can do (the `reason`) where it matters.

Provide a service with `services` in `definePlugin`, its methods by name:

```ts
definePlugin({
  services: {
    retrieval: {
      methods: {
        search: async (params, { caller }, ctx) => index(caller.plugin).search(parse(params)),
        add: async (params, { caller }) => { await index(caller.plugin).add(parse(params)); },
      },
      forget: async (caller) => deleteIndex(caller.plugin),
    },
  },
  …
});
```

`caller` (`{ plugin, name, repo }`) is set by ToolBelt from the calling plugin's installation,
never by the caller: keep each caller's data apart by `caller.plugin` (and `caller.repo`) and
answer only from its own. Check `params` as untrusted input. Throw `InvalidInput` to refuse
them (`invalid`) or a `ServiceCallError` with a code; any other error fails the call as `failed`.
A missing method answers `unknown`. Calls arrive once the provider is ready, alongside its events
and each other (the SDK doesn't queue them behind events), and wait while ToolBelt snapshots its
data, as events do. Keep a caller's data where the plugin's history treats it as it should: a
rebuildable index belongs in `history.exclude`.

`forget(caller)` deletes everything kept for a caller. ToolBelt asks for it when the person
removes the caller with its data, or stops its use or moves it to another provider and asks to
delete what it left. Until the
provider resolves it, ToolBelt asks again each time the provider starts (three times at most).

Services run in the plugins' own processes: ToolBelt passes messages and adds the caller's
identity, but it doesn't check what a method does with the data. Providers run with the person's
privileges like any plugin; the permission says which plugins may send a provider their data and
read its answers, not what the provider may do. The SDK's fake host (`@toolbelt/sdk/testing`)
fakes both sides: `fakeHost(plugin, { services: { retrieval: { methods: { search } } } })`
answers a consumer's calls and records them in `serviceCalls`, `serviceState(service, status)`
changes what it's told, and `call(service, method, params, { caller })` and `forget(service,
caller)` call a provider as ToolBelt does. With `services.changes`, a provider's notifies are in
`serviceNotifies` (`{ service, ids?, caller?, answering? }`, `answering` naming who called when
it was sent from a method answering `call`), and `serviceChange(service, change)` tells a
consumer that a provider's data changed.

#### When a provider's data changes

A consumer otherwise learns that a provider's data changed only by asking again: when its screen
comes into view, or on a timer. With the `services.changes` capability (required or optional,
beside `services`, on both sides) a provider tells its consumers instead. The signal carries ids,
not data: a consumer asks again through its ordinary `ctx.services.call`, so it learns nothing it
couldn't learn by calling, and it needs no permission of its own. It isn't recorded in the history
or shown to the person.

```ts
// Provider, once the change is committed:
await db.update(task);
ctx.services.notify("tasks", { ids: [task.id] });

// Consumer:
definePlugin({
  onServiceChange: async (service, change, ctx) => {
    if (service !== "tasks" || change.yours) return;
    await refresh(change.all ? undefined : change.ids);
    ctx.invalidate();
  },
  …
});
```

`ctx.services.notify(service, change?, options?)` sends `{ ids }` (at most 100 ids,
`LIMITS.serviceChangeIds`, each non-empty and at most 200 characters,
`LIMITS.serviceChangeIdLength`), or with no ids "anything may have changed". Notify after the
change is committed, so a consumer that asks again gets the new state. `options.caller`
(`{ plugin, repo? }`) sends it only to that consumer, for a provider that keeps each caller's data
apart; without it every consumer allowed to use the service from this provider hears it. It
returns false and sends nothing without the capability, for a service not in `services` of
`definePlugin`, before the plugin is ready, in probe mode or a preview, and for ids or a caller
over the limits. ToolBelt drops, with a line in the provider's log, a signal from a plugin whose
manifest doesn't declare `services.changes` or list the service in `services.provides`, and more
than 20 a second from one provider (`LIMITS.serviceChangesPerSecond`).

ToolBelt sends the signal to each consumer that uses the service, may use it from this provider
now (allowed by the person, or the provider itself), is running and ready, and declares
`services.changes`. Signals for one consumer within 250 ms (`LIMITS.serviceChangeMs`) reach it as
one `onServiceChange(service, change, ctx)`: `change.ids` is the union of their ids, or `change.all`
is true when one of them had no ids or more than 100 distinct ids changed. `change.yours` is true
when every change in it was made while the provider answered a call from this consumer: the SDK
marks a notify made inside a service method (in its async context) with that call, and ToolBelt
counts it while the call waits for its answer and for 1 s after (`LIMITS.serviceChangeYoursMs`).
Anything else, such as a change the person made in the provider meanwhile, isn't yours: a consumer
may skip asking again only for what it just changed itself. `onServiceChange` isn't an event: it
runs alongside events, ToolBelt ignores a navigation or move on from it (those answer events), and
it shouldn't toast, since the person did nothing. It may `invalidate` and call services. Older
hosts never call it.

ToolBelt keeps nothing for a consumer that isn't running, and drops what waits when the provider
stops. Treat `onServiceState` reaching `available`, including at start, as "anything may have
changed", and keep a slow timer if the data matters while the screen isn't in view.

A provider's contract (its README or architecture method table) says which ids each service
reports, such as task ids for `tasks`. Starting to notify, or reporting a new kind of id, is a
minor API bump (`1.2.0` → `1.3.0`); consumers that don't hear changes keep asking as before.

A provider whose records have a state other plugins react to (a payment due, a passport's
validity, a car's service) describes it with [record facets](#record-facets), and its consumers
reconcile their own items from them on each signal.

### Record facets

Record facets are a shared vocabulary for the state of a plugin's records, so another plugin can
react to them without knowing the first one: OnTrack settles a task when World says the payment
it's about succeeded, or moves the task's due date when the payment's deadline moves. A provider
puts facets on the records its [service](#services) answers with; a consumer keeps a **link
policy** on its own link to a record and runs the SDK's pure `reconcile` to decide what its item
should become. Facets are a shape in service answers and the SDK's types, validation and
reconciler: no host message, capability or permission of their own.

```ts
import { facetsProblem, reconcile, type RecordFacets, type LinkPolicy, type LinkMemory } from "@toolbelt/sdk";
```

#### The facets

Every facet is optional and has one fixed meaning in every plugin:

- **`status`** `{ state, reason?, since? }`: the outcome of a duty or an occurrence, `open`,
  `succeeded`, `failed` or `canceled`. A rent payment due, a car service due, a software update,
  a library book to return. `failed` means it should have happened and didn't: a person's or the
  source's verdict (written off, the update failed to install), never merely overdue. `canceled`
  means it's no longer required (the trip was called off, the update was withdrawn).
- **`phase`** `{ state, starts?, ends?, reason? }`: where an arrangement, a document with a
  validity or a warranty is in its life, `upcoming`, `active` or `ended`. A lease that starts in
  March, a passport valid until 2031, a laptop's warranty that ended.
- **`dates`** `[{ id, label, date, kind, repeats? }]`: named dates (`YYYY-MM-DD`). `kind` is one
  of `RECORD_DATE_KINDS`: `due`, `deadline`, `starts`, `ends`, `renews`, `cancel-by`, `expires`,
  `birthday`, `anniversary`, `other`. `due` is a duty's own deadline, owned by the provider.
  A date that repeats carries a `Recurrence` (the rule the `recurrence` field edits) and is then
  the rule's anchor: a birthday is the birth date with `repeats: { freq: "yearly", interval: 1 }`,
  and `recordDateOn(date, today)` gives the next occurrence, today included (Feb 29 falls on
  Feb 28 in other years).
- **`conditions`** `[{ id, label, on, reason?, since? }]`: named on/off states, after Kubernetes
  conditions. `on` is `true`, `false` or `"unknown"` (the provider can't tell now). "Service
  due" on a car when its odometer passes the next service mileage, "Low balance" on an account,
  "File missing" on a document whose scan was moved, "Update available" on an app.
- **`progress`** `{ value, target, unit?, text? }`: how far along, as numbers and a line to show.
  "€1,200 of €2,000" saved, "48,000 of 60,000 mi" to the next service, "3 of 12" lessons.
- **`existence`**: `active`, `archived` or `deleted`. Left out, the record is active.
- **`summary`**: a short line for people ("Paid on 3 Jan", "Expires in 4 years").

Ids are `FACET_ID` (lowercase letters, digits, dots, dashes, underscores), at most 64 characters
and distinct within their list. Labels are at most 80 characters, `summary` 200, a `reason` 300,
a `unit` 24, a progress `text` 120; a record has at most 32 dates and 32 conditions
(`FACET_LIMITS`). `since` is a local date, with or without a time (`YYYY-MM-DDTHH:MM`).
`facetsProblem(facets)` says what's wrong as a path and a reason (`dates[1].kind: one of due, …`),
or `undefined`; `isFacets` is its guard. Properties it doesn't know are ignored, so a provider on
a newer SDK can say more than an older consumer reads.

#### Providing facets

A provider adds a `facets` property to the records its own service answers with: it's part of
that service's contract, documented in its README beside the methods. Adding facets is a minor API
bump (`1.3.0` → `1.4.0`).

```ts
services: {
  records: {
    methods: {
      get: async (params) => {
        const r = await db.record(parse(params).id);
        return r ? { id: r.id, title: r.title, facets: facetsOf(r) } : null; // null: no such record
      },
    },
  },
},
```

- Compute facets when answering, from the record's current state, so they are always the level
  now. Say only what is known: leave a facet out rather than guess, and use `"unknown"` for a
  condition the provider can't tell.
- A status or phase may move from any state to any other at any time. Corrections happen: the
  event that completed a service is deleted (back to `open`), a late payment arrives after a
  write-off (`failed` to `succeeded`). Say why in `reason`: consumers put it in their reason lines.
- With `services.changes`, notify the record's id once a change is committed
  ([When a provider's data changes](#when-a-providers-data-changes)).
- Answer for a record that no longer exists with what the contract names, such as `null`, not
  with an error: consumers reconcile that answer as `{ existence: "deleted" }`. A provider that
  keeps deleted records for a while may answer with `existence: "deleted"` itself.

#### Link policies

A consumer holds a `LinkPolicy` on each link to a record, shows it to the person and lets them edit
it. Every rule is optional; an empty policy does nothing:

- `outcomes`: when the record's status is one of these (`succeeded`, `failed`, `canceled`), move
  the item to the same outcome.
- `cancelWhen`: cancel the item when the record is `archived`, `deleted` or its phase `ended`.
- `due: { date, daysBefore? }`: take the item's due date from the record's date with that id,
  optionally that many days before (0 to 366).
- `condition`: the item is open while that condition is on and succeeds when it turns off.
- `mirror`: when what closed the item goes away (the record is open again, the condition is on
  again, the record is back from the archive or no longer ended), reopen the item.

Outcomes stay abstract (`ItemOutcome`: `open`, `succeeded`, `failed`, `canceled`): each consumer
maps them to its own states, such as a task's To do, Done, Failed and Dropped. When several rules
ask for an outcome, the status comes first, then existence, phase and condition; any rule that
closes beats one that says open.

**The policy only undoes what it did itself.** A `LinkMemory` kept beside the link records the
outcome and due date the policy gave the item. When the item no longer has them, or the consumer
says so with `item.manual`, someone else (the person, an agent, another rule) changed it, and
that change stands: the policy doesn't override it, and where it would have acted it returns a
note instead. Archiving or deleting a record that succeeded, a phase ending or a condition
turning off doesn't recast an outcome that still holds; a new status does (a late payment moves a `failed`
the policy set to `succeeded`). The due date starts as the record's date and follows it while the
item keeps the policy's date. Once the person changes the item's own date, theirs wins and a note
says each time the record's deadline moves. Changing the policy's due rule is the person's choice,
so the new rule applies again. Due dates don't move while the item is closed and catch up when it
reopens. A repeating date follows its next occurrence, so a week before a birthday moves to next
year's once the day has passed.

#### Reconciling

Reconciliation is level-triggered, not event-driven. The consumer never relies on seeing a
transition: on each change signal (`onServiceChange`), each re-read (the screen coming into view,
a timer, `onServiceState` reaching `available`), it reads the record's current facets and calls

```ts
reconcile(facets, policy, memory, item, { title, source, today, prefs? }): Reconciliation
// → { outcome?: { to, rule, reason }, due?: { to, reason }, notes, memory }
```

with `item` as `{ outcome, due?, manual?: { outcome?, due? } }`, and stores the returned `memory`.
Because it looks only at the current facets, the policy and its memory, a missed signal (open,
succeeded and open again while the consumer wasn't running) or a repeated one does no harm, and
calling it again with its own result returns no changes and no notes. Statuses and phases may
move between any two states, and every transition is handled.

```ts
onServiceChange: async (service, change, ctx) => {
  if (service !== "records") return;
  for (const link of linksFor(change)) {
    let record: { title: string; facets: unknown } | null;
    try {
      record = await ctx.services.call("records", "get", { id: link.record });
    } catch {
      continue; // unavailable, not allowed or failing says nothing about the record
    }
    const facets = record ? record.facets : { existence: "deleted" };
    if (facetsProblem(facets)) continue;
    const r = reconcile(facets as RecordFacets, link.policy, link.memory, link.item, { title: link.title, source: "World", today: ctx.today(), prefs: ctx.preferences });
    if (r.outcome) await setOutcome(link.item, r.outcome.to, r.outcome.reason);
    if (r.due) await setDue(link.item, r.due.to, r.due.reason);
    for (const note of r.notes) await addNote(link.item, note);
    await saveMemory(link, r.memory);
  }
  ctx.invalidate();
},
```

Only a record the provider says doesn't exist is `deleted`: a provider that is unavailable, not
allowed or failing says nothing about the record, so skip reconciling until it answers. Check
facets with `facetsProblem` first; `reconcile` throws a `TypeError` naming the problem for
invalid arguments (`linkPolicyProblem` and `linkMemoryProblem` check the consumer's own).
Changes the policy makes are the plugin's, not the person's: record them as automatic in the
item's history, and don't toast.

#### Reason lines and notes

Every automatic change carries a reason line, written for people and agents alike, that names
the change, the record, the source plugin and the provider's `reason` when it gave one:

- `Settled: Rent, Jan 2027 is done (World)`
- `Reopened: Car service is open again (World: the event that completed it was deleted)`
- `Failed: Rent, Jan 2027 didn't happen (World: written off)`
- `Canceled: Lease has ended (World: not renewed)`, `Canceled: Rent, Jan 2027 was archived (World)`
- `Settled: Service due no longer applies to Car (World: serviced at 60,000 mi)`
- `Due Mar 5, 2027: 7 days before “Birthday” of Mum (World)`, `Due date moved to …: …`

Notes say what the policy didn't do and why, once per new state of the record:

- `Not changed: Rent, Jan 2027 is done (World); it was marked failed by hand`
- `Not reopened: Car service is open again (World); this link doesn't reopen what it closed`
- `Deadline moved to Jan 20, 2027: “Due” of Rent, Jan 2027 (World); kept Jan 9, 2027, set by hand`
- `No deadline: Rent, Jan 2027 has no “due” date any more (World); kept Jan 5, 2027`

The wording is for reading only: the four outcomes stay `open`, `succeeded`, `failed` and
`canceled` in `outcome.to`. Dates read by `prefs` in the context (`{ title, source, today, prefs:
ctx.preferences }`: region and clock), else by the preferences the SDK last received from ToolBelt.

`title` and `source` (the provider's name, from `ctx.services.state`) fill them in; without a
title the record is "The linked record". `outcome.rule` says which rule asked, for a consumer that
writes its own wording.

### Rich form fields

With `ui.rich-fields`, forms accept five more field types. Each sends `field` with
`{form, field, value}` when the person commits a value; typing stays in the renderer.

| Type | Value | Notes |
| --- | --- | --- |
| `textarea` | text | Several lines; `rows` sets the height. With `markdown: true`, an editor styles Markdown as it's typed (headings, emphasis, code, links) and keeps the source unchanged. Commits on blur and ⌘↵. |
| `datetime` | `""`, `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM` | Local wall-clock date with an optional time. See [Date and time picker](#date-and-time-picker). `time: false` allows dates only. |
| `color` | a hue | Swatches of the named theme colors, which stay legible in every theme. Arrow keys move the choice. |
| `combobox` | text | A searchable list of `{value, label, sub?}`. `freeform: true` also offers “Use …” for typed text, after the matches, so ↵ picks the best match. Typing on the closed field opens it searching for what was typed. |
| `tags` | `[{key, value?}]` | Pills, at most one per key, drawn in the key's `color`, each reading `Key: value` (a flag its label); in a field of one key, whose label names it, the value alone. `keys` declares each key: `flag` keys have no value, `values` keys pick from a list (any text too with `freeform`), others take free text. Add, change and remove all send the whole array. With `required` (a declared field's `required` passes it on) it always holds a value: its last pill has no ×, and the person picks another value from it instead; older hosts show the × and the plugin refuses the empty list. |

`textarea`, `tags` and `color` take the form's full width under their label. Hosts without the
capability reject these field types, so require it. Amounts and numbers have their own fields
([money and number fields](#money-and-number-fields)).

### Option lists

With `ui.options-field`, forms accept an `options` field: an editable list of choices, such as a
label's values or a project's statuses. Its value is `OptionItem[]`, and every change sends the
whole list as `field` with `{form, field, value}`.

| `OptionItem` | Meaning |
| --- | --- |
| `key` | The plugin's stable id for the item. Renaming keeps it, so compare keys to tell a rename from a remove and an add. Items the person adds come back without one: give them keys when you render the field again. |
| `text` | What the item says. Never empty in what the host sends. |
| `color` | With `colors: true`, a hue drawn as the item's dot, which opens a swatch popover. New items come back with the color the list uses least (`leastUsedHue`, exported by the SDK). |
| `count` | Optional: how many things use the item, shown beside it. It isn't sent back. |

People rename an item in place (Return or leaving the row commits it; emptying it keeps the
old text), add items from the last row (Return keeps adding, pasting several lines adds one
item per line, and an item already in the list, ignoring case, is pointed at instead of added
twice), remove an item with its × or Backspace in an empty row, and move between rows with ↑ ↓.
With `reorder: true` they drag the grip or press ⌥↑ ⌥↓. `placeholder` is the add row's hint.
Two items can end up with the same text after a rename: decide whether that merges them or is
refused. The host never asks before removing an item, so let a dialog's Cancel undo it, or
confirm when you save. Hosts without the capability reject the field type, so require it.

#### A grid of options (`ui.options-columns`)

With `ui.options-columns` (ToolBelt 0.52.0 or newer), `columns` turns the list into a grid, for
items that each carry a few settings of their own (a role's place, the kinds it takes, whether
it holds shares). Each item is a row; after its text comes a cell per column, and the cell
holds **another field of the same form**, named by the item's `cells`:

```ts
{ type: "options", id: "roles", label: "Roles", colors: true, reorder: true,
  textColumn: { label: "Role", tooltip: "What this place is called." },
  columns: [
    { id: "place", label: "Place", tooltip: "Participant: one of the parties. Subject: what it's about." },
    { id: "owns", label: "Owns", tooltip: "On: its shares are ownership.", align: "center" },
  ],
  countColumn: { label: "In it", tooltip: "How many are in this role now." },
  value: [
    { key: "r1", text: "Owner", cells: { place: "place1", owns: "owns1" }, count: 4 },
    { key: "r2", text: "Owned", cells: { place: "place2" }, blank: { owns: "The subject is what's owned" }, count: 3 },
  ] }
// …and in the same form: the fields place1, owns1 and place2, as usual.
```

| Field | Meaning |
| --- | --- |
| `columns` | The columns after the items' text: `{ id, label, tooltip?, align? }`. `align: "center"` centers a narrow column (a switch). Ids are unique. |
| `textColumn`, `countColumn` | The heads of the items' own text and of their `count`: `{ label, tooltip? }`. Without `textColumn` the text is headed by the field's label. |
| `OptionItem.cells` | Column id → the id of the field of this form drawn in that cell. Not sent back. |
| `OptionItem.blank` | Column id → why the item has nothing in that column: the cell shows a dash with these words as its tooltip. Not sent back. |

The fields in cells stay ordinary fields. They keep their ids, values and `field` events, a
`when` rule still decides whether they exist, and agents read and set them exactly as before:
the grid is only where the person finds them. The form draws them in the item's row instead of
as rows of its own, a size smaller (a segmented control, a `tags` field whose Add is its plus
alone, a switch), and each names itself with its `label`, so say whose it is there ("Owner
holds shares"). A cell whose item names no field, or a field the form doesn't have, is empty; give
`blank` when the reason isn't obvious.

A head with a `tooltip` is dotted under and explains its column on hover, on focus and on a
tap. Say there what a switch does when it's on and what a number counts: that is what the
person can't see from the cell. With `reorder`, each row starts with its grip, always in sight
(a plain list shows it on hover and focus), to drag it by; ⌥↑ ⌥↓ move it too. In a dialog the grid takes the dialog's width, its label and
`description` above it; give the dialog `wide: true` for more than two or three columns.

Where the field is narrower than 42 rem (a phone, a dialog that isn't wide), the columns
don't fit: each item is its own row with its cells under it, one per line, each after its
column's label, which still explains the column on a tap. A `blank` reason is written out
there, so keep it short.

Older hosts ignore `columns`, `cells` and `blank`: they draw the plain list, and the form draws
the cells' fields as rows, as before. Check the capability only to say things differently (a
longer `description` where there are no heads to explain the columns).

`TagKey.colors` maps a `tags` key's values to hues: each value's pill and its entry in the
value picker take that color instead of the key's. A key with `colors` and no `color` shows a
rainbow dot in the picker. Older hosts ignore it.

Any field can set `autofocus: true`: it takes focus when the dialog opens instead of the first
field, and when the plugin swaps one form for another in an open dialog (an "edit this note"
form replacing a composer). Give swapped-in fields ids of their own so they mount fresh. Older
hosts ignore it.

In a dialog, a titled `form` and a titled `card` (one without actions or `collapsible`) are the
dialog's sections: each title is a heading a step above the field labels, the section's content
is set in under it, and a rule sets each section off from the one above it. Use them for the parts of a dialog (a relation's two sides, a
preview of what it will read like). A card elsewhere stays a box, and so does one in a dialog with
`boxed: true` (capability `ui.card-boxed`, ToolBelt 0.38.0 or newer): a frame around what reads as
one thing, its title inside, tinted in its `tone`. A card's `icon` (capability `ui.card-icon`,
ToolBelt 0.52.0 or newer) is a Lucide icon before its title, wherever the card draws one: a box, a
dialog's section and a drawer's section. It takes the card's `tone` when it has one and is muted
otherwise. Use it for what kind of thing the card holds (the type of term a dialog edits, a kind
of account), with the title still saying it in words: it's decoration, hidden from screen readers,
and a card without a title draws none. Older hosts ignore it. Older hosts draw a dialog's card
as a box and its forms' titles in the labels' size.

A card that shows the thing a dialog's form edits (its icon and its name) can carry that thing's
color too: `color: { form, field }` (capability `ui.card-color`, ToolBelt 0.52.0 or newer) names a
`color` field of a form in the same dialog, and the card's title starts with a dot in that color.
Pressing the dot opens the swatches, and a pick is that field's `field` event, as if the form's
own swatches had been used; the form no longer draws the field. It stays a field of the form:
agents read and set it as before, and an approval's preview marks the dot. The dot is drawn in
a dialog, by a card with a title that isn't `collapsible`; anywhere else, and on older hosts, the
card has no dot and the form draws its swatches.

A form's `appearance: "row"` (capability `ui.form-row`, ToolBelt 0.52.0 or newer) puts its
fields side by side on one line of a dialog, each after its label: a few short fields that
belong together (a name, a verb, an icon). Text, textarea and combobox fields share the room
left; the others keep their own width, and the line wraps where it must. A field's
`description` is its tooltip there. On a phone and outside a dialog the form is drawn as usual.
For hosts without the capability the SDK takes the appearance out before sending the tree
(`withoutRowForms`), so the plugin needs no fallback of its own. When a dialog's content changes height (a plugin
adds or leaves out a section as a switch changes), its height eases over 200 ms, unless the
person reduces motion.

Any field can set `indent: true` to read as a sub-field of the one before it (a repeat's
"Counts from" under "Repeats"): its label is set in beside a dim guide line, in a drawer's
property sheet and in dialogs. Older hosts ignore it. A label-less Markdown `textarea` in a drawer
(a description under the heading) gets no guide line: read or being edited, it shows in the same
bordered box as a `composer`, so opening it to edit changes nothing but the caret.

### Date and time picker

The `datetime` field reads its value in words on a button, as the person's region writes it
("Fri, Nov 20 · 2:30 PM", "Fri 20 Nov · 14:30"), with
"in 5 days" beside it) and shows `placeholder` ("No due date"; default "No date") when it has
none. The year is left out only within about three months (90 days) of today, before or after,
where a date without one can only mean the nearest such day; further away it shows ("Thu, Jan
1, 2026"), whether or not it's this year. ⌫ on the button clears it; ↓, Space, Return or typing opens the picker:

- a box that reads typed dates: `today`, `tomorrow`, weekdays (`fri`, `next fri`), offsets
  (`+3d`, `in 2 weeks`, `+1m`), `nov 20`, `11/20`, `2026-11-20`, a day of the month (`20`),
  each with an optional time (`fri 5pm`, `tomorrow at 9:30`); a time alone means today.
  Return takes what it reads, shown under the box; ↓ moves to the calendar;
- quick picks: `presets` (`{label, value}`, values like the field's) or Today, Tomorrow, Next
  Monday and In a week. A preset with a time sets both; a date-only preset keeps the time;
- a month starting on the person's first day of the week (Settings → Language & region): arrows move by day and week, Page Up/Down by month (with
  ⇧, by year), Home/End to the week's ends, T to today, Return or a click picks;
- with a time, a box that reads `930`, `2pm`, `14:00` or `noon` (↑/↓ step 15 minutes),
  9:00 · 12:00 · 17:00 and No time. Picking a day moves there; Return finishes.

Every pick is sent as a `field` event at once. Esc closes the picker without closing the
dialog.

### Sections, unread rows, selection and drag-to-reorder

Tables can declare `sections`: top-level groups in a fixed order that show even with no rows
(`empty` is shown in the header then) and can start `collapsed`. Rows join one with
`group: "<section id>"`. `Row.unread` and list items' `unread` draw a bold title and a dot for
something new since the person last looked; older hosts ignore them.

With `selectEvents: true` (capability `ui.row-select`), the table sends `select` with
`{table, rowId}` once the selection rests on a row for 400 ms, and `rowId: null` when the
selection is cleared or is on a group header. Use it to mark items read when they are opened.

With `reorder: true` (capability `ui.row-reorder`), people drag top-level rows within and
between sections. A drop sends `reorder` with `{table, rowId, section, before}`: the row goes
into `section` before row `before`, or at the end when `before` is null. A section's `order`
says how it takes drops: `"manual"` (default) at the position shown, `"fixed"` anywhere in it
with the plugin choosing the position (a section sorted by time), `false` not at all.
`dropLabel` and `dropIcon` name what a drop from another section does ("Settle"); the chip
under the pointer shows it. The renderer shows the row in its new place until the next tree,
so apply the move or re-render to undo it. Escape cancels a drag. ⌘↑ / ⌘↓ move the selected row
by keyboard with the same rules and the same `reorder` event: a step within a manual section, or
into the next section that takes drops at its near end (a collapsed one opens). Moves made before
the next tree pile up in the renderer.

### Sub-sections

With `ui.sub-sections`, a declared section can have `sections` of its own: sub-sections, one
level deep (deeper needs `ui.nested-sections`, below). Every section and sub-section id is
unique in the table; validation rejects repeated ids.

```ts
sections: [
  { id: "inbox", label: "Inbox" },
  { id: "progressing", label: "Progressing", sections: [
    { id: "working", label: "Working" },
    { id: "snoozed", label: "Snoozed", empty: "Nothing snoozed", collapsed: true, dropLabel: "Snooze" },
    { id: "watching", label: "Watching" },
  ] },
  { id: "settled", label: "Settled", order: "fixed" },
]
```

A row joins a sub-section with `group: "snoozed"`, or a path starting with it
(`["snoozed", "Folder"]`) for groups inside it; `["progressing", "snoozed"]` means the same.
Rows can still join the parent with `group: "progressing"`; they come first, then the
sub-sections in order, then any other groups in the parent. A sub-section header looks like a
section header, with its icon, label and row count.

Tables indent by one fixed step per level: a child's chevron starts where its parent's content
does, after the parent's chevron. Under a group header that is where the header's icon starts
(or its title, without an icon); the icon never widens the indent. A group's rows put their
chevron or unread slot there, as do its sub-sections and folders, and with bulk actions rows
land in the same place despite the checkbox column. Children of an expanded row start under
the row's text. Rows outside any group start at the edge. It shows even with no rows, with its
`empty` text, and can start `collapsed` (the person's choice is remembered as for sections).
Collapsing the parent hides its sub-sections. The keyboard moves through sub-sections like
any group and skips collapsed ones, and the selection handoff opens a collapsed parent and
sub-section to show the selected row.

With `reorder`, a sub-section takes drops by its own `order`, `dropLabel` and `dropIcon`. A drop
on its header or among its rows sends `reorder` with the sub-section's id as `section`, and
`before` the next row in that sub-section (null at its end). A drop on the parent's header or
among the parent's own rows sends the parent's id.

Hosts without the capability ignore `Section.sections`: a row whose group is a sub-section id
becomes an undeclared top-level group after the declared sections, and drops report only
top-level sections. Require the capability, or when it is absent send a flat layout: either
promote the sub-sections to top-level sections, or keep the rows in the parent with a nested
group path such as `["progressing", { id: "snoozed", label: "Snoozed" }]` (shown as a folder
pill, never when empty, with drops reported as the parent).

### Nested sections

With `ui.nested-sections`, a sub-section can declare `sections` too, and so on, up to
`MAX_SECTION_DEPTH` (10) levels counting the top. Every level works like a sub-section: drawn
with the section-header style, shown even when empty, collapsing on its own, taking drops by its
own `order`, `dropLabel` and `dropIcon`, and named by its id in `reorder`. Rows join one with
`group: "<id>"` or a path starting with it. Ids are unique across the whole table, so a plugin
grouping by several things gives each section an id built from its path (`"web/inbox"`).
Validation rejects an eleventh level and repeated ids at any depth. `Section.muted` dims the
section, its sections and their rows (an archive). When a row moves into a collapsed section
(or one inside a collapsed section), that collapsed header flashes once.

### Adding to a group

With `ui.group-add`, a table's `groupAdd` (an `Action`) puts a button on every group header: each
declared section and sub-section at any depth, and each level of the rows' `group` paths
(folders). It adds a row to that group. Pressing it sends the action with `{ table, groups }`:
the keys of the headers from the outermost down to the one pressed, a section by its `id` and a
row group by its `id ?? label` (`["todo", "todo/l3=Home"]`, `["kind:7"]`). The plugin opens its
new-row dialog with the values those groups stand for already filled in, the same values a drop
into that group would set. A group that stands for no value, like a date bucket inside a status,
simply leaves that field as a new row would have it. The host checks the table and the path
against the tree.

- **Where it shows.** An icon button (the action's `icon`, else a plus) at the right end of the
  header, after the other buttons shown only while the header is hovered or selected (Focus), and
  always on touch screens. The count follows the label. Its tooltip gives the label, the group and the action's `key`. The header's menu (right
  click, or a long press on touch) lists it first, and a selected header's summary in the details
  drawer has it as a labeled button.
- **Keyboard.** The action's `key` runs it on a selected header that takes it, before a toolbar
  action with the same key: give it the key of the toolbar's New (`n`) and New on a header adds to
  that group.
- **Leaving it off.** `Section.add: false`, or `add: false` on a group label object, leaves the
  button off that header and every group inside it (Settled, Archived, an Ended shelf).
  `disabled` on the action shows it dimmed everywhere.
- **Declaring it.** It is offered on the screen's page: declare it `on: "page:<screen>"` (its
  `when` reads the page's facts) and draw it with `ui.action(id)`. Give it an id of its own
  (`new-task-in`) rather than reusing the toolbar's New, and `agent: false`: agents fill the
  dialog's fields directly when they add a row, so they don't need a group's shortcut. Agents
  read neither `add: false` nor a `groupAdd` kept from them.
- Hosts without the capability ignore `groupAdd` and `add`: the toolbar's New still works.

### Filters that group

With `ui.filter-group`, a page's `Filter` can carry `group`: true while it groups the page's
rows, false while it could. When any filter has it, the toolbar arranges the filters in one row:
the grouping ones first, in level order, numbered and joined by ›, a divider, then the others,
then the page's `controls` after another divider. A filter's menu opens with a **Group by**
switch above its search. Turning it on makes the filter the last level; off, the first of the
others. People can also drag a filter to reorder it, or across the divider to group or stop
grouping, and press ⌥← / ⌥→ on a focused filter to step it along the row (over the divider
groups or ungroups). The row shows each move at once, sliding the filters and keeping focus and
an open menu with the moved one, and sends one event:

```ts
{ name: "filter-arrange", payload: { order: string[]; grouped: string[] } }
```

`order` has every filter id in its new order; `grouped` the grouping ones, in level order. The
plugin regroups and sends the filters in that order. Drawing the groups is the plugin's: it
declares sections for them. `groupDisabled` (text) keeps a filter's switch off and says why,
for a plugin with a depth limit; a drag that would group it is refused in place.

`Filter.default` (`{ values, label }`) names a filter's starting selection. While `selected`
matches it, the button shows the label ("Status · Ongoing") without the filtering highlight;
otherwise the menu offers **Reset to <label>** beside Show all. Selection still follows the
usual rule: nothing checked means no filtering.

### Row trees and context rows

With `ui.row-tree`, a table can let people arrange rows into a tree:

- `reorderOnto` (text, with `reorder`) lets rows at any depth be dragged, not only top-level
  ones, and makes the middle half of each row a drop target. A drop there sends `reorder` with
  `onto`: that row's id, its top-level row's section, and `before: null`. The chip under the
  pointer shows the text ("Make it a subtask"). Rows can't be dropped onto themselves or rows
  nested under them. Between rows, drops work as before; a nested row's drop isn't shown early.
  Such tables count every row in a group at any depth.
- `Row.context` (a row id) makes a row stand in for another row, shown here so the rows nested
  under it keep their place (a parent task listed in another group). It's drawn dimmed and in
  italics, isn't counted, can't be dragged or dropped onto as itself (a drop onto it means the
  row it names), and selecting it selects that row when it's shown. Give it no actions.

Nest rows with `Row.children` as usual, `open: true` to start expanded.

With `ui.context-select`, the table's `contextSelect: true` lets people select context rows
like any other, so the keyboard moves through them in place. Give a context row the actions,
`targets` and `pane` of the row it stands for: they show as usual, and every event from it
(actions, pane events, `select`) carries `rowId`: that row's id, so it acts as that row. A drop
before it sends `reorder` with `before`: that row's id too, with the section the drop is in. While
a row or one of its context rows is selected, the others are drawn with a soft version of the
selection color, showing they're the same thing.

### Section focus

With `ui.section-focus`, the person can work in a few of a table's declared sections and nothing
else. Declare the table in the view; the plugin writes no focus code and keeps rendering every
section:

```ts
definePlugin({
  views: { "screen:tasks": { search: true, focus: { tasks: [] } } }, // table id → starting focus
  render: { "screen:tasks": (ctx, view) => tasksPage(view) },         // view.focus.tasks: string[]
});
```

- **The view.** `focus` (table id → section ids) is part of the person's view like `sort`: the
  SDK applies the `section-focus` event (`{ table, sections }`; `[]` leaves), which doesn't
  reach `onEvent`, tells `onView` first (it may refuse), fills the table's `focus` in the tree,
  and the host saves it and shows it on every screen of the person. The SDK also keeps
  `lastFocus`, the focus last entered, which the host's picker starts from (`Table.lastFocus`).
  One table per surface is focused at a time. Regrouping (`filter-arrange`) ends a focus and
  forgets the last one: the section ids mean something else.
- **What the host shows.** Only the focused sections, with everything nested in them, in declared
  order and open. Sections around a focused one show no header, and neither does a single
  focused section whose rows all sit in its sub-sections. The page's toolbar gives way to a
  focus bar: a chip per section (× removes it), a button that opens the picker, a line naming
  the filters that still apply, the page's actions and **Leave**. `/` and ⌘F bring the search
  box into the bar. The sidebar and the screen's tabs are hidden (⌘ shortcuts still switch
  screens, and the focus is there on return); the details drawer stays. The popover shows the
  bar too and has no chrome to hide.
- **Entering.** A button on a section's header (on hover, and on the selected header), `F` on a
  selected header, or the header's menu (right click, or a long press on touch). ⌘-click or
  ⇧-click the button, or `⇧F`, to gather several: a tray lists them, `↵` enters and Esc drops
  it. `F` anywhere else, or the button at the right of the pane header, opens a picker of every
  declared section, starting from the last focus. A selected row's action and a toolbar action
  with the key `f` come first, as with other keys.
- **Leaving.** **Leave**, removing the last chip, or Escape twice: Escape first closes what is
  open and clears the selection as usual, then the bar says "Esc again to leave focus" for 1.5
  seconds. The rest of the screen returns as it was (the unfocused table keeps its own scroll
  position and folded groups) and the sections that were focused flash once. On touch only
  **Leave** ends a focus, and a toast offers **Return**. A screen that didn't start a focus
  shows a toast when one arrives.
- **Rows from outside.** A row selected from outside the focus (a link, a line, an agent
  showing it) brings its section along as a guest, drawn as a dashed chip, until the selection
  moves on. The saved focus doesn't change.
- **Empty and missing.** A focused section without rows keeps its header and `empty` text; with
  no rows in any, the table says so and offers **Leave**. A focused id the table no longer
  declares is left out; the focus doesn't end by itself. Keep declaring a focused section while
  it is empty (`view.focus` names them).
- **Agents.** A focus is the person's. An agent's instance has none (`view.focus` is empty and
  its tables carry no `focus`), an agent can't send `section-focus`, reads and actions reach
  every section, and a view an agent sets for the person keeps the person's focus.
- A plugin may read `view.focus` for its own choices, such as where a new row lands. Older hosts
  never send the event and get no `focus` in the tree; `section-focus` can't be an action id.

### A page sidebar

With `ui.page-sidebar`, a `page` carries `sidebar`: a column of the plugin's items at the page's
left (a chart of accounts per book, a notebook per topic), with the page's other children beside it
showing the selected item. It looks and behaves like ToolBelt's own tab sidebar (Settings).

```ts
type PageSidebar = {
  id: string;
  title?: string;             // the heading over the items
  items: SidebarItem[];       // at most MAX_SIDEBAR_ITEMS (200), unique ids
  selected?: string;          // an item's id; the SDK fills it from the view (below)
  actions?: Action[];         // every item's menu (right click, a long press, ⇧F10)
  add?: Action;               // the "+" under the items, sent with { sidebar }
  reorder?: boolean;          // drag (or ⌘↑/⌘↓) to move items: `sidebar-reorder`
};
type SidebarItem = { id: string; title: string; icon?: string; count?: number | TextValue; dot?: Dot; hue?: Hue; actions?: string[]; facts?: Facts };
```

```ts
definePlugin({
  views: { "screen:settings": { sidebar: { books: null } } },   // sidebar id → start item (null: the first)
  render: {
    "screen:settings": (ctx, view) => {
      const items = books.map((b) => ({ id: b.id, title: b.name, count: b.accounts.length, hue: b.hue }));
      const book = selectedOf(items, view.sidebar.books);          // the chosen item, else the first
      return { type: "page", sidebar: { id: "books", title: "Charts of accounts", items, actions, add, reorder: true }, children: details(book) };
    },
  },
});
```

- **Selection is view state.** Declare the sidebar in `views[surface].sidebar`. The SDK applies
  the reserved `sidebar-select` event (`{ sidebar, item }`), which doesn't reach `onEvent`, tells
  `onView` first (it may refuse), fills `selected` in the tree and gives the plugin
  `view.sidebar[id]`. The host saves it with the person's view, so it survives re-renders and
  restarts, and every screen of the person follows it. An unset or stale id falls back to the
  first item: read it with `selectedOf(items, view.sidebar.id)`. `ctx.selectItem(surface,
  sidebar, item, instance?)` changes it from the plugin. A sidebar the view doesn't declare gets
  `sidebar-select` in `onEvent` and sets `selected` itself.
- **Items.** A row is 36px: the item's `icon`, its `title`, its `dot` and its `count` at the right
  (a number, or a typed value ToolBelt formats). `hue` tints the item's two-letter tile on the
  collapsed rail. The selection is the tab sidebar's sliding shape.
- **Menu.** `actions` is each item's menu. An item's `actions` (ids) offers only those, as a row's
  do; without it, every one. A `destructive` tone is drawn in red after a rule, and `confirm` asks
  first. The action is sent with `{ sidebar, item }`.
- **Add.** `add` is a "+" row under the last item in the primary color, its label as the
  tooltip; it is never dragged. It is sent with `{ sidebar }`.
- **Reorder.** With `reorder`, the person drags a whole row as in the tools sidebar (it lifts
  after 5px, or a long press on touch; Esc cancels), or presses ⌘↑ / ⌘↓ on the focused item. Each
  move sends `sidebar-reorder` (`{ sidebar, item, before }`, `before` the item it now precedes, or
  null at the end) to `onEvent`; the plugin stores the order and renders it. The host shows the
  new order until then.
- **Width and rail.** About 224px wide. The right edge resizes it; dragging it far left,
  double-clicking it, ↵ on it or the button at the bottom collapses it to a 52px rail of tiles
  with the titles as tooltips. A page too narrow for the column and its content folds it by
  itself. Width and collapse are kept per plugin and screen on the person's device.
- **Phones.** On a narrow screen the items are a list, as Settings' tabs are; choosing one opens
  it as a page with a back button (and the left-edge swipe), and its menu opens with a long press.
- **Agents.** Agents read the items with their ids, counts and the one shown, and pick one with
  their own view (`view.sidebar`, or `sidebar.<id>=item` in a screen resource); they never send
  `sidebar-select`, and their instances keep their own selection. They run an item's menu action
  with `row` naming the item, the add as a page action, and with `reorder` the built-in "Move"
  (`sidebar-reorder`) with `row` and `target`: the item it goes before, or `"end"`.
- **Declared mode.** Declare the sidebar on its surface, `sidebar: { id, label, item, describe?,
  facts?, reorder? }`, item actions `on: "sidebar:<id>"` (with `when` over the item's facts), and
  the add `on: "page:<screen>"`. Draw them with `ui.sidebarActions(id)`, `ui.sidebarItem(id, {
  id, title, facts, … })` (its actions are those its facts pass) and `ui.action(addId)`; the host
  refuses a render whose sidebar, `reorder`, actions or items' offers differ.
- **Older hosts.** A host without the capability ignores `page.sidebar` and draws only the
  children, and never sends the events. Nothing is stripped: check
  `ctx.capabilities.has("ui.page-sidebar")` and fall back (a segmented control or a choice
  control for the item). In declared mode, a host without it refuses `surface.sidebar` and
  `on: "sidebar:<id>"`, so require ToolBelt's version that has it (`requires.host`).
  `sidebar-select` and `sidebar-reorder` can't be action ids.

### Row dots, section pills and pane buttons

- `ui.row-dot`: `Row.dot` (a `Dot`) sits in the row's leading slot, the one the unread dot uses,
  so the first column's text lines up whether a row has dots or not. With the unread dot too,
  they sit side by side ending where the slot does, this one on the left; on a row whose slot
  holds its expand chevron, dots sit just left of it. A first cell's `dot` still draws before
  its text.
- `ui.section-pill`: `Section.pill` (`{ color?, shade? }`, as on a `Tag`) draws a section's
  label as a colored pill sized to its header: the same look rows give that value as a tag
  (a label's value used as a group).
- `ui.section-more`: `Section.more` (an `Action`) is a quiet button on the section's header,
  and an outlined one in its summary when the header is selected, for rows the plugin leaves out
  ("Show 100 older"): a long table sends only so many and offers the rest. Pressing it sends its
  action with `{ table, section }` (the host checks both against the tree); the plugin then sends
  more rows. A section without rows of its own can carry it, with `empty` saying what's left out
  ("312 older settled tasks"). Agents read it under the table with the action to run.
- `ui.group-add`: a table's `groupAdd` (an `Action`) is a button on each group header that adds
  a row to that group, sent with `{ table, groups }` (the header keys from the top); `add: false`
  on a section or group label leaves it off there and inside. See
  [Adding to a group](#adding-to-a-group).
- `ui.pane-buttons`: the table's `paneButtons: true` is accepted for compatibility. Since
  ToolBelt 0.18.0 every details drawer, `details` or `pane`, shows its row's actions in the
  dock (see [The drawer's dock](#the-drawers-dock)), so it no longer changes the layout.

- `ui.heading-note`: a `heading` text field's `note` (text) is a small neutral pill above the
  heading, drawn like a cell's `prefix`: an id over the title.
- `ui.cell-prefix`: `Cell.prefix` (a `Tag`) is a pill before the cell's text, on its line: an
  id in front of a title.
- `ui.cell-tag-open`: a table's `tagOpen` (an `Action`) makes the pills in its rows' cells
  (`Cell.tags`) that have a `value` links: pressing one sends the action with `{ table, rowId, tag }`
  (its row, or the row a `contextSelect` context row stands for, and its `value`). The row is
  selected first, without opening its details, so Back returns to it (touch screens have no Back
  through rows). Use it for pills that name another row, which the plugin shows with
  `ctx.navigate`. A link has a chevron and a larger touch area. It is for the pointer:
  offer the same on the keyboard as a row action. Declare it `on: "page:<screen>"`, usually
  `agent: false`. The same capability adds `Tag.lead`: a few quiet words before a pill ("also
  needs"). Older hosts ignore both, so the pill is plain and the `lead` words are missing:
  require the capability, or put those words in the pill's text without it.
- `ui.row-tray`: `Row.tray` makes a row nested under another the heading of a soft box holding it
  and every row under it, level with the text of the row's siblings: a task's subtasks, then a box
  "Then" with the tasks that come next. The heading is a short line across the table with its
  first cell's `text`; while the box is closed, that cell's `sub` and `suffix` follow on the same
  line ("Then 2 tasks · 1 overdue"). Other cells aren't drawn, so leave them blank. Pressing the
  heading, or ↵ on it, opens and closes the box (`open`: open at first); it is selected and acts
  as any row does (often a context row for the row it's under), but shows no ⋯ button and, on a
  phone, doesn't open details. Inside, rows have no lines between them nor a chevron: rows nested
  further always show, a small step in, and a `tray` in a tray is an ordinary row. Their dots
  (`unread`, `Row.dot`) follow the text, as there is no slot for them. The same
  capability adds `Tag.whenClosed` (in a cell's `tags`: a pill shown only while the rows under its
  row are closed, such as "Then 2") and draws `Tag.lead` before a `prefix` pill. Older hosts draw
  ordinary nested rows, always show the pill and leave out the `lead` of a prefix.
- `ui.cell-suffix`: `Cell.suffix` and a list item's `suffix` (a `Tag`) are a pill right after
  the text or title, on its line and before any `marks`: what tells a row apart from others
  named the same (a repeating task's year). It's drawn as an outline, a hairline border with no
  fill (a `color` tints it instead), and stays whole while the text truncates. On a list
  item it doesn't need `open`. Older hosts drop it, so require the capability when it matters.
- `ui.tag-multiple`: `TagKey.multiple` lets a `tags` field hold a key several times, once per
  value (Blocks: #3, Blocks: #7), for many-valued keys such as relations. The Add menu keeps
  offering it; each value appears once per key.
- `ui.tag-create`: a `tags` field's `create` (an `Action`) lets the person make a new value from
  the Add value picker of any key that takes one: a button under the list, labeled with the
  action's label and the typed search ("New task “Fix login”"). Clicking it closes the picker,
  adds no pill and sends the action with `{ form, field, key }`, plus `text` when something was
  typed (and `rowId` in a drawer). The plugin makes the value, usually by opening a dialog, and
  renders the field again with the new pill. ↵ still picks the highlighted value; flag keys and
  a pill's own value picker don't offer it. Older hosts refuse the field, so require the
  capability before sending `create`.
- `agent.lists`: [lists on a row](#lists-on-a-row): a table's `lists`, `adds` on a tags field or
  an action, the place `items:<list>`, and `of`/`group` on the `list` and `timeline` nodes that
  hold a list's items. Older hosts refuse the declaration, so require the capability.
- `event.unchanged`: an event's result may say nothing changed (`onEvent` returns `{ unchanged:
  true }`, [events and results](#events-and-results)). Older hosts ignore it.
- `ui.tag-add-only`: a `tags` field with `addOnly: true` is only its Add button, for values the
  screen already shows elsewhere as a list of their own (a task's relations, each in a section).
  It draws no pills and ignores `value`; every key stays on offer, a single-valued one too; and
  each pick sends the field's change with just that tag, `[{ key, value }]`, for the plugin to
  add to what it holds. An agent setting the field adds each tag it names. Older hosts draw
  `value` as pills and send the whole list, so require the capability.
- `ui.focus-tag-key`: an action's `focusKey`, beside a `focus` that names a `tags` field, opens
  that field's Add picker at the key's values, as if the person had pressed Add and picked the
  key: "Add child…" on a section of children. The picker opens at the button that ran the
  action (aligned to its end), not at the field's own Add, and the keyboard goes back to that
  button when it closes. A key the field doesn't offer opens the picker at its keys. With this capability a drawer section's own actions (a `card`'s, in a row's pane)
  honor `focus` too, going to that element of the same pane instead of being sent; they're sent
  as usual when the pane has no such element. Older hosts send a card's action and only focus
  the field for a row's.
- `ui.tag-add-button`: with `addOnly`, a `tags` field's `add` (`{ label?, primary? }`) dresses
  its Add button: `label` is its text ("Add relationship") and `primary` fills it, as a
  section's main action. In an inline form, give the field an empty `label` and the button
  stands alone on its own line, left-aligned, instead of beside a label: a form of its own placed
  where the button belongs (above the sections it adds to) works well. Older hosts draw a plain
  Add.
- `ui.rich-tag-picker`: a `tags` key's values can be drawn as rich rows in its pickers (the Add
  picker and a pill's value picker). The page carries the details once, in `tagCatalogs` (by id:
  `{ details, groups? }`, `details` by value: `title`, `prefix`, `icon`, `iconTone`, `meta`,
  `metaTone`, `sub`, `tags`, `group`, `search`), and each key names the one it uses
  (`catalog`), so fields on every row that take the same values don't each repeat them. A key
  adds what it suggests (`suggested`: values, best first, each with a short `reason`) and what it
  can't take right now (`unavailable`: value → why). The picker lists Suggested first (with a
  sparkle and the reason as the row's second line), then the catalog's `groups` in order, then
  values without a group, then the unavailable ones, dimmed with their reason, which can't be
  picked. A pill whose value has an `icon` in its key's catalog shows it before its words. Typing folds the groups into one list of the values matching every word (title, value,
  prefix, second line, `search`), the ones it can take first, suggestions first among them, then
  by how well they match. ↵ picks; in an `addOnly` field ⌘↵ picks and keeps the picker open for
  the next, showing the values as the plugin renders them again. The list has no scrollbar of its
  own: a slim one shows only while it scrolls, as everywhere in ToolBelt. Keep `values` complete:
  agents and older hosts read only it, and older hosts draw a plain picker. With
  `ui.catalog-values` a key with a `catalog` may leave `values` out: it takes every value its
  catalog details, in the catalog's order. Many keys over the same values (a task's relations to
  any other task) then don't each list them: seven keys over a thousand tasks are 7,000 values in
  every drawer otherwise. The SDK lists them on the key for hosts without the capability, and
  ToolBelt lists them for agents. The SDK also leaves out a catalog no key in the rendered tree
  names (the drawers and dialogs that use it are closed), so a large catalog costs nothing while
  it isn't needed.
- `ui.tag-search` (ToolBelt 0.43.0 or newer): a catalog with `search: true` is one the plugin can
  also search itself, such as by meaning ([a catalog the plugin searches](#a-catalog-the-plugin-searches-uitag-search)).
  Older hosts ignore it and find by words only.

- `ui.list-open`: a `list`'s `open` (an `Action`) makes its items links: clicking an item, or ↵
  on it, sends that action with `{ list, item }` instead of only selecting it (its own actions
  keep their buttons and keys). Items then also take `prefix` (a pill before the title) and
  `tags` (pills on the second line, before the subtitle). In a drawer pane the event carries
  the pane's `rowId` too; to go to another row, answer with `navigate(screen, { select })`.
- A list item's `subtitle` is set in the body font, like prose ("Automatic, 12 months");
  `subtitleMono: true` sets it in monospace, for a path, an id or a command (ToolBelt 0.50.0 or
  newer). ToolBelt 0.49.0 and older set the subtitle of every item without `tags` in monospace,
  so `subtitleMono` keeps the same look on every host and needs no capability.
- `ui.list-inset`: a `list`'s `inset: true` keeps an icon's space before items without an
  `icon`, so their text starts where it would after one and the list reads as indented.
- `ui.list-subject` (ToolBelt 0.38.0 or newer): a `list`'s `appearance: "subject"` draws what a
  dialog is about (the task it deletes) to stand out: each item on a soft panel, its title large
  and wrapping instead of cut short, its `prefix` and `suffix` pills larger, its `meta` at the top
  right. Older hosts draw an ordinary list.
- `ui.choice-cards` (ToolBelt 0.38.0 or newer): a `select` field's `appearance: "cards"` shows
  every option at once as a card the person picks (a radio group; arrow keys move the pick):
  its `label`, and under it the option's `description`, saying what picking it does. Cards sit
  side by side where they fit and one under another where they don't (a phone). The picked card
  is outlined; an option's `tone` (`"danger"` for one that deletes) outlines and tints it in that
  tone. In a dialog the field takes the dialog's width, its label (the question) above the cards.
  A dropdown shows a `description` as a quieter second line and ignores `tone`. Agents read each
  option with its description. Older hosts draw a dropdown, so require the capability where the
  descriptions matter.
- `ui.tag-placeholder` (ToolBelt 0.52.0 or newer): a `tags` field's `placeholder` is what it
  reads while it holds no pill, muted, before its Add button: what an empty field means where
  that isn't "nothing" ("Any kind" for the kinds a role takes). Read-only, it stands where "None"
  would. Older hosts ignore it.
- `ui.tag-select` (ToolBelt 0.52.0 or newer): a `tags` field's `appearance: "select"` draws it as
  a dropdown instead of a pill: a select's trigger showing the value's icon (from the key's
  catalog) beside its words, which opens the key's value picker (the rich picker, with a
  catalog). Use it to pick one of many things that have an icon or a description (a kind's icon,
  an account), where a pill reads as a label rather than a control. It applies to a field with
  one key that holds one value (not a `flag`, not `multiple`, not `addOnly`), usually `required`;
  any other field, and a read-only one, keeps its pills. The value is the same `TagValue[]`, and
  agents read and set it as any tags field. Older hosts ignore it and draw the pill.
- `ui.segmented-field` (ToolBelt 0.50.0 or newer): a `select` field's `appearance: "segmented"`
  draws its options as a segmented control, for two to four short, exclusive options ("In" or
  "Out"). It is a radio group: ←/→ (and ↑/↓) move the pick and wrap around, Home and End go to the
  ends; an option's `description` is its tooltip. Segments share the row and wrap onto a second
  row where they don't fit (a phone). For hosts without the capability the SDK drops the
  appearance before sending the tree, so they draw the field as a dropdown with the same options
  and value; the plugin needs no fallback of its own. Agents read and set it as any select.
- In a row's drawer pane, a list item's own action names its item as the list's `open` does:
  the event carries `{ list, item }` and the pane's `rowId` (ToolBelt 0.17.0 and later; before,
  only the pane's `rowId`). Outside a pane it carries the item's id as `rowId`, as always.
- `ui.list-rail-dot`: a list item's `railDot` (a `Segment`: `{ color?, hollow? }`) draws its dot
  on a drawer section's rail in that color, or with `hollow` as an outline, instead of the plain
  gray one. An item on a rail has its `unread` dot after its title, so titles line up; leave
  `dot` out where `railDot` says the same. Send the same segments as the section's `segments` (`ui.card-segments`), in the
  same order, and each item reads as its place in the bar. `current` and `planned` items keep
  their own dots; a list outside a drawer section has no rail and shows nothing.
- `ui.duration-field`: forms accept a `duration` field, a length of time in whole minutes:
  `{ type: "duration", id, label, value, min?, max?, presets?, none?, description? }`. It's
  edited in place as days, hours and minutes, like a native time field: each part is a
  spinbutton (↑/↓ step it and carry into the next part, ⇧ steps by 10, digits type it, ←/→ move
  between parts, ⌫ clears it, Esc puts the value back), and leading parts that are zero stay
  quiet. A menu at its end offers `presets` (`{ label?, value }`, read aloud as "2 days 4 hours"
  without a label). With `none` (such as "Never"), `value` can be `null`, offered first in that
  menu. `min` and `max` bound it (minutes, 0 to 999 days); a typed value is clamped to them,
  and validation refuses a value, preset or `null` that doesn't fit. The `field` event's value
  is the minutes, or `null`, sent on leaving the field, ↵ or a pick. Older hosts refuse the
  field: require the capability.
- `ui.recurrence-field`: forms accept a `recurrence` field, a repeat rule:
  `{ type: "recurrence", id, label, value, anchor?, presets?, none?, placeholder?, description? }`.
  `value` is a `Recurrence`, a structured subset of the iCalendar repeat rule (RFC 5545 RRULE) on
  local dates: `{ freq: "daily" | "weekly" | "monthly" | "yearly", interval, byDay?, byMonthDay?,
  byMonth?, bySetPos?, until?, count? }`. `byDay` entries are `{ day: "mo" … "su", nth? }` (`nth` 1
  to 5 or -1 to -5, monthly and yearly only: the 2nd Tuesday, the last Friday); `byMonthDay` days
  are 1 to 31 or -1 (the last day) to -31; `byMonth` months 1 to 12; `bySetPos` picks among each
  period's dates (`byDay` Mon–Fri with `bySetPos: [-1]` is the last business day); `until` is an
  inclusive local date and `count` the number of occurrences, one or the other. The button reads
  the rule in words ("Every 2 weeks on Monday and Thursday", "Monthly on the 2nd Tuesday",
  "Yearly on December 10"). Its popover takes `presets` as
  quick picks (`{ label?, value }`, described when unlabeled), and controls that build one: how
  often, every how many, which weekdays, which days of the month or the year, and when it ends. It
  previews the next dates counted from `anchor` (a local date, maybe with a time; today when
  absent). With `none` ("Doesn't repeat"), `value` can be `null`, and ⌫ on the button clears it.
  The popover edits a draft: the `field` event's value is the rule (or `null`), sent once when it
  closes with a change (Done, a preset, or clicking away); Esc discards it. Validation refuses an invalid rule, naming the part. Older hosts refuse
  the field: require the capability. The SDK exports the rule's helpers, so a plugin schedules
  exactly as the field previews: `occurrences(rule, anchor, { after?, limit? })` (dates in order,
  each keeping the anchor's time), `nextOccurrence(rule, anchor, after)`, `describeRecurrence`,
  `parseRecurrence` (typed text, or null), `recurrenceProblem` and `isRecurrence`. Periods count
  from the anchor's (weeks from Monday); a period's dates default to the anchor's weekday, day or
  date; a day a month doesn't have (the 31st, Feb 29) falls on its last day; the anchor itself is
  an occurrence only when it matches. Agents fill the field with typed text or a rule object.
- `ui.recurrence-choices` (ToolBelt 0.39.0 or newer): a `recurrence` field's `choices` are answers
  that aren't rules, such as "As soon as I settle it" for a series whose next item is made when the
  last is settled: `choices: { value, label, description? }[]`, 1 to 8 of them, no two with the same
  `value` or label (in any case). `value` may then be a choice's `value` (a string), and the field
  sends it as the `field` event's value. The button reads the choice's `label`. The builder's
  Repeats menu lists them, after the none option and before the frequencies; while one is picked the builder hides its rule's
  controls and the preview line shows the choice's `description` instead of the next dates. A preset
  or a frequency replaces it; ⌫ and Clear still set `null` (only with `none`).
  Validation refuses a text `value` that is no choice's, naming `value`. Agents fill the field with
  a choice's value or label before reading the text as a rule, read the field's kind as the rule
  words plus "or one of: As soon as I settle it [settled] — …", and read a chosen value by its
  label. A declared recurrence field lists the same `choices` (each `{ value, label, description?
  }`), and a render must send exactly those, as with `none`. Older hosts refuse the property:
  require the capability.
- `ui.select-unpicked` (ToolBelt 0.40.0 or newer): a `select` whose `value` is no option's (`""`
  by convention) has nothing picked yet: cards show no card picked (the first takes the keyboard),
  a dropdown shows "Choose…". Agents read it as "nothing picked yet". Older hosts show the first
  card picked: require the capability.
- `agent.required-fields` (ToolBelt 0.40.0 or newer): a declared form field's `required: true` is a
  question with no default, such as whether deleting a task deletes the tasks under it. While the
  dialog shows the field (see its `when`) and it is empty (nothing picked, no text, no date, no
  tags), ToolBelt refuses an agent's press of the dialog's button before the person is asked,
  naming the field and its choices and telling the agent to take the answer from the person's
  words or ask them. The map reads it "required, no default: from the person's words, else ask
  them". The plugin keeps its own button disabled until the field is filled, and still checks on
  submit. Start such a select with nothing picked (`ui.select-unpicked`). Older hosts refuse the
  property: require the capability.
- `agent.entry-options` (ToolBelt 0.53.0 or newer): a declared select's or combobox's choices may
  be the values of one vocabulary entry, the one its holder's fact names (`options: { vocabulary,
  entryFrom }`, a fact declared `{ vocabulary }`), with fixed choices beside them (`also`):
  [choices that follow a fact](#choices-that-follow-a-fact). Older hosts refuse the renders: require
  the capability.
- `agent.guide` (ToolBelt 0.55.0 or newer): the declaration's `guide`, how to work in the plugin,
  which the map gives agents after its own rules ([declaring the interaction map](#declaring-the-interaction-map)).
  Older hosts refuse a declaration that has it: require the capability.
- `agent.summary-choices` (ToolBelt 0.40.0 or newer): an approval preview's summary may carry
  `choices` (at most 4): what was picked in the dialog that decides how far the change reaches,
  each `{ question, answer, description?, tone?, items?, more? }`. ToolBelt draws each under the
  item's facts, in the summary and under "Picked in the dialog" in the details: the dialog's
  `question`, the `answer` in bold with its `description`, and the `items` it reaches (`{ title,
  ref?, suffix?, depth? }`, at most 50, `depth` nesting them, `more` counting the rest), in red
  with a cross for `tone: "danger"`. Agents read it as "question → answer (description): items".
  On a host without the capability the SDK leaves `choices` out.
- `ui.composer-lines` (ToolBelt 0.41.0 or newer): a one-line composer's `lines` sends a paste of
  several lines at once, line breaks and indents kept
  ([composers](#composers-and-writing-in-place)). Older hosts run the lines together.
- `ui.row-swipe` (ToolBelt 0.41.0 or newer): a table row action's `swipe` (`"leading"` or
  `"trailing"`) reveals it under a sideways swipe on touch screens, and the side's first action
  runs on a full swipe ([swipe actions](#swipe-actions)). Older hosts ignore it.
- `ui.filter-sections`: a filter option's `section` groups the menu the way the plugin
  structures its values. Consecutive options with the same `section` form a group, groups are
  divided by a separator, and a named section shows its name above its options (options without
  one form unnamed groups). With sections the menu keeps the plugin's order and dims options
  counted 0; without, options counted 0 move below a divider. Older hosts ignore `section`.
- `ui.tag-open`: a `tags` field's `open` (an `Action`) makes each pill's value a link: clicking
  it sends that action with `{ form, field, key, value }`. The pill's key ("Blocks:") still opens
  the value picker to change it; a pill without its key (a field of one key) opens it from its
  icon, or a chevron. A flag pill, having no value, is a link as a whole.

In dialogs, form labels take one column width (7rem) across every form of the dialog, so
stacked forms line up; longer labels wrap.

### A catalog the plugin searches (`ui.tag-search`)

The picker's own search finds values by their words, instantly, in the renderer: what the person
types never reaches the plugin. A catalog with `search: true` says the plugin can rank its values
for a query too, such as the tasks closest in meaning to a description. When the person pauses
(about 250 ms) on at least `TAG_SEARCH_LIMITS.queryMin` (3) characters in a picker over it,
ToolBelt asks the plugin with a host `tag-search` message (`{ id, surface, instance, catalog,
query }`, the person's instance) and the SDK calls `onTagSearch(catalog, query, ctx, { surface,
instance })`. Return `{ values, label?, note? }`: values of the catalog, best first; `label`, the
group's heading (default "More matches"; at most 40 characters); `note`, a quiet line in it (at
most 200), such as why nothing more was found ("Finding by words only: …"). Null, a thrown error
(logged) or no handler adds nothing.

```ts
definePlugin({
  render: { "screen:main": () => ({ type: "page", tagCatalogs: { tasks: { details, search: true } }, children }) },
  onTagSearch: async (catalog, query) => {
    const ids = await closestInMeaning(query); // a service call, say
    return { values: ids.map(valueOf), label: "By meaning" };
  },
});
```

ToolBelt keeps the values its screen's catalog details (others can't be picked), each once, at
most `TAG_SEARCH_LIMITS.values` (20), and shows those the words didn't already match and the key
can take now in a group of their own after the word matches, with a quiet "Searching…" row while
it waits. The keyboard moves through them like any other row. It waits at most
`TAG_SEARCH_LIMITS.ms` (2 s), then shows nothing more; an answer to a query the person has since
changed is never shown, and the picker keeps its last 20 answers while it's open. A search changes
nothing: it isn't an event, is never journaled, and runs in the SDK alongside events (it may wait
on a service; a slow event doesn't make it late), so it must not change anything either. The fake
host's `tagSearch(catalog, query, { surface? })` asks as ToolBelt does and returns what it would
show.

### Collapsible cards

With `ui.collapsible-cards`, a `card` with `collapsible: true` folds its children away under its
header: a guide, a checklist or advanced settings the person opens when needed. It needs an `id`
and a `title` (validation refuses it otherwise). The header (a chevron, the title and the
description) is one button that opens and closes it, with `aria-expanded`; the card's
`actions` stay buttons of their own beside it and don't toggle it. In a row's drawer pane the
card is a titled section, collapsible the same way.

Whether it's open belongs to the person: ToolBelt keeps it per surface and card `id` (and
drawer row) across renders, screen switches and restarts. `open` sets how it starts (closed by
default). After that, ToolBelt follows `open` only when it changes between two renders to a
boolean (`undefined` before counts as a change), so a plugin can open the card when something
points to it, and otherwise leaves the person's choice alone. To open it from an action, such
as a Test button whose check failed, leave `open` out until then and send `open: true` in the
render that reports the failure; to be able to open it again after the person closes it, drop
`open` again (such as when the next check starts): dropping it changes nothing on screen.

With `ui.card-segments`, a card's header can summarize what it holds while it's closed:
`segments` is a small bar between the title and the description, one `Segment`
(`{ color?, hollow? }`) per thing in the card, in their order: filled in its `color` (a muted
gray without one) or, with `hollow`, an outline for what hasn't started. Up to ten are drawn one
by one; past that, neighbors that look the same merge into stretches as wide as their share and
the bar keeps its width, so send them grouped. The bar is decoration, hidden from assistive
technology and agents: say what it shows in `description` ("1 of 3 settled"), which
`descriptionTone` colors (a `Tone`: `warning` when something is late, `success` when all is
done). Neither needs `collapsible`. With `ui.card-description-at`, `descriptionAt` (epoch ms) is a
time ToolBelt writes after the description, as the history element writes its times: how long ago
within six hours, otherwise the day and time ("Last updated" becomes "Last updated 3h ago" or
"Last updated yesterday 14:05"), kept current as time passes. Agents read it as an absolute time
with how long ago. Older hosts ignore it.

In a row's drawer pane, a section's summary (its bar and description) sits on the right of the
header line, against its actions, and the whole line left of the actions opens and closes it. An
action with `primary` is drawn as a small filled button, so a section's main action (Add) can't
pass for its chevron; others stay quiet icon buttons with their label as a tooltip. With
`ui.section-button-label`, an action's `showLabel: true` writes its label beside its icon: give
a section's main action `primary` and `showLabel` ("Settle it" on a suggested settlement), and
without `primary` it's an outlined button. Keep the label short: it stays on one line, and when
the title side would get narrower than 12 rem the buttons move under the title, at the right
(a phone's sheet). Older hosts ignore `showLabel` and draw the icon alone, so give the action an
`icon` and declare the capability optional. The section's rail runs under the first letter of
its title.

With `ui.card-icon` (ToolBelt 0.52.0 or newer), a card's `icon` is a Lucide icon before its
title, in a drawer's section (after the chevron of a collapsible one) as in a box and a dialog's
section: what kind of thing the section holds. It's muted unless the card has a `tone`. Older
hosts ignore it.

With `ui.card-pinned`, `pinned` holds nodes that show under the header whether the card is open
or closed, ahead of its `children`: a composer, so the person can write an update without opening
the card that lists them. Without `collapsible` they're simply the first children. Agents read and
use them like children. Older hosts ignore them, so put them in `children` there.
Children stay mounted while closed (their state is kept) but can't be focused. Opening animates
the height over 200 ms and closing over 150 ms, except with reduced motion and on first paint.

Agents read a collapsible card's children whether it's open or not, as for any card; JSON leaves
out `collapsible` and `open`. Older hosts ignore both and show the card open, so a plugin can
declare the capability optional.

### Choice controls

With `ui.choice-control`, a page's `controls` can hold `{ type: "choice", id, label, icon?,
value, options }`: a toolbar button reading "<label> · <chosen>" that opens a menu of radio
items. Options with the same `section` sit under that heading, in order of first appearance,
and `description` adds a quieter second line. Changes arrive as `field` events with `form` and
`field` set to the control's id, like a segmented control.

### Modifier shortcuts

With `ui.modifier-keys`, `Action.key` may put `alt+` and/or `shift+` (in that order) before a
key or `up`, `down`, `left`, `right`: `"alt+up"`, `"shift+s"`. They act on the selected row
and are shown as ⌥↑ and ⇧S. Plain keys behave as before. Older hosts reject these keys.

Action keys also work inside an open action menu (the row's ⋯ menu, the drawer's ⋯ menu and a
split button's alternatives): the key runs the action as picking its item would, with its
`confirm`, or asks which target first. Other letters jump to matching items. Older hosts
only moved the highlight there.

### Toolbar action keys

`Action.key` on a page's toolbar actions works too ("n" for New task) and shows as a key hint on
the button. It runs while the page has the keyboard and no field, menu or dialog does. A selected
row's action with the same key comes first. Older hosts show the button without the hint and
ignore the key.

### Page toolbar layout

A page's toolbar is one row. Its search, `controls`, `filters` and `summary` sit in a
strip that scrolls sideways when they don't fit (trackpad, touch, or a control taking focus),
with no scrollbar; a cut-off edge fades and shows a ‹ or › button. Page `actions` stay at the
right. Below 640 px of toolbar width, actions with an `icon` show as icon buttons, their label and
key in a tooltip. Below 480 px (a phone) the toolbar stacks: the search and the actions on one
row, the other controls scrolling on a second. No plugin change is needed; older hosts wrap the
toolbar instead.

On phones and tablets the host also moves screen tabs to a bottom bar (give every screen an
`icon` and a short `title`), opens row details and panes in a bottom sheet when a row is tapped,
and shows dialogs as bottom sheets. See [remote-access.md](remote-access.md), "Narrow screens"
and "Touch". Below 480 px of table width, a group header's `summary` leaves its column for the
header's own line, beside the label when it fits and under it when it doesn't; a page of only
tables lets each table take its rows' height, and the page scrolls as a whole; a dialog's title
stays on one line, its full text in a tooltip (a tap shows it wrapped). A row's `stats` sit two to
a row in a phone's sheet or a narrow drawer, three from 28 rem, as the `stats` node's tiles do: a
last tile alone on its row takes the row's width. Below 480 px of table width, groups also nest by
12 px instead of 28, and when no row has an expand chevron, an unread dot or a `Row.dot`, rows
leave out the slot those use, so a row's text starts near the edge. A value too long for its
column ends in … wherever ToolBelt cuts it (a plain text cell in a column that doesn't `grow`
shows the whole of it on hover); a growing column wraps it instead.

### Timelines

With `ui.timeline`, a `timeline` node shows dated Markdown notes in the order given (put the
newest first for status updates), down a rail: each `TimelineEntry` has `id`, `at` (epoch ms)
and `text`, and optionally `edited` (shown as "edited …" when later than `at`), `author`,
`title` and `actions` (ids from the timeline's `actions`; default all). Entry actions show as
icon buttons on hover and focus and arrive as events named by the action id with
`{timeline, entryId}`; `confirm` is honored. Keyboard: Tab enters on one entry, ↑/↓ (or J/K)
and Home/End move, Return runs the entry's first action, an action's `key` runs it and ⌫ or
Delete runs its destructive action. Double-clicking an entry runs its first action. `selected`
marks an entry (the one being edited) and scrolls it into view. `empty` is shown with no
entries. Older hosts reject the node, so require the capability.

### The drawer's dock

Every details drawer (a row's `details` or its `pane`) shows the row's actions in a dock: a pill
floating over the bottom of the drawer, built from the actions as declared, with no field of its
own. Everyday groups come first and groups whose actions are all destructive last; the first
action of the first group is the main one, filled and labeled. The others follow in their groups,
with a divider between groups, as icon buttons whose tooltip gives the label and key (and ↵ for
the table's `enter`); when there's room they get their labels too. The dock fits itself to the
drawer's width, and refits as the drawer is resized: as many of the main action's group as fit,
as many of those labeled as fit, then later groups' actions as icons, in order. A destructive
action joins only when everything fits. What doesn't show is under ⋯, in its groups, with split
actions' alternatives under them and keys on the right; `.` opens it while the keyboard is in the
drawer, and ←/→ move between the dock's buttons. Split actions (`menu`) keep their chevron, an
action with `targets` on the row asks which one, and `confirm` asks first, as everywhere. The
drawer's content scrolls clear of the dock and fades under it. On a phone the details sheet ends
with a bar of labeled icons instead, More holding the rest.

So order a row's actions with the dock in mind: put the move a person makes most often first,
group what belongs together, and give every action an `icon` and, where it helps, a `key`.

### Row panes: editing in the details drawer

With `ui.row-pane`, `Row.pane` (a list of nodes) replaces the row's `details` and `stats` in the
details drawer, so the row can be edited where it's shown instead of in a dialog. The row's
actions are in the drawer's dock (below). Events from nodes in the pane carry the row's id as `rowId`,
including `field` events, so a form can keep a stable id. A `card` in a pane is drawn as a
titled section without a box (its title in body-size semibold text, a soft rule faded at both ends
in the room above it when other content precedes it; a lone label-less `addOnly` tags form right before a card
whose action has `focus` on that field takes the rule above itself instead, sitting with that card), its content on a timeline's rail, as History draws its records: a
dim vertical line from the first entry's dot to the last's, each node an entry with a dot, and a
`list` putting each of its items there instead (a `current` item's dot is filled; a `planned`
item, one that isn't there yet, is dashed with a hollow dot, its meta on a second line and its
actions as labeled buttons; `number` puts a muted "3." first on an item's title line). A section
holding a `history` or `timeline` keeps that one's own line. Its actions also carry the row's id.
A selected item of a section's list shows only while the keyboard is in that list: when focus
leaves it, the selection clears, so no section shows an item selected that keys no longer reach. Key nodes by `id`: a node
that keeps its id keeps its state (and focus) across renders even when nodes before it come
and go.

#### Drawers sent when asked (`ui.lazy-panes`)

A drawer sent with every row makes a long table heavy: a few hundred rows with full drawers pass
the tree's `LIMITS.nodes` (50,000 values), and the screen then can't be shown at all. With
`ui.lazy-panes`, build each drawer with `lazyPane(() => nodes)` instead of a plain list:

```ts
rows: tasks.map((t) => ({ id: String(t.id), cells: cells(t), pane: lazyPane(() => taskPane(t)) }))
```

The SDK sends such a row with `lazyPane: true` and no `pane`, and calls the builder only for the
rows ToolBelt asks for, in the render that sends them. ToolBelt asks with a `panes` message
(`{ surface, instance, rows: { <table id>: [row ids] } }`, each replacing the instance's last) for:

- on every person's screen (the window, the popover, paired devices), each table's selected row
  and the rows just above and below it, as the selection moves, so stepping with the arrow keys
  finds the next drawer ready. The instance's ask is the union of its screens' (at most
  `PANE_ROWS`, 32, per table);
- for an agent, the rows it reads with `row` or `details: true` (the first 10 listed) and the
  rows it acts on, before it reads or acts.

Until the drawer comes, the details drawer (or sheet) shows the row's actions and, after a
moment, placeholder lines; an action with `focus` waits for the drawer and then goes in. Each
`panes` message renders only that instance again; screens that ask for nothing render as before.
The builder runs synchronously with the data the rest of the tree saw; one that throws shows its
error in the drawer, not in place of the screen. On a host without the capability, the SDK builds
every drawer, as with a plain `pane`, so the same code serves older hosts until the plugin
requires a host that has it. Test kits ask with `fakeHost().panes(surface, rows, instance?)`.

A form with `appearance: "inline"` is a dense property sheet: labels in a narrow column, controls
that read as text until hovered or focused, and each field committing on its own (one-line text
on ↵ or leaving, pickers on a pick). A field with an empty `label` spans the width; with `indent`
too, it's set in beside a thin rule, as a description sits under the heading. A `text`
field with `heading: true` is drawn as the title, large and wrapping; Esc puts it back. A
Markdown `textarea` shows the formatted text (or its placeholder) and turns into an editor on
a click that isn't on a link; its links open in the default browser. A filled one also has an
edit button at its top right, shown on hover or focus and always on touch screens, so a value
that is all link can still be edited; Tab reaches it before the links. An empty one opens on a
click, ↵ or Space. Leaving the editor or ⌘↵ commits, Esc puts the text back. The sheet has no room for
descriptions: a field's `description` shows when the pointer rests on its label.

Keyboard: → on a row with a pane moves the keyboard into the drawer (its first control),
opening the drawer when it's closed. Esc anywhere in the drawer goes back to the table, unless a
control used it first (an editor putting its text back). `Action.focus` names a pane element (a
composer's id, or a field of a pane form): running the action from its key, the row menu or the
drawer bar focuses that element instead of sending the action. When the drawer can't show (the
window is too narrow), the action is sent as usual, so keep a dialog for that case. The table's
`enter` names the row action ↵ runs instead of the first inline one; with its `focus`, ↵ goes
into the drawer. A row with neither opens its ⋯ menu on ↵, as `.` does.

Moving through rows with the arrow keys, Home or End brings the keyboard into the screen's first
table even if focus was on a toolbar button, so the next keys carry on there. A focused widget
keeps its own keys: ←/→ on screen tabs or a segmented control, arrows in a radio group or menu,
typing in a field. With nothing selected, any arrow selects an end row. → on a row without a
pane moves into the open drawer's first control too.

## Keyboard and accessibility

Every node is keyboard-operable without plugin code: tables and lists hold focus on their
container and announce the selected row or item (`aria-activedescendant`, with grid/treegrid and
listbox roles), timelines rove focus between entries, and forms use native controls. A focused
collection with nothing selected shows a focus ring; a collection without focus shows its
selection in a quieter fill, so the full selection color always marks where keys go. Lists in a
screen answer arrows only while focused (a page that merely contains one still scrolls); the
screen's first table also answers while focus is elsewhere on the screen. F6 / ⇧F6 move between
the sidebar, the screen tabs, the content and the details drawer. Give actions a `key` and
`label`: the key appears as a hint and as the control's `aria-keyshortcuts`, and the label is its
accessible name.
Older hosts ignore `pane`, `focus` and `enter`, and draw an inline form as a boxed one; require
the capability when the pane is the only way to edit.

### Composers and writing in place

With `ui.composer`, a `composer` node is a box for writing something new: an update, a comment,
a quick task. Sending runs its `action` as an event named by the action id with
`{composer, text}` (plus `rowId` in a row pane) and empties the box; an unsent draft is kept,
per row, while the window is open. By default it's a Markdown editor that grows when focused
and sends with ⌘↵. With `single: true` it's one line sent with ↵, which suits compact lists. `key` (one letter or digit) focuses it from the rest of
the surface when nothing is being typed. With `single` and `lines: true` (capability `ui.composer-lines`,
ToolBelt 0.41.0 or newer), a paste of several lines is sent at once as one event: `text` keeps
the line breaks and each line's indent, with any draft around the caret joined in, and drops
trailing spaces and blank lines at either end. A plugin can make each line an item (a pasted
shopping list becomes several tasks). Typing still sends one line; older hosts paste the lines
run together into the box. Esc, or ↓ in a one-line composer, goes back to the list
or table.

A `timeline` with `edit` (an action) lets people edit an entry's text in place: the action's key,
its button, ↵ or a double-click turns the entry into an editor; ⌘↵ or leaving saves and sends the
action with `{timeline, entryId, text}` (only when the text changed), and Esc cancels.

`Action.input` asks for text before the action is sent; its event carries `text`. In a list a line opens under the item: ↵ sends, Esc cancels. Elsewhere a small Markdown editor
asks, sent with ⌘↵. `input.placeholder` prompts what to write. `confirm` still applies after.

### Markdown and targeted details

A `DetailItem` with `markdown: true` draws its value as Markdown in the details drawer; long
values fold with Show all. An empty `label` draws no label line. `target` is sent as the
`target` of the item's `actions` (`{rowId, target}`), so an item can stand for one of the row's
things, such as a note to edit. Older hosts show the text and send no target.

### Document tables

A table with `appearance: "document"` drops the lines between rows and the tint of section
headers: the whole table sits on one background, like a page of notes, and hovered and selected
rows are drawn as rounded bars inset slightly from the sides. Column headers, sections, nested
rows, expanding and collapsing, keyboard navigation, dragging and the details drawer work exactly
as in the default `"grid"` appearance. Older hosts ignore it and draw the grid.

### Tag shades

`Tag.shade`, from 0 (lightest) to 1 (the full color), draws a tag as one step of its color's
intensity, for values with an order such as High · Medium · Low. Hosts round it to five steps.
Each step is an opaque background computed per theme with a text color that meets WCAG AA
(4.5:1), so shaded tags stay readable in every theme and on a selected row. `TagKey.shades` maps
a key's values to shades for the `tags` field: its pills and its value picker use them.
`default` and `muted` tags have no shades. Older hosts ignore `shade` and draw the usual tint.

### Text styles and dots

`Cell.style` and list items' `titleStyle` (`TextStyle`) draw text in a `color` (any `Tone` or
`Hue`), `bold` or `italic`, in any combination: an overdue task's title in red, a draft in
italics. A style's `color` wins over a cell's `tone`. Colors stay readable on a selected row or
an active list item. Older hosts ignore both fields.

A list item's `dot` sits right before its title, after its icon, as a cell's `dot` sits before
its text; with `unread` the unread dot comes first.

A dot's color can also be `"rainbow"`: a multicolored dot for something whose parts each have
their own color, such as a label whose values are colored one by one. It arrived with
`ui.options-field`; older hosts refuse it, so require that capability before sending it.

### Dialog keyboard

A dialog focuses its first form field when it opens (else the dialog itself); when that field,
or one a plugin focuses, is a `tags` field (a chip picker), the keyboard lands on its Add button,
not on its first chip. ⌘Return runs the primary action from anywhere, Markdown editors included,
after committing what is being typed; its button shows ⌘↵. Return in a one-line field (text,
money, number) commits what was typed and runs the primary action too, as a form on the web
does; a money or number field that can't read its text keeps the dialog open. Elsewhere Return
doesn't submit: like Space, it opens the focused picker (date, select, combobox), picks the
highlighted item in an open one, ticks a checkbox or flips a switch, presses the focused button,
and starts a new line in multi-line fields. Tab moves through every control, including out of Markdown
editors. Inside dialogs, forms drop their card and line up labels in one column and controls,
as wide as the dialog allows, in the other; descriptions sit under their control. A resizable
dialog opens at a reading width and its content's height until the person resizes it.

### Segmented toolbar controls

Pages may provide `controls`, an array of segmented nodes, beside the search box. Each
control has `id`, `value`, optional accessible `label`, and `options` with `value`, `label`,
optional `icon` and optional `tooltip`. Tooltips appear on hover and keyboard focus.
Selection sends `field` with `{form: id, field: id, value}`; the plugin persists meaningful
preferences and returns the selected value. Controls wrap on narrow surfaces.
This additive contract requires a host/SDK containing segmented toolbar support; older
hosts ignore `controls`. Consumers must wait for the public SDK release and declare a
compatible host range before publishing a package using it.

### Table column layout

Columns declare layout constraints; ToolBelt solves them the same way for every plugin and
keeps the person's choices in the renderer. Plugins express importance through these
generic fields, not through host knowledge of what a column means.

| Field | Meaning |
| --- | --- |
| `width` | Normal width in px, or `"content"` (the default): the widest value seen. |
| `grow` | Takes spare space: `true` or a weight shared with other growing columns. |
| `shrink` | Weight for giving up space, down to `minWidth`, before columns hide. Default: the `grow` weight. |
| `minWidth`, `maxWidth` | Limits in px. Growing columns default to a 240 px minimum, others to 40 px. |
| `priority`, `optional` | Drop order when the minimums don't fit: highest `priority` first, `optional` before all others. |
| `resizable` | Dragging its right edge resizes it. Default: true except for growing columns. |
| `reorderable` | Dragging its header moves it. Default: true except for the first declared column. |
| `fold` | When the column is dropped for width, its value joins the row's second line, after the first column's `sub`, as "Title value" ("Due Dec 28"), in the cell's `tone` or `style` (an overdue date stays red). The `sub` gives way first; values that still don't fit end in …. Older hosts ignore it. |

Layout order: start at the person's width, else `width`, else measured content; give spare
space to growing columns by weight; take a shortfall from shrinking columns; then, with the
table's `overflow: "hide"` (default), drop columns. Columns without a `priority` drop by their
displayed position, so a column the person moves left outlasts the ones to its right. The first
column and growing columns never drop. `overflow: "scroll"` keeps every column and scrolls
sideways instead. A table in a card fills the card: when none of its columns grows, its wordiest
text column (left-aligned, no set `width`, the longest text on average) grows in its place and
gives up width down to 120 px before others drop. On a full page, spare room sits after the last
column.

Header dividers are always visible. A column's right edge is the boundary with the next column, and dragging it keeps the edge
under the pointer. Widening takes any free room after the last column first, then width from
the columns to the right, nearest first, each down to its minimum. Narrowing gives the width to
the nearest column on the right. Columns to the left never move, and growing columns take
whatever remains. When a column grows to fill the table, the last column's right edge is the
table edge and can't be dragged. Double-clicking an edge restores the default widths of the
columns on both sides. Dragging a header elsewhere moves it among movable columns; Escape cancels.
Non-movable columns keep their declared slot. Group summaries follow their column.

ToolBelt saves widths and order per plugin and table `id`. It stores only widths the person
changed, so later default changes still apply. Columns added by a plugin update appear after
their declared neighbour, and removed keys are ignored. Bump the table's `layoutVersion` to
discard saved layouts when columns change meaning. Plugins receive no layout events.

A sparkline draws oldest to newest and sits before the cell's text, so its newest point is
next to the current value. Sparklines and chips appear when a cell has room: always in content-sized columns at their
measured width, and in other cells once the cell is at least 6.5 rem wide. Older hosts ignore
the new fields, except that a numeric `grow` fails their validation; declare a host range
containing table column layout before publishing a package that uses it.

