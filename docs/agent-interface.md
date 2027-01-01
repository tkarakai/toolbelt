# Agent interface

AI agents (Claude Code, Codex, Claude Desktop, scripts) can read ToolBelt's plugin screens on
this Mac through an MCP server and the `toolbelt` command. Each agent reads its own instance of a
screen and can search, filter and sort it in the same call without changing what the person
sees. An agent can change the person's view (`show_screen`) when the person allows it on their
own screens, and in plugins the person lets agents act on, it can run the actions and fill the
forms a screen offers (`run_action`, `fill_form`, several at once with `run_batch`), in a private copy of the screen, with the
person approving changes on their own ToolBelt screens. Agents read what changed in a plugin's
data, who changed it and what it was before (`read_history`), but can't revert or restore it.
Agents can't change settings or manage plugins. The person turns the interface on in **Settings → Agent Access** and chooses per plugin what
agents may do.

The plans for later phases (autonomous agents' approvals, plugin management, an in-app chat) are
in [plans/agent-interface.md](../plans/agent-interface.md) and
[plans/agent-actions.md](../plans/agent-actions.md), and for approving by voice and per-request
approvals in [plans/voice-approval.md](../plans/voice-approval.md); this document describes what
exists.

| Part | Implementation |
| --- | --- |
| Shared types: access levels, settings, sessions, audit entries, Settings → Agent Access requests | `src/shared/agents.ts` |
| Core: access, the agent's view of surfaces, operations, acting, approvals, grants, sessions, audit | `src/bun/agent/core.ts`, `audit.ts` |
| Acting: which action, form and values an agent names, a dialog's values, changes between renders, what an approval keeps for View details | `src/bun/agent/act.ts` (over `offerings` in `src/shared/actions.ts`) |
| Trees as text and JSON, redaction, paging | `src/bun/agent/serialize.ts` |
| MCP over the agent socket | `src/bun/agent/mcp.ts`, `server.ts` |
| The tools as clients see them (names, descriptions, input schemas, annotations), server instructions and screen template, shared by the server and the stdio shim | `src/shared/agent-tools.ts` |
| Wiring for the app and the browser preview | `src/bun/agent/index.ts`, `src/bun/index.ts`, `scripts/preview.ts` |
| `toolbelt` CLI, stdio MCP shim, skill file | `src/cli/toolbelt.ts`, `src/cli/SKILL.md` |
| Settings → Agent Access | `src/ui/Agents.tsx` |
| The approval dialogs (view and change) and "Shown by" notice on the person's screens; their Allow split button and its choices; View details and the renderer's read-only mode | `src/ui/AgentPrompts.tsx`, `src/ui/ChangeApproval.tsx` (the change dialog, its headline, details and View details), `src/shared/summary.ts` (summaries in words); `src/ui/components/allow-button.tsx`, `src/ui/lib/approval-choice.ts`; `ReadOnlyDetails` in `src/ui/renderer/Render.tsx`, `src/ui/renderer/read-only.tsx` |
| Views and instances (SDK, host, the person's saved view) | `src/shared/views.ts`, `src/sdk/index.ts`, `src/bun/host.ts`, `src/bun/views.ts`; see [plugins.md](plugins.md#views) |

## Access

- **Master switch.** `settings.json` → `agents.enabled`, off by default. While it is off, no
  socket exists.
- **What the plugin declares.** The manifest's required `agent.access`: `none` hides the
  plugin from agents entirely, `read` lets them read its screens and show the person a screen,
  `act` also lets them run its actions and fill its forms (see Acting). `parseManifest` rejects a
  manifest without it or with another value. The declared level is both the default and the most the person may allow. A registry
  record from before protocol 2 that declares nothing counts as `none` (`declaredAccess`); such
  a plugin can't run on this host anyway.
- **The person's choice.** `agents.access[<plugin id>]` in `settings.json`, set in Settings →
  Agents. Effective access is the choice, else the declaration, never above it
  (`effectiveAccess`). Choosing the declared level clears the entry. Lowering access releases
  instances the agent holds for that plugin and ends resource subscriptions to it.
- A plugin below `read` is absent from every result. Asking for it by id gets the same refusal
  as an unknown plugin. `toolbelt_status` says only how many plugins are hidden. Lowering a
  plugin below `act` closes the acting copies agents have of it, with their drafts.
- **Not offered to agents at any level:** actions declared `agent: false` (left out of reads,
  text and JSON, and refused), secret fields (Keychain `secret` text fields, `secretPrefix`
  environment entries) and `sensitive` text fields, which reads mask and fills refuse, `select`,
  `reorder`, toast actions and lines' buttons, and the `floating` surface: agents act on screens only.
- Remote access, plugin development mode and Settings → Agent Access itself are not reachable by
  agents. Paired remote devices are trusted like the Mac: they show Settings → Agent Access and use
  the same `agents` RPC and `agentsState` updates, so they can turn agents on or off and change
  each plugin's access.

## Transport

`AgentServer` listens on a Unix domain socket, `agent.sock` in ToolBelt's config folder
(`TOOLBELT_AGENT_SOCKET` overrides it). The file is mode `0600`, so only the user can connect.
One ToolBelt process serves a config folder at a time: a socket that still answers belongs to
another process, and the server refuses rather than taking it over. A stale file is replaced.
Turning the switch off or quitting stops the server and removes the file.

Each connection sends a hello line, `{"toolbelt":1,"client":"…","mode":"interactive"|"autonomous","group":"…"}`,
then MCP JSON-RPC 2.0, one message per line (1 MiB limit per line). A connection without a
valid hello is closed. Each connection is one session. Its client name comes from the hello,
then from MCP `clientInfo`. Requests on one connection are answered in order. Connections with
the same client, mode and `group` continue the session id of the last one that ended within 10
minutes, unless that session is still connected, so short connections from one source read as
one session in the audit log, and continue its acting instances and "this session" grants.
The group is only a label: grants still bind to the client name. The CLI
(`src/cli/session-group.ts`) sends `session:<label>` when `TOOLBELT_SESSION` is set (trimmed, at
most 64 characters), so commands from any shell that share the label group. Otherwise it sends
`pid:<nearest stable ancestor>`: from its parent process up, it skips shells that exist for one
command line (a shell run with `-c`, as agents run each command, or a subshell or pipeline element
forked from a shell, which shows its parent shell's command line) and stops at the first other
process, such as an interactive shell, a script's shell or the agent itself. So a pipe
(`toolbelt act … | head`), `$(toolbelt fill …)` and an agent's per-command `bash -c` stay in one
session, and separate terminals and scripts don't merge. When the process table can't be read
(`ps`) or the walk reaches launchd, it falls back to `ppid:<parent process id>`.

`toolbelt mcp` is the stdio shim MCP clients start. It writes the hello and then pipes stdin and
stdout to the socket, with `--autonomous` setting the session's mode and `--client NAME` (or
`TOOLBELT_CLIENT`) naming the session (the hello's `name`): MCP `clientInfo` then doesn't rename it,
so a plugin that starts an agent itself, like an in-app chat, shows up as "Agent · Claude Code" in
grants and the audit log.
Plugins get the command for this ToolBelt in `TOOLBELT_AGENT_COMMAND` (a JSON array,
`[bun, cli, "--socket", path]`; the SDK's `agentCommand()`), so they don't depend on the person's
PATH or reach another build or profile. The shim stays up whenever the socket can't be reached,
so a client never marks the server failed for the rest of its session: at start (ToolBelt quit,
agents off; it says so on stderr) and when the socket goes away later (a ToolBelt update or
restart, agents turned off). Meanwhile it answers what doesn't depend on ToolBelt's state itself,
from `src/shared/agent-tools.ts`: `initialize`, `server/discover` (modern results carry
`resultType` and `serverInfo`), `tools/list`, `prompts/list`, `resources/templates/list` and an
empty `resources/list`. Every other request gets JSON-RPC error `-32000` (`data.reason:
"unreachable"`, saying ToolBelt is restarting or off and naming the socket). It reconnects with
backoff from 250 ms to 5 s and right away when a request arrives (the retry and a request share
one attempt), replays the client's `initialize` (its reply swallowed), `notifications/initialized`
and resource subscriptions on the new session, and sends the client
`notifications/resources/list_changed`. A modern client (MCP 2026-07-28) has no handshake to
replay: the shim sends its open `subscriptions/listen` streams again with their own ids, swallows
their second acknowledgment, and sends each stream a tagged `notifications/resources/list_changed`
(when it asked for list changes) and `notifications/resources/updated` for each of its screens.
A stream's graceful end when ToolBelt stops isn't passed on: for the client, the stream continues. The other
commands (`status`, `screens`, `read`, `show`, `act`, `fill`, `search`, `plugins`, `history`) make one modern MCP tool call each (no handshake) and print
its text, or with `--json` ask for `format: "json"` and print the structured content. `history
<plugin>` takes `--row`, `--since`, `--by` (`me`, `person`, `agents`, `anyone`) and `--limit` (1–100). `act <plugin>
<screen> <action>` takes `--row` (repeated for a bulk action's rows), `--table`, `--target`,
`--text`, `--dialog` and `--open-window`; `fill <plugin> <screen> <form>` takes `--set
FIELD=VALUE` (repeatable), `--row` and `--open-window`; both take the view flags (`--search`,
`--filter`, `--sort`, `--control`) or `--person`, which replace the acting copy's view first.
`read --acting` reads the acting copy. `--set` takes text; the same field given again sends
its values as a list (several values of a tag or options field). Each command
accepts only its own options; an unknown option, a missing value (a valued option followed by
another option, as in `--row --json`), a switch given a value other than true or false
(`--details=false` turns it off) or a wrong number is a usage error. `--client NAME` (or
`TOOLBELT_CLIENT`) names a command's session (the hello's `name`) instead of `toolbelt-cli`, so an
agent's grants for a while are its own rather than every CLI user's. While a call waits for the
person, the CLI prints `Waiting for the person to answer in ToolBelt (up to N s)…` once on stderr
(from the call's progress notifications). Exit codes: 1 when the socket can't be reached, 2 when the call was refused or failed or
the command line is wrong. `toolbelt skill` prints `SKILL.md`.

The app bundles the CLI as `Contents/Resources/app/cli/toolbelt.js` (`bun run cli`, copied by
`electrobun.config.ts`) and runs it with its own Bun. Without `--socket`,
`TOOLBELT_AGENT_SOCKET` or `TOOLBELT_CONFIG_DIR`, the CLI uses the folder of the app it ships in,
from the bundle's `Resources/version.json` channel (`bundledSettingsFolder`): ToolBelt Dev's CLI
talks to ToolBelt Dev. Outside a bundle it uses ToolBelt's folder. Settings → Agent Access shows the exact commands
to paste for Claude Code (`claude mcp add|remove --scope user toolbelt`), Codex
(`codex mcp add|remove toolbelt`), other MCP clients (an `mcpServers` JSON entry and the bare
server command), a shell alias and the skill file. Each has an Add and a Remove tab (built in
`src/ui/lib/agent-commands.ts`). The commands stay visible while agents are off, opening on Remove, so the
person can undo a setup without turning agents back on. When the commands run a CLI outside an
installed app (a development build such as a worktree's `build.noindex`, or the source in the
browser preview), `AgentsState.commandWarning` says they stop working once that build or folder
goes, and the Connect tab shows it above the commands. ToolBelt never edits shell profiles or
agent configuration itself.

## MCP surface

The server is dual-era (MCP 2026-07-28, Versioning). It serves both kinds of request, also on one
connection:

- **Modern requests**, revision `2026-07-28`, are those whose `params._meta` names
  `io.modelcontextprotocol/protocolVersion`. They are served statelessly, with no handshake:
  - Each must carry `io.modelcontextprotocol/clientCapabilities`; a missing field is `-32602`.
  - A version ToolBelt doesn't speak is `-32022` with `data.supported` and `data.requested`.
  - The first request's `io.modelcontextprotocol/clientInfo` names the session, unless the hello
    did.
  - `server/discover` returns the supported versions (modern, then legacy), capabilities and
    instructions.
  - Every result carries `resultType: "complete"` and `io.modelcontextprotocol/serverInfo` in
    `_meta`.
  - Cache hints: `server/discover` (1 h, private), `tools/list`, `prompts/list` and
    `resources/templates/list` (1 h, public), `resources/list` (5 s, private) and
    `resources/read` (1 s, private).
  - `ping`, `resources/subscribe` and `resources/unsubscribe` don't exist (`-32601`). A
    resource that doesn't exist is `-32602`.
- **Legacy requests** follow the `initialize` handshake, negotiating `2025-11-25`, `2025-06-18`,
  `2025-03-26` or `2024-11-05`, with server instructions. Their results have no `resultType` or
  cache hints, and a resource that doesn't exist is `-32002`.

Capabilities, in both eras: `tools` with `listChanged: false` (the tool list never changes), and
`resources` with `subscribe` and `listChanged: true`.

| Tool | What it returns |
| --- | --- |
| `toolbelt_status` | The runtime view: app name, version, channel and development profile, the app bundle answering and its process id (two builds of one version on one profile are otherwise indistinguishable; the second can't serve the socket and says so in Settings → Agent Access), app update availability, visible plugins with state, badge (only while running; the description says a badge is the plugin's own attention signal, not a total), screens, available update and lines (what the plugin says needs the person now, as the menu bar popover shows them: id, title, reason, urgency now, time, tag, note, facts, screen and button labels; read-only, since an agent acts on the line's row through the plugin's screen), what the agent may do with it (`Access: you can read`, `you can read and act`, or that it supports acting but the person allows only reading; JSON `access` and `ceiling`), and the count of hidden plugins |
| `read_map` | Without `plugin`, the plugins the agent may use, each with what it is for (the plugin's declared `purpose`, else the manifest's `description`), whether the agent can act in it, and its screens: the same list that ends the server instructions. With `plugin`, that plugin's interaction map (see The interaction map); with `part: "vocabulary"` too, only the person's own words of a plugin that declares its map |
| `read_screen` | One screen as text (default) or redacted JSON, with `max_rows`, `table` and `offset` paging and `details` (rows' inspector content, off by default), read through the agent's own instance with an optional `view`, or `view: "person"` for the person's |
| `show_screen` | Shows the person a screen, optionally with a view and a row selected with its details open, on every person's screen that is open, after the person allows it; reports devices that don't show it (see Showing the person a screen) |
| `search_screens` | Content lines containing every query word, across readable screens or one plugin, grouped by row (a row's line with up to 2 matching details, each shortened; at most 20 rows and 6,000 characters); when no line has every word, the closest lines; rows the screens' default filters hide; and the screens that couldn't be read |
| `read_history` | A plugin's changes made through its screens, newest first, each with who made it, what it was, the rows it touched, how it went and its records (each row's and field's value before and after, masked); by `row`, `since` and `by` (`me`, `person`, `agents`, `anyone`), at most `limit` (see Reading history) |
| `change` | One change in a plugin at `act`, or several as `steps`, approved where it matters (see Acting): the outcome, how it was approved, names read, the plugin's data, toasts, navigation and clipboard text it caused, and the acting copy's changes |

The list is fixed and in this order (`listChanged: false`): `toolbelt_status`, `read_map`,
`read_screen`, `search_screens`, `show_screen`, `read_history`, `change`. No tool reverts or
restores. The read tools are declared `destructiveHint: false`, `idempotentHint: true`,
`openWorldHint: false`, and `readOnlyHint: true` except `show_screen` (risk `view`: it changes
what the person's screens show, never data). `change` is `readOnlyHint: false`,
`destructiveHint: true`, `idempotentHint: false`, `openWorldHint: true`. Clients may treat
annotations as hints; approvals don't rely on them.

Five more operations exist and aren't listed (`listed: false` in `agent-tools.ts`): `run_action`,
`fill_form` and `run_batch`, which `change` runs as (and which name its audit entries, its
approvals and the sections below), and `list_screens` and `list_plugins`, which the CLI's
`screens` and `plugins` commands call. A `tools/call` naming one still runs it.

The server instructions say how to know a plugin (its map, read once), where a request goes
that no plugin is named after (the plugin that fits it closest, as that plugin keeps such things:
its map says how, and the agent makes it there in its first call rather than asking or saying
ToolBelt has no such thing), how to read, how to make a
change in one call (every field the dialog takes, with a related row named by words from its
title rather than a looked-up id), what approvals mean, and how to think ahead for the person:
ask first only when a change can't be done without something they didn't say (what to make at
all, how far to move a date, who something waits on) or would also reach rows they didn't name
(the rows under a task, a series' later ones) without their words saying whether, and stop at the
question; when their words say ("only this one", "and everything under it"), act at once; otherwise make it
at once, a list, reminder, note or idea needing only its name; after a change, offer once, in one
short question, one thing their own words point to that the map can record (another thing they
named as the row's parent or as what it needs, a label value for a reason they gave), never fields
in general. `evals/agent-models`' `think-*` cases measure it. They end with `Plugins now:` and the
plugin list `read_map` gives without a plugin, as it stands when the client connects
(`McpServer.instructions`), so an agent knows what each plugin is for before its first call. Its
`Screens:` mark the default screen `(default)` and settings screens `(settings)`; a map's
`## Screen` heading for a settings screen says `show_screen` opens it in ToolBelt's Settings
([plugins.md](plugins.md#screens-and-their-roles)). The
shim answering for an unreachable ToolBelt sends the instructions without the list.

**Waiting for approval, both eras.** While `change` or `show_screen` waits for the person, a
request whose `_meta` has a `progressToken` gets `notifications/progress` (`progress`: seconds
waited, `total`: the wait, `message`: "Waiting for your approval in ToolBelt") when it starts and
every 5 s. `notifications/cancelled` naming the waiting request withdraws its approval dialog from
every person's screen and audits it as `cancelled`; the cancelled request gets no response. The
socket reads a cancellation of a running tool call as it arrives, ahead of requests queued behind
that call; other requests on a connection are still answered in order. A connection that closes
while its call waits (a CLI command stopped) cancels it the same way.
Every tool takes `format`: `text` (default) or `json`. A text result is one text content item
with everything the agent needs (times, whether a person has the screen open, hints, failed
screens) and no `structuredContent`, because some clients (Claude Code) show `structuredContent`
instead of the text when it is present. A JSON result has `structuredContent`, and its text is
that object serialized, so both carry the same information. Structured times are epoch
milliseconds with an ISO 8601 copy (`renderedAtIso`, `lastCheckedIso`, and `atIso` beside each
`at`, `metaAt` and `edited` in trees). Errors are tool results with `isError: true`, not
JSON-RPC errors.

`read_screen`'s `row` reads one row instead of the screen: its line, its own actions with what
each does, its details and its drawer (forms with every field, notes, history), and its child
rows as lines. It takes the row's id, its number as the screen shows it (`#12`), or words from its
title; words that fit several rows are refused with those rows. A row the read's view hides is
read with the search and filters cleared, and the text says so. Acting, `read_screen` takes a
`view` as well (it sets the acting copy's view).

Long choice lists are cut short where a read lists them: a `select`'s options and a tag's values
beyond 12 read as `one of 38, such as "…"` (any of them can still be passed), and a filter's
options counted 0 are left out unless chosen. `search_screens` returns at most 20 rows with 2
matching lines each, up to 6,000 characters, then says how many more matched.

`read_screen`'s `parent` (a row id in `table`) pages that row's child rows with `offset`, as if
they were the table's rows; an unknown row is refused. Plugin and screen ids match in any case, and by plugin name or screen title. An unknown id gets
close matches among the readable ids and the readable plugins themselves (up to 10, else a
pointer to `read_map`); hidden plugins are never suggested or listed. A `table`
that isn't on the screen is refused with the screen's table ids, and `offset` without `table`
pages the screen's only table (refused when there are several).

Every readable screen of a running plugin is also a resource, `toolbelt://screens/<plugin>/<screen>` (text/markdown).
Reading one that doesn't exist for agents is `-32002`; reading one whose plugin can't be read
now (crashed, failed render) is `-32603` with the reason. The template
`toolbelt://screens/{plugin}/{screen}{?table,parent,offset,max_rows,details,view,search}` reads a
screen with `read_screen`'s paging and view: `search=…`, `filter.<id>=a,b` (empty for all),
`sort.<table>=-key`, `control.<id>=value` and `sidebar.<id>=item`, or `view=person`. An unknown or malformed
parameter, or a view control or option the screen doesn't offer, is `-32602`. A resource read's
paging notes name the URI to read next, keeping its view
(`toolbelt://screens/kit/queue?filter.state=failed&table=jobs&offset=50`), rather than
`read_screen` options.
`resources/subscribe` (legacy) keeps that URI's instance open for the session and sends
`notifications/resources/updated` at most once a second per URI while that instance's tree
changes; the shim replays subscriptions, views included, after a ToolBelt restart. A change in
plugins or access sends `notifications/resources/list_changed` to initialized legacy clients.

`subscriptions/listen` (modern) opens a stream; its response comes only when the stream ends.
- **Acknowledgment:** ToolBelt first sends `notifications/subscriptions/acknowledged` with what
  it honors: `resourcesListChanged` and the requested screen URIs that exist for agents. It
  omits `toolsListChanged` and `promptsListChanged`, since those lists never change, and any
  URI it can't watch.
- **Notifications:** the stream's resource updates (at most once a second per URI) and list
  changes carry `io.modelcontextprotocol/subscriptionId`, the listen request's id. A
  connection may hold several streams. Streams and legacy subscriptions to one URI share one
  instance.
- **Ending:** `notifications/cancelled` naming the listen request ends it. When ToolBelt stops
  serving agents, each open stream gets its graceful-closure response (`resultType: "complete"`
  with the subscription id).

## The interaction map

`read_map` with a plugin says what the plugin's screens let an agent do, so the agent reads it
once and then acts without reading a screen to learn what it offers (`pluginMap` in `core.ts`).
The map comes from one of two sources, never both:

- **Declared** (`declaredMap` in `map.ts`): the plugin declares what its screens offer
  (docs/plugins.md, "Declaring the interaction map") and the map is computed from that alone. No
  screen is rendered or opened to make it. ToolBelt checks every render against the declaration,
  so what the map says is what the screens do.
- **Generated** (`generatedMap` in `core.ts`, the text in `generated-map.ts`): for a plugin that
  declares no `surfaces`, ToolBelt renders its screens and reads what they show. This is the older
  path, kept only until the bundled and first-party plugins declare their maps, and marked
  TEMPORARY in the code. Nothing is added to it.

Both start with the same rules (`mapRules`): a row goes by the person's own words for it or by
its id, so no read is needed to find one; screens are read for what rows hold, never for what
they offer; and, where the agent can act, how a change is passed and how tags are set.

### A declared map

After the title line with the plugin's `purpose`, each screen has a section with its own purpose:

- its search, filters (labels, ids where they differ, the options a filter starts without),
  filters made from a vocabulary, page controls and the page's facts;
- toolbar actions, one per line: what the plugin's `describe` says, whether it takes text, asks
  the person every time, or opens a dialog, with the dialog's fields and what each takes, and
  `Only when: …` for a rule over the page's facts;
- for each table what a row is, a row's facts (where the agent acts: those with values, and those
  a rule below reads)
  and its row actions the same way. An action without `Rows:` is on every row; `Rows: state To do
  or Working on; not archived` names the facts of the rows that offer it, in the plugin's labels,
  valued facts first (`ruleText`). A rule that takes all but one or two of a fact's values names
  those: `any state but Settled`. A list of rules, of which a row passes any one, reads `Rows:
  either (state Inbox) or (state Scheduled or Settled; not accepted)`: each rule in brackets as it
  reads alone; a list of one, or of rules that read the same, reads as one rule. Alternates follow their action (`Or one of: Tomorrow, Next week
  (those that apply now)`). Then bulk actions, a row's fields (the forms of its drawer, a field's
  rule as `only when …`) and the actions in a row's details, each with its rule (`Clear notes
  [clear-notes] (rows: has notes)`);
- for each list a table declares (docs/plugins.md, "Lists on a row") three lines in place of a
  field: what an item is with the plugin's `describe`, how to add (`Add: field Links (…), as
  values with row and no action`, the dialogs whose field adds to it, an action that adds), and
  what each item offers (`Each item (pass row and item): Unlink`). The field that adds isn't
  listed among a row's fields, and an action that adds isn't among its details' actions. One
  sentence in the rules above says how any list works;
- a dialog whose finishing asks the person only sometimes says when (`Finishing it asks the person
  first when the name is taken`): it has several `submit` actions, of which one asks;
- page forms and the actions of cards, sections and lists.

What a map would say many times it says once, so a plugin with large dialogs stays within what a
small model reads quickly (`declaredMap` in `map.ts`):

- how a value is written, in full with the first field of its type (`an amount: plain digits
  with "." … such as "1234.50 USD", or null to clear`) and shortly after it (`an amount`, `a
  number`, `date YYYY-MM-DD`, `a repeat rule in words`); the rules at the top say that null clears
  a date, an amount or a number. What "required" asks of the agent is said with the first
  required field (`required, no default: from the person's words, else ask them`); the others
  read `required (no default)`;
- fields in a row that show only under the same thing, under it: `{only when type Loan:
  Principal (…); Balloon amount (…; only when repayment Balloon)}`. What else one of them asks
  stays on it (`ruleClauses`);
- a dialog's fields, with the first action that opens it when they take more than 300 characters
  (`DIALOG_ONCE`); another action that opens the same forms over the same facts reads `its
  values: the fields of Edit [edit-term] above, each under its "only when"`;
- a field that takes names alone (a `tags` field whose vocabulary entries are all flags) reads
  `names, one ("A") or a list (["A", "B"]); {"<name>": false} takes one out: the "people" in
  Vocabulary` the first time and `names: the "people" in Vocabulary` after it. Such a vocabulary
  lists its entries by name alone.

**How to work in the plugin** (`guide`, capability `agent.guide`, ToolBelt 0.55.0 or newer; at
most 4,000 characters, `DECLARED_LIMITS.guide`): what an agent can't tell from the screens one by
one. It follows the map's own rules as `How to work in <Plugin>, as the plugin says: …` and is
part of the map's stamp. World's says that a card or an account is an arrangement and not a
thing, in which order a new one is recorded in one call, to record only what the person said, and
what to ask after recording one (a card's limit, due day and rate). ToolBelt's instructions tell
agents to follow it, and that a question it calls for after a change is the one exception to
ending with what changed.

A label with a live value (`Clear {count} done`) is shown as declared and named by its id.
Fields kept for the person are named as such with the plugin's reason; actions, forms and
dialogs declared `agent: false` are left out. A plugin the agent can only read gets its screens,
filters and facts without actions, dialogs or fields to fill.

The map has two parts with a stamp each (8 hex of the text), both on its second line:

- **The map** proper is computed from the declaration, so it changes only when the plugin is
  updated. An agent keeps it.
- **The vocabulary**, at the end, is the person's own words as the plugin last sent them: label
  names and values, kinds, relation types. Fields and filters above refer to it by name (`one of
  the "rooms" in Vocabulary`; `one of the values of the contract's kind in the "kinds" in
  Vocabulary` for a field whose choices are one entry's values, the entry a fact of its dialog or
  row names: `agent.entry-options`). It changes when the person edits those, and it can be read alone:
  `read_map {plugin, part: "vocabulary"}`, `toolbelt map <plugin> --vocabulary`. That read gives
  both stamps, so an agent sees whether the map it holds is still the plugin's. `part` on a
  plugin that hasn't declared its map is refused with what to call instead. Values that are other
  rows are never listed: a row goes by the person's words for it. A word longer than 80
  characters (`DECLARED_LIMITS.word`) is clipped in the map.

A declared map isn't cached: computing it reads no screen.

What the declaration adds to acting. `change` with `values` on an action that `opens` a dialog
refuses when another dialog opened than the declared one, gives each value to the form of the
dialog that shows its field (a dialog may hold several forms; the map lists their fields as the
dialog's), sets them one at a time in whatever order they were passed (`fillAndRun` in
`core.ts`): a value whose field isn't shown yet, or is refused for now, waits for the others, so
a field that shows only once another is set (`only when Repeats is on`) and a label two fields
share (the Amount of a deposit and of a schedule, of which the dialog shows the one its Type
calls for) both land where they belong. A value whose field went away when another was set is
set again on the field that has its label now. A name that is no shown field's exact id or label
(a tag by its own name, a name a letter off) is read as a single call reads it once nothing else
moves. Only what is still wrong when nothing moves any
more is refused, with the standard refusal. It submits with the dialog's declared
`submit`: of several, the one the dialog offers now, so one that asks the person is asked for like
any confirmed action. An action refused for a row, in its row menu or its drawer, says the rule
and the facts of the row that the rule reads (`"Clear notes" isn't offered for row "c1". Clear
notes [clear-notes] is for rows where noted is true; this row has noted: false.`, `ruleRefusal`
in `act.ts`), and one row's read gives its facts. A list of rules is quoted whole, with the row's
value of every fact any of them names (`Start is for rows where either (state is "open") or (state
is "done", recurring is true); this row has state: "done", recurring: false.`).

### A generated map

For each screen the generated map gives:

- its search, filters (labels, ids where they differ, the options a filter starts without) and
  page controls;
- toolbar actions, one per line: what the plugin's `describe` says, whether it takes text, asks
  the person every time, or opens a dialog, and then the dialog's fields with what each takes;
- for each table its columns, its row actions the same way, **which rows offer each action** by
  the section a row is in (`Every row: … In Stalled: … (some rows)`), bulk actions, a row's
  fields (the forms in its details) and the actions in a row's details;
- page forms and the actions of cards and sections.

Field kinds are written as reads write them (`fieldSpec`): options by label, tags by key with
their values, a tag with more than 12 values as "one of many: name it by its words". A kind that
repeats is written once and referred to (`as "Labels" above`). Fields declared person only are
named as such, with the plugin's reason. A field agents may fill whose declaration has a
`describe` (`forms.<id>.fields.<id>.describe`, without `agent: false`) gives it after what the
field takes, on one line and clipped at 400 characters (`fieldDescribe`): the plugin's own words
for what a label doesn't say, such as which relation makes a task a subtask. It is part of the
field's kind, so two forms with the same field and the same `describe` are still written once.
Actions declared `agent: false` are left out.

How it is made. For each screen ToolBelt renders the default view and a view with every filter
option, in instances of its own, and reads from them what is offered. To learn a dialog it runs
the action that opens it in a hidden instance (`agent:probe:<screen>:<action>`, never the
person's or a session's acting copy), reads the dialog and closes it (`probeDialog`). Only
actions declared `view` (they change nothing) without a confirmation are tried: toolbar, card
and section actions, and row actions on the first row that offers them. Undeclared actions, which
might write, never are. A probe isn't audited or journaled, its toasts, clipboard and navigation
stay with it, and one that shows no dialog within 1.5 s leaves the action without fields. One
sample row per table is opened for its forms.

What it can't say. A generated map is what the screens showed when it was made: an action no row
offered then isn't tied to a section, a section without rows has no evidence (the map names those
sections), and a dialog whose fields depend on the row is shown as it was for the sample row.
These gaps are why maps are declared.

A generated map's second line carries an 8-hex id of its text. It changes when the plugin's
labels, settings or version change what the map says. Generated maps are cached for 30 s per
plugin. A map of a plugin the agent can only read lists what it shows and says access is read
only.

### Reads and the map

Reads lean on the map. Where the agent can act, `read_screen` leaves out the toolbar and row
action lists, and one row's read (`row`) gives the actions that row offers now on one line and
what its fields hold, without what each action does or each field takes (`mapped` in
`serialize.ts`). `details: true` still lists each row's own actions. An open dialog in the acting
copy is read in full.

## Reading surfaces

Typed values (`ui.typed-values`, [plugins.md](plugins.md#typed-values-on-screens-uityped-values))
read as the person sees them, by their language and region preferences, with the form that can't
be misread in parentheses when it differs: `€2,000.00 (2000.00 EUR)`, `Dec 20, 2026
(2026-12-20)`, `Dec 20, 2026, 3:05 PM (2026-12-20T22:05:00Z)`, `3.11 mi (5 km)`. The host makes
agents' copies of trees this way (`readable` in `host.ts`); JSON reads get the same text. A
`money` field reads its value as `1234.50 EUR`, a `number` field as `12.5 km`; their `kind` in
the map and in `fill_form`'s descriptions says the form to write.

Agents read plugin surfaces through instances ([plugins.md](plugins.md#views)). The person's
screens share one, `PERSON`; the core opens agent instances of its own through
`PluginHost.open(plugin, surface, instance, view)`:

- **The acting copy.** `read_screen` with `acting: true` (CLI `--acting`) reads the session's
  acting instance of the screen (see Acting), with the dialogs it opened and the drafts it
  filled; its header says `Your acting copy`. It is refused for plugins below `act` and with
  `view` (the view is changed by run_action's or fill_form's `view`).
- **Its own view.** `read_screen` without `view` reads `agent:default`: the screen as it starts,
  with the plugin's default search, filters and sort, whatever the person set. With `view`
  (`{ search, filters: { id: [values] }, sort: { table: "key" | "-key" | null }, controls: { id: value }, sidebar: { id: item } }`)
  it reads the declared defaults overlaid with those; `sort: { table: null }` reads the table
  unsorted, also one that starts sorted (the view state's `null` sort). Each distinct view (canonical JSON) is one
  instance, `agent:<hash>`, shared by every session that asks for it; reads never send events,
  so sharing is safe. The person's screens never change.
- **Names.** A filter, control, page sidebar or sortable column can be named by its id or its label (a column
  by its title), and an option (a sidebar's item) by its value or its label, ignoring case and surrounding spaces
  (`names.ts`). Labels come from the person's or the default agent instance's latest tree; a view
  naming controls on a screen with no tree yet renders the default instance first. A filter and
  its values are read together: of the filters the key could name (an exact id, else any id or
  label equal ignoring case), those offering every value fit. One fit is used; when several fit
  the exact id wins and the result names the other filters; otherwise the call is refused with
  the candidates, as is an option label two options share or a filter named twice. Exact ids and
  values always keep their meaning. When names were read, the header adds `Names read as: …`
  with the ids and values used (JSON `namesRead`; show_screen's result too).
- **Checked against the screen.** View fields the screen doesn't declare are refused with the
  ones it does, by label with the id in brackets where they differ (`ViewRefusal`, kind
  `invalid`, audited as `denied`). Filter and control values outside the declaration's `options`
  are refused with the allowed ones before anything opens. After the instance renders, option
  values, control values and sort keys it doesn't offer are refused with the valid ones.
  The result's header says `Your view: …` (the view in words, or "as the screen starts").
- **The person's view.** `view: "person"` reads the person's instance, counting as one more
  viewer of it. Its header lists the view state the person set (a search, a non-default filter,
  an open dialog) and that rows outside it are not listed; JSON carries the same notes as
  `viewState`. `personViewing` says whether someone besides the agent has the person's view open.
- `viewSchema` (in `list_screens`) takes ids and defaults from the plugin's declaration and
  options from the person's or the default agent instance's latest tree, so options appear once
  the screen has rendered. For a plugin at `act`, `list_screens` also lists each screen's actions
  (`actions: Done [done] (write), Snooze [snooze] (write: Hides the task until a later date), …`,
  with the first sentence of the declaration's `describe` once the screen has rendered; before
  that the list is the plugin's whole declaration, as ids and effects) and fillable forms (`forms: task (write), new (draft)`): the
  ones its latest tree uses, or every declared one, marked as declared, until it has rendered
  (JSON `actions`, `forms`).
- A read of an instance nobody has open opens it, waits up to 4 s for its first render and keeps
  it open for 60 s after the last read, so plugins render and poll only while needed.
  Subscriptions keep it open until they end. Every open instance re-renders on each of the
  plugin's invalidations, so a plugin keeps at most 6 agent instances open (reads', acting and
  watched ones together; `maxAgentInstances`): opening another first closes its longest idle
  unwatched one, and an acting instance that closes takes its draft with it.
- `PluginHost.snapshot(plugin, surface, instance)` returns the instance's cached tree, when it
  arrived and how many viewers have it open. A plugin process that starts again clears its cached
  trees and reopens every instance with its view.
- An instance whose last render the host rejected (see [architecture](architecture.md)) is
  unavailable with the reason; the plugin's other screens and instances still read.
- A plugin that isn't running is reported with its state and first error line, not read. This
  is a failure (`unavailable`, audited as `error`), not a refusal. `toolbelt_status` marks it,
  leaves out its stale badge, and `list_screens` marks its screens unavailable.
- A screen that hasn't rendered within the wait is a successful read with `rendered: false` and
  a hint to try again.

`serialize.ts` turns a tree into text an agent can use:

- **What can be done, at `act` only.** For a plugin agents may act on, reads (and search) list
  actions by the label `run_action` takes, in toolbar, row, bulk, card and dialog action lists
  (`Dialog actions: …`, shown only then). A label gets its id in brackets only where two listed
  actions share it (`Mark done [done]`, `Mark done [done-all]`), and `(asks)` where it asks the
  person every time (`Pay (asks)`, `Remove (asks)`). A read of one row (`row`, below) lists that
  row's actions a line each, with the id where it differs and the first sentence of the
  declaration's `describe` (`- Settle: Marks the task done: it moves to Settled`), since a label
  alone doesn't say which action "mark it done" means. A fillable form names its id and what filling it does (`## Form: Task [task] (fill_form;
  saves as it changes, write)` or `(fill_form; a draft: …)`), and lists every field, empty ones
  too, as `- Label [id] (type and choices): value` (secret and sensitive fields say `not offered
  to agents`). JSON action objects carry `effect`. Reads of plugins below `act` don't change,
  except that actions declared `agent: false` are left out at every level.
- Pages: summary, filters (marked as default when they match the filter's `default`), choice
  controls, search highlight, enabled toolbar actions and an open dialog. A filter's id and an
  option's value follow its label in brackets where they differ beyond case
  (`Filter Workflow [workflow-state]`, `No project [__none] 6`). Under a filter that hides rows
  and that the reader didn't choose itself (a default, or the person's), `Hidden by this filter:`
  lists its unchecked options with rows (up to 8, with counts when the plugin gives them; options
  counted 0 are left out) and the view that includes them.
- Tables: sections and groups as headings (a sub-section as `Upcoming › This week`, a
  sub-section named like its parent only once), one line per row with its cells, id and flags,
  children indented, and, with `details: true`, row details, stats and pane content underneath. A stat or detail that
  repeats the row's cell of the same name is left out, as is a long value (40 characters or more,
  such as a command line) that the row line or its parent row's line already shows. Enabled row and bulk action labels appear
  once per table; with details, a row whose `actions` allow fewer lists its own (without, the
  table's list says a row may allow fewer). Empty declared sections are listed when every row was read.
- A row whose drawer the plugin sends only when asked (`lazyPane`, `ui.lazy-panes`) is read with
  it: `row` asks the instance for that row's drawer, `details: true` for the first 10 rows listed
  (`AGENT_PANES`; later rows say `read this row with row "<id>"`), and `run_action` and
  `fill_form` for the rows they name (at most 10), before reading or acting, waiting up to the
  render wait. Search doesn't ask, so it matches lazy rows by their row line only.
- A row's drawer (`pane`) leaves out what says nothing or repeats the row: empty fields, empty
  timelines and lists (no empty message), a card left with nothing in it, and a field, detail or
  text whose value equals the row's first cell's text, a cell's subtitle or one of the row's
  section labels. The same nodes outside a drawer keep their empty values and messages.
- A timeline or list directly under a heading (a card's title such as `Updates · 3`) adds no
  heading or count of its own.
- Headings use labels, not the plugin's ids: `Timeline`, `List`, an untitled form without a
  heading, and a field without a label shows only its value (or nothing, without one). An empty
  timeline or list shows the plugin's empty message without a count. Table ids stay, because
  `table` pages by them.
- Times as local `YYYY-MM-DD HH:MM` with a relative hint. Line breaks in every value are joined
  with " ⏎ " (not "/", which commands and paths are full of), so each value stays on its line
  and indentation.
- Lists, forms, stats, cards, details, logs and terminals (last 40 lines), conversations (last
  20 messages), timelines, progress and Markdown. A `history` node (a row's records, filled by
  ToolBelt) reads as `- <time> · <who>: <field>: "<from>" → "<to>"` per record, newest first, with
  sensitive values masked, and points to `read_history` for older ones; in a drawer, an empty one
  says nothing. Composers are left out. A collapsible card's
  children are read whether the person has it open or not (that state stays in the renderer).
- Tables are paged per table, 50 rows by default, counting child rows. Top-level rows come whole;
  only a first row too big for the page is cut, its remaining children counted
  (`omittedChildren` in JSON) with the `parent` read that pages them. Offsets and "of N" count
  top-level rows; when a table has nested rows, its heading gives both counts
  (`50 rows (412 with nested rows)`) and paging notes say which unit is which. The result names
  the next offset. `max_rows: 0` lists each
  table's size and columns without rows. An offset past the end says so.
- Results have size budgets: 50,000 characters of text, 100,000 of JSON (`TEXT_BUDGET`,
  `JSON_BUDGET`). Tables stop at a row boundary before the budget and name the offset to resume
  from (room is kept for that note, so the final cut never drops it); a later table that no
  longer fits still gets its heading and how to read it. JSON tables
  cut this way get `paging.reason: "size"`. Content outside tables is cut at a line boundary,
  saying after which line. Search reads screens without the budget.
- `details` defaults to false: rows' details, stats, panes and own action lists are left out of
  both text and JSON, and a text table whose rows have any says
  `(rows' details left out: pass details: true to include them)` (`add details=true` for a
  resource read). Search reads screens with details.
- JSON leaves out fields that only affect the UI's look or operation (icons, widths, emphasis,
  placeholders, drag and drop, column hiding, collapsing, keyboard shortcuts, colors and shades;
  `VISUAL_KEYS`), never plugin-named data such as a row's cells. Keys other objects use for data
  are left out only where they are visual (`visualHere`): `color` except on a status dot, an
  action's `key` and `group`, a section's drag `order`, a textarea's `rows`.
- In a row's drawer, JSON choice fields (`select`, `combobox`, `tags`) drop their choices
  (`options`, `keys`), which every row repeats, and carry `valueLabel` (`tags`: `valueLabels`,
  as in text, `Project: Houses`) beside the raw `value`. Forms outside rows keep their choices.
- `text` fields with `sensitive` and `secret` environment entries are masked as `••••••` in both
  text and JSON. Keychain secrets (`secret` text fields, entries of a `secretPrefix` environment
  field) never carry a value: text says `•••••• (saved in Keychain)` or `not set` (`(not set)` for
  an entry), JSON gives `••••••` or `""` beside `stored`. In all other plugin text, `maskSecrets` masks values that look like secrets:
  secret-named flags and variables (`--token=…`, `--api-key …`, `GITHUB_TOKEN=…`, `"api_key": "…"`,
  `password: …`), secret query parameters, `Authorization` and `Bearer` values, passwords in
  URLs, and well-known token formats (GitHub, OpenAI and Anthropic, Slack, AWS access keys,
  GitLab, npm, Google API keys, JWTs). Names stay; only values are masked. This is a safety net,
  not a guarantee: plugins should mark sensitive values themselves.

`search_screens` reads each screen's default agent instance, so the person's search or filters
don't hide matches; screens are searched as they start, so a plugin's default filter may still
leave out, say, archived tasks. The result always ends by naming such rows per screen
(`Not searched, hidden by default filters: …`, JSON `hidden`) and the view that reads them.
When no line contains every word, it retries ignoring word endings (`stem`: words over five
letters lose up to three, keeping five) with every word, then one word fewer at a time, and
shows up to 15 of the lines with the most words under `No line mentions every word of "…".
Closest lines (…)` (JSON `closest`: how many of how many words).

Each screen whose view declares a search is also searched with its own search for the query as
typed (`ownSearch` in `core.ts`): an agent instance with that view, as `read_screen` with
`view {"search": …}` reads it, never the person's view or an acting copy, closed once read unless
something else had it open. A plugin's search may find rows by words its screen doesn't show, or
by meaning. Rows it lists that no word hit has (once per plugin, in the screens' order) follow
under `Found by the screen's own search, not by these words (…)`, with the section each is under
(`› By meaning`), before the closest lines when there are any; at most 8 in text (JSON
`ownSearch`: `matches`, `matchCount`, `screensSearched`, `failed`). Searches run at most 2 of one
plugin's screens at once and all within one wait (`ownSearchMs`, 3 s by default, past a plugin's
own short wait for results by meaning). A search that doesn't answer in time or fails is listed
as couldn't be read, never counted as searched; screens without a search aren't asked, and
plugins that aren't running are left to the word search's report. The note to ask which row is
meant counts rows that have every word, or without any, the closest rows and the search's own.

## Reading history

`read_history` (`AgentCore.readHistory` over `HistoryService.agentEntries`) reads a plugin's
change journal with its per-record history ([architecture.md](architecture.md#history)):

- **Input:** `plugin` (required), `row` (entries that name it), `since` (an ISO 8601 date or time,
  a span back from now such as `90m`, `24h`, `7d` or `2w`, or epoch milliseconds; anything else is
  refused), `by` (`me`: this agent's client, in any session; `person`: the person on the Mac or a
  paired device; `agents`; `anyone`, the default) and `limit` (1–100, default 20).
- **Output:** entries newest first, each with when, who (`(you)` for this agent's), what (the
  action's label with its id, `Edited <field>`, "Restored a snapshot", or "Reverted change N"
  with what it reverted), its effect when not `write`, the rows it touched (by title where the
  screens name them), how it went and `{change: <seq>}`, then its records: per row and field,
  `"<from>" → "<to>"`, `added` or `removed`. JSON carries the same: `entries` (seq, `at` and
  `atIso`, `by`, `you`, name, label, field, surface, effect, rows, titles, approval, outcome,
  error, snapshot, `reverted`, `changes` with row, kind, field, from, to, sensitive, revertible)
  and `more`. A field edit the journal still holds (it coalesces 10 s of edits) is written first,
  so it's there.
- **Masking:** sensitive values are stored masked (`••••••`), revert payloads are never read, and
  everything passes `maskSecrets` like other plugin text.
- **Access:** the plugin's agent access level, as `read_screen` has it: `read` or `act`. A plugin
  kept from agents is refused as unknown. Reads are audited (`read_history`, "Read history"), and
  a crashed or stopped plugin's history still reads.
- Agents can't revert or restore; the person does, in ToolBelt (a row's history, the History screen).

## Showing the person a screen

`show_screen({ plugin, screen?, view?, row?, open_window? })` changes the person's view: it is
what an agent uses when the person asks "show me my overdue tasks" or "open the passport task".
It needs the plugin at `read` access. Without `screen` it shows the default content screen (the
first screen for a plugin with only settings screens); a settings screen opens in ToolBelt's
Settings.

- **The person's screens.** The app gives the core `PersonScreens`: the devices (the Mac, showing
  while its window is open, and each paired device, showing while it has ToolBelt open), opening
  the window, navigating every open person's screen (the window and remote views) to a plugin
  screen, and reading and setting the person's view. Setting it applies at once when the person's
  instance is open (`PluginHost.setView`; the plugin echoes the cleaned view and the host saves
  it), else saves it in `views.json` for next time. `view` replaces the person's view: the
  screen's defaults overlaid with it. Without `view` only the screen changes.
- **A row with its details.** `row` is a row (or list item) id as `read_screen` prints it
  (`{id: …}`). Before anyone is asked, the core finds it in the screen as the person will see it:
  an agent instance with the view being set, else the person's instance (`locateRow`). Found,
  the navigation carries a renderer selection (`NavigationSelection` with `collection`
  `table:<id>` and `details: true` when the row has `details` or a `pane`): every open person's
  screen selects the row, expands its ancestors and sections, scrolls it into view and opens the
  details drawer, or on a phone or touch screen where the drawer doesn't fit, the row's sheet.
  The approval names the row (`…, with "<label>" selected`); the result says it is selected and
  whether its details opened (JSON `row`: `id`, `table`, `label`, `details`). Not found, the call
  is refused and nothing changes: when the row is there with the search and every filter of that
  view cleared, the refusal names the search or filter that hides it (one alone when clearing
  one is enough) and the full `view` to call again with; otherwise it says the screen has no such
  row, with close ids.
- **A view-control grant.** The first call from an agent (by client name) without a grant asks
  on every open person's screen: the dialog (`ViewGrantDialog`, shown by `ViewApprovalDialog`)
  names the agent and what it wants to show and counts down. Its footer is **Deny** and one
  primary **Allow** split button (`AllowButton`, `src/ui/components/allow-button.tsx`): the chevron
  opens a menu of how long to allow it (this session, 1 hour, today, 7 days, 30 days; never
  forever), choosing only relabels the button ("Allow until midnight", "Allow for 7 days") and the
  line above the footer, and pressing it answers with that duration. Every dialog starts on today;
  view grants are always timed, so there is no "once". The Allow button has the focus, so Enter
  allows; Esc or closing the dialog refuses. The call waits up to 60 s (`approvalMs`). No
  answer or a refusal returns a refusal and changes nothing; the two say so differently (no answer:
  ask whether to try again; refused: don't ask again unless the person asks). Saved grants
  (`settings.json` → `agents.grants`) end at their time; a this-session grant lives in memory and
  ends when the session does (for the CLI, the grouped session of one shell or script). Grants
  are consent, not authentication: the socket is user-only and any of the user's processes can
  claim any client name. Settings → Agent Access → Access lists them under **Changing your view** with
  Revoke.
- **Nobody to ask.** With no person's screen open and no grant, the call is refused at once,
  saying the window is closed and which devices don't have ToolBelt open, and telling the agent
  to ask the person; `open_window: true` (only when the person asked for it or agreed) opens the
  window on the Mac and asks there.
- **Devices that don't show it.** The result lists the devices showing the screen and the ones
  that don't (the Mac's window closed, a paired device without ToolBelt open), and tells the
  agent to tell the person and ask what to do.
- **Restore.** The page shows "Shown by <agent>" (`ShownNotice`) with **Restore**, which puts
  back the person's view from before the agent's first change, and a close button that keeps the
  view. A later change of the person's own (a view that differs from what the agent set) removes
  the notice. The value checks of `read_screen` apply before anything reaches the person.
- **Audit.** Each question is a `view_grant` entry (`ok` with the duration, `denied` for a
  refusal or no answer), and each call a `show_screen` entry (a missing row is `denied`).

## Acting

In plugins at `act`, `change` does what the person would do on a screen: press an action, type
or pick in a form. What each action does comes from the plugin's declaration (protocol 3
`actions` and `forms`, [plugins.md](plugins.md)): `view` changes only the sending instance,
`write` changes the plugin's data, `external` reaches outside it, `destructive` deletes or can't
be undone.

```
change({ plugin, screen?, action?, row?, rows?, item?, values?, text?, old_values?, table?, dialog?, target?, form?, view?, steps?, open_window?, format? })
```

`change` runs as one of three operations, by what it is given, and the rest of this section
calls them by these names:

- `run_action`, with `action`: `row`, `rows`, `item`, `values`, `text`, `table`, `dialog`, `target`.
  `old_values` or `form` with an action is refused.
- `fill_form`, with `values` and no `action`: `row`, `old_values`, `form`. `rows`, `text`,
  `table`, `dialog` or `target` without an action is refused.
- `run_batch`, with `steps`: each step is a change of one of the two kinds, without `plugin`.
  `steps` together with a change of its own is refused, except `screen`: it is then the screen
  of every step that names none.

The CLI keeps a command for each: `toolbelt act` (`--set FIELD=VALUE` for a dialog's values,
`--item` for an item of a row's list),
`toolbelt fill <plugin> <screen> [form]` (with `--old FIELD=VALUE` for `old_values`), and
`toolbelt batch <plugin> --steps JSON` (`--steps -` reads the list from stdin). `toolbelt map
[plugin]` is `read_map`, and `toolbelt map <plugin> --vocabulary` its `part: "vocabulary"`.

A change takes one call where it can (`act.ts`, `core.ts`), because each call costs a small
model seconds:

- **A row by its title.** `row` (and each of `rows`) is an id, a number as the screen shows it
  (`#12`) or words from the row's title, in any order and as people say them (`Daniel's notes`
  fits "Prepare 1:1 notes for Daniel"). Words fitting several rows are refused with the
  candidates and nothing is done. Words fitting no row are refused with the rows that have the
  most of them, at most five (`budget task`: the rows that say "budget"), so the agent can pass
  an id or ask the person without a read; such a row is never acted on by itself. A row the
  acting copy's search or filters hide is found with them cleared, and the acting copy then
  shows everything.

  How words fit a title (`nameFits` in `act.ts`), strictest first; the first way that fits any
  row decides, so a looser way never picks among rows a stricter one found:

  1. the title is the words, starts with them, or contains them as written (any case);
  2. the title contains each word, in any order, a possessive without its ending;
  3. the title has each telling word in some form. Filler said with a name is left out when
     other words remain (`the`, `my`, `of`, `task`, `item`, `row` and the like: `FILLER_WORDS`),
     and two words are forms of one (`sameWord`) when they share a stem and each ends in a
     common ending: an inflection (`-s`, `-es`, `-ed`, `-ing`, `-ies`) on a stem of three
     letters or more, a derivation (`-al`, `-ion`, `-ation`, `-ment`, `-er`, `-ance`, `-ence`)
     on one of five or more, a doubled last letter counted with the ending.

  | Said | Row | |
  | --- | --- | --- |
  | `passport renewal`, `renewing my passport` | Renew passport | fits |
  | `the passport renewal task` | Renew passport | fits |
  | `gym cancellation` | Cancel the gym membership | fits |
  | `printer quotes` | Quote for the office printers | fits |
  | `the passport task` | Renew passport, Passport photos | refused: fits both |
  | `passport review`, `passport removal` | Renew passport | no fit: another word |
  | `visa renewal` | Renew passport | no fit: a word no row has |
  | `plan`, `part`, `state` | plane, party, station | no fit: not the same word |

  The rules are over letters, with no dictionary and no scoring: the same words and rows always
  give the same answer, and a fit is one row or a refusal.
- **A dialog in one call.** `run_action` with `values` on an action that opens a dialog (`New
  task…`, `Watch…`) opens it, fills its form and runs its one changing button, asking the person
  once. `values: {}` presses the button with nothing filled (a dialog that asks nothing). `values`
  on an action that opens no dialog is refused. A dialog with several changing buttons is left
  open, and the result says which to run. Without `values` the call only opens the dialog, and its
  result starts "Not done yet: … only opened dialog …; nothing was changed", never "Done".
- **Required questions.** A dialog field declared `required` (`agent.required-fields`) that the
  dialog shows and that is empty refuses the press before the person is asked, naming the field
  and its choices: the answer comes from the person's words, or the agent asks them. A value for a
  field the dialog declares but doesn't show now (its `when` fails) is refused with the rule in
  words ("it shows only when the task has subtasks") and how to go on without it (`values: {}`).
- **A dialog's fields.** The plugin's map lists each action that opens a dialog with the fields
  it takes (see The interaction map), so `values` use their names without a refused guess.
- **Several rows.** `rows` with an action that isn't a bulk action runs it on each row in turn
  and reports them together. The person is asked once for all the rows (`rowCount`, every row a
  target) when the action is a `write` without its own confirmation; actions that ask every time
  (`destructive`, `external`, `confirm`) and actions that take `text` ask for each row. It stops
  at the first row that fails or is refused, and says how many are left.
- **An opened dialog.** A call that opens a dialog returns the dialog as a read shows it (its
  fields with their choices, its buttons), so no read is needed to fill it.
- **A form without its name.** `fill_form` without `form` fills the only form that has every
  given field (an open dialog's first; with `row`, that row's). A tag's name works as a field
  name: `{"Priority": "High"}` sets that tag in the row's tags field.
- **Tags merge.** A tags field given an object sets those tags and keeps the others
  (`{"Priority": "High"}`; `null`, `false`, `""` or the text `null` removes one). A list or `Key:
  value` text still replaces the field's tags. Values match by their closest name: the same, in any
  case, the one starting with or containing the words, else the one containing each word in any
  order (`DNS switch` for `#12 Switch DNS to the new host`), else, for a tag that takes only its
  listed values (a relation's rows), the one having each telling word in some form, as a row's
  title does (`passport renewal` for `#6 Renew passport`); several fits are refused with them.
- **A relation's value by other words.** Values no listed value fits are refused together, every
  one of a call's at once (`MissingValue` from `coerce`). When the key is a relation (some value
  names a row of the acting copy: its title, or its number and title as `#24 Book a dentist
  appointment`), the screen's own search is asked for each value's words first, as for a row's
  name (`noValueSearched` in `core.ts`): with its filters cleared, in an instance of its own, the
  acting screen first and then the plugin's other screens with a search, all within `ownSearchMs`
  and at most 2 at once. The rows it lists that are values the key takes are offered, at most 3
  per value in its order, by the value to pass: `Tag Needs [~blocks] of Related has no value "the
  travel document" by its words. The screen's own search finds, for those words (…): "#21 Submit
  the conference travel request" (By meaning), "#6 Renew passport" (By meaning), …`, with a value
  the key can't take now marked with why (`unavailable`). The refusal ends with the same rule as a
  row's (pass the value the person's words clearly mean, as written; ask only if more than one
  could be meant), or, for several values, the same per value. Never picked. A search that finds
  nothing the key takes, or doesn't answer in time, says so beside the key's values; a key whose
  values aren't rows (`Area: Moon`), or a plugin with no search, is refused as before. This
  applies wherever values go: a row's fields, a dialog's, `adds` lists and batch steps.
- **A tag in the wrong tags field.** A tag given inside another tags field of the same form
  (`{"Labels": {"Parent": "website launch"}}`, where Parent is a tag of Related) is set on the one
  field that has it, beside whatever the call gives that field. A name no other field has, or
  one the call sets in its own field too, is refused with the field's tags as before.
- **Clearing.** A date given `null`, `""`, `none` or `null` as text is cleared as the person's clear
  button does it (an empty value); a duration or repeat rule that names its "none" takes the same
  words.
- **Labels shared by two actions.** When a label names an action that takes text and one that
  opens a dialog for it ("Add update"), passing `text` picks the first.

### Old values

`old_values` (`fill_form`, and a `run_batch` step that fills a form) says what each field or tag
the call changes held when the agent read it, named as in `values`: `{"Assignee": null}` for a
tag with no value, `"High"` or a list for one with values, `true` for a flag, a field's value as
`values` takes it. A change made from a value that no longer holds is refused and nothing is
sent, so two agents (or an agent and the person) can't overwrite each other's change unseen: an
agent claiming a task by its Assignee tag learns that another got there first. The refusal says
what it holds now (`Tag Assignee of Labels is "Codex" now, not null as old_values says`).

- **Required for a row's tags.** In a `write` form, changing a tags field (one that isn't
  `addOnly`) needs the old value of each tag the call sets, or of the whole field when it's set
  whole (a list or `Key: value` text). Without them the call is refused with the values now, ready
  to pass back. Draft dialogs (`view` forms) and `addOnly` fields (only adding) don't need them;
  other fields take them when given.
- **Old values only for what changes.** Naming a field or tag `values` doesn't set is refused.
- **Compared as read.** Tags compare as sets (values by their closest name, any case); other fields
  as their value or as the text a read shows; missing, `null` and `""` alike.
- **Checked three times.** The core checks against the acting copy when it picks the form, and
  again after the person allows it. Each field event then carries `expect` (`FieldExpect`,
  `src/shared/expect.ts`): the field's value the change was made from and, for tags, the keys it
  sets. The host refuses the event when the instance's tree no longer shows that, and passes
  `expect` on to plugins whose SDK has `agent.field-expect`. The SDK renders the instance again
  just before `onEvent`, in the plugin's event order, and answers a `result` with `conflict`
  instead of calling the handler when it doesn't hold ([plugins.md](plugins.md#events-and-results)).
  A tags change is re-based on the field as it is then: its own tags must match, the field's other
  tags are kept as they are now, so changing Priority meanwhile doesn't block a claim of Assignee
  and isn't undone by it.
- **Every tags change carries `expect`.** Tags are merged into the field's other tags by the core,
  which sends the whole list: without the check, a tag changed between the agent's read and the
  plugin's handler would be put back.
- **Results.** A conflict in the plugin ends the call like a failed field: the fields set before it
  stay set, the rest aren't sent, and the field's `outcome` is `conflict` with `now`, the value it
  holds as text (null when it isn't shown anymore).

### Batches

`run_batch` takes up to 20 steps (`BATCH_STEPS`) in one plugin, each `run_action`'s arguments
(with `action`) or `fill_form`'s (with `values`, without `action`), each with its own `screen`.
The person allows or denies them together; there is no per-step choice.

- **Prepared, then asked once.** The core runs each step in turn (`runBatch` in `core.ts`) up to
  the point where it would ask (`approveChange`), and holds it there (`Batch.plan`, tracked with an
  `AsyncLocalStorage` step context): rows and names are resolved, kept details and previews are
  taken, and a step that needs no approval (it changes only the acting copy) runs as it comes. A
  step that can't be prepared refuses the whole batch before anything is asked, with one
  exception: a later step that names what an earlier step makes (`namesWhatEarlierStepsMake`: a
  row, a name in a field or an option that isn't there, whose words the steps before it pass in
  their values). Then the batch runs in parts (`runStaged`):
  the steps before it as a batch of their own, asked for and run, then the rest prepared again,
  which now finds what was made; and so on, each part with its own question unless a grant
  covers it. A model writes "add the bank, then the card it issues, then the card's limit" as one
  call, and this is what makes that call work. The result is `Done: all n steps ran in <Plugin>,
  the later ones once those they build on were made.` When a later part is refused or denied the
  result says which steps ran and stay done, that they aren't to be sent again, and what was in
  the way of the next. A refused batch of several steps ends with what to send: "Send all n
  steps again, with step k corrected as its message says." Then one
  `ChangeRequest` with every step's `ChangeStep` asks the person (`effect` the worst of the steps',
  `grantable` only when every step is a plain write). When a write grant covers every step nothing
  is asked; a step a grant covers is marked `granted` in a batch that asks anyway.
- **Lanes.** A step that opens a dialog and fills it (`values` on an action) runs in a lane: an
  acting instance of its own (`agent:<session>:<screen>~<batch>-<n>`), started from the session's
  acting view and pinned until the batch ends, so two steps' dialogs and drafts never meet.
- **Drawers.** Steps on rows whose drawers a plugin builds only when asked (`lazyPane`) ask for
  every step's rows together (`Batch.panes`, the newest 32 per table), so preparing one step
  doesn't drop the drawer an earlier step's form is in before the steps are checked again.
- **Several steps on one row.** Steps may change the same row. The batch remembers the rows its
  steps changed (`Batch.touched`); when a later step is resolved again, such a row is matched by
  its id and may read differently (a row no step of the batch changed must still read as it did).
  A fill on such a row must change each field the same way as when it was prepared (`sameFill`):
  for a tags field that is the tags it adds and removes, so a tag an earlier step set on the same
  field (Assignee, then Completion) is no difference, and the fill is sent as resolved now, keeping
  that tag. Fields are still held to `old_values` and `expect`.
- **Steps sure to stop each other** are refused once every step is prepared, before the person is
  asked, so nothing runs (`batchClash`; audit detail "steps collide"): a step on a row an earlier
  step deletes (`destructive`), a `destructive` step on a row an earlier step changes (it runs
  only on a row as the person looked at it), and a field set twice on one row where the later
  step names its old value. The refusal names both steps and the row and says how to split them.
- **A step its row offers only after an earlier step's move** (Back to To do, then Start working
  on it, on a stalled task) is planned from the plugin's declaration instead of refused
  (`laterStep`, over `ruledOutRowAction` in `act.ts`), when all of these hold: the plugin is in
  declared mode; the step names one row action (`rows:<table>`) of the row's table whose `when`
  the row's facts don't pass now; an earlier step of the batch that asks changes the same row; and
  it is a plain row action, on one `row`, without `values`, `item`, `target` or `dialog`, not a
  `view`, without `confirm` or a dialog of its own (`opens`) and with a label that isn't a template.
  Declarations say which facts offer an action, not what an action makes of them, so ToolBelt
  can't tell ahead whether the row will offer it. The person is asked for it with the rest, as that
  action on that row (`ChangeStep.after`: the earlier step's number among the steps asked, which
  the approval shows as "Runs once step n has changed it. If it can't run then, it and the steps
  after it don't run; the steps before it stay done."), without the plugin's preview (there is
  nothing it could describe yet). In its turn it is resolved on the row as the earlier steps left
  it and runs only as that action on that row (`checkEvent` then, and the host's check as it
  sends); a row that still doesn't offer it stops the batch there ("Start working on it [work]
  waited for step 1 of this batch ("Back to To do") to change row "137", and it still isn't
  offered there. … This step wasn't done; the steps before it stay done."; audit detail "not
  offered after an earlier step"). Every other step the row doesn't offer, one no earlier step
  changes the row for, and a step no declaration can plan are still refused before anything is
  asked; a `destructive` one is refused as a step on a row an earlier step changes.
- **A row an earlier step moved out of the view** (a task settled under a filter for open ones)
  is followed: the person approved the change to that row, so the acting copy is widened to show
  every row, as naming a hidden row does (`followRows`, over `actingRow`), the step is resolved
  again there and runs. Its result says so ("Step 1 of this batch ("Settle") moved row … out of
  your acting copy's view; this step ran on it all the same, and your acting copy now shows every
  row."), and the copy keeps that view. Only rows a step of this batch changed are followed.
- **Other meetings that can't be told ahead** are explained when they happen: a row that is gone
  altogether ("Row … isn't in … any more, since step n of this batch (…) changed it"), or a step
  no longer offered ("After step n of this batch (…) changed its row, …"). Steps done stay done.
- **Run in order.** After Allow each step is let go in turn and re-resolved against its screen as
  it is then, as a single call is. The first step that fails or is refused stops the rest; steps
  that ran stay done (the person can revert them in History), and the result says which ran. A
  denial, a timeout or a withdrawn call runs none.
- **Rows and limits.** A step's `rows` are asked for with the rest, whatever their effect (outside
  a batch, actions that ask every time ask per row); a step that would still ask more than once is
  refused, to be run on its own. Each step counts toward the session's 60 acting calls a minute.
- **Results.** "Done: all n steps ran in <Plugin>." with how they were allowed, then each step's
  result under "Step n:"; JSON `{ outcome: "done", steps: [each step's own JSON], at, atIso }`.

### Acting instances

Reads share their instances; acting uses a private instance per session and screen,
`agent:<session>:<screen>`. A dialog the agent opens and its draft belong to that session only:
other agents' and the person's screens never show them.

- `view` replaces the acting instance's view (the screen's defaults overlaid with it, with
  read_screen's names and checks; `PluginHost.setView`); without it the instance keeps its view.
  `view: "person"` copies the person's current view into it, so an agent can act on a row it
  found with `read_screen view: "person"`. The person's own instance is never acted on. A view
  the plugin refuses is refused, and the instance keeps its view.
- The instance stays open for 10 minutes after the session's last call (any call;
  `actingHoldMs`). CLI connections that continue a grouped session (see Transport) continue its
  instances and drafts, so a script's or agent's `toolbelt act` and `toolbelt fill` work on one
  draft, pipes and subshells included. After a
  ToolBelt restart the drafts are gone.

### Finding what the agent names

- **Names**, as for views (`act.ts`): an action by id or label, ignoring case. A label that
  actions in different places share is read by the address: with `row`, that row's own action
  (else a bulk action covering it); with `rows`, the bulk action (else, for one row, its own);
  without rows, an action on no row. A label the address can't settle is refused with the ids
  (`Snooze [snooze], Snooze [snooze-week]`); a form by id or title
  (a dialog's untitled form by the dialog's title); a field by id or label; an option of a
  `select`, `combobox` or `tags` field by value or label; a dialog by its title. An action the
  screen doesn't offer is refused with the row's (or the screen's) actions and what each does. The result says how names were read
  (`Names read as: …`).
- **Which screen**, in a declared plugin, when a call names none (`screenFor`, `rowElsewhere` in
  `core.ts`): the default screen, unless the action is declared on one other screen alone (`New
  arrangement` then needs no `screen`), or the action is on several and the row the call names is
  on one of those alone and not on the default one (a row's Edit: the result notes `the row is on
  World › Arrangements: it ran there`). A row's fields set without an action go the same way: to
  the one other screen with a table that has the row. With none or several such screens the
  default screen's refusal stands. An id can be something else on the default screen (an
  arrangement's id is an item of a thing's list of them there, in the thing's drawer): an id
  that is no row of the default screen's own (`ownRowIds`) and is one on a single other screen
  with tables goes there (`rowsOwnScreen`), for an action and for a row's fields alike. And when
  what a row's name finds on the default screen has no form with the fields passed, the one other
  screen whose row of that name has a form with them all is where they are set (`fillForm`).
- **The row of an action that makes one** (`runAction`): a model names what it is about to make
  as the action's row (`{"action": "New", "row": "Summit Bank", "values": {"Name": "Summit
  Bank"}}`). When no screen has that row, the action is the screen's own and not a row's, and one
  of the values is that same name, the row is left out and the result notes it (`"New" makes
  "Summit Bank" and takes no row: row was left out`). Any other missing row is refused as before.
- **A filter value that is another filter's** (`resolveNames` in `names.ts`): `{"Status":
  ["Stalled"]}` where Stalled is a value of Workflow is refused with Status's options and, when
  exactly one other filter of the screen has every value given, with that filter: `Filter
  Workflow [workflow-state] has it: pass {"Workflow": ["Stalled"]}`. The filter goes by its label
  unless the label also names another filter, then by its id.
- **The row a step of the same batch added, by the title the model expects** (`runStaged`,
  `namesWhatEarlierStepsMake`): a model adds a policy and, in the same call, a term on "Northgate
  Insurance insures Gray Subaru Outback", the title it expects, which the row may not go by. A
  missing row counts as made by the steps before it when they pass every word of its name that
  tells something (words of one or two letters aside when two longer ones remain; a word of six
  letters or more by its first five, insures for Insurance), so the batch runs in parts. When
  the row still isn't found once those steps ran, and exactly one of them passed those words
  and added exactly one row, that row is the one meant: the step runs on it, on its screen, and
  the result says so (`Names read as: row "…" is the row step 2 added, {id: 38}`). With none or
  several such steps the refusal stands, with what ran.
- **Pressing a dialog that asks nothing** (`pressesOnly` in `act.ts`, `fillAndRun`): a small model
  rarely sends the empty `values: {}` such a dialog takes. It names a field the dialog asks only
  in another case (`{"subtasks": "keep"}` for a task with nothing under it), or makes up a
  go-ahead (`{"confirm": true}`, `{"ok": true}`, the button by its name). When the open dialog
  shows no field to fill, and every value given is a declared field its `when` hides now or such
  a go-ahead (a key that is confirm, yes, ok, press, submit, or the action's or a dialog button's
  id or label, set to `true` or to one of those words), the button is pressed as `{}` presses it
  and the result says what was left out (`Values read as: …`). Any other value is refused as
  before, and nothing is left out of a dialog that asks something.
- **The dialog's button, named as the action with its row** (`runAction`): after a call that only
  opened a dialog for a row, a model sends the dialog's button as the action with that row again
  (`{"action": "Delete task", "row": "30"}`), which no row offers. When that dialog is still open
  in the acting copy and it was opened for that same row, the button is pressed and the result
  notes it. With another row, or after another dialog was opened, it is refused as before.
- **A field's name a letter off** (`spotsFor` in `act.ts`): a name of five letters or more that
  is no field's id or label anywhere in the plugin is read as the one field of the form that is
  one letter away (two for a name of twelve or more), `Renevs automatically` as Renews
  automatically. A small model that slips this way repeats the slip when refused, so the refusal
  never helped. A name of four letters or more that is cut short (`Rene`) is read as the one
  field of the form whose id or label starts with it. A name that is a field's somewhere in the
  plugin is never read as another: it may be one the dialog shows later.
- **An item's action without its item** is refused with the row's items and, since the model
  often meant the row itself (`Edit` with the row's Renews date), with how to set a row's own
  fields: "leave action out: pass row and values".
- **Names in a field.** A `tags` field whose keys are all flags takes the names themselves: one
  (`"Dana Lee"`), a list, or several in one string with commas; `{"<name>": false}` takes one
  out. An object whose one key names no tag is read as the names given as its value (`{"Tenant":
  ["Me", "Dana Lee"]}` for a field labelled by a role), since that is how a model writes a role
  and who is in it. A name that isn't there is refused with where such names come from: "one that
  isn't there yet has to be made first, where the map says they come from; then make this call
  again." `values.steps` is refused with how several changes are sent.
- **Where:** `row` addresses a row's actions (also list items' and those in its drawer:
  composers, timeline entries, detail actions) and a bulk action on that one row; `rows` (at most
  200) a bulk action; `table` narrows when row ids repeat. Without rows, an open dialog in the
  acting instance is searched first, then the toolbar and cards. When the places differ in
  taking text (a row's menu item and the composer in its drawer sharing an id), passing `text`
  picks the one that takes it and omitting it the one that doesn't. An action still offered in
  several places is refused with them; `dialog` (or `table`) picks one. `target` must be one of the
  action's targets, `text` is required for actions that take it and refused otherwise; disabled
  actions are refused.
- **A page sidebar** (`ui.page-sidebar`): its items are named as rows are, so `row` addresses an
  item's menu actions; its `add` is a page action. On a sidebar with `reorder`, the built-in
  action "Move" (`sidebar-reorder`) moves `row` before `target` (an item's id or title) or to
  `"end"`; it is a write. Which item the screen shows is view state (`view.sidebar`): agents never
  send `sidebar-select`, and the host refuses it from them.
- **Rows:** a row the acting instance's view hides is found by clearing its search and filters
  (the acting copy keeps that view). A row the screen doesn't have is refused with close ids and
  titles. When the words fit no title, the screen's own search is asked for them first, with its
  filters cleared, in an instance of its own as `search_screens` does (`noRowSearched`, within
  `ownSearchMs`): the refusal lists its first 3 rows, in its order, as `The screen's own search
  finds, for those words (…): "#44 Pay the venue deposit" {id: 44} (By meaning), …`, leaves them
  out of the close ids and of `Rows with some of those words`, and says to pass the id of the one
  the person's words clearly mean and to ask only if more than one could be. They're offered,
  never picked. The wording is measured: offered as a question ("Did you mean …?"), small models
  relay it to the person even when one row plainly fits (the `meaning` eval cases). A search that finds nothing says so (no read of it is needed); one that doesn't
  answer in time says so and points to `read_screen` with `view {"search": …}`; a screen without a
  search, or words with nothing telling in them, adds neither. The same applies to `rows`, batch
  steps, field changes and `read_screen` with `row`; a batch step's row an earlier step moved isn't
  searched for.
- **Forms:** a form in a row's drawer needs `row`. Page controls are view state, not forms.
  Every value is checked and put in its field's shape before anything is sent: switches take
  true/false or on/off and yes/no, durations minutes or `none`, tags a list or `Key: value,
  Flag` text, colors a hue, amounts plain digits with "." and the currency code (`"1234.50 EUR"`,
  `{"amount": "1234.50", "currency": "EUR"}` or `{"minor": 123450, "currency": "EUR"}`, in the
  field's currencies, at most the currency's decimals), numbers plain digits with "." (`"12.5"`,
  a trailing unit allowed, within `min`/`max` and `decimals`); a value that doesn't fit is refused
  with the field's type and choices. Plain forms never depend on the person's region.
  Each value is one `field` event, in order; a refused or failed one stops the rest, and the result
  says which were set.
- **Person-only fields:** a field the plugin declares `forms.<id>.fields.<field>.agent: false` is
  read as "person only" with its `describe` (`read_screen` text; `personOnly` and
  `personOnlyDescribe` in JSON), named as not fillable in `list_screens` ("details (write; person
  only, not fillable: store)"), and refused by `fill_form` before anything is sent: "<Field> is the
  person's: agents can't fill it. <describe> Nothing was done." (audited `person-only field`). The host refuses such a
  field event too. The person's own edits are unchanged.
- The core resolves the event (`checkEvent`) before anything is asked, and the host checks it again
  against the instance's tree as it sends it (`PluginHost.agentEvent`).

### Approvals

| Effect | `confirm` | Asks |
| --- | --- | --- |
| `view` | any | Never |
| `write` (actions, and fields of `write` forms) | no | Unless a write grant covers this agent and plugin |
| `write` | yes | Every time |
| `external`, `destructive` | any | Every time |

- **The dialog** (`ChangeApprovalDialog` in `src/ui/ChangeApproval.tsx`, under
  `ViewApprovalDialog`) is drawn by ToolBelt on every person's screen that is open, the Mac's
  window and paired devices (a bottom sheet on a phone), as view approvals are; plugins never draw
  it. It shows what the host resolved in the acting instance (`ChangeRequest` in
  `src/shared/agents.ts`, one `ChangeStep` per step) and what the plugin's preview says, never text
  the agent supplied. **The chime:** as an approval reaches the front of the queue (the one every
  screen shows, view or change), the app sends `chime` (`{ id, sound }`, from
  `approvalChimes` in `src/bun/approval-chime.ts`) once to every connected device: each paired
  device's connection and, on the Mac, the window if it is open, else the menu bar popover's view,
  so the Mac sounds once. The chime is one setting for every device, `chime` in the agent settings
  (`{ enabled, sound }`, on with Whistle by default; `setChime`), shown in Settings → Agent Access →
  Sounds. `src/ui/lib/chime.ts` synthesizes the sounds with Web Audio (no sound files): FM and
  additive voices, with filtered-noise breath and clicks, pitch glides, vibrato and tremolo where
  a voice has them, each note a detuned pair whose brightness fades as it rings, a little stereo
  spread, a generated room and a gentle compressor. A view chimes once per approval id: a window
  opened for the approval may load after the message, so `ViewApprovalDialog` chimes by itself
  when both the page and the approval are under `OPENED_MS` (4 s) old. The Mac's web views may
  start sound at once; a browser on a paired device only after the person has pressed or typed in
  the page, and a chime that would sound only after that touch is dropped rather than played late.
  **Notifications:** for when no ToolBelt screen is in front of the person, every new approval
  (each id once, not only the front one) can also notify (`ApprovalNotifier` in
  `src/bun/approval-notify.ts`). It is one setting for every device, `notify` in the agent settings
  (`{ mac, devices }`, both off by default; `setNotify`). `mac` shows a macOS notification through
  Electrobun's `Utils.showNotification` (Apple's notification center): "<agent> asks to change
  <plugin>" with the steps' labels, or "<agent> wants to change your view" with what it would show; it is silent while the
  chime is on, since the Mac chimes too, and macOS keeps it from the app in front. `devices` sends a
  Web Push notification with the same words to each paired device that turned them on and isn't
  showing ToolBelt (its page hidden or closed), while remote access is on: see
  [remote-access.md](remote-access.md#push-notifications). Its time to live is the time the agent
  still waits. `AgentsState.notify` adds whether remote access is on and the devices that turned
  push on, each with its last delivery error.
  **The action sound:** as an agent's change that needed approval is sent to its plugin, asked
  once or covered by a grant (a batch's steps each on their own, a fill once however many fields
  it sets; never a change needing no approval), the core calls `acted` and the app sends `acted
  { sound }` to the same screens. It is a second setting for every device, `actionSound`
  (`{ enabled, sound }`, on with Servo by default; `setActionSound`). `src/ui/lib/action-sound.ts`
  synthesizes short robotic sounds (`ROBOTS`) that stack: one arriving while others play starts
  `STACK_GAP` (75 ms) after the last and a step higher (`STACK_STEPS`, a pentatonic run), a run
  ends after `RUN_ENDS` (0.6 s) of quiet, and sounds that would start more than `MOST_BEHIND`
  (1.2 s) late are dropped:
  - **The header**: "<agent> asks to change <plugin>" and a countdown ring with the seconds left.
  - **The headline** of each step (`StepSummary`: `StepHead` for the verb and name, `StepPeek` for
    what's under it): from the plugin's structured summary when it
    gave one (the verb with its icon and tone, the item's number then its title, large, or "n
    <noun>" and each item's line, the items' facts as chips, chips that will change ringed, what
    changes as `Field → value` / `+ Field: value` / `− Field: value` rows, and the scope). Without
    a summary it is what the host resolved: the action's label (or "Change <form>"), the target
    rows' titles (the first 5 and a count), the values a fill or dialog sets, the plugin's
    `confirm` text and the plugin's prose or "<Plugin> is describing this change…". A batch is
    headed "n changes in <plugin>" and lists its steps numbered, in the order they run.
  - **Details** (the footer's toggle, or the sheet's grab handle on a phone) opens beside the
    headline on a wide screen (the dialog widens over 200 ms) and on a phone grows the sheet and
    takes the place of what's under the headline, which stays (`StepDetails`, per step, headed
    "n. <verb>" in a batch). First, what the agent did on the plugin's own screen, as ToolBelt
    resolved it: "<agent> filled in <plugin>'s <dialog> form and wants to press <button>.",
    "<agent> wants to press <action> on <row> in <plugin>." or "<agent> wants to change <fields>
    on <row> in <plugin>." (a fill is named by its fields, "Labels, Due and 2 more" past two, in
    its heading too: "Change Labels"; a row's number goes before its title on a pill), then a grant that already covers the step. It sits on a muted strip with
    a small outlined **Look** button that opens View details on that dialog or row (several rows
    are listed under it, each with Look), and the plugin's `confirm` text follows. When the plugin
    gave a summary, an arrow line in the step's tone leads into it and stands for the first
    section's heading: "which adds this <item>" for a step that only makes items (their values on
    a card each, no Now and After), "which changes this <item>" over each change's Now and After
    in one table (a long value spans its row, the old text folded under Now; "which adds to" when
    every change adds, "which removes from" when every change removes), or "which deletes
    this <item>" over the item as it is, for a destructive, `danger` or `remove` step that lists
    no changes; several items read "these <n> <noun>". Under that section an `external`
    step says that it reaches outside the plugin (a `write` or `destructive` step says nothing:
    a deletion shows as the item that goes). An item's number (`ref`) always comes before its
    name: in the headline, the sentence, rows and card headers. Later sections keep
    their headings: "The new <item>" beside changes, and "Unchanged" (a card per item when there
    are several). The dialog's values aren't listed again, and with a
    summary the plugin's prose isn't shown. On a phone the header stays put while the rest
    scrolls, and the toggle reads "Less". While Details is open the agent waits longer, as for View details (below).
  - **The footer** is Details, **Deny** (tinted destructive) and one primary **Allow** button
    (`AllowButton`; choices, labels and answers in `src/ui/lib/approval-choice.ts`), 38 px tall; on
    a phone Details sits on its own row above Deny and Allow, which are 46 px tall. Allow reads "Allow all n"
    for a batch. It answers for every step at once.
  - For an uncovered write (every step a plain write) Allow is a split button. Its chevron opens a
    menu: **Allow once**, then under "Allow changes in <plugin> for…" the `WRITE_GRANT_DURATIONS`
    (this session, 1 hour, today), the current choice marked with the `selected` token. Choosing
    only changes the choice: the button's label ("Allow once", "Allow for this session", "Allow
    for 1 hour", "Allow until midnight") and the line above the footer ("<agent> will make this
    change. Until midnight it can also make other changes in <plugin> without asking.") follow it,
    and pressing the button answers: `scope: "once"`, or `scope: "grant"` with the duration. Every
    dialog starts on Allow once; no wider choice carries over to the next dialog.
  - For a call a grant never covers (`external`, `destructive`, or `confirm` in any step) it is a
    plain **Allow once** (solid destructive for destructive changes), with no menu and no grant line.
  - The Allow button has the focus, so Enter allows, except for a destructive change, where
    **Deny** keeps the focus. Esc (once the menu is closed) or closing the dialog denies.
- **View details** shows what a target's details drawer, or the dialog, showed when the agent
  asked, without asking the plugin and with no protocol change:
  - **Kept at question time.** When the core opens a change approval it keeps, for the life of the
    approval, each target's drawer from the acting instance's tree (`keepDetails` in `act.ts`): the
    row's `pane` if it has one, else its `details` (with `stats`), else details built from all its
    cells under their column titles (a list item's title, subtitle and time likewise), with the
    row's cells for the drawer's header. For a dialog's action (its Save) it keeps the dialog's
    content too. Each is capped at `DETAILS_VALUES` (a fifth of the tree complexity limit
    `LIMITS.nodes`, counted the same way; lists keep their first items, text over 100,000
    characters is cut) and marked `cut` when shortened, and each target keeps a digest of what its
    drawer shows (`detailsDigest`). The approval sent to renderers (`ChangeRequest`) lists
    `targets` as `{ id, title, ref?, suffix?, details }` (every row, at most `BULK_ROWS`; `title`
    is the title cell's own text, `ref` its `prefix`, the row's number, drawn on a pill before the
    title, and `suffix` its `suffix` (`{ text, icon?, tooltip? }`: which of a series the row is,
    "Dec 2026"), drawn after the title as the row's own pill wherever the dialog shows it, the plugin's
    summary subjects matched to targets by number, else by title) and `dialogDetails`;
    it carries no subtrees.
  - **Fetched on demand.** `{ operation: "approvalDetails", id, target?, step? }` returns a
    target's kept drawer (`ApprovalDetails`), or without `target` the dialog's, of step `step`
    (the first by default), only while that approval is
    pending; otherwise null. It goes over the same RPC the Mac window and paired devices use, so a
    phone fetches only what the person opens.
  - **Read only.** The panel draws it with the renderer's read-only mode (`ReadOnlyDetails`,
    [architecture.md](architecture.md), "Transport and rendering"): the drawer's own components,
    values shown, no plugin buttons, composers, entry actions or drag handles, no editing, no
    events; sensitive and secret fields stay masked. Collapsing cards, "Show all" and scrolling work.
  - **The panel** opens over the approval dialog: a wide dialog up to 80% of the window's height
    with its content scrolling, a full-height sheet on a phone. Its header has the target's title,
    "As it was when <agent> asked", the countdown and **Back**; with several targets, previous and
    next and "n of m" step through every target with details. Allow and Deny stay in the approval
    dialog. Esc or Back goes back to it without answering. It appears in 200 ms easing out and
    leaves in about 150 ms (reduced motion respected).
  - **Time to look.** While the panel is open the renderer sends `{ operation: "inspecting", id }`
    every 10 s. Each signal moves the approval's end to 60 s (`approvalMs`) from then, never past
    5 minutes after the agent asked (`inspectMs`, `INSPECT_MS`). The approval carries that limit
    (`latest`), and while Details or the panel is open the countdown runs to it steadily ("4:05",
    seconds alone under 100 s) instead of following each signal. Closed, it shows the approval's
    end. Closing the panel never shortens what's left. A call waiting with a `progressToken` gets
    progress "The person is inspecting the details in ToolBelt" (within 15 s of a signal), its
    total the new end.
- **Previews** ([plugins.md](plugins.md), "Approval previews"): for an action declared
  `preview: true`, once the core knows it will ask (after the grant, autonomous and
  nobody-to-ask checks), it asks the plugin to describe the agent's event on its acting instance
  (`PluginHost.preview`, a host `preview` message) while the dialog opens. The request carries
  `preview: { state: "describing" }`, and the dialog shows "<Plugin> is describing this change…".
  The host waits at most 2 s (`PREVIEW_MS`).
  - **An answer with text or a summary** becomes `{ state: "ready", text?, summary?, unmatched }`:
    the dialog draws the summary (`PreviewSummary`, [plugins.md](plugins.md)) as the step's
    headline and details, or else shows the light Markdown under "<Plugin> says"; the core matches its marks against what it kept for
    View details (`placeMarks` in `act.ts`). Each target gets `marks` (its count, shown as
    "n changes" on its line), a dialog's content `dialogMarks`, and `approvalDetails` returns the
    matched marks with the snapshot (`ApprovalDetails.marks`, each with its place: a field, entry,
    item, nested row or cell, details item, or the whole target). Marks that match nothing but have
    `from`, `to` or `note` are `unmatched`, listed under the text.
  - **Everything else** (no answer in 2 s, a refused answer, an error, no handler, `null` or
    `unavailable`) is one state, `{ state: "unavailable", describe?, reason? }`: "<Plugin>
    couldn't describe this change", then the action's declared `describe` and the plugin's reason
    where there are.
  - The answer only informs the person: what asks, and when, is unchanged. An answer that arrives
    after the person answered is dropped. Nothing is journaled; the `change_approval` audit entry
    records `preview: "shown"` or `"unavailable"`, never the text.
  - The agent's result (and a denial or timeout) says what the person was shown: "The person was
    shown what <Plugin> says this change does:" with the summary in words (`summaryLines` in
    `src/shared/summary.ts`: "Settle: #79 Milk", "Workflow → Settled") and the text indented, or "The person was told
    <Plugin> couldn't describe this change (<reason>)."; JSON has `preview: { shown, text?,
    summary? (its lines) | reason? }` (null without one).
- **Host marks for fills:** for `fill_form` on a `write` form, the core marks each field it sets
  itself (`fillMarks`): a change from the current value's display text in the acting tree to the
  new one (option labels, not values; sensitive values masked, secret fields never). They're
  matched like a preview's marks, so the row's line shows the count and View details outlines the
  fields, for every plugin. Unmatched ones are dropped: the dialog already lists the values.
- **Re-resolution:** after Allow, the core resolves the call again against the acting instance's
  current tree and sends only if it matches what the person approved (the same action and payload,
  rows and their titles, `confirm` text, and for a dialog, its values; for a fill, the same form,
  row and fields). Otherwise nothing is sent and the call is refused with what changed (audited
  `changed`). For a `destructive` action it also compares each target's drawer digest with the
  one kept when the person was asked: if any differs, it's refused with ""<title>" changed since
  the person looked; nothing was done" (audited `changed`, detail "details changed after
  approval"). The digest covers the pane, details or cells as the plugin sent them (moments, not
  relative times) and leaves out live figures (`stats`, sparklines) and actions. Other changes
  don't compare drawers: rows that update by themselves (a timer, a sync status, a comment count)
  would refuse every write the person allowed, and a write's effect is recorded in the change
  journal, while a deletion can't be taken back.
- **Answers** are worded as show_screen's: no answer within 60 s (`approvalMs`, longer while the
  person inspects details) is refused with "ask them whether to try again"; a refusal with "don't
  ask again unless they ask you to".
- **Nobody to ask:** with no person's screen open, a call that would ask is refused at once
  (which devices don't show ToolBelt); `open_window: true` (after the person agrees) opens the
  window on the Mac and asks there.
- **Autonomous sessions** run only what needs no approval or what a grant covers; anything that
  would ask is refused at once, pointing to a later release (wave B2).
- **Limits:** one pending approval per session (a session's acting calls run one at a time, a
  second waiting behind the first's approval); at most 60 acting calls a minute per session
  (`ACTIONS_PER_MINUTE`). A call refused before the person was asked and before anything ran
  doesn't count: a model that corrects a refused call isn't told to wait a minute for it. Bulk
  actions take at most 200 rows (`BULK_ROWS`).

### Write grants

Allowing a change with a duration (the Allow button's menu under "Allow changes in <plugin>
for…") saves `{ client, plugin, granted, until, duration }` in
`settings.json` → `agents.writeGrants` (a this-session grant lives in memory and ends with its
session; a grouped CLI session keeps it while a later command may continue the group). A grant
covers this agent (by client name) in that plugin, for `write` actions without `confirm` and
fields of `write` forms; it never covers an action that asks every time. Settings → Agent Access →
Access lists grants under **Making changes** with Revoke (`revokeWriteGrant`). Like view grants,
they are consent, not authentication.

### Lists on a row

A declared list (docs/plugins.md, "Lists on a row") is read as a list and never set (`act.ts`,
`core.ts`, `serialize.ts`):

- **Reading.** One row's read prints each list once, after the drawer: `List Links: 3 items (each
  offers: Unlink; pass row and item)` and a line per item with `{item: <id>}`, at most
  `max_rows` and 20 of them, then `(showing 8 of 31: an item not shown still goes by its words)`.
  The field that adds to the list isn't printed as a value.
- **An item's action.** `action` with `row` and `item`: the item is its id or the person's words
  for it, matched as rows are (`pickNamed`) against what an item reads as (`After → Rake the
  leaves`: its group, then its title), among all the row's items whatever a read showed. Words
  that fit two items are refused with both; words that fit none, with the items there are. An
  item's action without `item`, and `item` with `rows`, are refused saying what to pass.
- **Adding.** The field that adds takes `{"<tag>": "<value>"}`, several of one tag as a list. On a
  saved row each item is sent as its own event, in order, and all are tried: the result is `Done:
  added to Links for …: A; B.`, `Already there for …: A. Nothing changed.`, or, when they differ,
  one line each for `Added:`, `Already there:` and `Failed: C (the plugin's reason)`, and it is
  `isError` so the agent doesn't report the whole as done. It ends by telling the agent to say
  what failed rather than change other things to make it fit (a small model otherwise removes a
  relation that was in the way without asking). Sending the same items again is harmless: what
  is there is reported as already there. In a dialog that creates the row the
  field is filled like any other and the items go with the submit, accepted or refused whole.
- **Not removing.** `null`, an empty value or `old_values` for a field that adds is refused before
  anything is asked: `Links only adds to the list Links: it never removes or replaces an item,
  and takes no null. To remove or change an item, run the item's own action (Unlink) with row
  and item`.

### Done, already so, refused

Every change ends one of three ways, and the result's first words say which:

- **Done.** Something changed.
- **Already so.** The request was understood and things were that way already: `Already so for
  "Mop the kitchen floor" {id: c1}: Room [room] is "Kitchen". Nothing changed.` (a field of a form
  that saves as it changes already holds the value: ToolBelt answers without asking the person or
  the plugin; not inside a batch, where an earlier step may change the field), `Already so:
  "Accept" on "Renew passport" had nothing to change in OnTrack › Tasks. Nothing changed.`, `Already there: …` (the plugin answered `unchanged`,
  docs/plugins.md "Events and results"). It isn't an error, and it isn't a change: nothing goes
  to History, and Agent Activity shows it as "already so" (audit `result: "unchanged"`). JSON
  `outcome` is `"unchanged"`; a batch says how many of its steps had nothing to change (`Done: all 3 steps ran in Chores (1 had nothing to change: already so).`).
- **Refused.** The target can't do what was asked; the message says what to pass or do instead.
  It is `isError`.

A plugin whose handler returns plain handled when nothing changed is still reported as done:
`unchanged` is the plugin's to say.

### Results and routing

- **Rows of a series.** Wherever ToolBelt names a row to an agent (a run's or a fill's row,
  `Names read as`, the candidates for words fitting several rows, a batch's clashing steps, a
  row changed since the person looked, `read_history`'s rows), it names it as the row shows
  itself: its number (the title cell's `prefix`), its title, and which of a series it is (the
  title cell's `suffix`): `"#4 Pay rent (Nov 2026)"` (`rowName` in `act.ts`). Text a plugin
  wrote for agents (its approval preview's prose and summary, toasts) gets the occurrence after
  each numbered row of the screen, unless it says so already (`withOccurrences`):
  `Reopens **#1 Pay rent (Oct 2026)**`. `read_history` looks its rows up on the plugin's
  screens with their search and filters cleared, as they are now.
- **The result** (text, or JSON with `format: "json"`): the outcome (done, not handled, the
  plugin's error, no answer in 10 s, or a refusal with why: denied, timed out, changed), how it
  was approved (no approval needed, once, or the grant and until when), `Names read as`, the
  plugin's `data` (masked like other plugin text), toasts, the navigation it asked for and
  clipboard text, and the acting instance's changes after its next render (up to 2 s,
  `settleRenderMs`): rows added, removed and changed (with the section a row moved between) in the
  serializer's row format, for the rows the call named (other rows that changed meanwhile are
  counted, not listed), field values, the summary and a dialog opened or closed, at most 40
  lines and then a pointer to `read_screen acting: true` (`changes` in `act.ts`). JSON times are
  epoch ms with an ISO copy. A result whose plugin didn't handle the event, failed or didn't answer
  is `isError`.
- **Routing** (`personRouting`, by the event tags of B1.2): navigation goes into the result and
  never moves the person's screens (agents use `show_screen` for that); clipboard text goes into the
  result and never to the Mac clipboard; toasts go into the result and, for `write`, `external` and
  `destructive` actions, are also shown to the person as from the agent (`<Plugin> · by <agent>`),
  with their buttons (Undo) usable by the person, checked like any toast button.

## Sessions and audit

Every tool call and resource read appends one line to `agent-audit.jsonl` in the plugin profile
folder (the development profile in development mode): time, session, client, mode, operation,
plugin, screen, outcome (`ok`, `denied` for refusals: unknown or hidden plugins, screens and
tables; `error` for failures such as a crashed plugin) and a short detail for refusals and errors.
The log is append-only and never pruned.

Each `run_action` and `fill_form` writes one entry of its own, with the action or form id, the
row count, the effect, the approval (`none`, `grant`, `once`, `denied`, `timed out`, `cancelled`,
`changed`), the plugin's answer (`result`: `ok`, `not-handled`, `error`, `no-answer`), its error
and the event ids sent (`events`), which the change journal's entries for the same change carry
too ([architecture.md](architecture.md), "Change journal": an agent's journal entry has the agent
actor with its session and mode, and the approval). Its `detail` is a fixed phrase ("row hidden by
the view", "the person said no"), never the refusal's text: entries never contain `text`, field
values, row titles or the plugin's `data`. Each question to the person is a `change_approval`
entry ("Asked to make a change") with the same fields and how it was answered. A `run_batch` writes
one entry for the batch ("Made several changes", with `steps`, the effect, total rows and the
approval; a failed batch's detail is "a step couldn't be prepared" or "a step didn't go through"), one `change_approval` for its question (`steps` and the total rows, no action or form),
and one `run_action` or `fill_form` entry per step with `step` (its place) and `steps`.

`AuditLog.query` reads it back newest first, in pages. An entry's id is the byte offset of its
line, so paging stays stable while entries are appended: `before` continues with older entries
(the previous page's `next`), and `after` fetches entries newer than the newest one shown. It
reads the file backwards in 256 KB chunks and filters with `auditMatches`: words across
operation and its label, plugin, screen, agent and detail; lists of plugins, outcomes and modes
(any of each); and a time range (`since`, `until`). Entries are appended in time order, so a
range that ends in the past starts by bisecting the file for its end, and a scan stops once it
passes the range's start (both allow 5 minutes of clock adjustment). Otherwise a filtered query
stops after scanning 8 MB and returns a cursor to go on from, so a rare search in a large log
never blocks the host. The `agentsState` message carries the newest 50 entries, unfiltered.

Settings → Agent Access has three sub-tabs (`src/ui/Agents.tsx`), the chosen one remembered:

- **Access:** a status card with the master switch, its state (on, off, starting, error) and
  the socket, and four tiles: active sessions, readable plugins, requests today with refusals
  and failures (counted by an audit query from midnight, up to 1,000), and the last activity.
  The sessions, requests and last-activity tiles open Activity. Under it, **Sounds**: a card per
  moment, side by side when there is room (a container query) and stacked when not (`SoundCard`).
  Each holds the moment's name and when it sounds, its switch, its sound menu and a play button;
  turned off, the menu and buttons are disabled. **An agent asks** lists `CHIMES`
  (`src/ui/lib/chime.ts`) under With character (Kalimba, Whistle, the default, Steel drum, Music
  box, Droplets, Cuckoo, Harp, Vibes) and Classic (Glass, Bell, Ding-dong, Arpeggio, Marimba, Bloom,
  Ping); **A change runs** lists `ROBOTS` (`src/ui/lib/action-sound.ts`: Blip, Beep-boop, Chirp,
  Bloop, Pixel, Servo, the default, and Trill) and adds a button that plays it three times
  quickly, as a run. A sound plays when chosen; both are saved by the app for every device
  (`setChime`, `setActionSound`). Then **Notifications**, two cards in the same layout
  (`NoticeCard`), each with its switch (`setNotify`) and what it means for privacy: **On this
  Mac**, with where macOS allows ToolBelt's notifications and that it stays on the Mac (no
  server); **On your devices**, with a warning that it goes over the internet through the
  device's push service, which can't read it but sees when one is sent, and that its text can
  show on the lock screen, listing the devices that turned push on with any
  delivery error, a warning while remote access is off, and on a paired device **Turn on for this
  device** / **Turn off for this device**, or why it can't (iOS Safari: only the Home Screen app;
  blocked in the device's settings; no push in this browser). Then **Plugin access**:
  what each plugin declares and the person's choice ("Read and act" offered only for plugins that
  declare `act`), then **Changing your view**: the agents allowed to change the person's view,
  until when, each with Revoke, then **Making changes**: write grants by agent and plugin, until
  when, each with Revoke.
- **Connect:** **Setup commands** to add ToolBelt to agents and remove it again (see
  Transport).
- **Activity:** **Active sessions** first (client name, mode, how long connected; also
  counted on the tab), then the log (`src/ui/AgentActivity.tsx`) as a table of time,
  activity and detail, plugin and screen, agent and mode, and result. Acting entries add a line
  with the action or form, rows, effect, how it was approved and what the plugin did. The search box and the Plugin, Result and
  Agent mode filters are the renderer's page search and multi-select `FilterMenu`, as plugin
  pages use them. Plugin lists installed plugins and any others the log mentions. Time
  (`src/ui/components/time-range-filter.tsx`, logic in `src/ui/lib/time-range.ts`) offers quick
  ranges (last 15 minutes to last 30 days, today, yesterday) and a From–To range made of two
  renderer datetime fields in `past` mode, where a typed "nov 20" or "fri" is the latest past
  one. A date alone covers its whole day and a time its whole minute. The host applies every
  filter. New entries matching the filters fade in at the top when `agentsState` shows the log
  grew, and "Display more…" adds older pages at the end. Narrow windows fold the plugin and
  agent columns into the activity cell.

## Testing

Three layers run in `bun test` (and so in CI), without a model:

| Layer | Where | What it checks |
| --- | --- | --- |
| Unit | `test/agents.test.ts`, `test/agent-act.test.ts`, `test/agent-batch.test.ts`, `test/agent-own-search.test.ts`, `test/agent-cli-sessions.test.ts`, `test/views.test.ts`, `test/sdk.test.ts`, `test/sdk-preview.test.ts`, `test/sdk-expect.test.ts`, `test/approval-choice.test.tsx`, `test/approval-details.test.tsx`, `test/approval-previews.test.tsx` | Access levels, the manifest key, grants and their ends, redaction, text and JSON paging, the core against a fake host (hiding, refusals, holds and release, crashed plugins, search, access changes, view instances and checks, show_screen's questions, grants, timeouts, Restore), the socket and CLI; the CLI's session groups (stable ancestors, `TOOLBELT_SESSION`, and real Bash scripts with pipes, `$(…)` and `bash -c` sharing a draft while separate scripts keep their own); acting (actions, forms and values by name across node types, changes between renders, reads at `act`, write grants, routing, the per-minute limit, queued approvals, the host's checks on agents' events); old values (required for a row's tags, stale ones refused with the value now, the host's `expect` check, the SDK's check against a fresh render, conflicts and tags re-based on the field as it is); views and instances through a real SDK plugin (the person's saved view, agent instances, restarts, per-instance render errors) and the SDK's view handling; the approval dialogs' Allow button (choices, default, labels, the answer per choice, no menu for calls that always ask); View details (what's kept per target: pane, details, cells, a list item, a dialog; the cap and `cut`; the digest; fetching only while pending; the longer wait while inspecting and its limit; the destructive re-check and none for writes) and the renderer's read-only mode (no actions, composers or editable controls, masked sensitive fields, one text size for every value); batches (refusals before asking, one question for every step, a denial running none, lanes for two dialogs and their release, grants covering a whole batch, a failure stopping the rest and its audit detail, autonomous refusal, the per-minute cost, steps a declared row offers only after an earlier step's move (asked with the rest as `after`, on two rows, refused before asking when no earlier step leads there, stopping the batch in their turn when the row still doesn't offer them) and the approval's line for them; in `test/lazy-panes.test.ts`, fills in several rows' `lazyPane` drawers); approval previews (the SDK's `onPreview`, structured summaries and their prose fallback for older hosts, `summaryLines`, the change dialog's headline and details, effects ignored while it runs, limits, declines, `fakeHost.preview`; the core's describing, ready and unavailable states with `describe` and reasons, the timeout, marks placed in kept details and unmatched ones, no request under a grant or in an autonomous session, the result text and audit flag; host fill marks; person-only fields in reads, `list_screens`, `fill_form` and the host; marks drawn in View details; light Markdown) |
| Scenarios | `test/agent-scenarios.test.ts`, `test/agent-scenarios/` | Life-like prompts with the tool calls an agent makes to answer them, run through every channel each lists, against real plugin processes |
| History views | `test/history-views.test.ts` | `history` nodes filled for the window, paired devices and agents, masking, refills when records change, Show more paging, Revert as a host action and its refusals, the History screen's entries, `ui.history`, the preview's actor split, the naming helpers, `read_history`'s `since` and `toolbelt history`'s usage checks |
| MCP conformance | `test/agent-mcp-conformance.test.ts` | Both eras: acting refusals and denials as `isError` results, progress and cancellation during an approval wait, progress while show_screen waits, progress while the person inspects details (increasing, with the longer total); modern `server/discover`, `_meta` checks (`-32602`, `-32022`), `resultType`, server identity and cache hints, removed methods, `subscriptions/listen` (acknowledgment, tagging, cancel), both eras on one connection, and the shim reopening modern streams; legacy version negotiation (also unsupported versions), tool input schemas compiled as JSON Schema 2020-12 in strict mode, annotations, JSON-RPC error codes (-32601, -32602, -32600, -32700), refusals as `isError` results, in-order answers, hello-less connections, resources (list, read, templates, subscribe and unsubscribe, `list_changed`) |

### Scenarios

A scenario (`test/agent-scenarios/format.ts`, one JSON file per case in
`test/agent-scenarios/scenarios/`) is transport-neutral:

- `id`, `title`, `prompt`, `persona`, `mode` (interactive or autonomous) and `channels`
  (`mcp`, `cli`).
- `setup`: the master switch, the person's per-plugin access, and person actions before the agent
  starts.
- `steps`: tool calls (`call`, `args`, `structured` for MCP `structuredContent` or CLI
  `--json`), resource steps (`read`, `subscribe`, `unsubscribe`, MCP only) and person actions:
  `open` and `close` a screen, a UI `event` such as `search`, `filter` or an action id, `access`
  for a plugin, the `agents` switch, `restore` on a screen an agent changed, `revoke` an agent's
  view and write grants (`"*"` for every agent's), press a `toast` button, `inspect` the pending
  change approval's View details for a target row (`"dialog"` for its dialog), which must have
  been kept and keeps the approval waiting, or wait until its preview is `described` (answered or
  failed), so the person has read it before answering. A `show_screen`
  call step takes `answer` (`allow`, `duration`): the person's answer as soon as they're asked;
  without it nobody answers. A `run_action` or `fill_form` step takes `approve`: `"once"`,
  `"deny"`, `{ "grant": "<duration>" }` or `"cancel"` (the agent withdraws the call: MCP
  `notifications/cancelled`, the CLI's process stopped), and `meanwhile`, a person action done
  after the dialog appears and before the answer (to change the screen under a pending approval).
  `as` makes the call from another agent with its own session (MCP only).
- `setup.acting` adds the plugins agents may act on (`test/fixtures/agents-act`).
- `setup.declared` adds the plugin that declares its interaction map
  (`test/fixtures/agents-declared`: chores), for the declared map, its vocabulary and what the
  declaration adds to acting (scenario `37-declared-map`).
- `setup.devices`: whether the Mac's window is open (default yes) and paired devices with whether
  each has ToolBelt open, as `show_screen` sees them.
- `expect` on a step: `contains` (facts), `absent` (secrets, hidden plugin ids), `refused`,
  `unreachable` (agents off), `notifications` that must arrive within a time after the step,
  `personView` (the person's saved view of a screen afterwards), `navigated` (the screens shown
  on the person's screens by the step, by show_screen or a plugin's navigation),
  `personToasts` (toasts the person saw, and whether each showed as from an agent), `clipboard`
  (what reached the Mac's clipboard) and `state` (the errands fixture's state from its debug
  screen). Notifications are checked on channels that deliver them.
- `expect` on the scenario: facts and absences over all outputs together, audit log entries
  in order (operation, outcome, plugin, mode, and for acting the action or form, effect, rows,
  approval and result), and change journal entries in order (`journal`: name, actor kind,
  approval, outcome; every entry with `journalExact`). Every agent journal entry must share its
  event id with an audit entry.
- `rubric`: what a good final answer does, for model-based evaluation. Scripted tests ignore it.
- `origin`: where the case came from.

`harness.ts` gives each run its own world: a real `PluginHost` with the fixture plugins in
`test/fixtures/agents` (and `test/fixtures/agents-act` for acting), a change journal with
per-record history (for `read_history`; no snapshots), the agent
interface with its socket in a temporary folder, person actions applied through the host and the
Settings → Agent Access requests, and toasts, clipboard text and plugin navigation routed to the
person as the app routes them (`personRouting`). Adapters in `adapters.ts`
run steps the way clients do: `McpAdapter` starts the stdio shim (`toolbelt mcp`) and speaks
JSON-RPC (a request the shim answers as unreachable counts as unreachable; it starts the shim
again if it exits), and `CliAdapter` maps each tool to its
command (`read_screen` → `toolbelt read`) with exit code 1 as unreachable and 2 as refused.
Structured output is compared in compact JSON, so facts match on both channels. Another MCP
server or CLI needs only another adapter.

The fixtures mirror the shapes real plugins render without depending on any plugin
implementation: `desk` (a task list with sections, sub-sections and empty sections, nested
rows, row panes with an inline form and a timeline, SDK-owned views: a filter with a default,
search with a highlight and a sortable column; and a per-instance dialog), `kit` (updates with status sections and split actions, nested activity
runs, a form with a sensitive field and secret environment entries, a 250-row table beside a
short one) and `vault`, which declares `agent.access: none`. `errands` (in `agents-act`) declares
`act`: actions of every effect, one with `confirm`, a per-instance dialog draft form (`view`), a row
drawer form (`write`) with a sensitive field, an `agent: false` action, a toast with Undo, a bulk
action, an action returning `data`, one that copies text and one that navigates, and a debug screen
with its state as JSON for `expect.state`. They date content around
`test/fixtures/agents/clock.ts`, and the harness gives the core the same clock (`now` in
`AgentCoreOptions`), so relative times are stable. Scenarios check facts, not whole outputs:
absolute times are local to the machine running the tests.

`bun test/agent-scenarios/convert.ts` regenerates scenarios 01–17 from the first, hand-run
evaluation in `plans/agent-interface-eval/` (its `cases.json`, `steps.json` files and CLI
transcripts). It maps that run's plugins and screens onto the fixtures and adds each case's
facts and rubric from its overlay table. Change the overlay, not the generated files, for those
cases. Its extras add scenarios 18–22: the person's dialog and filter, the agent's own views
(19), showing the person a screen with grants, Restore and refusals (20), nobody to ask
(21), and showing one row with its details, a row the view hides and an unknown row (22).
Scenarios 23–30 are written directly as JSON: acting through a dialog with one approval (23),
denied, unanswered, withdrawn and changed approvals that never run (24), write grants and what
they never cover (25), two sessions' drafts (26), names by label and rows hidden by the acting view
or found in the person's (27), autonomous refusal (28), nobody to ask and the bulk limit (29),
routing (30), View details before a deletion, with the deletion refused when the row's details
changed while the person decided (31), approval previews (32), and `read_history` by agent, person
and row, masked, with its refusals and audit (33). Scenario 41 names a row by words only the
screen's own search understands (`errands` finds errands by meaning under "By meaning", and its
Related field takes other errands by title, as a relation; a search
with "slowly" in it answers too late, for `test/agent-own-search.test.ts`). New scenarios can be added to the converter's extras or written directly as JSON.

`bun run test:agents` runs the three layers. `AGENT_SCENARIOS_OUT=<dir>` also writes each
scenario run as Markdown (`<id>.<channel>.md`: the prompt, every step with what the agent got
back, notifications, failures and the rubric), and `-t <text>` picks scenarios by name, for
example `AGENT_SCENARIOS_OUT=/tmp/runs bun test test/agent-scenarios.test.ts -t 09-watch`.

### Model evaluation

[`evals/agent-models/`](../evals/agent-models/README.md) measures models as the agent: a model
(local, served by oMLX) holds conversations through pi-durable with ToolBelt's MCP tools as its only
tools, against worlds from `createWorld` that run a pinned OnTrack release with seeded data and the
`kit` and `vault` fixtures (for its `meaning` cases, the OnTrack release that finds tasks by meaning,
with Retrieval allowed for it: `WorldOptions` `secrets` and `serviceGrants`). It grades answers with deterministic checks and an optional judge model,
and records speed, context and memory. It has its own dependencies and is not part of `bun test`
or CI, except its grading unit tests. `createWorld`'s `WorldOptions` (plugin folders, clock, host
version, data seeding) exist for it, and its approval timings for the View details tests; scenarios
use the defaults.

`TOOLBELT_MCP_INSPECTOR=1 bun test test/agent-mcp-conformance.test.ts` also runs the MCP
Inspector CLI against the shim. It needs the network for `bunx`, so CI doesn't run it.

The browser preview runs the same interface: `PREVIEW_AGENTS=1` starts it on, and its socket
lives in the preview's config folder unless `TOOLBELT_AGENT_SOCKET` is set. Unix socket paths
are limited to about 100 bytes, so use a short `TOOLBELT_AGENT_SOCKET` with long temporary
config folders.
