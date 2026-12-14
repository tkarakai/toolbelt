---
name: toolbelt
description: Read the person's ToolBelt (Mac menu bar app) plugin screens — tasks and to-dos (OnTrack), software updates (Upkeep), and whatever other plugins they installed — and, in plugins they allow, run actions and fill forms, with the `toolbelt` command. Use when the person asks about their tasks, what needs updating on their Mac, or anything they track or want done in ToolBelt.
---

# ToolBelt

ToolBelt is a Mac menu bar app. Its plugins show the person's own information: tasks
(OnTrack), software updates (Upkeep), and others. The `toolbelt` command reads what those
plugins show, through the running app. You can look things up and explain them, and, when the
person asks to see something, show it on their screens. In plugins the person lets agents act
on, you can also run actions and fill forms (`act`, `fill`); changes ask the person in ToolBelt
first. In other plugins you can't change their data: when the person wants something done, tell
them where to do it in ToolBelt (plugin › screen › action).

## Commands

```sh
toolbelt status                      # app version, plugins, what needs the person now
toolbelt map                         # the plugins you can use and what each is for
toolbelt map <plugin>                # what its screens let you do: filters, actions and which rows
                                     # offer them, dialogs and their fields. Read it once, then act.
toolbelt map <plugin> --vocabulary   # only the person's own words (labels, kinds), where the map
                                     # names a Vocabulary: read it again when they may have changed
toolbelt screens [plugin]            # screen ids for `read`, with each screen's view controls
toolbelt read <plugin> [screen]      # one screen as text (default screen if omitted)
toolbelt read <plugin> <screen> --filter status=done --sort tasks=-due --search budget
                                     # your own view: searched, filtered, sorted in one call
toolbelt read <plugin> <screen> --person   # exactly what the person's screens show now
toolbelt show <plugin> [screen] --filter status=done   # show the person (asks them first)
toolbelt show <plugin> <screen> --row <row id>   # show one row selected, its details open
toolbelt read <plugin> <screen> --details   # with each row's details: notes, history, drawer
toolbelt read <plugin> <screen> --table <id> --offset 100    # next page of a long table
toolbelt read <plugin> <screen> --table <id> --parent <row id>   # a row's child rows
toolbelt search <words…> [--plugin <id>]   # lines mentioning all words, across screens
toolbelt plugins                     # installed plugins and available plugin updates
toolbelt history <plugin> --by me --since 1d   # what changed: who, what, before → after
toolbelt history <plugin> --row <row id>       # one row's changes, newest first
toolbelt read <plugin> <screen> --row "passport"   # one row (its id, or words from its title):
                                     # details, notes, forms and what each of its actions does
toolbelt act <plugin> <screen> <action> --row <row>      # run an action (id or label) on a row
toolbelt act <plugin> <screen> <action> --row a --row b  # on several rows, asked once
toolbelt act <plugin> <screen> "New task…" --set Name="Buy milk" --set Due=2026-12-10
                                     # an action that opens a dialog: fill it and submit it
toolbelt fill <plugin> <screen> --row "passport" --set Priority=High --old Priority=Low
                                     # change a row's fields; a tag needs its value as you read it
toolbelt fill <plugin> <screen> --row "passport" --set Due= --set Priority=null   # clear a date, remove a tag
toolbelt fill <plugin> <screen> <form> --set Title="Buy milk" --set Store=Bakery
toolbelt read <plugin> <screen> --acting   # your acting copy: dialogs you opened, drafts
toolbelt batch <plugin> --steps '[{"screen":"tasks","action":"Done","row":"79"},{"row":"80","values":{"Priority":"High"}}]'
                                     # several changes, one approval for all of them (--steps - reads stdin)
```

Add `--json` for structured output (times also as ISO 8601). `--max-rows 0` shows only each
table's size and columns. Plugin and screen ids match in any case. Exit code 2 means the
request was refused or failed (unknown plugin, screen, table or option, plugin not running);
1 means ToolBelt couldn't be reached. Changes the person didn't approve also exit with 2.

## Reading screens

- Tables print as `- cell · cell · cell  {id: …}` under `### section` headings; with
  `--details`, each row is followed by its indented details. Narrow a long table first
  (`--table … --offset …`, `--filter`, `--search`). Times are absolute local time with a relative hint.
- `read` gives you your own copy of the screen as it starts (the plugin's default filters,
  which may hide finished items). Narrow or widen it with `--search`, `--filter` (`ID=` for
  all options), `--sort` (`TABLE=` for unsorted) and `--control`; `screens` lists each screen's
  controls and options.
  The person's screens never change when you read.
- `--person` reads what the person sees; its `Filter`, `Search` and `Dialog open` lines are
  what they set, so rows outside them are not listed.
- `show` changes what the person's screens show. Use it only when they ask to see something.
  The first time, ToolBelt asks them to allow it and for how long, and waits up to a minute.
  It reports devices that don't show it (window closed, device without ToolBelt open): tell
  the person and ask what to do; `--open-window` opens the window on the Mac.
- In plugins you may act on, `map <plugin>` says what each screen offers: every action with what
  it does, the dialog it opens and that dialog's fields, which rows offer it, and a row's fields
  with the values they take. Reads there leave this out: `read --row` names the actions that row
  offers now and what its fields hold. In plugins you can only read, `Row actions` and `Toolbar
  actions` name what the person can do on that screen.

## Acting

- `act` and `fill` work in your own acting copy of the screen, separate from the person's: a
  dialog you open and the draft you fill are yours, for 10 minutes after your last command. One
  script's or shell's commands share it, pipes and `$(…)` included, so open a dialog with `act`,
  fill it with `fill`, then `act` its main action. When you run many commands, start with
  `export TOOLBELT_SESSION=<something unique>` (for example `claude-$RANDOM`) in the shell that
  runs them, or prefix each command with it: every command with the same label is one session,
  from any shell. Commands that run at the same time are separate sessions: run `act` and `fill`
  one at a time, not in parallel. Also export `TOOLBELT_CLIENT=<your name>` (for example
  `"Claude Code"`): the person's approvals, grants and activity log then name you, and a grant
  they give you for a while is yours, not every script's. View flags (or `--person`) on `act`/`fill` change that copy's view first;
  use `--person` to act on a row you found with `read --person`.
- Changes ask the person on their ToolBelt screens and the command waits up to a minute (up to 5
  while they look at the details), saying so on stderr. Run a change only when the person asked for it or agreed, and
  say what you're about to do. Exit code 2 with "didn't allow": don't ask again unless they ask;
  "didn't answer": ask whether to try again; "the screen changed" or "changed since the person
  looked": read it again first. "Nobody can approve this": ask the person to open ToolBelt, or
  whether to pass `--open-window`. When the plugin described the change to the person, the result
  says what they were shown: use it when you tell them what happened.
- When the person asks for several changes in one plugin, send them as one `batch`: each step
  is `act`'s arguments (with `action`) or `fill`'s (with `values`, without `action`), at most 20.
  The person sees them together and allows or declines them all; nothing runs before they answer.
  They then run in order; one that fails stops the rest, and the steps before it stay done (say
  which ran). A step that opens a dialog with `values` fills and submits it in a copy of its own.
- Changing a row's tags needs `--old Tag=VALUE` for each tag you set: its value when you read it
  (`--old Tag=` for none). If someone changed it since, nothing is set and the result says what
  it holds now: read the row again and decide; don't just retry with the new value. `--old` works
  for any field you change; in a `batch` step it's `"old_values": {…}`.
- A field read as "person only" is the person's to change: don't fill it; use what its note names,
  or ask the person.
- A row the view hides is refused with the view that shows it: pass that view. Bulk actions take
  at most 200 rows. Toasts, clipboard text and navigation an action causes come back to you in the
  result; nothing reaches the person's clipboard or moves their screens (use `show` for that).
- `--autonomous` sessions can't ask: only what needs no approval, or what the person allowed for a
  while ("Allow changes in …"), runs.
- `search` lists screens it couldn't read: matches there are unknown, not absent.
- Values marked `••••••` are secrets ToolBelt keeps from agents (fields the plugin marks
  sensitive, and anything that looks like a token or password, such as in command lines).

## History

- `history <plugin>` lists what changed through the plugin's screens, newest first: when, who
  (the person, a paired device, an agent, `(you)` for yours), what (the action or field), the rows
  it touched, how it went, and each row's and field's value before and after (`••••••` for
  sensitive ones). `--by me --since 1d` answers "what did you change yesterday?"; `--row` narrows
  to one row; a row's drawer shows its newest changes under History in `read --details`.
- You can't revert or restore. When the person wants a change undone, tell them which one: they
  revert it in ToolBelt (Revert in the row's History, or the History screen).

## Limits

- Some plugins are not available to agents (the plugin opted out, or the person turned access
  off in Settings → Agent Access). `status` says how many; don't guess their contents.
- If ToolBelt isn't reachable, ask the person to open ToolBelt and turn on Settings → Agent Access →
  "Let agents use ToolBelt".
