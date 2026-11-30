# History wave (specification)

Roadmap item 11 ([agent-interface.md](agent-interface.md#53-roadmap)). This wave lets people see
what changed in a plugin's data, who changed it and what it was before, and put it back: one
change, or the whole plugin as of an earlier time. It builds on wave B1's change journal
([agent-actions.md](agent-actions.md), [docs/architecture.md](../docs/architecture.md#change-journal))
and on the managed-data machinery that upgrades already use. Item 12 then revisits the approval
rules using what this wave records. Until then they stay as they are.

## What exists, and the gap

| | Answers | Detail | Kept |
| --- | --- | --- | --- |
| Undo toast (OnTrack) | "Oops, not that" | Only the latest change, only from its toast | 8 seconds, in memory |
| Change journal (B1) | Who did what, when, with what approval | Action ids and row ids, never values | Forever, for now |
| Upgrade backups | The data before an upgrade | The whole data folder | Three upgrades |

Say an agent made eight changes in an afternoon and the person made a dozen. The next day the
person notices that the agent rewrote one task's title and snoozed it. Undo is long gone. The
journal says `edit-title` ran on #12, but not what the title was. Nothing can put back just
that change, or the whole plugin as of yesterday.

This wave adds three things:

- **Snapshots:** the plugin's whole data folder after each change, kept for 30 days, with
  **Restore** to any of them.
- **Per-record history:** for each change, which row and field changed, from what to what, with
  **Revert** for one change.
- **Views:** a History screen for people, a history element in a row's details, and history
  reads for agents.

## Decisions (2026-11-29)

- **Snapshots work for every plugin, with no plugin code.** After each journaled change the
  host snapshots the plugin's data folder.
- **Snapshots store pieces, not files.** Files are cut into pieces by their content, and each
  piece is compressed and stored once under its hash. A snapshot is a list of files and their
  pieces, complete on its own: no chains of differences to replay. SQLite files are cut at
  their page boundaries. A 20 MB file with one changed task costs about one piece per
  snapshot, not 20 MB.
- **Plugins can exclude folders** (caches, anything rebuilt), or opt out of snapshots
  entirely, and the docs say how to keep data that snapshots well.
- **Retention:** every snapshot from the last 24 hours, then the newest of each hour with changes
  for 7 days, then the newest of each day for 30 days, under a per-plugin size cap (1 GB by
  default). A quiet time has no snapshots and loses nothing: the state at 3 am is the newest
  snapshot before 3 am.
- **Restore replaces the plugin's whole data with a snapshot.** Changes since then are lost,
  including the person's own. The host snapshots first, so a restore can itself be undone. It
  goes through the upgrade machinery: the plugin can refuse to stop while busy.
- **The restore preview is minimal:** the time, how many changes will be lost and by whom, and
  which changes reached outside the plugin and won't be undone.
- **A restore never covers** external effects, Keychain secrets, or ToolBelt's own settings and
  saved views.
- **Per-record history is the journal with values.** Each history entry belongs to one journal
  entry. The journal stays value-free, tamper-evident and long-kept. Values are kept separately,
  like the plugin's own data: deleted with it, sensitive values masked and secrets never kept.
- **History is stored and managed by the host,** outside the plugin's data folder, so restoring a
  snapshot doesn't erase the history of the changes it undoes.
- **Plugins report what changed** with each event's result. The host records form-field
  changes itself, for every plugin.
- **Revert puts back one change.**
  - Form fields revert generically.
  - Actions revert when the plugin declares them revertible and handles the revert.
  - Either way the revert is refused if the record has changed since. A revert is a new change;
    it never erases history.
- **Only the person restores and reverts in this wave.** Agents read history. Item 12 revisits both.
- **The host renders history.** A plugin places a `history` node in a row's details; the host
  fills it. Plugins don't render their own history.
- **The History screen** is in the Mac's main window. Paired devices come later.
- **The journal is split into monthly files** with the hash chain continuing across them, and
  files older than a year are deleted.
- **Additive to protocol 3**, like approval previews: an SDK minor and a ToolBelt minor. Plugins
  that don't adopt it still get snapshots and restore.
- **Approval rules are unchanged in this wave.** History records whether each change is
  reversible, which item 12 uses.

## Snapshots

### When

- **After each journaled change,** once its event settles with any outcome but `not-handled`.
  Further changes within 10 s join the same snapshot, which is taken when the plugin has been
  quiet for 10 s, or 60 s after the first change at most.
- **When the plugin starts,** if its files differ from its newest snapshot (sizes and
  modification times). This catches changes the plugin made on its own, or changes made by
  anything else while ToolBelt wasn't running.
- **Before a restore and before an upgrade,** so history continues across both.

Changes a plugin makes on its own (timers, sync) aren't journaled, so they get no snapshot of
their own. The next snapshot includes them.

### Consistency

- **Contract:** a plugin finishes writing a change before it reports the event's result.
  This becomes part of the plugin docs. OnTrack already does it.
- The host takes a snapshot in two steps:
  1. It clones the data folder into a staging folder. Clones are nearly instant on APFS, and the
     host falls back to copying elsewhere. Events for that plugin wait while it clones.
  2. It cuts and stores the pieces from that staging folder in the background, while events
     flow again.
- Writes a plugin makes on its own while the clone runs can leave files from different moments
  in one snapshot. Each file is cloned whole, so a file saved by write-then-rename (as OnTrack
  saves) is never torn. SQLite plugins can stay in WAL mode: the database and its WAL file are
  cloned together. The implementation tests a clone taken during a write.

### Storage

`history/<id>/` in the profile (mode 0700), beside `data/<id>/`:

```text
history/<id>/
  pieces/ab/abcdef…        compressed pieces, named by the sha256 of their uncompressed bytes
  snapshots/<time>-<n>.json the list of each snapshot, written last, atomically
  records.sqlite           per-record history (see below)
```

- **Pieces.** Files are cut where their content says (content-defined chunking: about 64 KB on
  average, 16 KB at least and 256 KB at most), so inserting something in the middle of a file
  changes only the pieces around it. Files that start with SQLite's header are cut into fixed
  64 KB pieces aligned to their pages, because SQLite changes pages in place. Files under 16 KB
  are one piece.
- **A snapshot's list** has its time, why it was taken (`change`, `start`, `restore`,
  `upgrade`), the newest journal `seq` for the plugin when it was taken, the plugin's version
  and data schema, the exclusions used, and each file's path, size, mode, cut method
  (`pieces-1` or `sqlite-pages-1`) and pieces. A big file's list of pieces is itself stored as
  pieces, so a 500 MB database doesn't cost a long list in every snapshot.
- **The cut method is recorded per file,** so better ones can be added later without
  converting existing snapshots.
- **Unchanged files** (same size and modification time as in the previous snapshot) reuse
  their list without being read.
- **Crash safety:**
  - a piece is written to a temporary name, synced and renamed;
  - a snapshot's list is written only once all its pieces exist;
  - startup removes temporary files and pieces that no list uses.

### What it costs

A 20 MB file with 200 changes a day keeps about 400 snapshots: about 40 MB of pieces and lists,
before compression. Storing whole files would take about 8 GB. Each snapshot reads the files
that changed: tens of milliseconds for 20 MB, and about a second for a 500 MB database, in the
background.

### What plugins declare

```ts
definePlugin({
  history: { exclude: ["cache", "thumbnails"] }, // folders in the data folder, never snapshotted
  // or: history: { snapshots: false }            // no snapshots and no restore; records still kept
});
```

The declaration rides in `hello` and `declarations`, and each snapshot records the exclusions it
used. A restore leaves excluded folders as they are.

**Data that snapshots well** (plugin docs):

1. Write data in a stable order (keys, rows), and don't compress or encrypt your own data
   files: either scrambles the bytes, so nothing matches between snapshots. The host
   compresses pieces.
2. Keep large attachments in files of their own.
3. Exclude caches and anything that can be rebuilt.
4. Finish writing before reporting an event's result.
5. A plugin whose data can't usefully be restored (a mirror of something outside it) can
   declare `snapshots: false`.

These are guidance, not enforcement. A plugin that ignores them costs more disk, and Settings
shows each plugin's history size.

### Retention and pruning

Pruning runs inside ToolBelt, not as a separate process: for one plugin after each of its
snapshots, and for every plugin at start and once a day. Each run:

1. Keeps every snapshot from the last 24 hours, the newest of each hour for 7 days and the
   newest of each day for 30 days, and deletes the rest.
2. If the plugin is still over its cap, deletes its oldest snapshots until it fits.
3. Deletes pieces that no remaining snapshot lists.

It never deletes the newest snapshot, the one taken before the latest restore, or one a restore
is using. Lists go before pieces, so an interrupted run leaves only unused pieces, which the
next run deletes.

The cap is a setting (1 GB per plugin by default). Settings shows each plugin's history size,
with **Delete history…**, which deletes its snapshots and records but keeps its journal entries.

## Restore

The person picks a plugin and a time on the History screen. The host offers the newest snapshot
at or before that time.

**Preview:**

> Restores OnTrack to Tue 14:00. 7 changes since then will be lost (5 by you, 2 by Claude Code).
> Not undone: 1 change that reached outside OnTrack.
> [Restore]

The counts come from the journal entries after the snapshot's `seq`. The "not undone" changes
are those with effect `external`, listed by action and time.

**What happens:**

1. The host asks the plugin to prepare (`restore` reason). A refusal leaves it running and the
   screen says why.
2. It stops the plugin and snapshots the current data (`restore`), so the restore can be undone.
3. It rebuilds the snapshot's files in transaction staging, keeping excluded folders from the
   current data.
4. If the snapshot's data schema is older, it runs the plugin's declared migration on the
   staged data, as an upgrade does. A snapshot from a newer schema than the running plugin's
   isn't offered.
5. It starts the plugin on the staged data in `probe` mode, swaps the folders and starts it in
   `active` mode, with the upgrade sequence's syncs and recovery. A failure keeps the current
   data.
6. It journals the restore as a ToolBelt change (`toolbelt:restore`, effect `write`, naming the
   snapshot), by the person.

A restore never touches Keychain secrets, ToolBelt's settings, saved views, the journal, or
per-record history, which records the restore as an entry of its own.

## Per-record history

### What a plugin reports

```ts
onEvent(surface, name, payload, ctx, event) {
  // … make the change, then:
  ctx.recorded({
    row: "12",
    field: "Title",                      // as the person reads it
    from: "Pay invoice #4411",           // display text
    to: "Pay invoice",
    revert: { title: "Pay invoice #4411" }, // JSON the plugin gets back to revert it
  });
}
```

```ts
type RecordChange = {
  row: string;                 // the row id, as the screen names it
  kind?: "change" | "add" | "remove"; // default "change"
  field?: string;              // the field's label; absent for a whole row added or removed
  from?: string; to?: string;  // display text, at most 500 characters each (longer is cut with …)
  sensitive?: true;            // from and to are shown as •••••• everywhere; only revert keeps the value
  revert?: unknown;            // JSON, at most 16 KB; present only for changes the plugin can revert
};
```

- The SDK collects `ctx.recorded` calls made while handling the event and sends them with the
  result: `{ type: "result", …, records?: RecordChange[] }`, at most 200 per result.
- They're kept only when the event is handled. A record for a `secret` field is refused.
- The host keeps them for journaled changes only, linked to the journal entry by `seq`.
  Records from events that aren't journaled are ignored.

### What the host records itself

For a field event of a `write` form, the host records the change unless the plugin reported
records for it. It records the drawer row, the field's label, the value before (from the tree
the event was sent from) and after, as display text (option labels, not values), and the raw
values for reverting. Coalesced edits make one record, from the first value to the last.
`secret` fields are never recorded. For `sensitive` ones, from and to are kept as `••••••`, and
the raw value only for reverting.

### Storage

`history/<id>/records.sqlite` (bun:sqlite, mode 0600), managed by the host:

- one row per record: journal `seq`, time, actor, surface, row, kind, field, from, to,
  sensitive, revert payload, and whether it's revertible;
- indexed by row and by time;
- kept 90 days, under a 100 MB cap per plugin, pruned by the same runs as snapshots;
- deleted with the plugin's data or by **Delete history…**.

It lives outside `data/<id>/`: a restore doesn't rewrite it, and it records the restore too.

### Revert

- **Form fields:** the host opens the row's details in an instance of its own, as `fill_form`
  does, and sets the field to its old value, by the person. It refuses if the field's current
  value isn't the record's `to` ("#12's Title changed again since"), or if the field is no longer
  there.
- **Actions:** an action declared `revert: true` can be reverted when its records carry
  `revert`:

  ```ts
  actions: { "snooze:tomorrow": { effect: "write", revert: true } }

  definePlugin({
    onRevert(record, ctx, event) {
      // record: { row, field, from, to, revert, at, seq }
      // Apply it, or throw InvalidInput("#12 moved again since.") to refuse.
    },
  });
  ```

  The host sends `{ type: "revert", id, record, origin: "person" }`, and the plugin answers with
  a normal `result`, reporting records for what it put back.
- **Every revert is a new change:** journaled as `toolbelt:revert` naming the original `seq`,
  with its own records. Nothing is erased.
- **A journal entry with several records** (a bulk snooze of five tasks) can be reverted as a
  whole: the host reverts each record and reports any it couldn't.
- A record is **revertible** when it's a form field's, or an action's with `revert: true` and a
  `revert` payload, and the change wasn't `external`.

### Relation to Undo

Undo is instant, from the keyboard (⌘Z), and covers the latest change. Revert is later, chosen
and selective. Both stay. OnTrack's Undo is journaled and reports records like any change, so it
appears in history.

## Views

### The history element

```ts
{ type: "history", row: "12" } // in a row's details; with `ui.history`
```

The host fills it before a tree goes anywhere (the window, the popover, paired devices,
agents): it becomes a read-only timeline of that row's records, newest first, 20 at a time.
Each record shows when, who (You, iPhone, Claude Code), the field and `from → to`. On the Mac,
each revertible record has a **Revert** button, which is a host action, not a plugin event.
Paired devices show the timeline without buttons. A host without `ui.history` doesn't offer the
capability, and plugins hide the node there.

### The History screen

A screen in the Mac's main window:

- journal entries, newest first, with filters by plugin, by person or agent (and by session),
  and by time;
- each entry expands to its records, and to the agent's audit entry for an agent's change;
- **Revert** on revertible entries;
- **Restore…** per plugin: a time picker over its snapshots, then the preview above;
- each plugin's history size, with **Delete history…**;
- journal problems the start check found (breaks in the chain).

### Agents

- `read_screen` shows a `history` node's records, with sensitive values masked.
- A new read tool, `read_history`:
  - **input:** `plugin`, optional `row`, `since`, `by` (`me`, `person`, `agents` or `anyone`)
    and `limit`;
  - **output:** journal entries with their records, masked the same way;
  - **access:** the plugin's agent access level, as `read_screen` has. Plugins kept from agents
    aren't readable, and reads are audited.

  "What did you change yesterday?" becomes one call.
- The CLI gains `toolbelt history`, and the debug API gains snapshot, restore and record reads
  for tests.
- Agents can't restore or revert in this wave.

## The journal's files

- `journal/changes-<YYYY-MM>.jsonl`, one file per month. Each starts with a header line naming
  the previous file's last `seq` and `hash`. The hash chain continues through it, and the
  start check verifies each file from its header on.
- Files older than 12 months are deleted at start and once a day. Deleting the oldest file
  leaves the rest verifiable from the next file's header.
- The existing `journal/changes.jsonl` becomes the first file as it is, and the next month's
  header continues its chain.

## Groundwork for item 12

Each record says whether it's revertible, and each snapshot says which journal entries it
covers. Item 12 decides what that changes: for example, an agent's covered `write` that can be
reverted could ask less. This wave changes no approval.

## Contract summary (additive to protocol 3)

| | Addition |
| --- | --- |
| Declarations | `history: { exclude?: string[]; snapshots?: false }`; `revert: true` on actions |
| Plugin → host | `result.records?: RecordChange[]` |
| Host → plugin | `revert` (answered by `result`); `prepare` reason `restore` |
| SDK | `ctx.recorded()`, `onRevert`, the fake host's `revert()` and records assertions, `history` in `definePlugin` |
| Node | `history` (`ui.history`) |
| Agents | `read_history`; history nodes in `read_screen` |
| Docs | plugins.md: "History", "Data that snapshots well", the result-after-write contract |

Hosts without this wave ignore the new keys, and validation already tolerates them.

## Alternatives considered

- **Whole files stored once by hash.** Simple, but each change to a large file costs the whole
  file: 8 GB a month for a 20 MB file changed 200 times a day, and a size cap would cut history
  to hours.
- **APFS clones as the snapshots.** Unchanged blocks are free, but a file saved by
  write-then-rename shares nothing with its old copy, shared blocks make sizes hard to measure,
  and it only works on APFS. Clones are used only for staging.
- **Text diffs and a SQLite changeset system.** Somewhat smaller, but restoring replays chains, one
  damaged link breaks everything after it, pruning the middle means rebuilding neighbours, and
  each format needs its own code. Cutting SQLite at its pages gets most of the benefit inside
  one store.
- **Bundling restic, Borg or Kopia.** Proven, but a separate binary to ship and sign, for a
  store of a few hundred lines.
- **The host computing per-record history from snapshots.** It would need the plugin to read
  old data formats across migrations, and history would end when snapshots expire.
- **Values in the journal.** The journal is append-only, hash-chained and outlives deleted data
  by design. Values in it couldn't be deleted with the data.
- **History in the plugin's data folder.** A restore would erase the history of the changes it
  undoes.
- **Rebuilding state from records (event sourcing).** It would need every change, including
  the plugin's own and its migrations, captured perfectly. Snapshots don't.

## Adoption

| Plugin | Records and revert | History node | Snapshots |
| --- | --- | --- | --- |
| OnTrack | Records for every `write` action; revert for workflow moves, snoozes, label edits and field changes | In the task drawer | All data |
| Upkeep | Records for its own settings changes | — | Excludes its catalog cache. Restoring can't change installed software, and the plugin docs and preview say so |
| SDK Explorer | A demo of records, a revertible action, a refused revert and the history node | Yes | Demonstrates `exclude` |
| Processes, Agent | — | — | Defaults |

## Milestones

1. **Host: snapshots and restore.**
   - the piece store, snapshots, pruning and caps;
   - restore with its preview, and the `restore` prepare reason;
   - the journal's monthly files;
   - Settings sizes and **Delete history…**;
   - docs (architecture's profile layout and "History"), crash-recovery and concurrency tests.

   This needs no plugin changes and can ship on its own, as a ToolBelt minor.
2. **Host and SDK: per-record history.**
   - records, host form-field records and both kinds of revert;
   - the `history` node, the History screen, `read_history` and `toolbelt history`;
   - SDK docs, conformance and SDK Explorer coverage.

   Then an SDK minor and a ToolBelt minor.
3. **Plugins:** OnTrack, Upkeep and SDK Explorer adopt (above), each pinning the new SDK. Their
   releases follow the app's.
