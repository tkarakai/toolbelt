# Approval previews and per-field agent access (specification)

Two additions to the contract behind agents acting, shipped together in one SDK minor and one
ToolBelt minor. Both are additive: no protocol bump, and plugins that don't use them are
unchanged. This builds on wave B1 ([agent-actions.md](agent-actions.md)) and on **View details** in
approval dialogs: a snapshot of each target's details drawer, rendered read-only, taken when the
agent asks.

## Decisions (2026-11-29)

- **"What will happen" comes from the plugin, in light Markdown.** An action can opt in to
  previews. Before the person is asked, the plugin describes the change it would make in prose:
  bold, italics, code, lists and paragraphs, with no links, images, headings or HTML.
- **A plugin can point at what changes.** Marks point at a row, cell, form field, timeline entry or
  list item already in the target's details. The host highlights them in **View details** as a
  change (with old and new values), a removal or an addition. Changes that touch nothing on screen
  have prose only.
- **A plugin can decline to preview a payload.** It returns a reason, or nothing: "OnTrack
  couldn't describe this change."
- **One failure path.** A preview that times out (2 s), errors, has no handler, or is declined
  (`unavailable`, or `null`) shows the same line, "<Plugin> couldn't describe this change",
  followed by the action's declared `describe` when it has one and the plugin's reason when it
  gave one. No other special cases.
- **Read-only values share one text size.** In View details every read-only value (text, select
  and textarea controls, Markdown) uses one size and line height at every width, so several-line
  values no longer read larger than one-line ones on a phone.
- **The host marks form fills itself.** When an agent fills a form that saves as it changes, the
  host knows each field's current and new value and marks them without the plugin.
- **A single form field can be closed to agents** (`agent: false`, with a `describe` pointing to
  the right actions). OnTrack closes its drawer's Workflow field: choosing Snoozed or Watching there
  only opens a dialog, which cost two approvals. Agents use Work, Snooze…, Watch…, Settle and
  Reopen instead.
- **Previews inform the decision; they don't change it.** What asks, and when, follows B1's
  approval rules unchanged.

## Trust

The approval dialog still leads with what the host resolved: the action, plugin and screen, the
targets, and the plugin's `confirm` text. A preview is the **plugin's** description, labelled "<Plugin>
says". It may quote values the agent supplied, such as a task name or update text, so it never
replaces the host's resolution. Plugins are code the person installed. An agent can't write a
preview; it can only supply the payload the plugin describes.

## Previews

### Declaration and SDK

```ts
actions: {
  "snooze:tomorrow": { effect: "write", preview: true },
  update: { effect: "external", preview: true },
}

definePlugin({
  onPreview(surface, name, payload, ctx, event) {
    // Same arguments as onEvent; event.origin is "agent".
    return {
      text: "Snoozes **#12 Buy milk** until *Mon 9:00*; it moves from Inbox to Snoozed.",
      marks: [{ kind: "change", row: "12", form: "task", field: "state", from: "Inbox", to: "Snoozed" }],
    };
    // or { unavailable: "The task changed; read the screen again." }
    // or null: no preview for this payload
  },
});
```

- `preview: true` on an action declaration. The host asks only for those actions, and only for
  agent events that will ask the person, so a covered write under a grant doesn't ask.
- `onPreview` returns `{ text, marks? }`, `{ unavailable: reason }`, or `null`. A thrown error or a
  missing handler counts as unavailable, with no reason.
- **Side-effect free.** While `onPreview` runs, the SDK ignores `invalidate`, `badge`, `toast`,
  `copy`, `navigate`, `declare` and secret writes, logging each once. Plugins must not change their
  data. This is a hard rule, like probe mode's. The fake host's `preview()` helper asserts that
  nothing was sent, and tests can compare the plugin's state before and after.

### Protocol (additive)

```ts
// host → plugin
{ type: "preview"; id: string; surface: string; instance: string; name: string; payload?: unknown;
  origin: "agent"; agent: string }
// plugin → host (the SDK sends it)
{ type: "preview"; id: string; text?: string; marks?: Mark[]; unavailable?: string }

type Mark = {
  kind: "change" | "remove" | "add";
  // At least one locator, as the screen names things:
  row?: string;              // a row or list item id (a target's id)
  column?: string;           // with row: a cell
  form?: string; field?: string;
  timeline?: string; entry?: string;
  list?: string; item?: string;
  from?: string; to?: string; // short display text, at most 200 characters each
  note?: string;              // a short label, such as "loses this value"
};
```

- **Limits:** the prose is at most 2,000 characters; at most 50 marks; one preview per approval.
- **Timing.** The host sends `preview` as the approval opens. The dialog shows "<Plugin> is
  describing this change…" and fills in when the answer arrives, waiting at most 2 s. The SDK
  handles messages in order, so a preview waits behind an event that's still running; the
  timeout bounds it.
- **Rendering.** The prose renders with the renderer's Markdown, links shown as text. Marks are
  matched against the target snapshots:
  - matched marks highlight in View details (amber outline with `from → to` for a change, red
    strike-through for a removal, green for an addition);
  - each target line shows a count ("2 changes");
  - marks that match nothing, but have `from`, `to` or `note`, are listed under the prose; others
    are dropped.
- **Not recorded as a change.** A preview isn't journaled. The audit records only that one was
  shown, never its text. The agent's tool result includes the prose, so the agent can say what the
  person was shown.
- **Hosts without previews** ignore `preview` in declarations; validation already tolerates extra
  keys.

## Alternatives considered

**Previews precomputed in trees** (each action carrying its description in the render): rejected.

- **The payload isn't known at render time.** What an agent's run does depends on what it passes
  (the rows of a bulk action, the text of an update, a target), which a render can't know.
- **Staleness.** A description rendered earlier can describe data that has changed since; asked
  when the approval opens, the plugin describes the data as it is then.
- **Cost.** Every render of every instance would compute descriptions for every action and row,
  almost none of which an approval ever shows, and they would grow the trees the host validates,
  keeps, sends to paired devices and serializes for agents.
- **The round trip is cheap.** One message to a running plugin overlaps the dialog opening, and
  the person reads the host's own lines first.
- **Error handling is needed either way.** A precomputed description can be missing or wrong
  too, so the one failure line is needed regardless; asking keeps it to one place.

## Host marks for form fills

For `fill_form` on a `write` form, the host builds marks itself: for each field, `change`,
`from` the current value's display text in the snapshot and `to` the new one (option labels, not
values). This works for every plugin, with no plugin work. Secret fields never qualify, and
sensitive ones show `••••••`.

## Per-field agent access

```ts
forms: {
  task: { effect: "write", fields: { state: { agent: false, describe: "Use work, snooze…, watch…, settle or reopen." } } },
}
```

- `fields: Record<fieldId, { agent?: false; describe?: string }>` on a form declaration.
- Agents:
  - `read_screen` shows the field with "person only", plus its `describe`;
  - `fill_form` refuses it before anything is sent: "<Field> is the person's: agents can't fill it. <describe>";
  - the host doesn't offer it in `list_screens`' fillable forms.
- The person's own edits are unchanged. Hosts without this addition ignore the key, and the field
  stays open to agents there.

## Adoption

| Plugin | Previews | Fields | Other |
| --- | --- | --- | --- |
| OnTrack | Workflow moves (work, snooze…, watch…, settle, reopen), `snooze:*` times, label edits that remove values (listing the tasks), delete, add-update | Drawer's Workflow field `agent: false` | Settle is one-way: S on a settled task does nothing; Reopen is the way back (drop `unsettle`) |
| Upkeep | Updates, rollbacks and cancels: the exact commands, as a code list | — | — |
| SDK Explorer | A demo per kind of mark; an action that declines | A person-only field | — |
| Processes, Agent | — (no agent access) | — | — |

## Milestones

1. **Host + SDK:**
   - previews: the protocol, `onPreview`, side-effect suppression, the `preview()` test helper,
     rendering prose and marks in the approval dialog and View details;
   - host marks for form fills;
   - per-field `agent: false`;
   - docs (plugins.md "Designing actions for agents" gains previews and person-only fields),
     conformance and scenarios.

   Then SDK minor and ToolBelt minor releases.
2. **Plugins:** OnTrack, Upkeep and SDK Explorer adopt (above). Each pins the new SDK and requires
   the ToolBelt version for full behavior; their releases follow the app's.
