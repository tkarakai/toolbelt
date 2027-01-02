# @toolbelt/sdk

Bun SDK for Toolbelt's declarative plugin protocol. Install a pinned SDK release archive in
your plugin repository; no Toolbelt source checkout is required. The current SDK version is
`0.2.0-dev.5`, package format 1 and protocol 3. SDK build version is diagnostic; host/Bun
ranges and negotiated capabilities determine compatibility. Hosts run only plugins built for
their protocol.

```ts
import { definePlugin, dataDir, packageRoot, payload, asset } from "@toolbelt/sdk";
```

| Export | Purpose |
| --- | --- |
| `definePlugin`, `Context`, UI/protocol types | Render open screens, send lines and handle actions/lifecycle |
| `dataDir()`, `packageRoot()`, `payload(relative)`, `asset(name)` | Separate writable data from immutable package files and declared assets |
| `defineMigration` | Initialize/migrate staged managed data and report bounded completion |
| `validatePackage(root)` | Check a built output directory before archiving |
| `typed`, `formatMoney`, `parseMoney`, `formatNumber`, `parseNumber`, `formatDate`, `formatDateTime`, `formatMonthDay`, `formatWeekdayDate`, `formatMonth`, `formatTimeOfDay`, `formatStamp`, `localToday`, `formatQuantity`, `CURRENCIES`, `currencyOf` | The person's language and region (`ctx.preferences`, `onPreferences`): typed values ToolBelt formats on screens, and the same formatting for text the plugin writes; see "Language & region" in docs/plugins.md; count "today" with `ctx.today()` (the person's time zone) |
| `@toolbelt/sdk/package` | Manifest types, schema parser, capabilities and limits |
| `@toolbelt/sdk/validation` | Runtime message/tree validation |
| `@toolbelt/sdk/testing` | `fakeHost`: the production SDK in memory with the host's checks (results, tags, refusals, undeclared ids, side-effect-free previews) |
| `@toolbelt/sdk/search` | Search, edit distance and highlighting helpers |
| `RecordFacets`, `facetsProblem`, `LinkPolicy`, `reconcile` | Describe a record's state for other plugins, and decide what a linked item becomes |

Render keys are `screen:<manifest-screen-id>` (and `floating` for a floating plugin).
`Context.invalidate()` coalesces renders; unchanged trees are not resent.

`Context.lines(lines)` (capability `ui.lines`) says what the plugin has for the person right now:
ToolBelt shows every plugin's lines in the menu bar popover and on paired devices, most pressing
first. Each call replaces the set. A line's button sends a declared, non-destructive action as an
event with surface `"lines"` and `{ rowId }`; a `leaves` button finishes on the plugin's screen
(`navigate`). In tests, `fakeHost().lines` is what people see and `line(id, action)` presses a
button. See "Lines" in docs/plugins.md.

`views` declares each surface's search, filters, sort and page controls with their starting
values. The SDK keeps one view per open instance (every person's screen shares `PERSON`, each
agent view has its own), applies the view events itself, writes the view into the tree's
controls and calls `render(ctx, view)` per instance; filter the data by `view`. The host saves
the person's view, so plugins don't persist view state.

`actions` and `forms` declare, plugin-wide, every action id the trees and toasts use and every
form, with its `effect` (`view`, `write`, `external`, `destructive`; forms `view` or `write`);
the host rejects a render that uses anything undeclared. `onEvent`'s fifth argument is
`{ id, instance, origin, agent?, view }`; its return value (nothing, `false` or `{ data }`) and
thrown errors become the event's `result`, which the SDK sends. `onOpen`/`onClose` fire per
instance, `onView` may refuse a view change by returning `false`, and `ctx.declare()` re-sends
the declarations. See docs/plugins.md, "Actions, forms and events", and its "Designing actions for agents" (one id per meaning, openers `view`, one approval per change).

An action declared `preview: true` can describe an agent's run of it before the person is asked:
`onPreview` (same arguments as `onEvent`) returns `{ text, marks? }` (light Markdown, and marks
on the fields, rows, entries or items that change), `{ unavailable }` or `null`, and must not
change anything (the SDK ignores effects while it runs). `fakeHost().preview()` tests it and
fails when the plugin sends anything while describing. A form's `fields.<id>.agent: false` (with
`describe`) keeps that field for the person; `fields.<id>.describe` alone tells agents, in the plugin's
map, what a field they may fill means (what each tag of a tags field does). See docs/plugins.md, "Approval previews".

`declarePlugin({ purpose, surfaces, actions, forms, dialogs, vocabularies })` puts a plugin in
declared mode (capability `agent.declared-map`; require it in the manifest): it declares what
every screen offers (each action's label, places and the facts of the rows that offer it, dialogs
with their forms and submit actions (several where finishing asks the person only sometimes), fields with what they take, filters, and vocabularies for the
person's own words) and returns builders that draw the screens from it (`ui.toolbar`,
`ui.rowActions`, `ui.row`, `ui.form`, `ui.dialog`, `ui.filter`, `ui.action`). Pass it as
`definePlugin({ declared: ui, … })` in place of `actions` and `forms`. ToolBelt computes the
plugin's map for agents from the declaration alone and rejects a render that doesn't match it;
`fakeHost().rejected` lists such renders with the reason, and `renderProblem`/`declarationProblem`
are exported for tests. See docs/plugins.md, "Declaring the interaction map".

A row's collection of things with actions of their own (a task's relations, its updates) is
declared as a list (capability `agent.lists`): `lists` on its table, `adds: <list>` on the tags
field or the action that adds to it, and the items' actions on `items:<list>`; the `list` or
`timeline` node that holds the items names the list in `of`, and each item gets
`ui.itemActions(list)`. Agents read it as a list and never set it. `onEvent` returns
`{ unchanged: true }` (capability `event.unchanged`) when things were already as the event
wanted: ToolBelt tells the agent nothing changed and records nothing. See docs/plugins.md,
"Lists on a row". `Context.capabilities` contains negotiated
host support. Declare used features required or implement an actual fallback when optional
capabilities are absent. Keep stdout protocol-only; use stderr for diagnostics.

`Context.navigate(screen, {select?})` shows one of the plugin's declared screens on the screen
that sent the event being handled and selects a stable row/list item ID there. Call it while
handling an event, such as a toast button (`surface: "toast"`): the SDK tags it with the event,
and the host ignores untagged calls, calls more than 10 s after the event, and a second call for
the same event. It requires the `navigate`
capability; without it the method returns false and sends nothing. `Context.moveOn(row)` says
the person is done with a row (watched, scheduled, settled): on the screen that sent the event,
where that row is selected, the table selects the row that took its place, or on a phone closes
the details sheet and clears the selection (capability `move-on`; false and nothing sent without
it). `Action.menu` turns a
button into a split button with one level of alternatives (`ui.split-action`).

`ui.rich-fields` adds `textarea` (optionally a live Markdown editor), `datetime`, `color`,
`combobox` and `tags` form fields. Tables can declare `sections` and mark rows `unread`;
`selectEvents` sends `select` when the selection rests on a row (`ui.row-select`), and `reorder`
lets people drag rows within and between sections, sending `reorder` (`ui.row-reorder`).
`Action.key` accepts `alt+`/`shift+` combinations such as `alt+up` (`ui.modifier-keys`).
`ui.timeline` adds the `timeline` node: dated Markdown entries with keyboard-driven actions.
`datetime` fields take `placeholder` and `presets`, any field can `autofocus`, and
`DetailItem` takes `markdown` and `target`; older hosts ignore those.
`ui.row-pane` adds `Row.pane`, nodes the details drawer shows to edit the row in place (forms
with `appearance: "inline"`, `text` fields with `heading`), `Action.focus` and table `enter`.
`ui.lazy-panes` sends a row's drawer only while someone may look at it: build it with
`lazyPane(() => nodes)` and ToolBelt asks for the selected rows' (and those beside them, and the
rows agents read or act on); other rows go as `lazyPane: true`, so long tables stay within the
tree's limits. Without the capability every drawer is built.
`ui.section-focus` lets the person focus on a few of a table's declared sections: declare the
table in `views[surface].focus` (`{ tasks: [] }`), keep rendering every section, and read
`view.focus` if the plugin cares; the host does the rest.
`ui.group-add` adds a table's `groupAdd`: a button on every group header that sends the action
with `{ table, groups }`, the header keys from the top, so the plugin opens its new-row dialog
with that group's values filled in. `add: false` on a section or group label leaves it off there
and in the groups inside. Declare the action `on: "page:<screen>"`.
`ui.cell-tag-open` adds a table's `tagOpen`: pills in a cell's `tags` that have a `value` become
links that send the action with `{ table, rowId, tag }`. `Tag.lead` puts a few quiet words before
a pill. Declare the action `on: "page:<screen>"`.
`ui.row-tray` adds `Row.tray`: a nested row that heads a soft box holding the rows under it, level
with its siblings, and `Tag.whenClosed`, a pill shown only while its row is closed.
`ui.page-sidebar` adds `page.sidebar` (`PageSidebar`): the plugin's items in a column at the
page's left, each with a menu (`actions`), a "+" (`add`) and drag-to-reorder (`sidebar-reorder`).
The selection is view state: declare `views[surface].sidebar` (`{ books: null }`), read
`view.sidebar.books` with `selectedOf(items, …)`; the SDK applies `sidebar-select`. Older hosts
ignore the sidebar, so check `ctx.capabilities.has("ui.page-sidebar")`. In declared mode, declare
`surface.sidebar` and item actions `on: "sidebar:<id>"`, and draw them with `ui.sidebarActions`
and `ui.sidebarItem`. The fake host has `sidebar`, `selectItem`, `reorderItem` and `itemAction`.
`ui.catalog-values` lets a `tags` key with a `catalog` leave out `values` and take its
catalog's, so keys over the same long list don't each repeat it; the SDK lists them for hosts
without it. A catalog no key in the rendered tree names isn't sent.
`ui.composer` adds the `composer` node, `timeline` `edit` and `Action.input`.
`ui.toast-key` gives a toast button a ⌘ shortcut (`key: "cmd+z"`), shown on the button and
pressed while the toast shows; older hosts ignore it.
`ui.sub-sections` lets a table section declare `sections` of its own (one level), shown even
when empty; rows join them with `group: "<sub id>"` and `reorder` names them in `section`.
`ui.nested-sections` lets those nest further, up to `MAX_SECTION_DEPTH` (10) levels, and adds
`Section.muted`. `ui.filter-group` lets filters also group (`Filter.group`, `groupDisabled`)
and declare a `default` selection; the toolbar then arranges them and sends `filter-arrange`.
`ui.row-tree` adds `Row.context` (a dimmed stand-in for another row) and the table's
`reorderOnto` (drag rows at any depth, and drop onto a row: `reorder` with `onto`).
`ui.choice-control` adds the `choice` toolbar control, a menu of radio choices with sections.
`ui.context-select` lets context rows be selected in place, acting as the row they stand for
(table `contextSelect`). `ui.row-dot` adds `Row.dot`, in the leading slot beside the unread
dot. `ui.section-pill` adds `Section.pill`, a section label drawn as a colored pill.
`ui.heading-note` adds a heading field's `note` (an id above it). `ui.cell-prefix` adds
`Cell.prefix`, a pill before a cell's text. `ui.cell-suffix` adds `suffix`, a pill right after a
cell's text or a list item's title.
`ui.list-open` makes list items links (`open`) with `prefix` and `tags` pills; `ui.tag-open`
makes a `tags` field's pill values links (`open`); the key still opens the picker.
`ui.list-inset` indents a list's icon-less items by an icon's width (`inset`). A list item's
`subtitleMono` sets its subtitle in monospace (a path, an id); without it, newer hosts use the
body font.
`ui.list-subject` draws a list as what a dialog is about (`appearance: "subject"`): on a soft
panel, its title large and whole. `ui.choice-cards` draws a `select` as cards
(`appearance: "cards"`), each option with a `description` of what picking it does and an
optional `tone`. `ui.card-boxed` keeps a card in a dialog a box (`boxed: true`) rather than one of
the dialog's sections.
`ui.collapsible-cards` lets a `card` with an `id` and a `title` fold its children under its
header (`collapsible`); `open` sets how it starts and, when it changes between renders, opens
or closes it (such as `open: true` after a failed check); otherwise the person's choice stands.
`ui.card-segments` adds a card's `segments`, a small bar in its header with one `Segment`
(`{ color?, hollow? }`) per thing it holds, and `descriptionTone`, its description's color.
`ui.card-description-at` adds a card's `descriptionAt`, a time written after its description as
the history element writes times, and `ui.card-pinned` its `pinned` nodes, shown whether a
collapsible card is open or closed (a composer). `ui.history-created` adds a `history` node's
`created`: the timeline ends with when the row was made.
`ui.list-rail-dot` adds a list item's `railDot`, the same `Segment` as its dot on a drawer
section's rail, so an item reads as its place in the bar.
`ui.duration-field` adds the `duration` form field: whole minutes edited as days, hours and
minutes, with presets and an optional none value (`null`). `ui.filter-sections` groups a
filter's menu by each option's `section`.
`ui.recurrence-field` adds the `recurrence` form field: a repeat rule (`Recurrence`, a subset of
the iCalendar RRULE on local dates) picked from presets or built with controls, previewing its next dates from an `anchor`. The SDK exports `occurrences`,
`nextOccurrence`, `describeRecurrence`, `parseRecurrence`, `recurrenceProblem` and `isRecurrence`,
so a plugin's dates match the field's preview. `ui.recurrence-choices` adds its `choices`
(`RecurrenceChoice`: `{ value, label, description? }`), answers that aren't rules ("As soon as I
settle it"), listed in its Repeats menu above the frequencies; the field then holds and sends the choice's `value`.
`ui.select-unpicked` lets a `select` have nothing picked yet (a `value` no option has, `""`).
`agent.required-fields` adds a declared field's `required`: a question with no default, refused
empty before the person is asked. `agent.entry-options` adds choices that follow a fact: a
declared select's `options: { vocabulary, entryFrom }` are the values of the vocabulary entry its
holder's fact names (a fact declared `{ vocabulary }`), with fixed ones beside them (`also`), so a
field whose choices depend on what a dialog is about is declared once. `agent.guide` adds the
declaration's `guide` (at most 4,000 characters): how to work in the plugin, given to agents with
its map (what goes where, the order a new thing is recorded in, what to ask the person after a
change). `agent.summary-choices` adds an approval summary's `choices`:
what was picked in the dialog, with the items it reaches, nested.
`ui.row-swipe` adds a table row action's `swipe` (`"leading"` or `"trailing"`): on touch screens
a sideways swipe on the row reveals it, and pulling the row all the way runs the side's first
one unless it's destructive. In declared mode it's part of how the button is drawn, like `icon`.
`ui.composer-lines` adds a one-line composer's `lines`: a paste of several lines is sent at once,
line breaks and indents kept, so each line can become an item.
`ui.tag-search` adds `TagCatalog.search`: the plugin can rank the catalog's values for what the
person types in a picker over it (`onTagSearch(catalog, query, ctx)`, answered with `{ values,
label?, note? }` within 2 s), shown after the word matches in a group of their own, such as
"By meaning". Older hosts never call it; the fake host's `tagSearch` does as ToolBelt does.
`ui.tag-multiple` lets a `tags` key hold several values (`TagKey.multiple`).
`ui.tag-create` puts a `tags` field's `create` action under each Add value picker: it sends
`{ form, field, key }`, plus the typed search as `text`, for the plugin to make a new value.
`ui.tag-add-only` makes a `tags` field only its Add button (`addOnly`): no pills, and each pick
is sent on its own for the plugin to add. `ui.focus-tag-key` adds an action's `focusKey`, which
opens the `tags` field its `focus` names at that key's values, at the button that asked, and
lets a drawer section's own actions use `focus`. `ui.tag-add-button` dresses an add-only field's
button (`add`: `label`, `primary`). `ui.rich-tag-picker` draws a key's values as rich rows
(id, title, icon, date, a second line), from a catalog the page sends once (`tagCatalogs`) and
the key names (`catalog`), with the key's `suggested` values first and its `unavailable` ones
dimmed with why.
`ui.pane-buttons` puts a pane row's actions in buttons at the bottom of its drawer (table
`paneButtons`).
`ui.options-field` adds the `options` form field, an editable list of choices (`OptionItem`)
with optional reordering and a color per item; `leastUsedHue` picks colors for new items the
same way. `TagKey.colors` gives `tags` values colors of their own; older hosts ignore it. A dot can be
`"rainbow"` for something whose parts each have their own color.
`ui.options-columns` makes an `options` field a grid: `columns` (with `textColumn` and
`countColumn`) head it, each with a `tooltip` that explains it, and an item's `cells` put other
fields of the same form in its row (`blank` says why a cell has none). Those fields keep their
ids, values and events; older hosts ignore the columns and draw them as rows. `ui.card-color`
makes a card's title dot a `color` field of a form in the same dialog (`color: { form, field }`),
`ui.form-row` puts a dialog form's fields on one line (`appearance: "row"`; the SDK takes it out
for older hosts, `withoutRowForms`), `ui.tag-placeholder` is what a `tags` field reads while
empty (`placeholder`), and `ui.tag-select` draws a one-value `tags` field as a dropdown with
the value's icon (`appearance: "select"`).
Tables with `appearance: "document"` drop row lines and tinted section headers; `Tag.shade`
(0–1) and `TagKey.shades` draw tags as steps of their color's intensity. Older hosts ignore
both. Page toolbar actions can have a `key` too.

Record facets describe the state of a plugin's records in one vocabulary every plugin shares, so
another plugin can react without knowing it: `status` (`open`, `succeeded`, `failed`,
`canceled`), `phase` (`upcoming`, `active`, `ended`, with `starts`/`ends`), named `dates` (of a
`kind` in `RECORD_DATE_KINDS`, optionally repeating by a `Recurrence`; `recordDateOn` gives the
next occurrence), `conditions` (on, off or `"unknown"`), `progress`, `existence` (`active`,
`archived`, `deleted`) and a `summary` line. A provider puts them in its service's answers;
`facetsProblem` checks them within `FACET_LIMITS`. A consumer keeps a `LinkPolicy` on its link
(`outcomes`, `cancelWhen`, `due`, `condition`, `mirror`) and a `LinkMemory` beside it, and on every
change signal or re-read calls `reconcile(facets, policy, memory, item, { title, source, today })`,
a pure, level-triggered function that returns the item's new outcome and due date with reason
lines, notes where it left a change made by hand alone, and the memory to store. The policy only
undoes what it did itself. See docs/plugins.md, "Record facets".

`secrets` keeps values such as API keys in the macOS Keychain, owned by ToolBelt per plugin and
publisher: `Context.secrets` has `get(name)` (string or null), `has`, `set(name, value)` and
`delete`; read a value when you use it and don't store it. A form `text` field with
`secret: "<name>"`, and an `environment` field with `secretPrefix: "<prefix>"` (its secret entries
stored as `<prefix>/<KEY>`), let the person type secrets that ToolBelt writes to the Keychain
itself: render them with `value: ""`, ToolBelt sets `stored`, and the `field` event says only
whether the secret is saved. Names match `SECRET_NAME`; values are at most `LIMITS.secretBytes`.
See docs/plugins.md, "Secrets".

`start(context)` must respect `context.mode`: `probe` may load staged data and become ready
but must not schedule external work or cause external side effects; `active` is final runtime
activation. `prepare(reason, context)` returns `{ready, reason?}` and can defer an unsafe stop.
After accepting preparation, freeze application writes until shutdown. `stop(context)` releases
owned helpers; never terminate observed or independently launched user jobs.

`context.sandbox` is true when ToolBelt runs the plugin in sandbox mode (it sets
`TOOLBELT_SANDBOX=1`; older SDKs can read the variable directly). Then use fakes, scratch data
under `dataDir()` and only processes the plugin starts itself; never run real commands that change
the system, reach the network or real accounts, or read private data, and say "Sandbox" somewhere
honest, such as the page summary. `fakeHost(plugin, { sandbox: true })` tests it. See
docs/plugins.md, "Sandbox mode".

`defineMigration` supplies from/to versions and schemas, source/target directories and transaction
ID. Change only staged managed data, keep retries safe, and emit progress via its helper.
`data.supports` lists schemas a package can use without migration. Directory rollback cannot
undo external software updates, dotfiles, services or databases.

CLI metadata is `{command, path, cleanupScreen}`. The cleanup screen contains the plugin's
own confirmation; the host navigates there without dispatching a mutating action. Launchers
resolve the active registry selection and pin live payloads with helper PID leases.
`handoffActions` declares action IDs requiring native foreground ordering; declare
`native.handoff` required or optional with a fallback. IDs `toolbelt` and `constructor` are
reserved. Screen IDs are unique lowercase letters/digits/dashes.

See the host repository's [plugin authoring guide](https://github.com/tkarakai/toolbelt/blob/main/docs/plugins.md)
and [plugin development mode guide](https://github.com/tkarakai/toolbelt/blob/main/docs/plugin-development.md),
and the [SDK Explorer](https://github.com/tkarakai/toolbelt-sdk-demo) for complete examples.

SDK packaging creates a local archive. Canonical SDK assets are published under sdk-v<version> and are separate from app releases. Updating the SDK never changes plugin dependency pins automatically. There is no npm publication.

## Development release tools

`@toolbelt/sdk/release` and the `toolbelt-release` executable provide release preparation,
shared packaging/verification and CI publication. They are separate from the runtime entry
point: import them only in repository build/release scripts, never plugin runtime code.
A typed `release.config.ts` supplies repository/product identity, version/changelog adapters
and specialized builds. A product may provide an optional `validate()` callback with its
complete product-specific checks; without it, the engine runs the repository typecheck
and full test suite before building. The callback is used by both `--check` and CI
candidate builds. The engine supplies archive/descriptor/checksum creation and uses
the same bounded archive and protocol/lifecycle implementation as the host.

Prepare with `bun run release:plugin --version X.Y.Z --channel stable|prerelease` from any
checkout of the repository (a feature branch or worktree is fine): it prepares from freshly
fetched `origin/main` in a temporary worktree and leaves your checkout alone. Append `--check`
for a build of that version without GitHub writes. Merging the validated release PR
authorizes CI publication. Before tagging, retry with
`bun run release:plugin:retry --tag vX.Y.Z --pr <merged-release-PR>` or `--source <full-merge-SHA>`.
Once an annotated tag exists, `--tag vX.Y.Z` alone resolves it. Retry reuses frozen files
and never guesses from current main. Consumers adopting this command must update both
the public SDK pin/lockfile and their workflow’s optional string `source` dispatch input. The [release reference](https://github.com/tkarakai/toolbelt/blob/main/docs/releases.md)
covers thin workflow installation, required permissions, targets and immutable-byte recovery.
