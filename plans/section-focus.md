# Section focus: work in a few groups and nothing else (proposal)

The proposal this feature was built from. The contract as built is in
[docs/plugins.md](../docs/plugins.md#section-focus); where the two differ, that document is right.
Known differences: the event is named `section-focus`, a focused section keeps its place in the
section tree (the sections around it lose their headers instead of being removed), and a guest
section shows on every screen of the person, because the selection that brings it is shared.

## The problem

A grouped table shows every group at once. A person working through **To do** and **Working on**
still sees Inbox, Snoozed, Watching, Stalled and Settled, the filter row and the sidebar. The
closest thing today is setting a filter and collapsing the sidebar by hand, then undoing both.

Nothing in the contract lets a plugin do better. A section header has no button of its own beyond
`more`, a plugin can't hide the sidebar or the toolbar, and it can't set the person's view.

## Goals

- From any table with sections, the person focuses on one or several of them. Everything else
  leaves the screen: the other sections, the toolbar and the sidebar.
- Entering and leaving take one gesture each, by pointer, keyboard or touch.
- Leaving restores exactly what was there: filters, search, collapsed groups, the sidebar, the
  scroll position.
- The focus is part of the person's view. It survives a restart and shows on every device, like
  a filter does.
- A plugin opts in with one declaration and writes no focus code.

Not goals: named or saved focuses, showing focused sections side by side as columns, focusing a
group that isn't a declared section (a folder level), and anything for agents: they neither see
nor set a focus (see Agents).

## What the person sees

### Entering

| Gesture | Result |
| --- | --- |
| Hover a section header, press its ◎ button | Focus on that section |
| `F` with a header selected | Focus on that section |
| ⌘-click or ⇧-click a header's ◎, or `⇧F` on a selected header | Add it to a tray at the bottom of the table ("To do + Working on · ↵ Focus"); `↵` enters, Esc drops the tray |
| `F` with no header selected | A picker lists the table's sections with checkboxes, the last focus checked; `↵` or `F` again enters |
| A header's context menu | **Focus on To do**, and **Add to focus** while one is active |

- Focusing a section that has sub-sections includes all of them. Focusing a sub-section focuses
  only it.
- The ◎ button shows on hover and on the selected header, after the label and before `more`.
- `F` is the host's key. A selected row's action with the same key comes first, then a toolbar
  action's, as with other keys. A plugin that already binds `f` keeps it, and its people use the
  button, the menu or the picker.

### While focused

- **The table** shows only the focused sections, in their declared order, with their rows, row
  trees, drag-to-reorder and row actions as before. When the focus is one top-level section with
  sub-sections, its own header is dropped and the sub-sections sit at the top level.
- **The focus bar** replaces the toolbar: a ◎ mark, one chip per focused section with ×, a `+`
  that opens the picker, and **Leave** at the right with its `esc esc` hint. The page's toolbar
  actions (New task) stay at the right of the bar with their keys.
- Chips carry the label only. The headers below them have the counts.
- **Filters and search still apply**, and the bar says so in one quiet line when any is set
  ("Label is Work"). `/` and ⌘F open the search box in the bar. The filter row itself is hidden.
- **The sidebar** is hidden, not collapsed to its rail. The pane header keeps the window
  controls, the details drawer toggle and nothing else. The screen's tabs are hidden. ⌘1…9 still
  switch screens: the other screen shows as usual, with its sidebar and tabs, and the focus is
  there again on return.
- **The details drawer** behaves as before.
- **An empty focused section** stays, with its `empty` text. When every focused section is empty,
  the table says so and offers **Leave**. The focus doesn't end by itself.
- Sections can't be collapsed away by accident: collapsing works, and the collapsed state inside
  the focus is separate from the one outside it.
- Removing the last chip leaves the focus.

### A jump to a row outside the focus

A link from a menu bar line, a link in another row's details or an agent's `show_screen` can
select a row whose section is hidden. That section joins the focus while the row is selected,
drawn as a dashed chip, and leaves it when the selection moves on. The saved focus doesn't
change.

### Leaving

Escape peels one layer per press, in the order the host already has, with one layer added:

1. A menu, dialog or picker closes. A search box with text clears, an empty one returns the
   keyboard to the table.
2. A selected row or header is deselected.
3. With nothing selected, the bar shows "Esc again to leave focus" for 1.5 s.
4. A second Escape within that time leaves. After it, the hint fades and the count starts over.

**Leave** and the last chip's × leave at once. On leaving, the toolbar, sidebar and other sections
return in 200 ms, the scroll position puts the first focused section where it was on screen, and
the sections that were focused are highlighted once (the `tb-received` flash).

### Phone and touch

| Desktop | Touch |
| --- | --- |
| ◎ on hover | Long press a heading (450 ms): a menu with **Focus on To do**, **Add to focus…** and **Collapse** |
| `F` picker | ◎ in the pane header opens the picker as a bottom sheet |
| Focus bar | A focus header: the chips scroll sideways, `+` and **Leave** stay in place |
| Sidebar and tabs hidden | The ☰ button, the left-edge swipe and the bottom tab bar are hidden |
| Esc twice | Only **Leave** ends the focus. Swiping a row's sheet down closes the sheet and nothing more |

After leaving on touch, a toast offers **Return** for 5 s. The focus header doesn't slide away on
scroll, as the bars do, since it is the only way out.

### Other devices and the popover

The focus is in the person's view, so the window, the popover and paired devices show it together.
The popover has no sidebar to hide: it shows the focused sections under a one-line bar with the
chips and **Leave**.
A screen that didn't start the focus shows a toast when it arrives ("Focus on To do, Working on",
with **Leave**). A renderer knows whether it sent the change, so no device identity is needed.

## The contract

Capability `ui.section-focus`. A plugin requires it only when focus is essential; otherwise it
declares it as optional and older hosts show the table as today.

### The view

```ts
type ViewState = {
	// …search, filters, sort, controls, arrange
	/** Table id → the section ids the person focuses on, in the order chosen (none: no focus). */
	focus?: Record<string, string[]>;
	/** Table id → the focus the person last had, which the picker starts from. Set by the SDK. */
	lastFocus?: Record<string, string[]>;
};

type ViewDeclaration = {
	// …
	/** Table id → its starting focus. Declaring a table here is the opt-in. */
	focus?: Record<string, string[]>;
};
```

```ts
definePlugin({
  views: { "screen:tasks": { search: true, focus: { tasks: [] } } },
  render: { "screen:tasks": (ctx, view) => tasksPage(view) }, // view.focus.tasks: string[]
});
```

- It follows `sort`: declared per table id, held in the view, applied by the SDK, saved by the
  host in `views.json`, shared by every screen of the person.
- The host sends one event, which the SDK applies for declared tables and which doesn't reach
  `onEvent`. `onView` hears about it first and may refuse, as with any view change.

  ```ts
  { name: "section-focus", payload: { table: string; sections: string[] } } // []: leave
  ```

- The SDK writes the view's focus into the tree (`Table.focus?: string[]`), as it writes `sort`.
  The host shows the ◎ affordances only on a table that carries `focus`, so an undeclared table
  and an older SDK look as today.
- `cleanView` keeps `focus` for declared tables: at most 50 ids, each a string within the text
  limit, duplicates dropped. It can't check the ids against sections, which come from the render.
- The SDK copies a table's focus to `lastFocus` whenever a `focus` event sets a non-empty one, so
  the picker starts from the same sections on every device. It has no event of its own and
  follows the same cleaning and limits as `focus`.
- One focused table per surface. Entering on a second table clears the first.
- No protocol version change: the field and the event are additive, an older SDK drops the
  unknown field from a saved view, and an older host never sends the event.

### Who does what

| | Host | Plugin |
| --- | --- | --- |
| Which sections show | Prunes the rendered table to the focused sections and their descendants | Keeps rendering every section, focused or not |
| Counts and badges | Unchanged: the badge and lines count as before | Nothing |
| Chrome | Hides sidebar, tabs and toolbar, draws the focus bar | Nothing |
| Ids that are gone | Leaves out a focused id the table doesn't have; with none left, the table says "These groups aren't in this view" and offers **Leave** | Keeps declaring a focused section while it is empty (it reads `view.focus`) |
| Regrouping | Nothing | The SDK clears a table's focus and last focus when `arrange` changes: the ids mean something else |
| Where new rows land | Nothing | May read `view.focus` to put a new row in a focused section |

The host prunes, not the plugin, for three reasons: a plugin opts in with one line, leaving is
instant because the other sections are already there, and the selection, drag targets and
"moved to Settled" feedback keep working for rows that leave the focus.

A row that moves to a section outside the focus leaves the table with the usual 200 ms fade.
Saying where it went stays the plugin's, with the toast it already sends.

### State that stays in the renderer

Per table, in `useUIState`, not in the view: the tray being built, collapsed groups inside the focus, and the sidebar state to restore. The first Escape's
timer is plain component state.

### Agents

Focus is for the person's eyes. Agents and the MCP server neither see it nor set it; they only
have to keep working while the person is focused.

- An agent's instance keeps a view of its own. `focus` isn't in the view schema agents get, and
  the host drops it from a view an agent sends, without refusing the view.
- Reads return every section and actions reach every row, whatever the person focuses on.
- `show_screen` with a row outside the focus follows the rule for any jump to a row (below).
- An approval for an agent's change shows as it does today, also for a row outside the focus.

## Accessibility

- The ◎ button's name is "Focus on <label>", with `aria-keyshortcuts="F"`. The bar is a toolbar
  named "Focus"; chips are buttons named "Remove <label> from focus".
- Entering and leaving announce politely ("Focused on To do and Working on. Escape twice to
  leave." / "Left focus"). The Escape hint is a status, not an alert.
- F6 moves between the focus bar, the table and the drawer. The hidden sidebar and tabs are out
  of the order and inert.
- Reduced motion: chrome and sections appear and go without sliding.

## Build order

1. **View and SDK**: `focus` in `ViewState`, `ViewDeclaration`, `cleanView`, `viewChange`,
   `applyView`, validation, `Table.focus`, the capability, fake-host tests, SDK docs.
2. **Renderer, desktop**: pruning, the ◎ button, `F`, the focus bar, hidden chrome, the Escape
   ladder, restore on leaving. SDK Explorer gets a focusable table.
3. **Combining**: the tray, the picker, chips with × and `+`, the context menu.
4. **Touch**: long-press menu, sheet picker, focus header, the Return toast, the arrival toast.
5. **Docs and release**: `docs/plugins.md` (Views, Sections, Keyboard), `docs/remote-access.md`,
   changelogs, then an SDK release with the host that ships it.

Steps 1 and 2 are useful alone and can ship first. OnTrack then pins the SDK, declares
`focus: { tasks: [] }`, raises `requires.host` and, later, lands new tasks in a focused section.
