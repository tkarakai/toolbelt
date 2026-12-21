# SDK changelog

## Unreleased

## 0.37.0 — 2026-12-21
- Record facets (docs/plugins.md, "Record facets"): a vocabulary every plugin shares for the state of its records, so another plugin can react without knowing it. `RecordFacets` has optional `summary`, `status` (`RecordStatusFacet`: `open`, `succeeded`, `failed` or `canceled`, with `reason` and `since`), `phase` (`RecordPhaseFacet`: `upcoming`, `active` or `ended`, with `starts`, `ends` and `reason`), `dates` (`RecordDate`: `id`, `label`, a local `date`, a `kind` from `RECORD_DATE_KINDS`, and `repeats`, a `Recurrence` the date anchors), `conditions` (`RecordCondition`: `on` true, false or `"unknown"`, with `reason` and `since`), `progress` (`RecordProgress`) and `existence` (`active`, `archived`, `deleted`). A provider puts them in its own service's answers. `facetsProblem`/`isFacets` check them within `FACET_LIMITS` (ids `FACET_ID` of at most 64 characters, labels 80, summary 200, reasons 300, at most 32 dates and 32 conditions), ignoring properties they don't know. `recordDateOn(date, today)` gives a repeating date's next occurrence. A consumer keeps a `LinkPolicy` on its link (`outcomes`, `cancelWhen`, `due: { date, daysBefore? }`, `condition`, `mirror`; `linkPolicyProblem`/`isLinkPolicy`) and a `LinkMemory` beside it (`linkMemoryProblem`), and calls `reconcile(facets, policy, memory, item, { title?, source?, today? })` on every change signal or re-read: a pure, level-triggered function returning a `Reconciliation` with the item's new outcome (`ItemOutcome`, with the `PolicyRule` that asked and a reason line) and due date (with a reason line), notes where it left a change made by hand alone, and the memory to store. The policy only undoes what it did itself. It needs no host message or capability, and works on any host.

## 0.36.0 — 2026-12-21
- `HOST_VERSION` is 0.48.0, the ToolBelt release that ships `ui.group-add`.
- A table can let people add a row to a group from its header (capability `ui.group-add`, docs/plugins.md, "Adding to a group"): `groupAdd` (an `Action`) is a button on every group header, declared sections at any depth and the rows' group levels alike, that sends the action with `{ table, groups }`, the header keys from the outermost down to the one pressed. The plugin opens its new-row dialog with those groups' values filled in. `Section.add: false` and `add: false` on a group label object leave it off that group and the groups inside it. Its `key` runs it on a selected header before the toolbar's. In declared mode it is offered on `page:<screen>`. Older hosts ignore both.

## 0.35.0 — 2026-12-20
- `HOST_VERSION` is 0.47.0, the ToolBelt release that ships `services.changes`.
- A service provider can tell its consumers that its data changed (capability `services.changes`, ToolBelt 0.47.0; docs/plugins.md, "When a provider's data changes"). `ctx.services.notify(service, { ids? }, { caller? })` sends the changed ids (at most `LIMITS.serviceChangeIds` 100, each at most `LIMITS.serviceChangeIdLength` 200 characters), or with none "anything may have changed", to every consumer allowed to use the service from this plugin, or only to `caller`. It returns false and sends nothing without the capability, for a service the plugin doesn't provide, before it's ready, in probe mode or a preview, and for input over the limits. A consumer hears it in `definePlugin({ onServiceChange(service, change, ctx) })` with `change` as `{ ids }` or `{ all: true }`, plus `yours: true` when every change in it was made while the provider answered this consumer's own call (the SDK tags a notify made inside a service method with its call). ToolBelt merges signals for one consumer over `LIMITS.serviceChangeMs` (250 ms; more than 100 ids becomes `all`), drops a provider's beyond `LIMITS.serviceChangesPerSecond` (20) a second, and keeps none for a consumer not running: treat `onServiceState` reaching `available` as "anything may have changed". It isn't an event. New protocol messages `service-notify` (plugin to host) and `service-change` (host to plugin), and new types `ServiceChange` and `ServiceChangeNotice`. Packaging refuses `services.changes` without `services`. The fake host records notifies in `serviceNotifies` and tells a consumer with `serviceChange(service, change)`. Older hosts never call `onServiceChange`, and `notify` returns false on them.

## 0.34.0 — 2026-12-20
- `HOST_VERSION` is 0.46.0, the ToolBelt release that ships screen roles, required tags fields and `navigate.plugins`.
- A plugin can open another plugin's screen (capability `navigate.plugins`, ToolBelt 0.46.0): `ctx.navigate(screen, { plugin, select })` shows that plugin's screen and selects `select` there, by the same rules as navigating within the plugin (tagged with a recent event, once per event, to the view that sent it). ToolBelt honors it only when that plugin is installed and on and declares the screen. Take the screen and id from a service the other plugin provides. Without the capability the method returns false and sends nothing. The `navigate` message gains `plugin`, and the fake host's `navigations` report it.
- A `tags` field may be `required` (ToolBelt 0.46.0): it always holds a value, so its last pill has no × and is changed by clicking it. In declared mode a field definition takes `required: true`. Older hosts ignore it.
- Every screen in `toolbelt.json` says what it is with `role`: `"content"` for one of the plugin's tabs, or `"settings"` for a page shown in ToolBelt's Settings under Plugin settings (`ScreenRole`, `ScreenDeclaration`; docs/plugins.md, "Screens and their roles"). Packaging (`validatePackage`, `packagePlugin`, `verify-target`) refuses a screen without one, naming the screens that lack it. A settings screen can't be `default` or have a `shortcut`. New exports: `SCREEN_ROLES` and the `ScreenRole` and `ScreenDeclaration` types. ToolBelt reads a missing role as content, and versions before the one that ships roles ignore `role` and show every screen as a tab.

## 0.33.0 — 2026-12-17
- `HOST_VERSION` is 0.43.0, the ToolBelt release that ships `ui.tag-search`.
- A tag catalog may say the plugin searches it too (`TagCatalog.search: true`, capability `ui.tag-search`, ToolBelt 0.43.0): when the person pauses on at least 3 characters in a picker over it, ToolBelt asks `onTagSearch(catalog, query, ctx, { surface, instance })` and shows the values it returns (`{ values, label?, note? }`, best first, at most 20, only values the catalog details) that the words didn't already match, in a group of their own after them, headed `label` (default "More matches") with `note` as a quiet line. The host waits at most 2 s (`TAG_SEARCH_LIMITS`). A search isn't an event: it runs alongside events, may wait on a service and must change nothing. The fake host's `tagSearch(catalog, query)` asks as ToolBelt does. Older hosts never ask, and pickers find by words only.

## 0.32.0 — 2026-12-17
- A one-line composer (`single`) may take a pasted list (capability `ui.composer-lines`, ToolBelt 0.41.0): with `lines: true`, a paste of several lines is sent at once as one event, its `text` keeping the line breaks and each line's indent, any draft around the caret joined in, and trailing spaces and blank lines at either end dropped. Typing still sends one line. Older hosts paste the lines run together into the box.
- Packaging and `verify-target` no longer reject the screens of a plugin that declares `secrets` with "Secret fields need the secrets capability in toolbelt.json": the release verifier gives such a plugin an empty in-memory secret store, as on a fresh install, so its secret fields render and `ctx.secrets.get` answers `null` instead of failing. It never reads or writes the Keychain. A plugin without the capability is still refused, and any screen render the verifier rejects now fails packaging instead of only being logged.

## 0.31.0 — 2026-12-17
- `HOST_VERSION` is 0.41.0, the ToolBelt release that ships `ui.row-swipe`.
- A table row action may say which side a sideways swipe on touch screens reveals it on: `Action.swipe`, `"leading"` (swiped right) or `"trailing"` (swiped left), capability `ui.row-swipe`. Each row reveals the swipe actions it offers, in the table's order, up to three a side; the first on a side runs on a full swipe unless it's destructive. The event is the action's usual one. In declared mode `swipe` is drawn like `icon` and `inline` (`ActionDefinition` takes it) and isn't sent in the declarations. Older hosts ignore it.

- Plugins can provide services to each other through ToolBelt (capability `services`; docs/plugins.md, "Services"). The manifest lists them in `services.provides` (`id`, `api` as MAJOR.MINOR.PATCH, `title`, `description`) and `services.uses` (`id`, the `api` MAJOR.MINOR it was written for, `purpose`). A consumer calls `ctx.services.call(service, method, params)`, which rejects with a `ServiceCallError` whose `code` is one of `SERVICE_ERRORS`; `ctx.services.state(service)` and `onServiceState` say whether it can call now. A provider answers in `definePlugin({ services: { <id>: { methods, forget } } })`, with the caller's identity (`ServiceCaller`) set by ToolBelt. Params and answers are JSON of at most `LIMITS.serviceBytes` (1 MiB), with at most `LIMITS.serviceCalls` (16) waiting and `LIMITS.serviceMs` (30 s) to answer. Calls pass only between plugins the person allowed. `fakeHost` takes fake services (`services` option, `serviceCalls`, `serviceState`) and calls a provider as ToolBelt does (`call`, `forget`). New exports: `ServiceCallError`, `apiServes`, `SERVICE_API`, `SERVICE_ERRORS`, `SERVICE_ID`, `SERVICE_METHOD`, `SERVICE_NEEDS` and the service types. Older hosts don't have the capability: calls fail as `unavailable`.

## 0.30.0 — 2026-12-16
- `HOST_VERSION` is 0.40.0, the ToolBelt release that ships `ui.select-unpicked`, `agent.required-fields` and `agent.summary-choices`.
- A `select` may have nothing picked yet (capability `ui.select-unpicked`): a `value` no option has (`""`). Cards show none picked, a dropdown "Choose…", agents "nothing picked yet". Older hosts show the first card picked.
- A declared form field may be `required: true` (capability `agent.required-fields`): a question with no default. ToolBelt refuses an agent's press of its dialog's button while the field is shown and empty, before the person is asked, and the map marks it. Older hosts refuse the property: require the capability.
- An approval summary may carry `choices` (capability `agent.summary-choices`, new types `SummaryChoice` and `SummaryChoiceItem`, at most `SUMMARY_LIMITS.choices` 4 with `SUMMARY_LIMITS.items` 50 items each): what was picked in the dialog that decides how far the change reaches, with the items it reaches nested by `depth`. ToolBelt draws them in the approval's summary and details; agents read them. On a host without the capability the SDK leaves them out.
- The `recurrence` field's popover no longer has a box for typing a rule, and no longer lists `choices` above the builder: they are in its Repeats menu, before the frequencies. Nothing changes in the field's contract; `parseRecurrence` stays, and agents still fill the field with typed text.

## 0.29.0 — 2026-12-16
- `HOST_VERSION` is 0.39.0, the ToolBelt release that ships `ui.recurrence-choices`.
- A `recurrence` field may offer choices that aren't rules (`choices: RecurrenceChoice[]`, each `{ value, label, description? }`, 1 to 8, capability `ui.recurrence-choices`), such as "As soon as I settle it": listed first in its popover and in the builder's Repeats menu, each with its description. Its `value` may then be a choice's `value`, which the `field` event sends. A declared recurrence field carries the same `choices`, `ui.form` draws them, and `renderProblem` refuses a render whose choices differ. Agents fill a choice by its value or label. New type `RecurrenceChoice`; `RECURRENCE_LIMITS.choices` is 8. Older hosts refuse the property: require the capability.

## 0.28.0 — 2026-12-15
- `HOST_VERSION` is 0.38.0, the ToolBelt release that ships `ui.list-subject`, `ui.choice-cards` and `ui.card-boxed`.
- A `card` in a dialog may stay a box (`boxed: true`, capability `ui.card-boxed`), a frame around its children tinted in its `tone`, instead of one of the dialog's sections. Older hosts draw a dialog's card as a box.
- A `list` may be drawn as what a dialog is about (`appearance: "subject"`, capability `ui.list-subject`): each item on a soft panel, its title large and wrapping, its pills larger. Older hosts draw an ordinary list.
- A `select` field may be drawn as cards (`appearance: "cards"`, capability `ui.choice-cards`): a radio group of every option, each with its `label` and a new optional `description` saying what picking it does; an option's new optional `tone` outlines and tints the picked card (`"danger"` for one that deletes). In a dialog it takes the dialog's width under its label. A dropdown shows `description` as a second line. Agents read each option with its description. Older hosts draw a dropdown.

## 0.27.0 — 2026-12-15
- `HOST_VERSION` is 0.37.0, the ToolBelt release that ships `agent.lists` and `event.unchanged`: plugin release tooling probes packages as it by default.
- Declared mode: lists on a row (capability `agent.lists`). A table declares `lists` (`{ label, item, describe? }` each; ids unique in a plugin) for a row's collection of things with actions of their own. `adds: <list>` on a tags field says the field adds what it is sent and holds nothing: in a form that saves as it changes `ui.form` draws it as its Add button (`addOnly`, no longer written by hand), in a dialog it queues items for the submit. An action may declare `adds` too. The new place `items:<list>` holds the actions each item offers; their events carry `rowId` and `item`. The `list` node gains `of` and `group`, the `timeline` node `of`, naming the list whose items they hold; `ui.itemActions(list, values?)` gives an item's actions. `declarePlugin` and the host refuse a list, `adds` or place that doesn't hold together, and a render whose items don't offer exactly their list's actions. Agents read a list as a list, add through its field or action, and run an item's action with `row` and `item`. New type `ListDeclaration`. Older hosts refuse the declaration: require the capability.
- `onEvent` may return `{ unchanged: true }` (capability `event.unchanged`): handled, and nothing changed because things were already as the event wanted. The result carries `unchanged` and no records; ToolBelt tells an agent so and journals nothing. `fakeHost().event()` returns it. On hosts without the capability it is sent as plain handled.

## 0.26.0 — 2026-12-15
- `HOST_VERSION` is 0.36.0, the ToolBelt release that takes a list of rules as a declared `when`: plugin release tooling probes packages as it by default, so a plugin that uses a list requires host `>=0.36.0`.
- Declared mode: `when` may be a list of rules, and its holder passes when any one of them does (`when: [{ state: "inbox" }, { state: ["snoozed", "settled"], accepted: false }]`), on an action, a form, a field and a dialog's submit actions. Each rule is as before; a list holds no nested lists, at least one rule and no empty rule (`declarePlugin` throws, and the host refuses the declaration). `ui.row`, `ui.offers`, `ui.toolbar`, `ui.form` and `ui.dialog` evaluate it, `renderProblem` checks renders by it, and `passes` takes it. New types `Rule` and `RuleDefinition`; `When` and `WhenDefinition` are now a rule or a list of rules. It needs a ToolBelt newer than 0.35.0: an older host refuses a declaration that holds a list.

## 0.25.0 — 2026-12-14
- `HOST_VERSION` is 0.35.0, the ToolBelt release that ships `agent.declared-map`.
- Add declared mode (capability `agent.declared-map`): `declarePlugin({ purpose, surfaces, actions, forms, dialogs, vocabularies })` declares what a plugin's screens offer and returns the builders that draw them (`toolbar`, `rowActions`, `bulkActions`, `row`, `offers`, `form`, `dialog`, `filter`, `action`); pass it to `definePlugin` as `declared`, in place of `actions` and `forms`. Declarations gain `purpose`, `surfaces` (per screen: `purpose`, `facts`, `filters`, `filtersFrom`, `controls`, `tables` with `row`, `facts` and `forms`, page `forms`), `dialogs` (`title`, `forms`, `submit`, `facts`, `agent`) and `vocabularies`; a dialog's `submit` may list several actions, each with a `when` over the dialog's facts, for a Save that asks the person only sometimes (two ids: one asks, one doesn't); actions gain `label`, `on`, `when` (in every place: a `details:` action's rule reads its row's facts, and a drawer offers it exactly when they pass), `opens`, `alternates`, `text` and `confirm`; forms gain `when`; fields gain `label`, `type`, `options`, `freeform`, `keys`, `values`, `time`, `none` and `when`. Rows, dialogs and pages carry `facts`. New plugin message `vocabularies`, sent by the SDK before `ready` and whenever a render pass finds them changed. ToolBelt computes the plugin's map for agents from the declaration and rejects a render that doesn't match it (`doesn't match the declaration: …`); a declaration that doesn't hold together, or leaves out a screen of the manifest, fails the plugin. A vocabulary's words may be any length (the map clips each at `DECLARED_LIMITS.word`, 80 characters). Exports `declarationProblem`, `renderProblem`, `isDeclared`, `passes`, `fillTemplate`, `fitsTemplate`, `DECLARED_LIMITS`, `FIELD_TYPES` and the declaration types; `fakeHost()` runs both checks (`rejected`, `invalid`) and gains `vocabularies`. Additive to protocol 3: plugins that declare no `surfaces` are unchanged.
- `forms.<id>.fields.<id>.describe` on a field agents may fill (no `agent: false`) is given to agents in the plugin's map, after what the field takes (ToolBelt newer than 0.34.0; older hosts ignore it). Use it for what a label doesn't say, such as what each tag of a tags field means, naming tags by their ids. The type is unchanged.

## 0.24.0 — 2026-12-13
- `HOST_VERSION` is 0.34.0, the ToolBelt release that ships `in-view`: plugin release tooling probes packages as it by default.
- Add `in-view`: the screen the person has open in ToolBelt's main window. A plugin that declares the capability in its manifest (required or optional) gets `ctx.inView` (`InView`: `{ plugin, name, screen, title }`, or `null` while the window shows none of a plugin's screens or is closed) and `onInView(inView, ctx)` when it changes. Floating windows and the popover never count; with several screens it is the one used last, so during an event it is what the screen that sent the event shows. `onInView` runs at once, also while an event is being handled. New host message `in-view` (`{ view }`), sent once the plugin is ready and on every change; nothing new from the plugin. `fakeHost()` gains `inView(view)`. Additive: on older hosts, and without the declaration, `ctx.inView` stays `null`.

## 0.23.0 — 2026-12-13
- `HOST_VERSION` is 0.32.0, the ToolBelt release that ships `ui.section-focus`: plugin release tooling probes packages as it by default.
- Add `ui.section-focus`: declare a table in `views[surface].focus` (table id → starting section ids, usually `[]`) and the person can focus on its declared sections. The focus is part of the view (`ViewState.focus`, `View.focus`, and `lastFocus`, the one last entered): the SDK applies the host's `section-focus` event (`{ table, sections }`), tells `onView`, fills `Table.focus` and `Table.lastFocus`, and clears both when the filters are regrouped. The host reduces the table and draws the focus bar; the plugin keeps rendering every section and may read `view.focus`. Only the person's instance has a focus: agents' views and trees carry none, and an agent's `section-focus` event isn't applied. `section-focus` is a reserved event name. Exports `withoutFocus` and `MAX_FOCUS`; `applyView` takes a fourth argument to write the focus. Hosts without the capability get no `focus` in the tree.

## 0.22.0 — 2026-12-13
- `RecordChange.rowTitle` names a row that no screen shows, such as settings (`ctx.recorded({ row: "settings", rowTitle: "Upkeep settings", … })`). ToolBelt 0.31.0 or newer shows it in History, agents' `read_history` and revert messages where a screen doesn't name the row; a screen's own title wins. One line, cut at `RECORD_LIMITS.text` characters; empty text is refused. Older hosts ignore it and show the row's id.

## 0.21.0 — 2026-12-13
- Actions are declared revertible with `revertible: true`. The older `revert: true` still works but is deprecated; giving both with different values is refused. The SDK sends a revertible action with both keys, so ToolBelt versions that read only `revert` keep offering Revert, and ToolBelt reads either. `fakeHost(plugin).revertible(action)` accepts both spellings.

## 0.20.0 — 2026-12-12
- Approval summaries: `PreviewSummary.item` names one subject ("task", for "The new task"), `SummaryChip.muted` and `SummaryRow.muted` mark a fact that says there is none, and a details row may carry `chips` drawn in place of its `value`. `SummaryRow` is exported. ToolBelt 0.28.0 or newer draws them; older hosts ignore them and show `value`.

## 0.19.0 — 2026-12-12
- `HOST_VERSION` is 0.27.0, the ToolBelt release that ships `agent.field-expect` (`agent.preview-summary` shipped in 0.26.0): plugin release tooling probes packages as it by default.
- Add `agent.field-expect`: an agent's `field` event may carry `expect` (`FieldExpect`: the value the change was made from and, for a tags field, the keys it sets). Before `onEvent`, the SDK renders the instance again (only that row's `lazyPane` drawer built) and, when the field no longer holds it, answers not handled with a `conflict: …` error and `conflict: { value }` (the value now) without calling `onEvent`. A tags change whose other tags changed meanwhile reaches `onEvent` with them as they are now. Plugins need no code. `sameFieldValue` and `FIELD_EXPECT` are exported, and the test kit's `fakeHost().event` takes `expect`.
- Add `agent.preview-summary`: `onPreview` may return `summary` (`PreviewSummary`: a verb with icon and tone, the subjects with their number, fact chips and detail rows, the changes as set/add/remove with before and after, and a scope line; limits in `SUMMARY_LIMITS`), with or without `text`. ToolBelt draws it as the approval's headline and details. On a host without the capability the SDK sends it as light Markdown text instead, unless the plugin gave its own `text`.

## 0.18.1 — 2026-12-11
- Release preparation (`release:plugin`, and `--check`) runs from any checkout: a feature branch or worktree, with local edits or without. It fetches `origin/main` and prepares in a temporary worktree at its tip, so it no longer stops with "Prepare releases from clean, up-to-date main", and the release still starts from exactly what's merged. A release branch pushed without its PR is reused when it still matches.

## 0.18.0 — 2026-12-09
- `HOST_VERSION` is 0.23.0, the ToolBelt release that ships `ui.lazy-panes`, `ui.section-more` and `ui.catalog-values`: plugin release tooling probes packages as it by default.
- Add `ui.lazy-panes` and `lazyPane(build)`: a row's details drawer built only while ToolBelt asks for it. The SDK sends such rows with `Row.lazyPane: true` and no `pane`, and builds the drawers of the rows the host names in a `panes` message (table id → row ids, per instance): each person's screen's selected row and the rows beside it, and the rows an agent reads or acts on. Each `panes` message renders only that instance. The plugin's row objects are never changed, a builder that throws shows its error in the drawer, and on a host without the capability every drawer is built as before.
- Add `ui.section-more`: `Section.more` (an `Action`), a button on a section's header (and in its summary) for rows the plugin leaves out, sent with `{ table, section }`. A section without rows can carry it, with `empty` saying what's left out.
- Add `ui.catalog-values`: a `tags` key with a `catalog` may leave out `values` and take every value its catalog details, so many keys over the same values don't each list them. On a host without the capability the SDK lists them on the key.
- A page's `tagCatalogs` entry that no `tags` key in the rendered tree names is left out of the render (the drawers and dialogs that use it are closed).
- The test kit has `fakeHost().panes(surface, rows, instance?)`, which asks an instance for rows' drawers.

## 0.17.0 — 2026-12-07
- `HOST_VERSION` is 0.20.0, the ToolBelt release that ships lines: plugin release tooling probes packages as it by default.
- Add `ui.lines` and `Context.lines(lines)`: what the plugin has for the person right now (`Line`: id, title, reason, urgency `waiting`/`late`/`soon`/`later`, `at`, tag, a note and facts, up to three buttons, screen; limits in `LINE_LIMITS`). ToolBelt shows every plugin's lines together in the menu bar popover, counts the waiting ones beside the menu bar icon, lists them under "For you" on paired devices and gives them to agents read-only. Each call replaces the plugin's set; it returns false on a host without the capability. A button is a declared action that isn't `destructive`, sent as an event with surface `"lines"` and `{ rowId }`; the toast answering it shows on the handled line with its button (Undo). A `leaves` button finishes elsewhere: call `navigate` and open your dialog on your screen.
- The test kit has `fakeHost().lines` (the lines as people see them; dropped ones are in `invalid`) and `line(id, action)`, which presses a line's button.
- The `quick` surface is gone: ToolBelt 0.20.0 ignores the manifest's `quickView` and never asks for a `quick` render, and release tooling no longer probes it. Remove both when a plugin requires that host.

## 0.16.0 — 2026-12-07
- `HOST_VERSION` is 0.19.0, the ToolBelt release that ships `move-on`: plugin release tooling probes packages as it by default.
- Add `move-on` and `Context.moveOn(row)`: the person is done with a row. On the view that sent the event being handled, a table where it's selected selects the row that took its place (the next in its section, else the previous), or, where details open in a sheet (a phone), closes the sheet and clears the selection. Tagged with the event like `navigate`, and never honored for an agent's events. Test kits report it as `movedOn`.

## 0.15.0 — 2026-12-07
- `HOST_VERSION` is 0.18.0, the ToolBelt release that ships the additions below: plugin release tooling probes packages as it by default.
- Add `ui.card-pinned`: a card's `pinned` nodes show under its header whether a `collapsible` card is open or closed, ahead of its `children` (a composer that stays while the section listing its updates is closed). Agents read and use them like children.
- Add `ui.card-description-at`: a card's `descriptionAt` (epoch ms) is written after its description as the history element writes times ("Last updated 3h ago", "Last updated yesterday 14:05") and kept current; agents read it as an absolute time.
- Add `ui.history-created`: a `history` node's `created` (epoch ms) ends the timeline with a "Created" entry once its oldest record is shown; a record that added the row itself reads "Created" instead.
- Add `ui.tag-add-button`: an add-only `tags` field's `add` (`{ label?, primary? }`) labels and fills its Add button; with an empty field `label` in an inline form, the button stands alone on its line.
- Add `ui.rich-tag-picker`: a page's `tagCatalogs` (by id: `{ details, groups? }`) describes values once, as rich picker rows (`TagValueDetail`: `title`, `prefix`, `icon`, `meta`, `sub`, `tags`, `group`, `search`, with tones); a `tags` key names one (`catalog`) and adds `suggested` values (best first, each with a `reason`) and `unavailable` ones (value → why). The pickers show Suggested first, the catalog's groups, then what can't be picked, dimmed; typing ranks one list; ⌘↵ adds and keeps an add-only picker open. The SDK exports `TagCatalog` and `TagValueDetail`.
- Every details drawer now shows its row's actions in a floating dock that fits itself to the drawer's width: the first action labeled and filled, others as icons with their label and key in a tooltip (labeled when there's room), the rest under ⋯ (`.`). It replaces the drawer's slim action bar and its `paneButtons` footer; `paneButtons` is still accepted and no longer changes the layout.
- An action's `focusKey` now opens the picker at the button that ran it, and gives the keyboard back to that button when it closes.
- In a row's drawer pane: a section's summary sits on the right of its header against its actions, a `primary` section action is a small filled button, the section's rail runs under its title, a label-less inline-form field with `indent` is set in beside a thin rule, and a section list's selection clears when the keyboard leaves it.

## 0.14.0 — 2026-12-07
- `HOST_VERSION` is 0.17.0, the ToolBelt release that ships the additions below: plugin release tooling probes packages as it by default.
- Add `ui.card-segments`: a card's `segments` is a small bar in its header, between the title and the description, one `Segment` (`{ color?, hollow? }`) per thing the card holds; past ten, like neighbors merge into stretches. `descriptionTone` colors the description. Both work with or without `collapsible`.
- Add `ui.list-rail-dot`: a list item's `railDot` (a `Segment`) draws its dot on a drawer section's rail in that color or as an outline, matching its segment in the section's bar.
- Add `ui.tag-add-only`: a `tags` field with `addOnly` is only its Add button. It draws no pills, keeps every key on offer and sends each pick on its own (`[{ key, value }]`) for the plugin to add.
- In a row's drawer pane, a list item's own action now carries `{ list, item }` beside the pane's `rowId`, so the plugin knows which item it was (before, only the pane's `rowId` arrived). Agents' offers for those actions carry the same.
- Add `ui.focus-tag-key`: an action's `focusKey`, with a `focus` naming a `tags` field, opens that field's Add picker at the key's values. A drawer section's own actions now honor `focus`.

## 0.13.1 — 2026-12-06
- `HOST_VERSION` is 0.16.2, the ToolBelt release that ships `ui.cell-suffix`: plugin release tooling probes packages as it by default.
- Add `ui.cell-suffix`: `Cell.suffix` and a list item's `suffix` (a `Tag`) are a pill right after the text or title, on its line and before any `marks`: an outline, a hairline border with no fill, unless it has a `color`, and kept whole while the text truncates. A list item's needs no `open`. Agents read it after the title, in brackets.

## 0.13.0 — 2026-12-03
- `HOST_VERSION` is 0.16.0, the ToolBelt release that ships the additions below: plugin release tooling probes packages as it by default.
- `Field.indent`: a field is a sub-field of the one before it; its label sits indented on a rail like History's (a dot each, the line joining a run of sub-fields), in a drawer's property sheet and in dialogs. Older hosts ignore it.
- List items take `current` (the item standing for what's shown: `aria-current`, and a filled dot on a drawer section's rail), `planned` (an item that isn't there yet: dashed, title muted and italic, meta on a second line, actions as labeled buttons that always show, not openable) and `number` (a muted label first on the title line, such as `3.`). Older hosts ignore them.
- A `card` in a row pane puts its content on History's rail: each node an entry with a dot, a `list` putting each item there; a section holding a `history` or `timeline` keeps that one's line. A property sheet shows a field's `description` on its label's hover.
- `Manifest.tabs` (`"header" | "sidebar"`): `sidebar` shows a plugin's screen tabs as a column beside the content, like ToolBelt's Settings; on a phone they become a list that opens each screen as a page. ToolBelt 0.16.0 or newer; older hosts ignore it and show header tabs. Manifests with any other value are refused. See docs/plugins.md, "Manifest".

## 0.12.0 — 2026-12-01
- Add `ui.recurrence-field`: a `recurrence` form field holding a repeat rule (`Recurrence`: `freq`, `interval`, `byDay` with optional `nth`, `byMonthDay`, `byMonth`, `bySetPos`, `until` or `count`), or `null` with `none`. Its editor reads typed rules and builds them with controls, and previews the next dates from the field's `anchor`; the `field` event sends the rule once the editor closes with a change. Hosts without the capability refuse the field: check `ctx.capabilities.has("ui.recurrence-field")`.
- Export the repeat-rule helpers the field uses: `occurrences`, `nextOccurrence`, `describeRecurrence`, `parseRecurrence`, `recurrenceProblem`, `isRecurrence`, `isLocalDate`, `WEEKDAYS`, `RECURRENCE_FREQS`, `RECURRENCE_LIMITS` and the `Recurrence`, `RecurrenceFreq` and `Weekday` types.

## 0.11.0 — 2026-12-01
- `HOST_VERSION` is 0.15.0, the ToolBelt release that ships `ui.tag-create`: plugin release tooling probes packages as it by default.
- Add `ui.tag-create`: a `tags` field's `create` (an `Action`) is offered under the Add value picker of each key that takes a value. Choosing it adds no pill and sends the action with `{ form, field, key }`, plus `text` when the person had typed a search, so the plugin can make the value (for example through a dialog) and render the field with it. Hosts without the capability refuse the field: check `ctx.capabilities.has("ui.tag-create")`.

## 0.10.0 — 2026-12-01
- `HOST_VERSION` is 0.14.0, the ToolBelt release that ships per-record history, revert and the `history` node (`ui.history`): plugin release tooling probes packages as it by default.
- Add `ui.history`: a `{ type: "history", row, id?, title?, empty? }` node in a row's details, which ToolBelt fills with the row's records (newest first, 20 at a time with Show more; who, when, the field and `from → to`, sensitive values masked) and, on the Mac, Revert for revertible ones, a host action that never reaches `onEvent`. Hosts without the capability reject the node: check `ctx.capabilities.has("ui.history")`. New exports: `HistoryNodeRecord`, `HistoryNodeActor`, `FilledHistory` (what the host fills it with). See docs/plugins.md, "The history element".
- Per-record history: `ctx.recorded({ row, kind?, field?, from?, to?, sensitive?, revert? })` while handling an event reports what it changed, row by row; the SDK sends the records with the event's result (`records`, at most 200) when it's handled, checked as the host checks them (`row` and `field` 1–256 characters, `from` and `to` cut at 500 with …, `revert` JSON of at most 16 KB; records that don't fit are dropped and logged). Ignored outside a handler and in `onPreview`. ToolBelt records `write` form fields itself, so report records for field events only when you can say more.
- Revert: an action declared `revert: true` gets `onRevert(record, ctx, { id, origin })` when the person reverts one of its records (the record as reported, with its `revert` payload, `at`, `seq`, `name` and `surface`). Put it back and report what changed with `ctx.recorded`; throw the new `InvalidInput` to refuse with a message (or return `false`). New protocol message: host `revert`, answered by a `result`.
- `fakeHost`: `event()` results carry `records`; `revert(record)` sends a revert; `revertible(action)`. New exports: `InvalidInput`, `RecordChange`, `RevertRecord`, `RevertInfo`, `RECORD_LIMITS`. All additive to protocol 3: older hosts ignore `records` and `revert: true` and never send `revert`. See docs/plugins.md, "Records and revert".

## 0.9.0 — 2026-12-01
- `HOST_VERSION` is 0.13.0, the ToolBelt release that ships voice, conversation `more` and steps, and the floating window's `meter`: plugin release tooling probes packages as it by default.
- Voice (capability `ui.voice`): a composer's `voice` (`ComposerVoice`: `label`, `state` of `listening`, `holding`, `thinking`, `speaking` or `waiting`, `hint`, `words`, `note` with an optional declared action, `only`) lets the person talk to the plugin. `definePlugin({ voice: { start, audio, played, stop } })` hears sessions (`VoiceStart`: session, surface, instance, composer, rate, via, device), mono PCM16 microphone audio at 16 kHz, playback reports (`VoicePlayed`) and stops (`VoiceStopReason`: `person` or `lost`); voice messages are handled in their own order, apart from events. `ctx.voice.play(session, clip, pcm, { rate, last })`, `duck`, `flush` and `end` talk back; `play` splits large buffers. New protocol messages: host `voice-start`, `voice-audio`, `voice-played`, `voice-stop`; plugin `voice-audio`, `voice-duck`, `voice-flush`, `voice-end`, with their own budget (`LIMITS.voiceMessagesPerSecond`, `voiceChunk`, `voiceRates`). `fakeHost()` gains `voiceStart`, `voiceAudio`, `voicePlayed`, `voiceStop` and `voice(session)`. Additive: older hosts ignore `voice`.
- Voice mute: `voice.mute(session, on, ctx)` hears the person muting and unmuting the microphone without ending the session (host message `voice-mute`).
- A conversation's `more` (capability `ui.conversation-more`): an action drawn as a button above the first message for earlier messages the plugin left out; the list keeps its place when they arrive.
- A floating window's `meter` (capability `ui.floating-meter`, type `Meter`: `value` 0–1, `label`, `detail`, `tone` of `default`, `warning` or `danger`, `busy`): a small ring in its title bar and ask bar.
- A conversation's work (capability `ui.conversation-steps`): messages can have the role `thought`, a tool's `tool.status` is `running`, `done`, `failed` or `waiting` (type `ToolStatus`), and the conversation's `working` says the last question is still being worked on. ToolBelt folds each question's steps under "Worked for …" above its answer either way; these make it exact.
- `history` in `definePlugin`: `{ exclude?: string[]; snapshots?: false }`, sent with the other declarations. ToolBelt snapshots each plugin's data folder after changes; `exclude` lists folders in it never to snapshot (caches, anything rebuilt; relative, `/`-separated, at most 64), and `snapshots: false` turns snapshots off. Additive to protocol 3: hosts without snapshots ignore it, and the host refuses a malformed one like other declarations. `fakeHost().history` returns what the plugin declared. New exports: `HistoryDeclaration`, `HISTORY_LIMITS`. Plugins should finish writing a change before `onEvent` returns; see docs/plugins.md, "History" and "Data that snapshots well".
- Sandbox mode: `ctx.sandbox` is true when ToolBelt sets `TOOLBELT_SANDBOX=1` in the plugin's processes (sandboxed development profiles, the browser preview, scratch test runs). Then use fakes and scratch data under `dataDir()` instead of real commands, services and private data, and say "Sandbox" somewhere visible. The variable is the contract, so plugins on older SDKs can read it directly. `fakeHost(plugin, { sandbox })` sets it in tests. See docs/plugins.md, "Sandbox mode".

## 0.8.0 — 2026-11-29
- `HOST_VERSION` is 0.11.0, the ToolBelt release that ships approval previews and person-only fields: plugin release tooling probes packages as it by default.
- Approval previews: an action declared `preview: true` can describe what an agent's run of it would do before the person is asked to allow it. `onPreview(surface, name, payload, ctx, event)` (same arguments as `onEvent`) returns `{ text, marks? }` (light Markdown of at most 2,000 characters; at most 50 marks, each a `kind` of `change`, `remove` or `add`, at least one locator among `row`/`column`, `form`/`field`, `timeline`/`entry`, `list`/`item`, and `from`, `to` and `note` of at most 200 characters), `{ unavailable: reason }` or `null`. While it runs the SDK ignores `invalidate`, `badge`, `toast`, `copy`, `navigate`, `declare` and secret writes, logging each once; answers over the limits, thrown errors and a missing handler give no preview. New protocol messages: host and plugin `preview`. `fakeHost().preview(surface, name, payload, options?)` returns the answer and throws when the plugin sent anything else while describing.
- Per-field agent access: a form declaration's `fields: { <field>: { agent: false, describe? } }` keeps a field for the person. ToolBelt shows agents the field as "person only" with `describe`, and refuses filling it.
- Both are additive (no protocol bump); hosts without them ignore the new keys. New exports: `PreviewResult`, `PreviewMark`, `FormFieldDeclaration`, `PREVIEW_LIMITS`.

## 0.7.0 — 2026-11-28
- **Protocol 3 (breaking).** Hosts and plugins speak only protocol 3; manifests declare `protocol: 3`. Migrating a plugin:
  - Declare every action id your trees and toasts use in `definePlugin({ actions })`, each with its `effect` (`view`, `write`, `external` or `destructive`; optional `agent: false` and `describe`), and every `form` node and every page control that isn't a view control in `forms` (`effect`: `view` or `write`). Both may be functions of the context, like `views`. Built-in event names (`RESERVED_EVENTS`: `field`, `search`, `filter`, `filter-arrange`, `sort`, `select`, `reorder`, `dialog-close`) can't be action ids. The host rejects a render that uses an undeclared action or form (the screen shows the render error) and shows a toast whose button isn't declared without the button.
  - `ctx.declareViews()` is now `ctx.declare()`, and the `views` message is `declarations` (`{ views, actions, forms }`), which the hello carries too. The SDK re-sends declarations after `start` resolves when they changed, so data loaded in `start` needs no call.
  - `onEvent`'s fifth argument is `{ id, instance, origin, agent?, view }`. It returns nothing (handled), `false` (not handled) or `{ data }` (JSON of at most 64 KiB, `LIMITS.resultBytes`); the SDK sends the host a `result` per event, with a thrown error as its `error`.
  - Toasts, clipboard text and navigation sent while a handler runs carry its event id (`event`); the host honors only navigation tagged with an event it sent within 10 s, once, on the screen that sent the event. Navigate from `onEvent`, not from timers.
  - `onOpen(surface, ctx, { instance, origin })` and `onClose(…)` fire for every instance, not only a surface's first and last; `ctx.open` still lists surfaces with an open instance.
- Views: `onView` also fires when an instance opens with a view, and may return `false` to refuse a change (the instance keeps its view; the host gets `view` with `refused`). A view declaration's `options` lists the values a filter or control may take: the SDK refuses changes outside them and drops them from saved views. `sort` with `key: null` returns a table to unsorted (`ViewState.sort` values may be `null`). The SDK fills `sort` for declared tables in cards and dialogs too, and `cleanView` drops undeclared filters from `arrange`. New export `viewProblem`.
- `fakeHost` (`@toolbelt/sdk/testing`) checks what the host checks (message validation, undeclared ids) and adds `hello`, `open`, `closeInstance`, `setView`, `event` (resolving to the result with the toasts, clipboard text and navigation tagged with it), `tree`, `declarations`, `rejected`, `refusals` and `invalid`.
- `HOST_VERSION`: the ToolBelt version this SDK matches. The release tooling probes plugin packages as it when a release config gives no `hostVersion` (now optional, as is `packagePlugin`'s and `verifyPlugin`'s argument), so plugins can drop their hand-kept probe version.
- New exports: `Effect`, `ActionDeclaration`, `FormDeclaration`, `Declarations`, `Origin`, `EventResult`, `InstanceInfo`, `RESERVED_EVENTS`, `HOST_VERSION`.

## 0.6.0 — 2026-11-27
- Add `ui.collapsible-cards`: a `card` with `collapsible: true` (and an `id` and a `title`) folds its children under its header, which opens and closes it. ToolBelt keeps whether it's open per card `id`; `open` sets how it starts (closed by default) and, when it changes between renders to a boolean, opens or closes it. Older hosts ignore both and show the card open.
- Add plugin secrets (`secrets`, ToolBelt's next release): `ctx.secrets.get/has/set/delete` keep values such as API keys in the macOS login Keychain, owned by ToolBelt per plugin, publisher and profile. A `text` field's `secret: "<name>"` and an `environment` field's `secretPrefix` (secret entries stored as `<prefix>/<KEY>`) let the person type secrets that ToolBelt stores itself; render them with `value: ""` (validation rejects a value), ToolBelt sets `stored`, and the `field` event carries `{ secret, value: true | false }` or entries without values. New exports: `Secrets`, `SECRET_NAME`, `LIMITS.secretBytes`, `LIMITS.secrets`, `LIMITS.secretRequests`; new protocol messages: plugin and host `secret`.
- The SDK reads host messages ahead while a handler runs (still handling them one at a time, in order), so a handler or `start()` waiting for a secret gets its answer.

## 0.5.1 — 2026-11-27
- `Suggestion` takes `group` (consecutive suggestions with the same group show under it as a heading), `meta` and `metaAt` (a moment shown relative to now), drawn by ToolBelt 0.7.1 and ignored by older hosts.

## 0.5.0 — 2026-11-26
- Add floating plugins (`ui.floating`, ToolBelt 0.7.0): a manifest's `floating` (with an optional ⌘ `shortcut` letter) gives the plugin a window over the main screen, and its `floating` surface renders a `floating` node: `mode: "bar"` (an ask bar whose `composer` child is the input, with `suggestions`) or `mode: "panel"` (a title bar with `subtitle` and `actions`), and `busy` for the sidebar item. A floating plugin may have no screens. Export `Suggestion`.
- Add `agentCommand()`: the command (`TOOLBELT_AGENT_COMMAND`) that reaches this ToolBelt's agent interface, for plugins that start an AI agent and give it ToolBelt's MCP server (append `mcp` and `--client <name>`).
- The release publisher uses the tag ref it just created instead of reading it back at once. GitHub sometimes can't find a new ref for a moment, which stopped publication with "Release tag must be annotated" until a retry.

## 0.4.0 — 2026-11-25
- **Protocol 2 (breaking).** Hosts and plugins speak only protocol 2: `open`, `close`, `event` and `render` carry an `instance`, the host can set an instance's view with `view`, and plugins report view changes with `view` and send their view declarations in `hello`. Manifests must declare `protocol: 2` and `agent.access`.
- Add views: `definePlugin({ views })` declares each surface's search, filters, sort and page controls with their starting values. The SDK keeps each instance's view, applies the `search`, `filter`, `filter-arrange`, `sort` and page-control `field` events itself (they no longer reach `onEvent`; `onView` says the view changed), fills the tree's `search.query`, filters' `selected`, tables' `sort` and controls' `value`, and reports the person's view for the host to save. `render` receives the instance's `View` as its second argument.
- Surfaces render once per open instance: every person's screen shares `PERSON`, agents get instances of their own. `onEvent` receives `{ instance }` as its fifth argument; keep per-viewer state such as an open dialog per instance. `ctx.open` lists surfaces with any open instance; `onOpen`/`onClose` fire for a surface's first and last instance.
- Export `PERSON`, `View`, `ViewState`, `ViewDeclaration`, `cleanView`, `resolveView` and `applyView`.
- `views` may be a function of the context, for view controls that come from data (a filter per label). `ctx.declareViews()` reads it again and sends the host a `views` message with the new declarations.

## 0.3.18 — 2026-11-24
- Add `ui.duration-field`: a `duration` form field holding whole minutes, edited as days, hours and minutes, with `min`/`max`, `presets` and an optional none value (`none`, sent as `null`). The `field` event's value type now includes numbers, `null` and `OptionItem[]`.
- Add `ui.filter-sections`: a filter option's `section` groups the filter's menu in the plugin's order, with a separator between groups and the section's name above its options.

## 0.3.17 — 2026-11-24
- Add `ui.list-inset`: a `list`'s `inset: true` keeps an icon's space before items without an `icon`, so they read as indented.

## 0.3.16 — 2026-11-24
- `ui.tag-open` (docs): on hosts from 0.3.22, only a pill's value is the link; its key ("Blocks:") opens the value picker again, so a value can be changed in place.

## 0.3.15 — 2026-11-24
- A heading field's `note` is drawn as a small neutral pill, like a cell's `prefix`, instead of plain monospaced text.
- Add `ui.list-open`: a `list`'s `open` action makes items links (click or ↵ sends it with `{ list, item }`), and items take `prefix` and `tags` pills.
- Add `ui.tag-open`: a `tags` field's `open` action makes each pill's text a link (sends `{ form, field, key, value }`).

## 0.3.14 — 2026-11-24
- Add `ui.context-select`: the table's `contextSelect` lets context rows be selected in place. A context row then shows its own `actions`, `targets` and `pane`, and its events carry `rowId`: the row it stands for. The selected row and its other copies are highlighted softly.
- Add `ui.row-dot`: `Row.dot` sits in the row's leading slot beside the unread dot (to its left), so text lines up.
- Add `ui.section-pill`: `Section.pill` (`{ color?, shade? }`) draws a section's label as a colored pill.
- Add `ui.heading-note`: a heading `text` field's `note` is a quiet monospaced line above it (an id).
- Add `ui.cell-prefix`: `Cell.prefix` (a `Tag`) is a pill before the cell's text, on its line.
- Add `ui.tag-multiple`: `TagKey.multiple` lets a `tags` field hold that key once per value (Blocks: #3, Blocks: #7). Validation still rejects a value repeated under one key.
- Add `ui.pane-buttons`: the table's `paneButtons` shows a pane row's actions as buttons at the bottom of its drawer, as for `details`, instead of the bar on top.

## 0.3.13 — 2026-11-24
- Add `ui.row-tree`: the table's `reorderOnto` (text) lets rows at any depth be dragged and makes the middle of each row a drop target, sending `reorder` with `onto` (that row's id) and its top-level row's section; the text names the drop. Such tables count rows at any depth. `Row.context` (a row id) makes a row a dimmed stand-in for another row: not counted, not draggable, a drop onto it means the row it names, and selecting it selects that row when shown.
- Add `ui.choice-control`: the `choice` page control, a toolbar button showing "<label> · <chosen>" with a menu of radio options (`section` headings, `description` lines). Changes arrive as `field` events.

## 0.3.12 — 2026-11-24
- Add `ui.nested-sections`: a declared section's `sections` can have their own, up to `MAX_SECTION_DEPTH` (10, exported) levels counting the top, drawn like sections at every depth. Rows join any of them with `group: "<id>"` (or a path starting with it); a drop sends that section's id. Ids stay unique across the table. Validation rejects an eleventh level and repeated ids at any depth. `Section.muted` dims a section and its rows (an archive shelf).
- Add `ui.filter-group`: `Filter.group` (true while the filter groups the page's rows) makes the toolbar arrange the filters: grouping ones first in level order, numbered, with › between them, a divider, then the rest, then `controls` after another divider. A filter's menu opens with a Group by switch; people drag filters to reorder them and across the divider to group or stop grouping, or press ⌥← / ⌥→ on one. Every change is one `filter-arrange` event, `{ order, grouped }`. `Filter.groupDisabled` says why the switch can't turn on; `Filter.default` (`{ values, label }`) names the starting selection: the button shows its label while it's selected, and the menu offers Reset to it.

## 0.3.11 — 2026-11-23
- Add the `options` form field behind the new `ui.options-field` capability: an editable list of choices (`OptionItem`: `key?`, `text`, `color?`, `count?`). People rename items in place, add them from the last row (Return keeps adding; pasting several lines adds one item per line; an existing item typed again is pointed at, not added twice), remove them and, with `reorder`, move them by dragging the grip or with ⌥↑ ⌥↓. With `colors`, each item has a color dot that opens a swatch popover, and new items get the color the list uses least. Renaming keeps an item's `key`, so plugins tell a rename from a remove and an add; added items come back without one. `count` is shown beside an item and isn't sent back. Validation rejects duplicate keys, unknown colors and counts that aren't whole numbers of 0 or more.
- Add `TagKey.colors` (value → hue): a value's own color for its pill and in the `tags` picker, winning over the key's `color`. Older hosts ignore it.
- Add the `"rainbow"` dot color (`DotColor`): a multicolored dot for something whose parts each have their own color. A `TagKey` with `colors` and no `color` shows one in the `tags` picker. Older hosts refuse it; it ships with `ui.options-field`.
- Export `leastUsedHue(used, random?)`: the color the `options` field gives new items (one the list uses least, never a grey, not a wheel neighbour of the last item's color when avoidable), for plugins that add items themselves.

## 0.3.10 — 2026-11-23
- Add `TextStyle` (`color`: a tone or hue, `bold`, `italic`), `Cell.style` and list items' `titleStyle`. A style's `color` wins over a cell's `tone`, and colors stay readable on a selected row or active item. Validation rejects unknown colors and non-boolean `bold`/`italic`. Older hosts ignore them.
- List items draw `dot` before the title (after the icon, after the unread dot), as cells do.

## 0.3.9 — 2026-11-23
- Add `ToastAction.key` behind the new `ui.toast-key` capability: a ⌘ shortcut for a toast's button (`cmd+`, optionally `shift+`, then a lowercase letter, such as `"cmd+z"`). The main window shows it on the button and sends the button's event when it's pressed while the toast shows, except while focus is in a text field, menu or dialog. Keys the system or host own with ⌘ (A, C, F, H, M, Q, V, W, X) are rejected. Older hosts ignore it. `ToastAction` is exported.
- Add `Section.sections` behind the new `ui.sub-sections` capability: declared sub-sections, one level deep, drawn like sections and indented under their parent. Each shows even when empty (with its `empty` text), can start `collapsed` and takes drops by its own `order`, `dropLabel` and `dropIcon`. Rows join one with `group: "<sub id>"` (or a path starting with it); a drop into one sends `reorder` with the sub-section's id as `section`. Validation rejects deeper nesting and section or sub-section ids used twice in a table.

## 0.3.8 — 2026-11-15
- Add `Row.pane` behind the new `ui.row-pane` capability: nodes the details drawer shows instead of `details`, with the row's actions in a slim bar above. Events from inside carry `rowId` (also on `field` events). Forms take `appearance: "inline"` (a property sheet that edits in place) and `text` fields take `heading`. `Action.focus` moves the keyboard to a pane element instead of sending the action, and table `enter` picks the row action ↵ runs.
- Add the `composer` node behind the new `ui.composer` capability: sends its action with `{composer, text}`; Markdown with ⌘↵, or one line with `single`; `key` focuses it. `timeline` takes `edit` for editing an entry's text in place (`{timeline, entryId, text}`), and `Action.input` asks for text before sending (`text`).

## 0.3.7 — 2026-11-15
- Add the `timeline` node and `TimelineEntry` type behind the new `ui.timeline` capability: dated Markdown notes (status updates, comments) with entry actions that arrive with `{timeline, entryId}`, keyboard navigation and a `selected` entry.
- `datetime` fields take `placeholder` (shown while empty) and `presets` (the picker's quick picks). Older hosts ignore them.
- Any form field can set `autofocus` to take focus when its dialog opens or when it replaces another form. Older hosts ignore it.
- `DetailItem.markdown` draws a detail's value as Markdown; `DetailItem.target` is sent as the `target` of the item's actions. Older hosts ignore them.

## 0.3.6 — 2026-11-15
- Add table `appearance` (`"grid"` or `"document"`): a document table has no row lines or tinted section headers, and rounded hovered and selected rows. Older hosts ignore it.
- Add `Tag.shade` (0–1) and `TagKey.shades`: tags drawn as steps of their color's intensity with AA-readable text. Older hosts ignore them.
- Page toolbar actions' `key` now works on hosts with this release and shows on the button.

## 0.3.5 — 2026-11-15
- Add `textarea` (with an optional live Markdown editor), `datetime`, `color`, `combobox` and `tags` form fields behind the new `ui.rich-fields` capability, and the `TagKey`/`TagValue` types.
- Add table `sections` (ordered top-level groups that show even when empty), `Row.unread` and list item `unread`.
- Add table `selectEvents` and the `select` event, behind `ui.row-select`: sent when the selection rests on a row.
- Add table `reorder` and the `reorder` event, behind `ui.row-reorder`: people drag rows within and between sections, and each section says how it takes drops (`order`, `dropLabel`, `dropIcon`).
- `Action.key` accepts `alt+` and `shift+` combinations, including arrows (`alt+up`), behind `ui.modifier-keys`.

## 0.3.4 — 2026-11-15
- Add `Action.menu`, split-button alternatives (one level), behind the new `ui.split-action` capability. Older hosts show only the main button.
- Add `Context.navigate(screen, { select? })` and the `navigate` plugin message, behind the new `navigate` capability. The host honors it only within 10 s after delivering an event to the plugin, for declared screens only. It returns false without sending anything when the host lacks the capability.

## 0.3.3 — 2026-11-14
- Add table column layout: `Column.width` (px or `"content"`), weighted `grow`, `shrink`, `maxWidth`, `minWidth` for every column, `resizable` and `reorderable`, plus table `overflow` (`"hide"`/`"scroll"`) and `layoutVersion`.

## 0.3.2 — 2026-11-12
- Add optional page `controls` (segmented nodes), accessible segmented labels and per-option tooltips.

- Publishing older stable candidates preserves the newer Latest; owning workflows must serialize publication across release tags.

- Release retries accept `--pr` or `--source`, pass the original authorization to CI and refuse recovery that would rebuild tagged, uploaded or expired candidates. Untagged retries require an explicit selector.

- Release product adapters may provide complete product-specific `validate()` checks; existing adapters retain full typecheck/test validation by default.

## 0.3.1 — 2026-11-11
- Add optional `GroupLabel.summary.column` for aggregates aligned with table columns (Toolbelt 0.2.2+).

## 0.3.0 — 2026-11-11

- Promote the development SDK to a stable release, including public plugin types, lifecycle and package/path APIs, runtime validators and fake-host utilities.
- Include the development-only shared release CLI for release PR preparation, archive validation and verified CI publication.

## 0.2.0-dev.5 — 2026-11-10

- Shared release preparation, archive validation and CI publication tooling through the development-only `@toolbelt/sdk/release` entry point and `toolbelt-release` command.
