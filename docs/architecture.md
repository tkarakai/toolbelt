# Architecture

ToolBelt is a macOS application built with Electrobun: a Bun main process and WKWebView
surfaces rendering React and shadcn/ui. It hosts independent, prebuilt plugin packages.
Each enabled plugin runs in its own Bun process; plugins send declarative UI trees over
JSON-lines and do not inject browser JavaScript, HTML or React components.

## Ownership and source map

| Area | Implementation |
| --- | --- |
| App windows, menu, tray, shortcut, RPC and app updater | `src/bun/index.ts`, `native-popover.ts`, `hotkey.ts`, `updater.ts` |
| Keep awake: the `caffeinate` child behind the switch | `src/bun/keep-awake.ts` |
| Which view sent each plugin event, for its navigation | `src/bun/event-routes.ts` (the app and the browser preview) |
| Which plugin screen the person has open, for plugins that declare `in-view` | `src/bun/in-view.ts` (the app and the browser preview), `PluginHost.setInView` |
| Language & region: the Mac's values, the person's picks, formats, typed values, Settings → Language & region (capabilities `preferences`, `ui.typed-values`, `ui.date-styles`) | `src/bun/preferences.ts`, `src/shared/preferences.ts`, `formats.ts` (with `currencies.ts`, `regions.ts`), `src/ui/lib/preferences.ts`, `src/ui/LanguageRegion.tsx`, `src/ui/renderer/NumberFields.tsx` |
| Plugin processes, handshake, message bounds, restart and diagnostics | `src/bun/host.ts`, `owned-process.ts` |
| Package storage, verification, transactions and recovery | `src/bun/packages.ts`, `durability.ts` |
| GitHub release selection, downloads and source identity | `src/bun/plugin-github.ts` |
| Manager operations, update schedule and observable state | `src/bun/plugin-manager-service.ts` |
| Seed installation and declared image assets | `src/bun/seed.ts`, `plugin-assets.ts` |
| Plugin services: the broker, the person's permissions, Settings → Plugins → Services (capability `services`) | `src/bun/services.ts`, `service-grants.ts`, `src/shared/services.ts`, `src/ui/components/plugin-services.tsx` |
| Plugin secrets in the login Keychain (capability `secrets`) | `src/bun/secrets.ts`, `keychain-worker.ts`, `src/ui/renderer/SecretField.tsx`, `EnvironmentEditor.tsx` |
| Protocol, manifest/capabilities and runtime validation | `src/shared/protocol.ts`, `package.ts`, `validation.ts`, `rpc.ts`; agents' expected field values (`agent.field-expect`) in `expect.ts` |
| Action resolver: event payloads and the check of every person's event | `src/shared/actions.ts`, `PluginProcess.personEvent` in `src/bun/host.ts` |
| Change journal: every change made through a plugin's screens | `src/bun/journal.ts`, `PluginProcess.changeOf` in `src/bun/host.ts` |
| History: snapshots of plugin data in a store of pieces, restore, the History screen | `src/bun/history.ts` (when), `src/bun/history-store.ts` (the store), `src/bun/history-service.ts` (screen, restore, preview), `PackageManager.restoreData` in `src/bun/packages.ts`, `src/ui/History.tsx`, `src/shared/history.ts`, `PluginProcess.holdEvents` in `src/bun/host.ts` |
| Public author SDK and fake-host tools | `src/sdk/`, packaged by `scripts/build-sdk.ts` |
| Record facets and the link-policy reconciler (SDK only: no host message or capability) | `src/sdk/facets.ts` |
| Main window, popover, manager and renderer | `src/ui/App.tsx`, `Popover.tsx`, `PluginManager.tsx`, `renderer/` |
| Plugin development mode | `src/bun/development.ts`, `src/shared/development.ts`, `src/ui/Development.tsx` |
| Agent interface (MCP server, `toolbelt` CLI, Settings → Agent Access) | `src/bun/agent/`, `src/shared/agents.ts`, `src/shared/agent-tools.ts`, `src/cli/`, `src/ui/Agents.tsx`, `src/ui/AgentActivity.tsx`; see [agent-interface.md](agent-interface.md) |
| Remote access (phone/tablet over Tailscale) | `src/bun/remote-access.ts`, `remote-server.ts`, `peer-owner.ts`, `pairing.ts`, `tailscale.ts`, `web-push.ts`, `src/shared/remote.ts`, `src/ui/RemoteAccess.tsx`, `remote-client.tsx`, `lib/connection.ts`; see [remote-access.md](remote-access.md) |

Processes, Upkeep and SDK Explorer own their implementation, dependencies, UI definitions,
assets, data schemas and behavior tests in their respective repositories. The host has no
plugin business logic. App assembly downloads a hash-pinned, prebuilt SDK Explorer archive
through `scripts/prepare-seed.ts`; it never builds plugin source or installs plugin dependencies.
Terminal distributions belong to the Processes repository.

## Package boundary

The host accepts public GitHub repositories and release assets, or explicitly selected
local archives in [development profiles](plugin-development.md). A release descriptor binds repository, plugin ID, semantic
version, source commit, platform asset, byte size and SHA-256. The runtime manifest declares
package format, protocol, host/Bun/platform support, capabilities, screens, schema and assets.
The package carries a bundled entrypoint and any fully local helpers or dependencies.
No publisher install/build scripts execute during download or extraction.

Format version, protocol major, plugin version, SDK diagnostic version, host version and
managed-data schema are separate contracts. Package format is currently 1 and protocol 3.
Unknown required capabilities reject activation; optional capabilities require plugin-authored
fallbacks using the host's negotiated capability set. Compatibility is checked before the
installed plugin is disrupted. The host provides Bun; it does not install per-plugin runtimes.

Before execution, the host checks metadata, target selection, size, hashes, safe relative
paths and declared files. Extraction accepts bounded ustar gzip archives and rejects links,
traversal, duplicate entries, special files and unsupported metadata headers. Extracted bytes
are compared to the approved cached archive before activation, including enable and restart.
Source bindings prevent an unrelated repository from replacing an installed plugin ID.
Changed bytes under an already approved installed version require a different release version,
except local archives in a development profile.
Checksums establish byte identity, not publisher trust.

## Profiles and storage

The official profile is `~/Library/Application Support/ToolBelt`. ToolBelt Dev has its own
identity and profile. `TOOLBELT_CONFIG_DIR` selects an explicit app profile. Renderer preferences
are namespaced by profile as well as surface. Plugin development mode
(`TOOLBELT_DEVELOPMENT_PROFILE`) keeps its plugin state under `development/<name>/` with the
layout below and shares only `settings.json`; see [plugin-development.md](plugin-development.md).
A development profile's `profile.json` records whether it is sandboxed.

| Relative path | Purpose |
| --- | --- |
| `settings.json` | Host appearance, shortcut, whether the Mac is kept awake (`keepAwake`), the standby microphone (`standby`: plugins allowed, on battery too, a pause), remote access and agent access preferences, each plugin's icon color (`pluginColors`), and language and region (`preferences`: the person's picks and the effective values) |
| `agent.sock` | The agent interface's Unix socket while it is on (config folder, not the development profile) |
| `agent-audit.jsonl` | Every agent operation, append-only ([agent-interface.md](agent-interface.md)) |
| `journal/changes-<YYYY-MM>.jsonl` | Every change made through a plugin's screens, one file per month, append-only and hash-chained across files; `journal/changes.jsonl`, from before monthly files, is the first file (see "Change journal") |
| `history/<id>/` | Snapshots of the plugin's data folder: `pieces/`, `snapshots/`, `restore.json` (the latest restore) and, while one is taken, `staging/`; per-record history in `records.sqlite` (mode 0600, with its `-wal` and `-shm`) (mode 0700; see "History") |
| `services.json` | Which plugin may use which plugin's services, and the deletions providers still owe callers (mode 0600; see "Services") |
| `views.json` | The person's view (search, filters, sort, controls) of each plugin surface, saved by the host ([plugins.md](plugins.md#views)) |
| `window.json` | The main window's place and size, saved as it's moved or resized and used when it opens again; a frame that no longer fits the displays is brought back onto one or dropped for the default (`src/bun/window-frame.ts`) |
| `plugins/registry.json` | Source bindings, active selections, channel, enabled/removal/data state, history and update schedule |
| `plugins/packages/<id>/<version>-<hash>/` | Verified package files; plugins treat them as immutable |
| `plugins/staging/` | Incomplete package extraction; never runtime discovery |
| `plugins/candidates/` | Expiring pending-approval package leases |
| `plugins/transactions/` | Durable upgrade, restore and deletion journals and staged data |
| `plugins/leases/<id>/` | Live helper PID leases pinning package versions |
| `data/<id>/` | Current writable managed plugin data |
| `backups/<id>/<transaction>/` | Managed-data recovery snapshots |
| `cache/packages/<sha256>` | Verified archive bytes |
| `cache/icons/` | Finder icon cache |

Plugin secrets are not in the profile folder: they are generic passwords in the login Keychain,
one service per plugin, publisher and profile (`ToolBelt:<repo>:<id>`, plus `:<hash of the profile
folder>` outside the official profile), so ToolBelt Dev, `TOOLBELT_CONFIG_DIR` profiles and
development profiles never share items. The browser preview keeps them in memory unless
`PREVIEW_KEYCHAIN=1`. See "Secrets" below and [plugins.md](plugins.md#secrets).

Production discovery uses the registry, not loose plugin-folder scanning. No plugin stops the
host from starting: each installation record is validated on its own, and one that fails moves
to the registry's `invalid` map unchanged (it doesn't run, Settings → Plugins reports it, and a
valid record for the same id replaces it). A registry that can't be read at all reads as empty,
starts no plugins, is reported, and is never overwritten. A record for another plugin protocol
stays valid and installed so it can be updated; `requireProtocol` refuses it when installing,
packing or starting, and the plugin's screen and card say it needs an update. Recovery failures
and later stray errors are logged and reported rather than ending the host. Source files,
sibling repositories and shared `node_modules` are not runtime dependencies. The SDK exposes
`dataDir()`, `packageRoot()`, `payload(relative)` and `asset(name)` for the package/data split.

## Transport and rendering

The host starts a detached process with package-local cwd, selected environment values and
explicit profile/package/data/lifecycle variables, plus `TOOLBELT_AGENT_COMMAND` (the `toolbelt`
command for this ToolBelt's agent socket, for plugins that start an agent) and, in sandbox mode,
`TOOLBELT_SANDBOX=1` (`src/bun/sandbox.ts`; migrations and probes get it too, and it is never inherited
from ToolBelt's own environment: see [plugins.md](plugins.md#sandbox-mode)). It sends `hello`; the plugin replies with
its protocol/SDK/capabilities and explicit `ready`. No tree is published before readiness.
Surfaces are `screen:<id>` and, for floating plugins, `floating` (a window over
the main screen, `src/ui/Floating.tsx`), each rendered per instance: every person's
screen (window, popover, paired devices) shares the `person` instance, and agents open
`agent:…` instances with views of their own. Visibility produces `open`/`close` with the
instance (and the view to start from); actions, fields, search and sort produce `event` from
the person's instance once the host has checked it against that instance's tree (see "Action
resolver"), or from an agent's acting instance (`PluginHost.agentEvent`, below), and the host can
set an instance's `view`. The SDK owns each instance's
view (search, filters, sort, page controls) and reports the person's, which the host saves in
`views.json` ([plugins.md](plugins.md#views)), or reports a refused change (`view` with
`refused`), which the host logs and passes to listeners (`viewRefused`). Only the person's
instance's trees reach the web views and remote clients, except the Mac window while its page is
hidden (covered, minimized, the screen locked or asleep): it reports `viewHidden`, gets no trees
until shown (WebKit holds a hidden page's work, so they would pile up and play back), then opens
its surfaces again for current trees. The popover keeps receiving them. Toasts carry the main
process's send time (`at`): the window skips one whose time has passed and, shown again, ends
those that outlived it, since sonner holds a toast's time while its page is hidden. Rows whose drawers the plugin sends
only when asked (`lazyPane`, `ui.lazy-panes`) are asked for per instance with `panes`
(`PluginProcess.setPanes`): each web view and remote client is a source (`view:<n>`, its tables'
selected rows and their neighbours, sent by the `panes` RPC request and dropped when it closes
the surface or goes away) and agents are another (`agent`, `AgentCore.withPanes`); the plugin
gets their union, at most `PANE_ROWS` per table, again after an `open` or a restart, and only
when it changed. `snapshot` hands agents trees whose `tags` keys list their catalog's values
(`ui.catalog-values`, `withCatalogValues`, made once per tree). Protocol 3 is the only one the host
accepts. The plugin's hello carries its declarations (views, and the action and form ids its
trees may use, with their effects), replaced by `declarations` messages. Plugin messages include
complete render trees, badges, toasts, clipboard requests, screen navigation and event results.
stdout is protocol only; stderr is diagnostic output.

**Voice** (`ui.voice`, [plugins.md](plugins.md#voice)). A view's `voiceStart` request (the person
tapped a composer's microphone) reaches `PluginHost.voiceStart`, which opens a session when the
plugin declares the capability, is running and its person tree shows that composer with `voice`; the
plugin gets `voice-start`. One session per plugin: a session already on moves to the view that
tapped (the plugin hears `voice-stop` with `person` first, and the view that held it `voice-end`
with `why`, "Talking moved to <device>"). An unmuted session that gets no `voiceAudio` for
`VOICE_SILENT_MS` (30 s; devices send a chunk every 60 ms) ends as `lost` the same way, since its
view kept it open without sending audio (a hidden window, a page the browser froze), and so does a
session left muted for `VOICE_MUTED_MS` (10 minutes). The renderer holds a screen wake lock while
talking and lets it go while muted.
`VoiceRoutes` (`src/bun/voice-routes.ts`, used by the app's `index.ts` and the browser preview)
records the view that started it: only that view's `voiceAudio`, `voicePlayed` (times moved onto
the Mac's clock) and `voiceStop` reach the plugin, and the plugin's `voice-audio`, `voice-duck`,
`voice-flush` and `voice-end` go to that view alone, as `voice` messages. Every view hears `held`
when a plugin's microphone is taken or released, and a remote view or preview tab that connects
later hears where each is held (`VoiceRoutes.replay`). A view that closes or disconnects stops its
sessions (`lost`); a plugin that stops, fails or exits ends its session for the view. The renderer
(`src/ui/lib/voice.ts`) captures 16 kHz PCM16 through an AudioWorklet in 60 ms chunks and plays
the plugin's clips through Web Audio. `src/ui/lib/microphone.ts` opens the microphone, always on a
new `AudioContext`: an iPhone that locked can leave the old one saying it runs while it processes
nothing. `MicWatch` notices an unmuted microphone with no frames for 2 s (`STALLED_MS`); it's
opened again once, and then the session ends as `lost` with a toast. `src/ui/renderer/voice.tsx` draws the microphone button and
the voice strip. Microphone audio is never logged; the diagnostic log shows a chunk's length.
The voice link (`?voice`, `src/ui/VoiceLink.tsx` with the rules in `src/ui/lib/voice-link.ts`)
starts a browser's conversation without a tap where the browser allows it, and otherwise asks for
one (remote-access.md, "Talking from the Lock Screen").

**Standby microphone** (`ui.voice-standby`, [plugins.md](plugins.md#a-call-word)). Listening for a
call word needs no window.
`native/standby-mic.m` is a small helper process that opens the microphone. It isn't done in ToolBelt's
own process because `bun` is signed with the hardened runtime and without the microphone entitlement,
which macOS can refuse. `scripts/build-native.ts` compiles it (`bun run native`, part of every app
build), and it ships as `Contents/Resources/app/native/standby-mic`. It writes JSON lines: `facts`
(lid, power, lock, permission, inputs, other apps with a microphone open) whenever they change, and
60 ms chunks of 16 kHz PCM16; it takes `open <uid>` and `close`, decides nothing, and ends when its
input closes, so it never outlives ToolBelt. `standby-mic facts` prints them once and opens nothing.

`Standby` (`src/bun/standby.ts`) keeps what plugins asked for and what the person allowed (`standby`
in `settings.json`: `allowed`, `battery`, `pausedUntil`), and applies the rules in
`src/shared/standby.ts`. The helper runs only while an allowed plugin asks and nothing is paused, and
its microphone is open only in the state `listening`. It uses the Mac's own microphone with the lid
open, else a wired one, never Bluetooth, virtual, aggregate or iPhone ones. A microphone that gives
only zeros for 6 s (macOS withholds it that way) is `no-sound` and tried again after 30 s.

`PluginProcess` turns the audio into standby sessions, which aren't the plugin's voice session: a
person can start talking anywhere meanwhile. `voice-call` is taken only from the session listening
now with no conversation on. `openCall` (`src/bun/index.ts`) then picks the view: the main window when
ToolBelt is the front application, else the call panel, a non-activating window at `#call`
(`src/ui/Call.tsx`) made as soon as a plugin may listen. A conversation within 15 s, on the Mac or
the device that heard the call, is `called`. Its first audio ends the standby session, and standby waits until it's over. Standby audio is
neither logged nor in the diagnostic log.

ToolBelt shows it itself, so a plugin can't listen unseen: the ear beside the menu bar icon while the
Mac's own microphone is open (`showTrayImage`; the pictures come from `bun run icons`), the popover's
row and Settings → Listening (`src/ui/Standby.tsx`), and in the window the ear beside the plugin's
composer (`src/ui/StandbyHere.tsx`), the same on the Mac and on a paired device. `standbyEar`
(`src/shared/standby.ts`) decides what it says there: this device listens (filled, swelling with the
sound), another one does (a tap brings it here), it waits for a conversation, a tap starts it, or it
can't and says why. A line above the composer says so for a few seconds when that changes or the
window opens while a device listens, and a closed window's sidebar item, or a phone's round button, has
an ear too. The Mac's level goes to its own window only, as tenths and only when it changes
(`standbyLevel`). Paired devices can't pause or allow the Mac's microphone; `resume` on the Mac also
takes listening back from a device.

A paired device can stand by in the Mac's place (`standbyListen`, `standbyAudio`, `standbyStop`,
`standbyEnded`; one device at a time). The person's tap there allows the plugins it named for as long
as it listens, in memory only, and the Mac's microphone and helper close meanwhile. The Mac's lock,
power and pause don't hold it back, but pausing or disallowing on the Mac ends it. So do 10 s without
audio, and 20 s in which none of its plugins asks (they, or ToolBelt, may have restarted). On the
device (`src/ui/lib/voice.ts`, `src/ui/StandbyHere.tsx`) one microphone serves standing by and
conversations: a call opens the conversation on that page, and the same stream becomes its audio, so
it needs no tap and loses nothing. A browser hears only while its page is in front and the screen is
on, so the page holds a wake lock, goes dark after a minute untouched, and stops when it's hidden,
with **Listen again**; it can't resume by itself. After a lost connection it asks again.

**The screen in view** (`in-view`, [plugins.md](plugins.md#the-screen-in-view)). The main window
and each paired device send `inView` (`reportInView` in `src/ui/lib/store.ts`, from `App.tsx`)
with the plugin screen their main area shows, or nothing for ToolBelt's own pages; the popover
never does, and a reconnecting client says it again. `InViewRoutes` (`src/bun/in-view.ts`, used by
`index.ts` and the browser preview) keeps one per view and takes the view used last: the one that
last reported or sent a plugin an event (`used`, before the event reaches the plugin), falling
back when a view closes. `PluginHost.setInView` resolves the ids against the manifests (unknown:
none) and `PluginProcess.sendInView` sends `in-view` to running, active processes whose manifest
declares the capability, when it differs from what that process was last told; a process is told
again after every `ready`. Probes are told nothing. Only ids and names leave the host, never a
tree. Agents over MCP aren't told what is in view.

**Event ids and results.** `PluginHost.event(plugin, surface, name, payload, actor)` returns the
id it gave the event (null when the event was refused). The actor is `{ kind: "person", via:
"window" | "popover" | "remote", device? }` or, for an agent, `{ kind: "agent", client, session,
mode }`; the event message carries `id` and `origin` (and `agent`, the client name, for an agent). `PluginProcess`
keeps each event it sent with its actor until its `result` arrives or `LIMITS.resultMs` (10 s)
passes, then once tells listeners `settled` with `{ id, plugin, surface, name, actor, outcome,
error?, data?, change? }`: `ok`, `not-handled`, `error` (a handled event with `error`, or a result the host
refused, such as data over 64 KiB) or `no-answer` (including events a stopped or restarted
process never answered). `change` is what the event may have changed, taken when it was sent (see
"Change journal"). A late or unknown result is logged and ignored. Toasts, clipboard and
navigation carry the event the plugin was handling (`event`); listeners get it with its actor.
A `navigate` with `plugin` (`navigate.plugins`) names another plugin's screen: `PluginHost`
checks that plugin is running here and declares it (`screenOf`), and the listener gets the target
plugin's id. The host honors navigation only for a declared screen, tagged with an event it sent within
`NAVIGATE_GRACE_MS` (10 s), once per event; untagged navigation is ignored. `index.ts` records
which view sent each event (`EventRoutes`) and sends navigation back there: a paired device's
connection navigates that device only, the window and popover navigate the main window, reusing
window navigation and the selection handoff. The browser preview routes to the tab that acted.
An agent's event is routed by its tag through `personRouting` (`src/bun/agent/index.ts`), used by
`index.ts`, the preview and the scenario harness alike: its navigation never moves the person's
screens, its clipboard text never reaches the Mac clipboard, and its toasts reach the person only
for `write`, `external` and `destructive` actions, as from the agent (the toast RPC's `source`);
the agent gets all of them in its result. Untagged toasts and clipboard text go to the person.

**Agents' events.** `PluginHost.agentEvent(plugin, surface, instance, name, payload, actor,
approval)` sends an agent's event on one of its own instances of a screen, never the person's
instance, a `floating` surface, a line's button (surface "lines"), `select` or `reorder`. It checks the event against that
instance's current tree (`checkEvent`), refuses actions and forms declared `agent: false`, fields
declared `fields.<id>.agent: false` and secret fields, and records `approval` (`none`, `grant` or `once`) in the event's change for the
journal. It returns the event's id or why it refused; the agent core resolves, approves and
re-resolves before calling it (see "Agent interface"). `PluginHost.declarations(plugin)` gives the
core the plugin's action and form declarations.

**Approval previews.** `PluginHost.preview(plugin, surface, instance, name, payload, actor)` asks
the plugin to describe an agent's event before the person is asked (an action declared
`preview: true` that the instance's tree offers): it sends a host `preview` message and resolves
with the plugin's `preview` answer (`text`, `summary`, `marks`, `unavailable`), or `{ failed }` after
`PREVIEW_MS` (2 s), when the plugin stops, or when its answer fails validation (that costs only
the preview, like an oversized result). Nothing is journaled. The SDK runs `onPreview` with
effects ignored (`invalidate`, `badge`, `toast`, `copy`, `navigate`, `declare`, secret writes).

**Tag searches.** `PluginHost.tagSearch(plugin, surface, catalog, query)` (the `tagSearch` RPC,
from a person's picker over a catalog with `search`, capability `ui.tag-search`) sends a host
`tag-search` message for the person's instance, only when that tree shows the catalog with
`search`, the plugin's SDK has the capability and the trimmed query is 3–200 characters. It
resolves with the plugin's `tag-search` answer (`values`, `label`, `note`), keeping only values the
catalog details when the answer comes, each once, at most 20; or null: not asked, nothing to add,
no answer within `TAG_SEARCH_LIMITS.ms` (2 s), the plugin stopped, or the answer failed validation
(that costs only the search). It is not an event: nothing is journaled, checked by the action
resolver or snapshotted. The SDK runs `onTagSearch` outside its event queue, as it does service
calls. The renderer (`RichPicker`, `useTagSearch` in `src/ui/renderer/fields.tsx`) asks once the
typing rests 250 ms, keeps the last 20 answers while the picker is open and never shows an answer
for a query the person has changed (`searchedSection` in `pure.ts`).

The host validates every message, tree and host action payload. Limits include a 4 MiB frame,
32 levels, 50,000 tree values/nodes, 120 messages and 16 MiB per second (and 8 more messages for each message the host sent the plugin in that second and the one before, `LIMITS.messagesPerHostMessage`: answering many events, as a batch of an agent's changes sends them, isn't a flood), 30 renders per second per instance (every open view re-renders on an invalidation),
100 voice messages per second (their own budget) with base64 audio chunks of at most 64 KiB,
and 64 KiB bounded log handling. Handshake and prepare deadlines are 10 seconds; migration
completion is bounded to 60 seconds. Archive limits are 64 MiB compressed, 256 MiB expanded
and 10,000 entries. `src/shared/package.ts` is authoritative for limits.

Crashes use bounded backoff and eventually leave the plugin failed. Invalid protocol and
rendering failures are contained per plugin; host settings and other plugins remain usable.
The first failure is the reason a plugin shows and logs (`PluginProcess.fail`): the message that
fails it ends the read, so later lines of the same read (a `ready` right after a refused
declaration) aren't handled, a queued startup message that fails it on `ready` ends its start, and
anything reaching `fail` once it is failed or stopping is only logged. An invalid render tree from a running plugin for a declared surface is contained to that
instance of the surface: `PluginProcess.rejectRender` logs it, replaces the tree with a host
error tree, and `snapshot` reports `error` with no tree until a valid render arrives. A tree that
uses an action or form id the plugin didn't declare (`undeclared` in `src/shared/actions.ts`) is
rejected the same way; a toast whose button isn't declared is shown without the button.
Owned process groups receive graceful termination followed by a bounded forced stop. Parent
exit alone does not establish descendant exit. Observed jobs and independently launched
terminal sessions must not belong to a plugin-owned process group.

`Render.tsx` maps nodes into shared components. `SafeRender`/`Boundary` contain component
failures. Typing, selection, scroll, column sizes and zoom stay in the renderer for immediate
feedback; plugins receive meaningful events. Group summaries can bind to a table column key and share its cells, alignment and visibility.
Actions with `menu` render as split buttons. Their alternatives also appear in row menus and
answer row shortcut keys. Pages can place segmented controls beside search; options support hover/focus explanations,
and selection is immediate in the renderer before the field event reaches the plugin.
Forms add `textarea` (with a CodeMirror editor that styles Markdown as typed), `datetime`,
`color`, `combobox` and `tags` fields in `renderer/fields.tsx` and `renderer/DateTimeField.tsx`;
values commit on blur or pick, once: ↵ or ⌘↵ and the blur that follows send one `field` event
(`useCommit`, pure.ts `freshCommit`). The date picker's reading of typed dates and times, month grid
and wording are pure code in `renderer/datetime.ts`. `renderer/OptionsField.tsx` draws the
`options` list editor; it keeps row identity across renders (by key, or by text until the
plugin keys a new item) so focus survives and moves animate, and it picks new items' colors with
`shared/hues.ts`, which the SDK also exports. `renderer/RecurrenceField.tsx` draws the
`recurrence` field: its popover edits a draft rule (preset or built with controls, the
builder's pure parts in `renderer/recurrence.ts`), or one of the field's `choices` that aren't
rules, and sends it once on close; the rule's checks,
expansion, wording and typed reading are `shared/recurrence.ts`, which validation, the agent
tools and the SDK share, so a plugin schedules with the same code the preview uses.
`renderer/Timeline.tsx` draws `timeline`
nodes with roving focus and in-place entry editing; an edit ends once (pure.ts `editSession`),
so ⌘↵ and the editor's blur send one `edit` event and Esc none. `renderer/compose.tsx` holds the Markdown box
that sends on ⌘↵ and cancels on Esc, the `composer` node and the inline Markdown field. The CodeMirror
editors live in `renderer/editor.tsx` and xterm.js in `renderer/Terminal.tsx`; both are lazy chunks
loaded on first use, behind same-size placeholders, to keep the main bundle small. A row's
`pane` renders in the drawer (`RowPane` in `Render.tsx`) under a `PaneRow` context that adds
`rowId` to its events and draws cards as sections; inline forms get their text-like controls
from `[data-inline-form]` rules in `index.css`. The table ignores keys from inside the drawer
(`[data-inspector]`), whose Esc hands the keyboard back to the table.
**Read-only mode** (`renderer/read-only.tsx`) draws plugin content to look at, not to use: an
approval's View details (`ReadOnlyDetails` in `Render.tsx`, docs/agent-interface.md, Approvals)
renders a kept row drawer (`pane`, else `RowDetails`) or dialog with the same components. Its
`emit` does nothing, and `withoutActions` first takes every action out of the content: tables'
row and bulk actions, drag and ↵ action, cards', list items' and detail items' actions, a list's
and a tags field's `open`, a timeline's edit and entry actions, composer nodes, and `addOnly` tags
fields (only an Add button), with a form they leave empty. Components consult the `ReadOnly` context
for what remains interactive. Forms and page controls render inside a disabled fieldset (`Frozen`),
so their values show but nothing takes input or editing focus. A disabled fieldset doesn't stop
component handlers (the web view can still deliver `pointerdown` to a disabled button, on which Radix opens
selects and menus), so `Frozen` also stops pointer, mouse, click and key events aimed at a disabled
control in the capture phase, and selects and choice menus get Radix's own `disabled`.
`[data-read-only]` in `index.css` undoes the disabled fading, takes pointer events (and hover
highlights) off disabled buttons and hides select and combobox chevrons. Fields draw only their
values: tags as plain pills, options without grips, remove buttons or Add row, and no clear
buttons, duration presets or focusable duration parts, secret Replace/Remove or environment
Add/Remove. Markdown fields render as formatted text instead of their editors, and composers draw
nothing. Sensitive and secret fields stay masked
as everywhere. Presentation stays live: collapsing cards, "Show all", list and timeline focus,
copying a value and scrolling. Every read-only value (a text, select or textarea control, a
Markdown field) is drawn at one size and line height at every width (14/20 px,
`[data-read-only-details]` in `index.css`), since none of them takes focus. **Marks** (the
`Marks` context, given by `ReadOnlyDetails` from `ApprovalDetails.marks`) are what a preview, or
ToolBelt for a fill, says the change does there: form fields (`Marked` around the control), details
items, list items, timeline entries, table rows and cells set `data-mark` (`index.css` draws the
outline, or a removal's strike-through) and add a `MarkNote` with the kind and `from → to`; the
approval's panel lists marks on the whole item above it. Collapsed-card state is keyed by the approval
(`SurfaceContext`), apart from the screens'. It doesn't use `inert`, which would stop scrolling
and collapsing.
Tables can declare `sections`, nested up to `MAX_SECTION_DEPTH` levels, mark rows `unread`, send
`select` once the selection rests 400 ms, and let people drag rows between sections.
`shared/sections.ts` places a row whose group names a nested section under its ancestors
(`[top, …, id, …]`), for both the renderer and the selection handoff. The drag logic (where a
drop lands, which drops change nothing, the optimistic move shown until the next tree) is pure
code in `renderer/pure.ts`. When a row moves into a collapsed group, that group's header flashes
(`tb-received`) instead of the row vanishing; refreshes right after a view control don't count.
Checked rows (bulk actions) follow the same placements (pure.ts `pruneChecked`): rows that leave
the table, or that the tree moves into a collapsed group, are unchecked; rows hidden by a group
the person collapsed stay checked, and the bulk bar counts them as hidden.
Arranged filters (`Filter.group`) render as one `FilterRow` in the page toolbar: the sequence
logic (divider, toggling, stepping, dragging, the depth refusal) is pure code in
`renderer/pure.ts`, and the row slides filters to their new places (FLIP), keeping focus and an
open menu with the moved filter. With `reorderOnto`, rows at any depth drag and the middle of a
row is an `onto` target; `Row.context` rows are dimmed, uncounted and pass selection to the row
they stand for, unless the table's `contextSelect` keeps it: then `DataTable` rewrites `rowId`
in their events (`emitAction`, `select`) and `reorder`'s ids (pure.ts `reorderPayload`) to that
row, and `TableRow`'s `echo` tints the
selection's other copies. `Row.dot` and the unread dot share the leading slot; dots that don't
fit sit absolutely to its left, in the indent. Below `NARROW_TABLE` (480 px of table width) groups
nest by pure.ts `NARROW_INDENT` instead of `INDENT`, and a table none of whose rows needs the slot
(pure.ts `usesRowSlot`) leaves it out (`TableRow`'s `slotless`), with the first column header's
matching inset. Both drawers (`RowPane`, `RowDetails`) show the
row's actions in `ActionDock`, fitted to the drawer's width by pure.ts `fitDock` from widths it
measures once per set of actions; `paneButtons` no longer changes anything. Rich tag pickers
(`RichPicker` in `fields.tsx`) read the page's `tagCatalogs` through the `TagCatalogs` context and
order their rows with pure.ts `pickerSections`. The `choice` control is `Choice` in `Render.tsx`.
Action keys may carry `alt+`/`shift+`; `keyNames` reads the physical key because ⌥ changes the
typed character on macOS. Open action menus (row ⋯, drawer ⋯, split-button alternatives) run an
action from its key in their own `onKeyDown` (`menuActionForEvent`), preventing Radix typeahead
only for matching keys; actions with targets switch the menu to its "which one?" view.
Tables lay out declared column widths with fixed table layout; people resize and reorder
columns by dragging headers, and the renderer saves those choices per plugin table. Resizing
drags the boundary between two columns: the columns to its right pay for the change and
columns to its left stay put. The details drawer's open state is a per-plugin renderer
preference toggled from the pane header (`PaneActionsContext` gives renderers that slot).
`renderer/pure.ts` contains testable layout
rules, including column layout and ordering. Themes use separate selection tokens and enforce AA contrast. Toasts have their own fill (`toastTokens`: the card color tinted with the theme's `group` hue, a hairline of that hue, AA body and secondary text) so they stand out from the page and its cards. Drawer sections (`data-drawer-section`: a pane's titled cards, a row's detail groups) use `DRAWER_SECTION_TITLE` (14 px semibold, body color); index.css owns the room between them inside a `data-drawer-body`, centering a rule faded at both ends above each section that follows other content (tighter between closed collapsible sections; an Add button form leading the sections it adds to, `leadsSection`, takes the rule above itself). Motion is 200 ms easing
out, with shorter exits and global reduced-motion support; continuously changing values do
not animate. `renderer/row-motion.ts` animates the rows of tables, lists and timelines
whoever changed them: moved rows slide over 300 ms (FLIP, carrying
on from where an interrupted slide had them), new rows fade in over 300 ms and removed rows fade
out in place over 200 ms before the gap closes. A dropped row slides from under the pointer;
rows hidden by collapsing go at once while the rest slide. Changes of view stay instant: sort
changes, refreshes within 600 ms of typing in a field outside dialogs or of using a
`data-view-control` (search, filters, segmented controls, column headers), the first paint,
reduced motion and refreshes that remove more than 30 rows. On touch screens `renderer/row-swipe.tsx` slides a swiped row's cells aside (their `translate`, leaving the row's transform to row motion) to reveal the row actions marked `swipe`, drawn over the row in the table's scroller ([remote-access.md](remote-access.md#touch)). Native popover positioning and lifecycle live in `native-popover.ts`.

On the desktop the pane header (`PaneHeader` in `App.tsx`) is tinted (`--pane-chrome`) and draws its
bottom line as an inset shadow, so a child can paint over it. The icon and name sit on a darker
plate (`.pane-plate`) that carries the header's leading inset. A plugin's header screen tabs are
`TabsList variant="folder"` with `HeaderTab` triggers: the list measures the active tab and slides
one shape under it (page-colored, rounded on top, flaring into the header's line, with a `--group`
line under the name), and an inactive tab shows a neutral line on hover (`index.css`, "Folder
tabs"). Phones keep the plain bordered header; segmented controls and in-page tabs keep the
default `TabsList` look. Every tab group moves one selection shape to the chosen tab rather than
filling the tab itself (`lib/sliding-thumb.ts`; `index.css`, "Sliding selection"): `TabsList`
(a fill, or a line in its line variant), `TabSidebar` and `MobileTabBar`. A tab in these groups
sets its text color when chosen, never its background.

The sidebar's header holds the title bar's controls: the sidebar button, ToolBelt's icon and name
as far as the sidebar's width allows, and Back and Forward at its right edge (`.title-controls` in
`index.css`).
Collapsed, the same elements reach over the pane's header, whose name starts after them, so the
sidebar button stays where it is. They start at a fixed pixel offset, as the window buttons don't
scale with the app's zoom. The title bar's height does: the page reports it (`WindowButtons` in
`App.tsx`, message `titleBarHeight`) and the main process centers the window buttons in it
(`placeWindowButtons`, `shared/window-buttons.ts`), again after each resize. A narrow window and a section focus put the buttons in the pane's
header instead, as the sidebar is a sheet or hidden there.

The sidebar's tools and the popover's row list plugins with a content screen (`inToolsList` in
`shared/protocol.ts`); a pane's tabs are its content screens only, and none show for a single
one. Settings screens (`role: "settings"`, [plugins.md](plugins.md#screens-and-their-roles)) are
entries under Plugin settings in Settings' `TabSidebar` (`PluginSettings` in `App.tsx`; section
`plugin:<id>[:<screen>]`, `lib/plugin-settings.ts`). `go`, `show` and a hash effect send a route to
a settings screen, or to a plugin with only those and no floating window, there instead
(`settingsRedirect`). On Settings, `ToolbeltPage` reports the shown plugin settings screen to
`in-view` itself; App reports for every other page. The sidebar's Settings cog carries a danger
dot while a plugin that lives only in Settings has crashed.

Plugin navigation order is a profile-scoped renderer preference shared between the sidebar and
popover through local storage events. Dragging previews placement locally and saves on drop;
new plugins append to the saved order, which also determines numbered navigation shortcuts.
The popover is one sheet of [lines](#lines) over a row of tool icons (`Popover.tsx`,
`components/lines-sheet.tsx`). Its native window is as wide as the sheet and as tall as its
content, up to `POPOVER_MAX_HEIGHT` and the work area (`shared/popover.ts`); past that the sheet
scrolls. Keyboard: Tab and ⇧Tab cycle, wrapping at both ends, through the header's controls, the
list of lines (one stop, `LinesSheet` with `keyboard`: DOM focus on the list, the selected line as
`aria-activedescendant`), an open line's buttons and the tool row (one roving stop, ←/→ and
Home/End). Focus shows in exactly one place: a control's ring (the buttons' `ring-3`, the tool
icons included) or the selected line, which is highlighted only while the list has focus, never
otherwise. In the list Up/Down and Home/End move (each group's "+N more" is a stop too; Enter or
Space shows the rest and selects the first of them), Right or Space opens the selected line, Enter
opens it and then presses its main button, ⌘Enter shows it in its tool, Left or Escape closes it.
Up/Down from any other control return focus to the list where it was; Escape closes an open line
from anywhere, then the popover. ⌘G regroups for the moment, ⌘O opens the main window, ⌘Z undoes
the last line handled, and a tool's letter or number focuses its icon. Inputs, dialogs and menus
retain their own keys.

A plugin's icon takes the color the person chose for it in its details in Settings → Plugins
(`settings.pluginColors`, set with `setPluginColor`; `src/ui/lib/plugin-icon.tsx`) wherever the
plugin shows: `PluginTile` fills its square with the hue's strongest shade but one
(`--shade-<hue>-3`) and turns the icon that shade's AA text color (the popover's tool row and
lines, Settings, Agent Access, History, a screen's header); `PluginGlyph` colors the icon's strokes
with the hue's text tone (sidebar, popover group headings, Popover settings). Without a color both
look as they always did.
Popover entrance animations hold their initial pose until two renderer animation frames
after showing, avoiding hidden WKWebView animation-clock advancement.
A tool's icon opens the main window on that tool. A line's link and a `leaves` button's
`navigate` carry the line's id to the main screen, where matching list/table items are selected and
scrolled into view, opening ancestor rows/groups where needed. Handoff is delivered to both
existing and newly created windows; it applies once after a matching tree arrives. Manual
navigation or input cancels a pending handoff. It does not dispatch a plugin action or infer
item identity from labels. One profile-scoped selected item per plugin is
shared between the person's views through local-storage events and a host message
relay (hidden native WebKit views also refresh on focus/show). Collections map
that stable ID into their own tree; an unavailable item has no visible selection there but
does not clear the other surface's selection. Explicit clears propagate to both surfaces.

The main window keeps a page history (`src/ui/lib/page-history.ts`, wired in `App.tsx`): every
route it arrives at (a plugin's screen, Settings, History, For you) is a step, however it got
there, and a `navigate` or handoff to another item on the screen already shown is a step too.
Choosing an item where you are is not: a step records the plugin's shared selection when the
window leaves it (read before a handoff overwrites it), and moving back or forward writes that
selection back and hands it off, so the screen shows that item again. Moves skip steps whose
plugin no longer has content screens; Settings pages keep their own Esc return (`before`).
The title bar's Back and Forward buttons (`PageNavButtons`), ⌘[ and ⌘] outside text fields and
overlays, and the mouse's side buttons move through it. It holds 50 steps in memory for the
window's life, apart from the browser's own history, which touch screens don't add to. In a
narrow window the buttons are in the page's header and show only when there is somewhere to go
(`NarrowPageNav`; [remote-access.md](remote-access.md), "Renderer adaptation"). There a tool's tab list is a
step of its own (a page without a screen), and crossing the narrow width replaces the step
(`replace`). A step left by a jump from an open details sheet keeps `details`, so Back opens the
sheet again.
Each change is timestamped. A relayed copy or storage event older than the view's current
selection is ignored, so late or out-of-order deliveries can't move the highlight back.
Only the view that made a change saves it to storage. Hover selects an item only when the
pointer itself moved. Mouse events WebKit synthesizes when content shifts under a still pointer
repeat the last coordinates and are ignored.
Fresh plugins begin unselected; legacy main-window selections can seed the shared model.
Keyboard pane/collection focus remains independent of item selection. Command+Enter has
no popover binding or hint.
UI preferences use independent local-storage entries (with legacy aggregate reads), so main
and popover saves cannot overwrite each other's unrelated selections.

Plugin images use namespaced `asset:<id>@<version>/<name>` references resolved only through
the manifest's asset map. The host bounds image bytes, checks supported image content and
rejects unsafe SVG content. Lucide names (current names and Lucide's aliases, which
`src/ui/lib/lucide.ts` resolves) and Finder `app:`/`file:` icons are also supported.
Assets cannot supply executable webview code.

## Language & region

ToolBelt owns the person's language and region preferences (`Preferences` in
`shared/formats.ts`; authoring in [plugins.md](plugins.md#language--region)): region format,
clock, first day of the week, measurement system, time zone, default currency and language
(English only; the setting exists, plugin text isn't translated).

- **The Mac (`bun/preferences.ts`).** `readMacPreferences` runs `defaults export -g -`, which
  only reads, and `macPreferencesFrom` (`shared/preferences.ts`) takes `AppleLocale` (its region
  and `rg`, `currency`/`cu`, `ms`, `fw`, `hours` keywords), `AppleFirstWeekday`,
  `AppleMeasurementUnits` with `AppleMetricUnits`, `AppleICUForce24HourTime`/`12HourTime`, and the
  system time zone. A key the Mac doesn't set is left out, so it comes with the region.
  `TOOLBELT_MAC_PREFERENCES` (JSON) stands in for the Mac in tests and the preview. ToolBelt never
  writes the Mac's defaults.
- **Effective values.** Each preference is the person's pick, else the Mac's, else the region's
  (`effectivePreferences`). `PreferencesService` reads the Mac at start, once a minute and when
  Settings → Language & region opens (`setPreferences({})`), saves the picks and the effective
  values in `settings.json` (`preferences`), and on a change calls `PluginHost.setPreferences`
  and broadcasts `settingsChanged`. Until the first read, the values saved last time stand.
  Settings offers each choice's default as "Same as Mac (…)" (`followingMac`), or "Same as region
  (…)" for a region-derived value the Mac doesn't set while the person has picked a region
  (`followingRegion`).
- **Plugins.** A plugin whose manifest declares `preferences` gets them in `hello` and a
  `preferences` message on each change (deduplicated per process; a restart gets the current ones
  in its hello). Others are told nothing.
- **Formats (`shared/formats.ts`).** One implementation for the renderer, the host's agent text
  and the SDK: ToolBelt's own tables (`currencies.ts`, ISO 4217 code, name, decimals and
  symbols; `regions.ts`, grouping, decimal mark, money placement, date pattern, clock, week start,
  measurement, currency), not `Intl`, so output is the same on macOS and Linux. `Intl` is used
  only for a time zone's wall clock. The region decides the number and date; the currency only its
  symbol and decimals. Parsing (`parseMoney`, `parseNumber`) is exact: minor units are built from
  digits, never by float multiplication.
- **Typed values.** With `ui.typed-values`, a plugin's tree may hold `{ typed: … }` values at the
  text positions `validation.ts` lists (`display`). The host keeps them in the trees it forwards;
  the renderer formats them (`formatTree`, cached per tree and preferences in `lib/store.ts`), so a
  preference change redraws every screen without a round trip. Agents' copies
  (`readable` in `host.ts`, cached per tree and preferences) replace each with `agentTyped`:
  formatted, then the plain form in parentheses. Hosts without the capability make the SDK
  format trees itself.
- **The renderer's own dates.** `ui/lib/preferences.ts` holds the effective values (from
  `settings`, kept in localStorage for the next first paint); `lib/time.ts`, `shared/time.ts`,
  `renderer/datetime.ts` and `recurrence.ts` format History, timelines, conversations, the date
  picker (its week starts on `firstDayOfWeek`) and Settings' own times by them, never by the
  WebView's locale. Components showing times subscribe through `usePreferences` or `useNow`.
  Relative wording ("Today", "Yesterday") uses the preference's time zone; date fields' values
  are wall-clock strings and aren't shifted.
- **Date styles.** `DateStyle` adds `day`, `weekday` and `month` to `short`, `medium` and
  `long` (capability `ui.date-styles`); for hosts without it the SDK formats values in those
  styles (`formatNewerDateStyles`) and leaves the rest typed.
- **"Today" in plugins.** The SDK passes every preferences message to `setLocalPreferences`, so
  `localPreferences()` (the default for format helpers, `localToday`, `stamp` and `reconcile`)
  is the person's preferences, time zone included, not the plugin process's own; `ctx.today()`
  is `localToday(ctx.preferences)`.
- **Fields.** `money` and `number` fields (`renderer/NumberFields.tsx`) parse on blur or ↵ by
  the region; `actions.ts` `valueFits` checks agents' values (exact keys, allowed currency,
  range) before the plugin hears them.

## Keep awake

The switch in Settings → Remote Control (`setKeepAwake`, saved as
`settings.json` `keepAwake`, off by default) runs one `/usr/bin/caffeinate -i -s -w <ToolBelt's
pid>` while it's on (`src/bun/keep-awake.ts`): no idle sleep, and on power no system sleep. The
display may still turn off, and a closed lid still sleeps the Mac. `-w` ends the child with
ToolBelt even after a crash; quitting stops it, and one that ends by itself is started again after
30 seconds. The browser preview only keeps the switch, without `caffeinate`.

## Lines

Lines are what plugins have for the person right now (capability `ui.lines`, `Line` in
`shared/protocol.ts`, authoring in [plugins.md](plugins.md#lines)). A plugin pushes its whole set
with a `lines` message whenever it changes; nothing polls.

- **Host (`PluginProcess`).** `checkLines` keeps the lines that fit (limits in `LINE_LIMITS`,
  long text cut) and logs the rest; `offeredLines` then drops buttons whose action isn't declared
  or is declared `destructive`, and a `screen` the manifest lacks. That runs again when the
  declarations change. `PluginInfo.lines` carries the result to every view, only while the plugin
  runs: a restart or stop clears them.
- **A button** is the view's `lineAction` request: the plugin's ordinary event with surface
  `"lines"` and `{ rowId }`, accepted only while a current line offers that action (`check`), with
  the same handoff preparation, journal entry and navigation routing as a screen's event. The
  request returns the event's id, and the toast RPC carries the id of the event a toast answers,
  so the view that pressed shows the answer on the line (`ui/lib/lines.ts`) instead of a toast.
- **The sheet (`shared/lines.ts`, pure).** `sheetLines` filters by Settings → For You
  (`PopoverSettings` in `settings.json` under `popover`: what shows overall and per plugin) and
  orders by urgency, then the plugins' order, then each plugin's own. A `soon` line whose `at`
  has passed counts as `late` (`urgencyNow`), by the clock of whoever draws it. `groupLines`
  groups by urgency, by plugin or not at all.
- **Where they show.** The menu bar popover; the number beside the menu bar icon (`menuBarCount`,
  `tray.setTitle`, refreshed on every plugin change and every 30 s); "For you" on paired
  devices (`#/_foryou` in `App.tsx`, the same sheet with larger targets, where a `leaves`
  button's navigation opens the screen on that device); and `toolbelt_status` for agents,
  read-only.
- **In a view.** One line is open at a time, and its buttons show only while it's open. A
  handled line stays where it was, with the toast's text and its button (Undo) for
  `TOAST_BUTTON_MS`, until the view starts over: the popover opening again, or the page being
  opened again. A `leaves` button doesn't handle the line; the plugin drops it when it's done.

## Action resolver

`src/shared/actions.ts` is pure code shared by the renderer, the host and (for acting agents) the
agent core. It knows every place a tree offers an event and the payload the renderer sends from
there, so the renderer and the host can't drift:

- `payloadFor(address)` builds every action and field payload the renderer sends (`useConfirm`,
  dialogs, composers, timelines, lists, tags, forms, controls, `select`, `reorder`), keys in the
  order the renderer always used. `inPane` adds a drawer's `rowId`. View events (`search`,
  `filter`, `filter-arrange`, `sort`) stay literal. `EventPayloads` in `protocol.ts` documents the
  shapes.
- `checkEvent(tree, name, payload, declaration)` maps an event back onto the tree. An action
  event (named by the action id) must be offered at its place and not `disabled`: page toolbar,
  table row (its `actions`, their split-button alternatives, its `targets`), a context row in a
  `contextSelect` table (sent as the row it stands for, as `DataTable` rewrites it), bulk
  actions (every `rowIds` entry a row of that table), detail item (its `actionRow`, rewritten,
  and its `target`), boxed card (its `id`) and drawer section (the drawer's row), dialog, list
  item and list `open`, timeline entry (`entryActions`) and its `edit`, composer, `tags` field
  `open` on a pill it shows, floating title bar and suggestions. Inside a row's `pane` every
  event carries that row as `rowId`. `text` is allowed only for `input` actions, composers and
  timeline edits, and required there. The payload has no other keys. `field` needs the form and
  field (in the row's drawer when `rowId` is given, a page control when `form` and `field` are
  its id), a value of the field type's shape, and a `secret` mark only on the field's own secret.
  `select` needs a `selectEvents` table and one of its rows; `reorder` a `reorder` table, its
  rows and a section it has (`onto` with `reorderOnto`; in a `contextSelect` table, rows by the
  ids its events use, never a context row's own); `dialog-close` the open dialog. View
  events pass when the page shows that control (a sortable column for `sort`, every filter id for
  `filter-arrange`) or the view declaration covers it, as the SDK's `viewChange` applies it.
  Built-in event names can't be declared as action ids (`RESERVED_EVENTS`), so a tree can't
  offer an action named like one; the check still lets what the tree offers decide.
- `undeclared(tree, declarations)` walks the same offers, plus actions nothing offers yet (a
  table's actions without rows, a list's `open` without items, a timeline's actions without
  entries, a `tags` field's `open` without pills), and names the first action id not in the
  plugin's `actions`, form not in its `forms`, or control that is neither a view control of the
  surface nor a declared form. The host rejects such a render; the SDK's `fakeHost` reports it.
- `treeParts(tree)` is the same walk for the declared interaction map: every offer and field with
  its holder (the page, a row of a table, the dialog) and the holder's facts, plus the forms,
  tables and drawers found. `renderProblem(tree, surface, declarations, vocabularies)`
  (`src/shared/declared.ts`) checks a plugin in declared mode against it: the host rejects a
  render that isn't what the plugin declared, after `undeclared`, and `declarationProblem` fails a
  plugin whose declaration doesn't hold together or leaves out a screen of its manifest. A new
  place a node can offer an action or hold a field goes into this one walk, so the event check,
  the agents' resolver and the declared check can't disagree. See
  [plugins.md](plugins.md#declaring-the-interaction-map).
- `resolve(tree, address)` is the same check for an address (`{ kind: "action", action, row, … }`)
  instead of a payload: it builds the payload with `payloadFor`, refuses an action offered in
  several places unless `table`, `list` or `dialog` narrows it, and returns the action, its place
  in words, the rows with their titles and the `confirm` text.

`PluginProcess.personEvent` checks every person's event (window, popover and remote clients all
reach `PluginHost.event`, which says which one in the actor) against the person instance's current tree, after the size check and
before the Keychain path and delivery. The renderer only shows trees the host sent, so its tree is
never newer than the host's and a refusal means the target really changed. A refused event is
dropped and logged in the plugin's log with its reason (never its values), and the person gets a
quiet toast, "That item changed. Try again.". A refused `select` or `dialog-close` gets no toast
(the person didn't ask for it: a selection resting on a row that just went, Esc on a dialog that
just closed), and a refused secret field event keeps its own message. A surface with no cached
tree refuses: nothing can have been clicked there, and after a plugin restart the old tree
describes the old process. A render error's host tree offers nothing. Toast buttons (surface
`toast`) have no tree: the process remembers the last 20 toast actions it sent for 30 minutes,
and a button's event must match one by id and payload.

## Change journal

`journal/` in the plugin profile (beside `agent-audit.jsonl`; the development profile in development
mode) records every change made through a plugin's screens, whoever made it. The
agent audit records what agents read and asked for; the journal records what changed data. Both
name the event id (the audit entry's `events`), so an agent's change can be matched to its audit
entry.

**What is journaled.** When `PluginProcess` sends an event it takes its change (`changeOf`) from
the declarations as they are then: an action declared `write`, `external` or `destructive` (named
by its id), or a `field` event of a form declared `write` (named `form.field`), with the ids of the
rows the action resolver found (at most 200: a row's action, a bulk action's checked rows, the
drawer row of a pane field; toast buttons name none). The change rides with the event to
`settled`, and `PluginHost` hands every settled event to the journal before its listeners. View
events, `select`, `dialog-close`, `view` actions, `view` forms (dialog drafts) and page controls
the SDK keeps in the view change no data and aren't journaled; the action that saves a draft is.
`reorder` (a row moved, often into another section) has no declaration in protocol 3 but changes data, so it is journaled as a `write` naming the moved row. ToolBelt journals its own changes to a plugin's data too: a restore (see "History") is `toolbelt:restore`, a revert `toolbelt:revert`. Changes a plugin makes on its own (timers, sync) have no event and aren't
journaled. Every actor is: the window, the popover, paired devices and agents' sessions.

**Entries.** One JSON line per change, written once the event settles (`JournalEntry` in
`journal.ts`): `seq` (1, 2, …), `at` (when the host sent the event), `event` (its id), `actor`
(`{ kind: "person", via: "window" | "popover" | "remote", device? }` or `{ kind: "agent", client,
session, mode }`), `plugin`, `surface`, `name`, `effect`, `rows?`, `approval?` (`none`, `grant`
or `once`, agents only), `outcome` (`ok`, `not-handled`, `error`, `no-answer`, as `settled` has
it), `error?` (the plugin's message, at most 500 characters), `snapshot?`, `revert?` and `hash`. A restore's entry (`ChangeJournal.host`, written and synced when the restore stands) has `name` `toolbelt:restore`, `surface` `toolbelt:history`, effect `write`, outcome `ok`, the person as actor, `event` the restore's transaction id and `snapshot` the snapshot restored; it follows the same chain and canonical form. A revert's entry (also `ChangeJournal.host`, written when the revert's events settle) has `name` `toolbelt:revert`, `surface` `toolbelt:history`, effect `write`, the person as actor, `rows` (the rows it tried), outcome `ok` (every record asked for was put back) or `error` (with which weren't and why), and `revert: { seq, records }`: the entry reverted and the ids of the records sent to the plugin. Entries never contain
`text`, field values, row titles or the plugin's result `data`. Lines are in the order events
settled.

**Coalescing.** Consecutive field events on the same plugin, surface, form field and row by the
same actor, with the same outcome, sent within 10 s (`COALESCE_MS`) of the first one, are one
entry. The journal holds that entry until its window closes, another entry is written, or
`flush`; an event with another outcome starts a new entry. The entry keeps the first event's
`event` and `at` (when the edit began) and takes the latest event's `error`. The held entry keeps
the settled events it covers, and `ChangeJournal.written` gets them with the entry once it's
written (per-record history keeps their records under its `seq`; see "History").

**Why entries carry no content.** The journal answers who changed what, when, and with what
approval; it is not a copy of the data. The host does see some content (a field event's value,
composer text, row titles in the tree), but it never sees what an action does to the plugin's
data, which stays in the plugin's own format. Content is kept out for three reasons:

- removing a plugin or deleting its data keeps its journal entries, so content in them would
  outlive the person deleting it;
- the file is append-only and hash-chained, so a value can't be removed from the middle without
  breaking the chain;
- the agent audit follows the same rule, so neither log can leak sensitive or secret values.

The content itself stays in the plugin's data folder, and goes when that folder is deleted.

**Hash chain.** `hash` is the sha256 (hex) of the previous entry's hash (64 zeros for the first)
followed by the entry's canonical form without `hash`: JSON with no whitespace, object keys sorted
by UTF-16 code unit at every level, array order kept, absent fields left out (`canonical`,
`entryHash`). Any reader can recompute it.

**Files.** Entries go to `journal/changes-<YYYY-MM>.jsonl`, one file per month (UTC), never to
an earlier month than the newest file's, should the clock go back. Each monthly file's first line
is a header, `{"header":1,"previous":{"file","seq","hash"}}`: where the chain stood at the end of
the file before it (`seq` 0 and the genesis hash for a journal that starts with it), written with
the file's first entry. The chain goes on through it: the month's first entry hashes from the
header's `hash`. `journal/changes.jsonl`, the single file from before monthly files, is the
first file as it is (no header) and is never written again; the next file's header continues
its chain. `ChangeJournal.prune` deletes monthly files whose month ended 12 months
(`RETAIN_MONTHS`) or more ago, and `changes.jsonl` once it was last written that long ago, never
the newest file: at start and once a day (`MAINTENANCE_MS`, with the history's pruning). The next
file's header keeps the rest verifiable. `commit(plugin)` gives the plugin's newest `seq`
(writing a field entry of the plugin's that it still holds first), which snapshots record.

**Writing.** The journal only appends (`a+`, mode 0600), and fsyncs within a second
(`SYNC_MS`) of each write while entries arrive. When the month turns it syncs and closes the
previous file; a new file's name is synced into `journal/` with its first entry. `PluginHost.stop` writes a held entry and syncs
(quitting ToolBelt and stopping the preview call it). A failed write or sync (a full disk, lost
permissions) never holds up or fails the event: the entry is dropped and counted, the failure is
logged once on stderr (`change journal: can't write …`) and `status()` reports `writable: false`,
the error and `dropped`. The next entry opens the file afresh and tries again, starting with a
newline if the failed write left a partial line (a file a failed write left behind gets no second
header). Removing a plugin or deleting its data keeps its entries: the files are outside every
plugin's folder. Only whole files a year old are deleted (above).

**Check at start.** `new ChangeJournal` reads every file in order (`verifyJournalFiles`), each from
its header (or, for a file without one, from the end of the file before it), and checks that each
entry's `seq` follows the one before and its hash covers the previous hash. A header that doesn't
match the end of the file before it is `missing` (a higher `seq`: entries between them are gone)
or `changed`, at line 1; a monthly file whose first line is an entry is `missing` its header. The
oldest remaining file is checked from its own header, so deleting old files breaks nothing. It reports, never
repairs: `changed` (an entry doesn't hash to its chain: it, or the entry before it, was edited),
`missing` (a seq gap: lines removed), `out-of-order` (a seq that goes back: a moved or copied line,
skipped), `unreadable` (a line that isn't an entry) and `torn` (a write that didn't finish). After
a break the check goes on from that entry's stored seq and hash, so one edit reports once. Breaks
are logged on stderr at start and kept in `status()` (the first 100, plus a count), each naming its
file. A last line
without its newline (ToolBelt stopped mid-write) is left as it is: the next write ends it with a
newline and the chain continues from the last complete entry, so the next start reports it as a
`torn` line the chain continues past. The chain reveals edits by the person's own account; it can't
prevent them, and removing the newest entries can't be told from never having written them.

**Reading.** The History screen (the `history` request, newest first, searchable and filtered by
plugin, who, result, kind and time, paged by `seq`; see "History"), the restore preview (`since`: a plugin's entries after a seq),
the debug API (`/journal`, see [maintenance.md](maintenance.md#debugging)), which reads the newest
entries across files, agents' `read_history` (with each entry's records) and tests read it. The History screen and `read_history` list changes, so they leave out events the plugin didn't handle (`not-handled`: it changed nothing, such as a pick that only opens a dialog); the journal and the debug API keep them. No operation, for agents, the person, the debug API, the
CLI, renderer RPC or remote clients, edits or deletes entries.

## History

`History` (`src/bun/history.ts`) snapshots each plugin's data folder into `history/<id>/` (mode
0700, beside `data/<id>/`), a store of pieces (`PieceStore`, `src/bun/history-store.ts`). The host
manages it; plugins only declare what to leave out. The person restores a plugin's data from a
snapshot on the History screen (below). Per-record history (below) keeps what each change did,
row by row, in `history/<id>/records.sqlite`, and reverts one change. People see it in a row's
`history` node and on the History screen; agents read it with `read_history` (below).

**When.** `PluginHost` hands every settled event to the history after the journal. A journaled
change (any outcome but `not-handled`) schedules a `change` snapshot once the plugin has been
quiet for 10 s (`QUIET_MS`), and at most 60 s (`MAX_WAIT_MS`) after the first change it covers.
When a plugin becomes ready in active mode (`Listener.started`; not a probe), the history compares
its data folder's files (paths, sizes, modification times) with its newest snapshot and takes a
`start` snapshot if they differ: changes the plugin made on its own, and changes made while
ToolBelt wasn't running. Changes a plugin makes on its own between events are in the next
snapshot. Before an upgrade, the package manager's `snapshot` hook takes an `upgrade` snapshot of
the stopped plugin's data (after it stops, before the data is copied to transaction staging) and
waits only for the clone. Before a restore swaps the data, it takes a `restore` snapshot (below). Quitting drops a pending change
snapshot; the next start's comparison takes it. A plugin that declares `history: { snapshots:
false }` gets none.

**Two steps.** Each snapshot runs in the plugin's queue (one snapshot or prune at a time per
plugin):

1. `cloneData` copies the data folder into `history/<id>/staging/<uuid>/` without the plugin's
   `history.exclude` folders, inside `PluginHost.holdEvents`: events for that plugin are recorded
   (their 10 s result wait starts) but reach the plugin only when the clone ends, in order (an
   event that settles meanwhile, because the process restarted, is not sent). Bun's `copyFile`
   clones on APFS (nearly instant) and copies elsewhere. Each file is cloned whole, so a file saved
   by write-then-rename is the old or the new one, never torn; a SQLite database and its WAL are
   cloned together. Each file's size, mode and modification time are taken before its clone;
   a file that changed during its clone is marked unstable and read in full. Files that vanish
   meanwhile are left out; sockets and other special files are skipped. Symbolic links are kept as
   links. The plugin's newest journal `seq` is taken in the same hold.
2. `PieceStore.write` cuts the staged files and stores their pieces while events flow, reading a
   megabyte at a time and yielding to the event loop between reads. Then the staging folder goes
   and the plugin's store is pruned.

A snapshot that fails never holds up or fails an event: it's logged once per distinct error
(`history: can't snapshot …`), counted, and `status()` reports it until one succeeds. A plugin's
events are held only for the clone.

**Pieces.** Files are cut where their content says (`pieces-1`: FastCDC-style content-defined
chunking with a fixed gear table, normalized: 16 KB at least, 256 KB at most, about 64 KB on
average), so an insertion changes only the pieces around it. Files that start with SQLite's header
and a valid page size are cut into fixed 64 KB pieces (`sqlite-pages-1`, a multiple of every page
size), since SQLite changes pages in place. Files under 16 KB are one piece. Each piece is stored
once at `pieces/<first 2 hex>/<sha256 of its uncompressed bytes>` (mode 0600): one codec byte
(0 stored, 1 zstd, 2 deflate; stored when compression doesn't help) and the bytes, written to a
`.tmp-` name, fsynced and renamed; the folders that gained pieces are synced before the list is
written. Reading a piece checks its hash. The cut method is recorded per file, so better ones can
come later; `pieces-1`'s gear table never changes.

**Lists.** `snapshots/<UTC time>-<n>.json` (`Snapshot`) is written last, atomically (temporary
name, fsync, rename, folder sync), once every piece it names exists. It records `at`, `reason`
(`change`, `start`, `restore`, `upgrade`), `seq` (the plugin's newest journal entry when it was
taken, 0 for none), the plugin's `version` and data `schema`, the `exclude`d folders, folders with
their permissions, symbolic links, and each file's `path`, `size`, `mode`, `mtime`, `method` and
`pieces`. A file with more than 128 pieces (`INLINE_PIECES`) keeps `list` instead: the pieces of its
newline-separated list of piece hashes, cut like any content, so a big file's list mostly dedups
too. A file with the same size and modification time as in the newest snapshot (and stable during
its clone) reuses that entry without being read. `PieceStore.rebuild(id, folder)` writes a
snapshot's folders, files (bytes, permissions, modification times) and links into a new folder,
checking every piece, for restore.

**Pruning** (`prune`), for one plugin after each of its snapshots and for every plugin at start and
once a day (`History.pruneAll`):

1. keeps every snapshot from the last 24 hours, the newest of each hour (local time) for 7 days and
   the newest of each day for 30 days (`retained`), and always the newest snapshot, the snapshots
   taken before the latest restore and before a pending one (`restore.json`'s `latest.before` and
   `pending.before`) and any snapshot a restore is using (`History.protectedSnapshots`);
2. while the plugin's pieces and lists are over its cap (`settings.json` `history.capBytes`, 1 GiB
   by default), deletes its oldest snapshots, never the newest;
3. deletes the lists first (synced), then every piece no remaining list uses, temporary files and
   staging folders.

An interrupted run or snapshot leaves only unused pieces, temporary files or staging, which the
next run deletes; startup's run clears them. Lists that can't be read are reported
(`PieceStore.problems`) and ignored, so their pieces are collected.

Removing a plugin with its data deletes `history/<id>/` too (the package manager's
`deleteHistory` hook, after the plugin's queued snapshot work, and again on startup recovery of an
interrupted deletion): snapshots hold the data's content.

**Restore.** `HistoryService.restore` (src/bun/history-service.ts) restores a plugin to one of its
restore points: an installed plugin's readable snapshots whose data schema it reads (`data.supports`)
or converts with its migration (an older schema); a newer schema, or an older one without a
migration, isn't offered (`restoreMigration`), nor a plugin that declares `snapshots: false`.
`History.restoreSource` hands `PackageManager.restoreData` what it needs, and the restore runs as
a managed-data transaction like an upgrade's, inside the plugin's package operations and its
history queue (`exclusive`), so no snapshot or prune overlaps it and the restored snapshot can't be
pruned meanwhile:

1. Verify the installed package's bytes; refuse while command-line helpers hold its package.
   Journal the transaction (`plugins/transactions/<tx>/journal.json`, `kind: "restore"`, the
   snapshot, the actor, `at`, the installed record as both `old` and `next`).
2. Ask the plugin to prepare (reason `restore`); a refusal leaves it running and untouched, and
   the screen shows its reason.
3. Stop it and take the `restore` snapshot of the current data (in the queue already, so it's taken
   directly; it waits for the cut and fails the restore if it fails, so a restore can always be
   undone). `restore.json` (`{format, latest?, pending?}`, each `{at, restored, before}`, written
   durably) records it as `pending`, keeping the latest restore that stood as it was.
4. Copy the data to the recovery backup, then `PieceStore.rebuild` the snapshot into transaction
   staging (checking every piece) and copy in the current excluded folders (the snapshot's and the
   current declaration's) as they are.
5. For an older schema, run the plugin's migration on the staged data (`sourceDir` a copy of the
   rebuilt snapshot), as an upgrade does.
6. Start the plugin on the staged data in `probe` mode, then swap with the upgrade's `promote`
   (synced staged tree, `promoting` phase, renames with synced parents) and start it in `active`
   mode if it's enabled. If the restored data's schema differs from the registry's `dataSchema`,
   update it. Journal `committed`, then call the `restored` hook (`recordRestore`): the pending mark
   becomes `latest`, and the `toolbelt:restore` change journal entry is written ("Change journal").
   Delete the backup and the transaction.

A failure before `committed` stops the plugin, puts the data from before back, the registry's
`dataSchema` too, drops the pending mark (the latest restore's `before` keeps its protection) and
starts the plugin again. Startup recovery (`PackageManager.recover`) treats an
interrupted restore as an upgrade's data: `prepared` changed nothing, `promoting` renames
`previous` back (or copies the backup), and only the data schema is put back, never the whole
registry record, and the pending mark stays (still protected) until the next restore; a
`committed` restore stands, and recovery calls `restored` again (`recovered`), which makes the mark
`latest` if it's still pending and journals the restore unless an entry with its transaction id is
in the journal already (searching every file). Crash tests kill a restore at each
boundary (`snapshot-synced`, `candidate-synced`, `previous-renamed`, `candidate-promoted`,
`journal-committed`, `restore-journaled`). Restores never touch Keychain secrets, settings, saved
views, the journal or the history itself.

**The History screen** (`src/ui/History.tsx`, opened from History in the sidebar; route
`#/_history/<tab>`) is on every person's screen, the Mac's window and paired devices; the `history`
request runs as the screen's actor, so a paired device's restore or revert is journaled as its own.
Its two tabs are a second sidebar (`TabSidebar`, as in Settings; a list at `#/_history` on a narrow
window). **Changes** shows journal breaks from the start check and the journal newest first,
searchable and filtered (`HistoryEntriesFilter`, every part must match) by plugin, by who (you,
paired devices, any agent or one agent), by result (done, failed, no answer), by kind (`kindOf`:
the effect, or ToolBelt's restore or revert) and by time; the search's words must all appear in
what the screens call the change, its row titles and ids, the plugin, who, the effect, the result and the error
(`matchesQuery`); ⌘F or / goes to the search, and in the table ↑ ↓ move between changes that open, → opens one and ← closes it. **Restore** shows each plugin's snapshots with **Restore…**. The journal holds
ids only, so `HistoryService.entries` adds what the plugin's person
screens, as last rendered, call the action (`label`), the form field (`field`) and the rows
(`titles`): `PluginHost.screenNames` reads them with `screenNames` (`src/shared/actions.ts`), and the
service remembers them while ToolBelt runs (up to 5,000 per kind and plugin), so a row deleted or
filtered out keeps the title it had. A row no screen names takes its records' newest `rowTitle`
(from the same summaries query); the search doesn't see those titles. Unnamed ids read as words (`src/ui/lib/history-names.ts`). Each
entry also gets how many records it has, how many can still be reverted and how many were reverted
since (`records`, `revertible`, `revertedRecords`: one `RecordStore.summaries` query per plugin and
page), an agent's its `event` id, and a
`toolbelt:revert` the change it reverted (`reverted`: its seq, time, name, label and field, two
levels deep), so it reads "Reverted “Snooze”" and points to that change (**Show that change**
opens, scrolls to and flashes it when it's listed). An entry opens to its records (`records`
request by `seq`: row, field, `from → to`) and, for an agent's change, to the agent's audit
entries that sent its event (`AuditFilter.event`, within 6 minutes of it), with **Open in Agents ›
Activity**, which opens that tab filtered to them (`src/ui/lib/activity-link.ts`). An open entry
with revertible records has **Revert…**: it confirms, reverts what of the entry wasn't put back
already (`revert` request), and says which records weren't put back and why. A revert that put
back some records and not others reads **Partly done**.
**Restore…** picks a time with the date-time field and offers the newest restore point at
or before it, with the others in that minute selectable; its preview (`HistoryService.preview`)
counts the plugin's journal entries after the snapshot's `seq` that went through (outcome `ok` or
`no-answer`; a failed or unhandled event reported no change)
by you, paired devices and each agent, and lists the `external` ones as not undone. Settings →
Plugins → History has the size cap (`history.capBytes`), each plugin's snapshot and record sizes
(`recordBytes`) and **Delete history…** (`History.delete`: the whole `history/<id>/`, never the journal). A `historyChanged`
message tells open screens to reload after a restore, a deletion or a cap change.

**Per-record history** (`src/bun/history-records.ts`) is the journal with values: each record
belongs to one journal entry (`seq`) and says which row (and field) a change touched, from what to
what as display text, and whether it can be reverted. The journal stays value-free; records are
kept like the plugin's data, deleted with it.

- **From plugins.** A plugin's result may carry `records` (`RecordChange`: `row`, `rowTitle`,
  `kind`, `field`, `from`, `to`, `sensitive`, `revert`; `ctx.recorded` in the SDK). `PluginProcess`
  checks them with `checkRecords` (`src/shared/validation.ts`): at most 200; `row` and `field` 1–256
  characters; `from` and `to` cut to 500 with …; `rowTitle` non-empty text, folded to one line and
  cut to 500; `revert` JSON of at most 16 KB; unknown keys
  dropped. A record that doesn't fit is dropped and logged, never the result. Records for a secret
  field (one the event's tree has with that label or id, or any record of a secret field's event)
  are refused. Only a handled result's records are kept (outcome `ok` or `error`), and only for a
  journaled change: `settled` carries them, the journal holds them with a coalesced field entry,
  and `ChangeJournal.written` hands them to `History.keep` once the entry has its `seq`. Records of
  events that aren't journaled (view actions, selections) are ignored.
- **From the host.** When `PluginProcess` sends a field event of a `write` form (or a revert's), it
  takes a `FieldChange` from the tree the event was checked against (`fieldChangeOf`): the form,
  field, label, drawer row (`""` for a form outside a drawer), the value before (the field's value
  in that tree) and after, raw and as display text (`recordText`: option and tag labels, one line,
  cut at 500). A field event whose plugin reported no records gets one record from it; coalesced
  events make one record from the first value to the last, and none when they end where they
  began. A field event that failed or got no answer records nothing. Secret fields (Keychain
  `text` and `environment`) never get one. Sensitive `text` fields read `••••••`; the raw values
  are kept only in the record's revert payload (`FieldRevert`: form, field, from, to).
- **Storage.** `history/<id>/records.sqlite` (bun:sqlite, created 0600, WAL, incremental
  auto-vacuum), table `records`: `id`, `seq`, `at`, `actor` (JSON), `surface`, `name` (the action
  id or `form.field`: what reverts it), `source` (`field` or `plugin`), `row`, `kind`, `field`,
  `from`, `to`, `sensitive`, `revert` (JSON), `revertible`, `reverted_by` (the `toolbelt:revert`
  entry that put it back), `reverts` (a revert's record: the entry it put back) and `row_title`
  (the record's `rowTitle`), indexed by row, time and seq. Columns added since the table's first
  version are added on open when missing. A record put back can't be reverted again: a whole entry reverts only the rest. A
  plugin record is revertible when the action was declared `revertible: true` (or the older `revert: true`; `isRevertible`) when it settled, the
  record carries `revert` and the change wasn't `external`; a host field record always is. Records
  a plugin reports for a field event aren't revertible (no action declares them). Sensitive text
  is stored masked. `History.prunePlugin` prunes records in the same runs as snapshots (after each
  snapshot, at start and daily): records older than 90 days (`RECORD_AGE_MS`), then the oldest
  until the pages in use fit 100 MB (`RECORDS_CAP`), then `incremental_vacuum`. `History.delete`
  (Delete history…, and removing a plugin with its data) closes the database before deleting the
  folder. It lives outside `data/<id>/`, so restores never touch it; a restore makes no records.
- **Failures.** Every `RecordStore` operation catches its own errors: a locked database (200 ms
  busy timeout) or a damaged one is logged once per distinct error (`history: can't write …`),
  counted in `status()` (`records.error`, `failures`), and the call records or returns nothing; the
  journal entry and the event never wait on it. A damaged database (`SQLITE_CORRUPT`,
  `SQLITE_NOTADB`) is renamed `records.damaged-<time>.sqlite` (replacing an earlier one) and the
  next write starts a new one.
- **Reads.** `HistoryService.records(plugin, { row | seq, before, limit })`: a row's records or a
  journal entry's, newest first, paged by record id (the `records` history request, and
  `GET /history/records`). Reads never return revert payloads, and sensitive values read masked.
  `History.rowRecords` reads a row's page without creating a database. `History.keepRecords`,
  pruning that deletes records and `History.delete` tell the plugin host (`HistorySource.recordsChanged`).

**The `history` node** (capability `ui.history`; `src/bun/history-node.ts`) is a plugin's
`{ type: "history", row, id?, title?, empty? }`, meant for a row's details. `PluginProcess` fills
it when a render arrives, after `annotateSecrets` and before it keeps or sends the tree
(`fillHistory`): the node is rebuilt from the plugin's keys with `records` (the row's newest 20,
`HISTORY_PAGE`, as `HistoryNodeRecord`: id, seq, at, `by` without the agent's session, kind,
field, from, to, `sensitive`, `revertible`, `reverted` for a change put back since and `reverts`
for a revert's own record) and `more`, so a plugin can't supply records. Rows' pages
are cached per process until `recordsChanged`, which clears the cache and refills every kept tree
with history nodes and sends it again (filled trees are marked in a `WeakSet`, `hasHistory`), so
timelines update without a render. Every destination gets the filled tree: the window and the
popover as is; paired devices through `forDevice` (`index.ts` `treeFor`, the preview per
connection), a copy made once per tree without `revertible`; agents through `snapshot`, read by
`serialize.ts` (masked, newest first, pointing to `read_history` for older ones). The renderer
(`renderer/HistoryTimeline.tsx`) draws a rail of records under day headings (Today, Yesterday, a
date): each heading sits out at the rail as its day's header and each day is its own stretch of
the line. A record is one line: its dot says who made it (`RailMarks`' `dot`: you solid, a paired
device hollow, each agent a color of its own, every other one square), then the field, the new
value and when (how long ago within six hours, else the time of day). A change's line opens to the
old value, struck through, above the new one, joined by a curve in the gutter; opened, the line
names only the field. A legend above names the dots with how many changes each actor made
(`actorGroup`: you, paired devices, each agent, the groups History → Changes uses) and, when more
than one changed the row and never in read-only mode, is the **Who** filter. Its choice is the
renderer's state: loaded records filter at once, and when the row has older records than the node
holds, the timeline asks `rowHistory` with `actors` for the filter's own pages from the newest
record on (`RecordStore.byRow` reads the row's records in chunks of 200 until a page matches,
since who made a record is JSON in its row). Every `rowHistory` answer carries `actors`, everyone
who made any of the row's records with their counts (`RecordStore.rowActors`), so the legend
counts and offers actors whose changes aren't loaded yet. **Show more** asks `rowHistory` (every
person's screen; `PluginHost.rowHistory` serves only rows the person's tree of that surface shows
a history node for) and merges pages by id. **Revert** on a revertible
record (never in read-only mode) confirms, sends the `history` request's `revert` for that record
and shows the outcome in place (the popover has no toasts): the plugin's refusal, or the host's
("…'s Title changed again since"). The history service refuses agents whatever the caller.

**Revert** (`HistoryService.revert(plugin, seq, actor, record?)`, the `revert` history request and
`POST /history/revert`) puts back a journal entry's records (all of them, as a whole, or one), newest
first, one revert at a time per plugin. Only the person reverts, on the Mac or a paired device
(`via: "remote"`, credited to the device): an agent actor is refused by the service itself,
whatever the caller. A record
that isn't revertible, or whose entry reached outside (`external`), is refused with why.

- **A form field's record:** the service opens the record's surface in an instance of the host's
  own (`toolbelt:revert:<uuid>`), with the person's view and, if the row isn't there, the screen's
  defaults; finds the field in the row's drawer; refuses when the field or row is gone ("#13 is
  gone", "…'s Status is no longer there") or when its value is neither the record's raw `to` nor
  displays as its `to` ("\"Pay invoice\"'s Title changed again since"); then sends a field event
  setting the raw `from`, as the person (`PluginHost.hostFieldEvent`, checked against that
  instance's tree, secret fields refused), and closes the instance. The event isn't journaled on
  its own; its `FieldChange` becomes the revert's record.
- **An action's record:** the action must still be declared revertible. The host sends
  `{ type: "revert", id, record, origin: "person" }` (`RevertRecord`: what the plugin reported, with
  `at`, `seq`, `name` and `surface`; no `from`/`to` for sensitive records) and waits for the
  `result` like an event's (`PluginProcess.revert`, 10 s): handled is put back (its records are the
  revert's), not handled is the plugin's refusal (`InvalidInput`'s message), handled with an error
  or no answer is a failure the plugin may have half done.
- **Journaling:** when anything reached the plugin (a success, a failure or no answer, but not a
  refusal), the revert is journaled as `toolbelt:revert` ("Change journal") with the records it made
  under its own `seq` (each naming the entry it put back, `reverts`), the records put back are marked
(`RecordStore.markReverted`), and the plugin gets a change snapshot (`History.schedule`). A revert is a
  change like any other: it can be reverted. Nothing is erased. The result says which records were
  reverted and why the others weren't (`RevertResult`).

**Agents** read history with `read_history` ([agent-interface.md](agent-interface.md#reading-history)):
`HistoryService.agentEntries` writes a held field entry of the plugin first (`commit`), reads the
plugin's journal entries newest first (by row, since, and actor), described as for the History
screen, each with its records. Agents can't revert or restore. The CLI's `toolbelt history` is the
same call.

**Diagnostics.** `/state` carries `history` (per plugin: snapshots, the newest, bytes as of the last
prune, a pending change snapshot, the latest error, failures, unreadable lists, the latest
restore and `records`: the database's bytes and its latest failure). The debug API's
history routes are in [maintenance.md](maintenance.md#debugging).

## Secrets

`SecretStore` (`src/bun/secrets.ts`) gives each plugin that declares `secrets` a `PluginSecrets`:
its Keychain service and a cache of the names stored there (never values), loaded when the
plugin starts. The backend is an interface: `KeychainBackend` calls Security.framework
(`SecItemAdd`/`CopyMatching`/`Update`/`Delete`) through bun:ffi on a worker thread
(`keychain-worker.ts`, started from its own source as a blob worker), so a macOS access prompt
never blocks the host; values travel as CFData, never on a command line. Tests and the preview
use `MemorySecretBackend`.

A plugin's `secret` requests (`get`, `has`, `set`, `delete`) are answered by `PluginProcess` even
while it starts, at most `LIMITS.secretRequests` at a time; writes are refused in probe mode. The
SDK reads answers outside its ordered message queue, so a handler waiting for a secret doesn't
block its own answer. Trees are annotated with `stored` (`annotateSecrets`) before they are kept
or sent, and again when the cache changes. A person's `field` event for a secret `text` field or
a `secretPrefix` environment field (found in the person's tree by form, field and pane row) is
held: the host writes the Keychain, then sends the plugin only the outcome; later events from the
person wait behind it so they stay in order. An event the renderer marked `secret` for a field
that no longer is one is dropped. Diagnostic logs replace secret values with `[secret]`. Removing
a plugin with its data deletes its service's items (`RuntimeHooks.deleteSecrets`, also on startup
recovery of an interrupted deletion); failures are logged and don't stop the removal.

## Services

`ServiceBroker` (`src/bun/services.ts`), one per `PluginHost`, passes service calls between the
plugins it runs (never probes). A consumer's `service-call` is answered at once when the service
isn't in its manifest's `services.uses`, it has `LIMITS.serviceCalls` waiting, or its state isn't
`available`; otherwise it goes to the provider with a fresh id and `caller` from the consumer's
manifest (id, name, repository), whatever the message carried. The provider is the one the
person allowed (`ServiceGrants`), or the plugin itself for a service it provides; it must be
running in active mode with an SDK that said `services` in its hello, and its `api` must serve
the consumer's (`apiServes`). Only the provider a call went to can answer it; an answer goes back
under the consumer's own id. A call fails with `timeout` after `LIMITS.serviceMs`, and with
`unavailable` when its provider stops, crashes or restarts (`gone`, called from
`PluginProcess.stop`, `fail`, `exited` and each start); a consumer that goes has its calls dropped.
Calls and forgets wait while the provider's events are held for a snapshot. An invalid or
oversized `service-call` is answered with `invalid` or `too-large` and an invalid answer fails only
its call (`PluginProcess.serviceRefused`); service messages from a plugin without the capability
fail it, as other undeclared messages do.

Change signals (`services.changes`) go the other way. A provider's `service-notify` is dropped,
with a line in its log, when its manifest doesn't declare the capability or provide the service,
and past `LIMITS.serviceChangesPerSecond` a second (logged once a second). It goes to each running
consumer that declares and speaks `services.changes`, uses the service and may call it now from
this provider, or only to `caller` when one is named; `ServiceBroker.notify` merges the signals
for one consumer of one provider's service over `LIMITS.serviceChangeMs` (union of ids; `all`
past `LIMITS.serviceChangeIds` ids or for a signal without ids) and checks the consumer again
before sending the `service-change`. It is `yours` when every merged signal named, in `call`, a
call ToolBelt delivered to this provider from that consumer, still waiting or answered within
`LIMITS.serviceChangeYoursMs`; the SDK sets `call` for a notify made in a method's async context.
Nothing is queued for a consumer that isn't running, `gone` drops what waits from or to an
endpoint, and an invalid signal is only dropped (`serviceRefused`). Signals aren't journaled or
shown.

Record facets ([plugins.md](plugins.md#record-facets)) travel inside service answers: ToolBelt
neither reads nor checks them. The SDK's `src/sdk/facets.ts` holds their types, validation
(`facetsProblem`, `linkPolicyProblem`, `linkMemoryProblem`) and `reconcile`, a pure,
level-triggered function a consumer runs on each change signal or re-read to turn a record's
current facets, its link policy and the memory of what that policy last applied into its own
item's outcome, due date, reason lines and notes. Nothing in the host depends on them.

`refresh` runs whenever the plugin list changes and after each permission change: it tells every
running consumer its `ServiceState` per used service when it differs from what that process was
last told, and sends running providers the forgets they owe and haven't been sent since they
started. `ServiceGrants` (`src/bun/service-grants.ts`) keeps permissions bound to both
publishers' repositories (case-insensitive), one provider per consumer and service, in
`services.json`, written whole to a temporary file, synced and renamed. Forgets are queued when
the person stops a use, or moves it to another provider, with "also delete" (`serviceAllow` with
`deleteData`; `ServiceGrants.revoke` and `allow` queue it in the same write), and when a plugin is
removed with its data (`RuntimeHooks.forgetServices`, also on startup recovery of an interrupted
deletion), which also drops its permissions and what it was owed as a provider. Each forget is
counted when sent and dropped after `FORGET_ATTEMPTS`. Settings → Plugins reads the permissions and
each consumer's states from `PluginManagerService.read` and changes them with `serviceAllow`; the
install review shows the candidate's `services`.

## Remote access

Remote access ([remote-access.md](remote-access.md)) serves the same renderer to the owner's
other devices. `RemoteAccess` runs an HTTP/WebSocket server on `127.0.0.1` at a dedicated port,
published by a Tailscale Serve rule that ToolBelt creates or removes only after confirmation.
Requests must come through Serve carrying the Mac owner's `Tailscale-User-Login`, for an allowed
host and from their own origin. Each connection becomes a view in `index.ts` with the web view's
request handlers, minus the popover geometry and plugin development mode; unknown methods fail
closed and a plugin's navigation returns to the view that sent the event. The server keeps only
the newest render tree per surface while a socket is backed up. The browser preview uses the
same server module (`remote-server.ts`) with loopback checks and its own handler table. Its own
browser tabs stand in for the Mac's window: their events, reverts and restores are `via: "window"`.
A connection that paired as a device (`PREVIEW_REQUIRE_PAIRING=1`) or came through a tailnet
address is a paired device (`via: "remote"`: its events, reverts and restores are the device's). The server decides from the pairing it verified, never from what a client sends
(`src/bun/preview-actor.ts`). In a
browser, `lib/connection.ts` reconnects with backoff, follows the server's heartbeat and closes
surfaces while the page is hidden; remote and touch devices get the main window only and hide
key hints until a physical keyboard is used. Narrow windows get a phone layout (bottom tab bar,
details and dialogs as bottom sheets, stacked toolbars) and touch input gets gestures (long
press, edge swipe, swipe to dismiss, row swipe actions), all in the host renderer: see
[remote-access.md](remote-access.md), "Renderer adaptation" and "Touch". A paired device that
turned push notifications on gets one as an agent asks for approval while it isn't showing
ToolBelt (`src/bun/approval-notify.ts`, `web-push.ts`; remote-access.md, "Push notifications").

## Agent interface

The agent interface ([agent-interface.md](agent-interface.md)) lets local AI agents read plugin screens and, in
plugins at `act`, run their actions and fill their forms. Its core opens agent instances of plugin
surfaces through `PluginHost`, one per distinct view an agent reads (shared, since reads send no
events), and releases them when idle; it reads the person's instance only when asked. Text and
JSON come from `src/bun/agent/serialize.ts` with sensitive values masked (Keychain secrets only say
whether they're saved). Transports are
adapters over one operation registry: MCP over a `0600` Unix socket, and the `toolbelt` CLI with
its stdio shim. Access is the lower of the manifest's required `agent.access` and the person's
choice. `show_screen` changes the person's view and navigates their
open screens, optionally selecting a row with its details open (the same renderer selection a
plugin's `navigate` carries), after the person grants it on those screens for a time they choose.
A plugin's map for agents (`read_map`) is computed from its declaration when it declares
`surfaces` (`declaredMap` in `src/bun/agent/map.ts`, with the vocabularies the plugin last sent,
kept per plugin by the host). For plugins that don't, `src/bun/agent/generated-map.ts` and
`generatedMap`/`probeDialog` in `core.ts` render and probe their screens: that path is marked
TEMPORARY, takes no new behavior, and is deleted once the bundled and first-party plugins declare.
`run_action` and `fill_form` act in a private instance per session and screen
(`agent:<session>:<screen>`): the core resolves the agent's names against that instance's tree
(`src/bun/agent/act.ts` over the resolver's `offerings`), asks the person on ToolBelt's own screens
when the declared effect calls for it (host-drawn, showing the host's resolution, with each
target's details drawer kept for View details), resolves again after an Allow and sends through
`PluginHost.agentEvent`. A screen's declared search also serves lookups: `search_screens`, and
a row or a relation's value named by words that fit no title, read it in a short-lived agent instance of their own
within a bounded wait and offer what it lists apart from word matches, never acting on it.
Write grants, limits, routing and audit are in agent-interface.md. `read_history` reads a plugin's change journal with its per-record
history (see "History"); agents never revert or restore.

## Keyboard

`src/ui/lib/keyboard.tsx` is the shared keyboard layer and `lib/keys.ts` its pure, unit-tested
rules (`test/keyboard.test.ts`). New screens and dialogs use them rather than ad-hoc listeners:

- `ownsKey(e)`: the focused element or a widget around it handles the key itself (text entry,
  tabs by orientation, radio groups, menus, listboxes, separators, buttons for ↵/Space). Page
  shortcuts and collections leave those keys alone. `OVERLAY`/`overlayOpen()` mark open dialogs,
  menus and pickers; a collection inside a dialog answers only while focused.
- `useWindowKeys`, `useRovingFocus` (one Tab stop for a group; arrows, Home/End, geometric 2-D
  moves for wrapping grids, optional select-on-focus for radio groups) and `ResizeHandle`
  (`components/resize-handle.tsx`, the window-splitter pattern for the sidebar, tab sidebar, drawer
  and column edges: ←/→ resize, ⇧ for larger steps, Home/End limits, ↵ resets).
- `FocusRegions`: F6 / ⇧F6 cycle through visible `[data-focus-region]`s (sidebar, header, content,
  drawer), returning to the last focused control in each, else the region's selected collection,
  current item (active tab, checked radio, current tool) or first control. A focused region
  scrolls its content with the arrow, Page and Home/End keys when the scroller is inside it.
- `FocusRescue`: when the focused element is removed, disabled or hidden, focus moves to its
  nearest surviving collection, pane, region or dialog instead of the page body, after closing
  dialogs and menus have had their turn.
- `DialogContent` returns focus to what had it when the dialog opened (the menu's button for a
  dialog opened from a menu item, the table or list for a row control), since key-, plugin- and
  action-opened dialogs have no `DialogTrigger` for Radix to restore.
- `useDefaultAction(run)`: a dialog's main action runs on ⌘↵ from anywhere in the dialog,
  committing the field being typed in first; its button shows ⌘↵. It also returns `submit`,
  which a plugin dialog's body provides as `EnterSubmit`: one-line fields (text, money, number)
  call it on plain ↵ once their value is committed (a money or number text that doesn't parse
  doesn't submit). Elsewhere plain ↵ doesn't submit: like Space, it gets into the focused
  control (opens a picker or picks in an open one, flips a toggle or checkbox, presses a button,
  starts a new line). Approval and destructive host dialogs (install, remove, recovery)
  have no ⌘↵ default and start on their safe button; small confirmations start on their
  confirming button, which ↵ presses.
- `TabbableControls`: WKWebView follows macOS's Keyboard navigation setting (off by default),
  which makes Tab skip buttons, links and pop-up buttons. Every such control without its own
  `tabindex` gets `tabindex="0"`, so Tab reaches them on every Mac. Chrome-based previews don't
  show the difference; check native Tab order with that setting off.
- `FocusHint`: a control with `data-key-hint` shows that text beside it while it has keyboard
  focus (and carries it as `aria-description`): column headers, resize edges.
- A new screen or Settings tab takes focus on its content region when focus is idle (the page
  body or that region), and a table appearing then takes it from the region.

`ownsCollectionKeyboard` (`lib/pane-navigation.ts`) decides which collection answers: the focused
one; in popover panes and dialogs only a focused one; otherwise the screen's first visible table.
Tables are `grid`/`treegrid` with rows carrying `aria-selected`, `aria-level` and `aria-expanded`;
lists are `listbox`es of options. Both point `aria-activedescendant` at the selection. Row ⋯ buttons
and group summaries are out of the Tab order (`.` and the drawer reach them). With nothing
selected, any move key selects an end item, and the focused container shows the ring. Collections
without focus use the inactive selection fill everywhere. Page Up/Down move a screenful of rows;
⌘↑/⌘↓ reorder rows by the drop rules (`keyboardMove` in `renderer/pure.ts`); ⌥←/⌥→ on a focused
column header moves the column. Key hints (`KeyHint`) are hidden from assistive technology; the
control carries `aria-keyshortcuts` (`ariaShortcut`). All controls draw a full-strength `--ring`
focus indicator (text fields keep a ring-colored border); `:focus-visible` falls back to a 2 px
outline. Focus indicators wait for the keyboard: `lib/input-modality.ts` sets
`html[data-input-modality]` to `keyboard` on a key press (not a modifier held alone), `pointer` on
a click or tap, and `none` when a view is shown (window focus, the popover opening), and
`index.css` hides rings and outlines unless it is `keyboard`, so focus placed by opening a window,
dialog or popover draws nothing until a key is pressed. Text fields keep their focus
border. The read-only terminal lets Tab, Esc and F6 leave and scrolls with the arrow and Page keys.


Settings → Keyboard lists ToolBelt's shortcuts from `lib/shortcut-reference.ts` (one action per
entry, grouped by where it applies, with search words; `test/shortcut-reference.test.ts`) through
`KeyboardShortcuts.tsx`: a search field (⌘F or /) that matches words, key names and symbols, and
links that jump to each group. A shortcut that is added or changed is updated there too.

## Installation, updates and recovery

The manager exposes observable phase, progress, errors and bounded logs. GitHub resolution
and verification happen before publisher execution approval. Approval tokens expire after
10 minutes; safe download cancellation discards incomplete work. Checks run every six hours,
are notify-only, and use the persisted stable/prerelease preference. Installation and updates
require a reviewed candidate; there are no unattended plugin upgrades.

Mutations are serialized per plugin, and registry writes merge current selections. The
upgrade sequence is:

1. Stage and verify the candidate while the old plugin remains active.
2. Ask the old plugin to prepare; refusal leaves its process and ongoing work untouched.
3. Stop owned processes, take the history's `upgrade` snapshot (see "History"; it waits only for
   the clone and never fails the upgrade), snapshot managed data and copy it to transaction
   staging.
4. Run the plugin's declared migration if needed; initialize fresh data independently of
   retained publisher/removal records.
5. Start the candidate against staged data in `probe` mode and await readiness. Plugin
   probe code must not schedule external work or perform external side effects.
6. Sync staged/snapshot trees, journal promotion and rename the previous/current directories
   with synced parent directories. Start final activation in `active` mode.
7. Sync final managed data, commit registry/journal, then retire temporary previous data.

Restoring a snapshot (see "History") reuses steps 2–7 with the installed version: prepare reason
`restore`, the same staging, migration, probe, promotion, syncs and journal, without a registry
selection change. Failure restores the previous selection/data and restarts it where enabled.
Startup recovers interrupted transactions; malformed journals are quarantined per transaction with diagnostics.
The durability helpers sync files/directories as well as atomic JSON; process-crash tests
exercise interruption boundaries. This is managed-directory recovery, not reversal of app
updates, external databases, dotfiles or network side effects performed by a plugin.

Disable retains code, data and secrets. Remove retains data and secrets by default, with deletion
of both as a separate explicit choice. Deleted data is initialized on a later install. The host retains three
historical selections/snapshots for recovery. Compatible old code can use the current schema;
incompatible recovery requires its matching snapshot and a warning about newer managed-data
loss. Recovery choices are revalidated on submission. Running helper leases pin package
versions and block managed-data/version changes; expired candidate and stale helper leases
are collected. CLI-name collisions are rejected. Cleanup navigation opens the plugin's own
screen and confirmation; the host never bypasses it by sending a destructive action.

Generic plugin runtime status types live in `src/shared/plugin-state.ts` independently
of native RPC types. This keeps the SDK release verifier typecheckable without a native devkit.

## SDK, plugin development and app delivery

The SDK is a versioned archive from this repository and can be consumed without a host
checkout. It includes types, lifecycle/path APIs, package/message validators, search helpers,
record facets with their reconciler and a fake host. The SDK Explorer lives in its own repository and exercises public features;
its bundled seed is materialized by the same installer once per profile. Removed or disabled
seed selections survive app upgrades, and a seed does not replace an installed version.

Plugin authors test built archives in ToolBelt's [plugin development mode](plugin-development.md):
a relaunch into a named development profile that runs only local and explicitly installed
plugins through the production package and runtime contracts. It needs no plugin sources.

App updates are a separate signed-DMG flow in `updater.ts`, with installed-plugin compatibility
preflight and busy-plugin preparation. Development builds permit manual metadata checks,
but scheduled app checks and app installation require a stable build or an explicit test
feed. The check button follows the request cooldown independently of installation support.
When a check finds a newer release on GitHub's latest-release feed, the updater also reads the
repository's release list once per available version (one page of 100, ETag-cached, best effort)
and keeps the app releases (`v<semver>` tags, no drafts, prereleases only when the update is
one) after the installed version as `history`, newest first, in `update.json`; the review shows
each release's notes and falls back to the latest release's notes without it.
`update.json` records the version of the last launch; the first launch of a newer version on an
updating build reports `updatedFrom`, which the Mac window (not the popover or a paired device) announces once with a toast and
acknowledges.
The app release contains its DMG. The SDK has a canonical, independently versioned sdk-v release. Plugin packages and terminal distributions have independent releases. Build and
release procedures are in [releases.md](releases.md); maintenance is in
[maintenance.md](maintenance.md), and author contracts are in
[plugins.md](plugins.md).

## Release tooling

The development-only SDK release entry point and executable are built from `src/release/`.
They reuse the host archive, package, protocol and lifecycle implementation. Runtime SDK
imports and plugin bundles do not load release tooling. Repository-owned `release.config.ts`
adapters supply version/changelog changes and specialized builders; shared code creates
archives, descriptors, hashes, release requests and frozen candidates.

Preparation opens a version PR. CI validates its request; merging authorizes publication from
the actual merged source. Read-only build/native jobs produce and test a candidate, retained
with its source/hash record. A separate publisher verifies uploaded draft bytes before making
the release public. Retries reuse the same candidate, and published assets/tags are immutable.
SDK releases and prereleases leave the app Latest feed unchanged. See [releases.md](releases.md)
for commands, permissions and recovery.

## Update navigation

The popover header keeps the app shortcut beside the ToolBelt name. A neutral Updates
button summarizes available app and plugin releases after 200 ms of pointer hover; in the popover
the summary hangs from the header's right edge, not the button's, so it stays inside the panel, and
leaving the button closes it after 150 ms (the pointer crosses a strip of header on the way).
Plugin availability dates record the first successful discovery of the current candidate;
app dates are release publication dates. Keyboard focus clears the plugin row highlight
and does not open the summary. Click or Enter opens `#/toolbelt/updates`, selecting About in Settings and revealing its Updates section. Individual plugin release controls live in Installed Tools.
Settings remembers its last tab. App and plugin update locations share a top-right exclamation badge with the Settings navigation controls and menu bar glyph. About's App card has an identity header (icon, repository link) and two labelled sections: Installed (version and source commit, channel, and the source commit's date as the build date) and Updates (status, last-checked date and time with its age, Check for updates, GitHub recovery notices, available update review and the manual install guide).
Settings uses the shared header tabs for Appearance, Keyboard, Plugins and About, in that order. About contains app updates and a nested, searchable Legal notice pane.
Settings tabs use ⌘A (Appearance), ⌘P (Plugins), ⌘K (Keyboard) and ⌘I (About), with icons and visible key hints. Text fields retain editing shortcuts.
Window icon buttons with a shortcut (sidebar ⌘B, details drawer ⌥⌘B, Settings ⌘,) carry no visible key hint; `ShortcutTooltip` shows, on hover or keyboard focus, what activating the button does in its current state and its keys in the usual key hint. The buttons expose `aria-keyshortcuts` and no native `title`.
Settings and plugin headers support ⌥⌘number and ⌃Tab navigation; F6 / ⇧F6 move between the window's focus regions (see Keyboard).
Shared tab strips hide scrollbar chrome, reveal the active tab, and expose edge arrows when overflow exists. The strip clips controls to its shared outline; adjacent free header space remains a native window drag target.
Main-window navigation cancels pending popover dismissal and explicitly activates both the application and its target window, including first creation. Keyboard focus is assigned to the actual WKWebView in that window at navigation and initial renderer readiness; Electrobun BrowserView wrapper pointers are never passed as native responder views.
Settings sections share grouped-card and heading components across tabs, with stable scrollbar space and matching content widths. Horizontal tab strips suppress vertical overflow and overscroll.
Plugins has Installed, History and (when development mode is available) Development tabs in the segmented style Agent Access uses; the last one is remembered (`toolbelt.plugins-tab`), and the `plugin-development` and `installed-plugins` Settings sections open those tabs (`installed-plugins:<id>`, used by a plugin's "needs an update" screen, also expands that plugin and scrolls to it). The Installed tab's Add plugin button, beside Check all, opens a dialog with the repository/tag form; a successful lookup closes it and opens the release review. Installed shows the time of the last full check (hidden when narrow), Check all and Add plugin, then search and filter chips with counts (All, Updates, Issues, Disabled, Local; chips with nothing to show are hidden). Each plugin is a compact row (icon, name, a status pill unless running, repository, version or installed → available, update status and the age of its last check, Update, its own check button and the action menu). Below a 36rem list width (a container query, so it follows the space the list has, not the window) the version and status replace the repository line, the status pill hides and Update is icon-only. Rows expand, several at once, into About-style Installed, Updates and Details sections (`components/about-section.tsx`); an expanded plugin becomes its own rounded block with space above and below. Keyboard: `/` focuses the search, ↓ moves from it to the first plugin, and Esc clears it or, when empty, leaves it for the content region so the next Esc closes Settings; on a plugin, ↑/↓ and Home/End move between plugins (↑ from the first returns to the search), → expands and ← collapses. While an action runs, the list's buttons stay focusable but `aria-disabled` (the shared lock ignores them, and the action menu doesn't open), and focus returns to where it was if the action's re-render dropped it. A plugin's own check is the manager's `checkUpdate` operation: it resolves only that plugin's release, refuses local archives and runs only when no other check is running, and it leaves the schedule's last full check and next check alone while replacing that plugin's line in the schedule's error. The sections separate identity, runtime status, the installed release, the future update-channel preference and available releases. The installed and available release channels are recorded independently from that preference; legacy records may omit them. Changing preferences clears stale availability, and installing a release preserves the existing update preference. Each plugin's Details have a collapsed Compatibility and details section (`src/bun/plugin-inspection.ts`): the installed manifest's ToolBelt, Bun, platform and protocol requirements checked against this host, required and optional capabilities marked by whether this host supports them, the SDK version the running plugin reported in its handshake, its declared `agent.access` (or that it declares none), data schema, what it provides, and when the installed and available releases were published and the installed version was installed. It reads only local state and never contacts GitHub or runs plugin code; release times come from the GitHub release when it is resolved, so older installations show them as not recorded. Each plugin's Details expose the last three timestamped activities, summarized by the latest one's kind (such as "Runtime failure"); recent check activities are retained in the registry across restarts. New check errors notify through a toast; opening Settings does not replay historical errors. Installed release metadata distinguishes resolved tags from explicitly requested tags; legacy unknown channels are labeled. Release review failures use toasts. Release reviews move and resize within the viewport with the opposite edge anchored and label approval as Install or Update; the global check button's tooltip shows the last check after 200 ms.
Enable/disable and destructive removal live in a compact action menu. Checking only records availability, while Update opens the existing release approval flow. A release this ToolBelt can't run is a successful check, not a failure: `resolveGithub` stages it for review (`stage`'s `review`), the registry keeps what it needs (`availableNeeds`: protocol, `requires`, capabilities), and the manager compares that with the running host each time it reads its state, giving `availableBlocked` (the reason) and `availableToolBelt` (the range, when the ToolBelt version is what's missing). So an app update makes the release installable without another check. Such a release is listed with its reason and a Review button; its review shows the ToolBelt it requires beside this one's version, keeps Update disabled and links to ToolBelt's update on About. It doesn't count in the badges, the popover's notice or the menu bar alert (`updateReady`), and agents read the reason beside the version. `install` checks compatibility again before the installed plugin is asked to prepare. Reload uses the host’s prepare-aware restart path.
Legal includes the app Privacy Policy and nested dependency notices. License notices include publisher repository links alongside exact published license files.
Escape dismissal of the popover restores the application captured before activation; blur dismissal does not change focus. The popover window can be larger than its panel while it catches up with the content; a pointer-down whose target is that transparent background (the root box, `#root`, body or html) dismisses like Escape.
Closing Settings restores a valid prior plugin route, otherwise a remembered installed plugin or the first installed plugin.
Appearance is one Theme gallery with the Light/Dark/System scheme control beside its title; each theme previews only in the colors ToolBelt shows now (the `dark` class on the root), and the chosen card uses the `selected` tint. Legal notices filter live and highlight matches with the shared warm amber search style; links open the package license file in the default browser.
About includes build version/source commit and dependency license acknowledgments generated from installed packages at UI build time.
Plugin source commits are retained from verified release descriptors for new installations and updates; older records may omit them. Settings controls
in both surfaces expose a Settings tooltip. Menu bar update badges use neutral contrast.

ToolBelt is the displayed marketing name; `toolbelt` remains the project/CLI name. Existing
profile directories, bundle paths and release asset names retain their compatibility spelling.

Signed distribution and evaluation bundles set both `CFBundleName` and `CFBundleDisplayName`
to ToolBelt. The application menu includes the native
About panel, using the bundle icon and version metadata.

App and installed-plugin cards always offer a manual release guide. Failed checks show a neutral recovery card explaining possible GitHub request limits without claiming a newer version exists. App guidance covers DMG replacement and retained profile data. Plugin guidance opens the owning repository’s stable/prerelease releases and accepts an explicit tag for the existing verified review/approval flow; it still requires GitHub access and never installs downloaded archives directly. Cached availability is labeled as previously found after check errors.

Popover quit confirmation first fades the sheet out (inert), waits for the native window to have room for it, then opens in the sheet's place: mounted inside the popover at its top-left and width, without an overlay or blur. A click outside it dismisses the whole popover rather than only the dialog, so the menu does not reappear while the popover fades out. Main-window confirmation retains its normal layout.

Release lookups share a profile-scoped public metadata client (`github-metadata.ts`). Its
bounded cache in `cache/github-metadata.json` retains successful JSON, ETags and validation
timestamps by exact release endpoint (repository/channel/tag). Conditional requests reuse
metadata on 304; concurrent identical lookups share one request. Cancellation detaches only
the subscriber. Publisher identity and archive integrity checks still run on cached metadata.
GitHub JSON messages, HTTP status and rate-limit headers distinguish exhausted quota,
secondary throttling, missing public releases, network failures and service errors. Origin-wide
cooldowns survive restart and block manual as well as scheduled metadata requests. Retry-After
(seconds or HTTP date) and exhausted-quota reset times set the earliest retry; absent valid
timing, throttling backs off from one minute to a thirty-minute cap. Requests are user/schedule
initiated; the client does not automatically loop. Failed checks retain discovered releases
and their last successful check time. One section-wide recovery notice below the check button shows the reason, retry duration/local
time and expandable GitHub response. The amber waiting notice becomes a green invitation to
check again when the retry window opens, describing the failure as historical. Browser release
guidance remains available on each card. Plugin approval displays the selected GitHub release’s
Markdown notes and links its publisher to that exact release. When it reviews an update of a
plugin installed from the same repository, the resolve passes the installed version and reads
one page of the repository's releases, so the review lists every release since, newest first
(`src/bun/release-history.ts`, shared with the app updater). Resizable dialogs move from their
header (or its focused arrow keys), with invisible edge/corner grips for resizing.

On a plugin screen one collection owns the arrow and action keys: the table or list holding
focus, else the first one shown, so a page with two tables never moves both selections. When an
action the person ran takes the selected row out of view (deleted, or moved into a collapsed
section) within three seconds, the selection moves to the next item still shown, else the
previous one; searching, filtering and collapsing never move it. Empty declared sections are
selectable like any group header.

GitHub failure notices are timestamped and shared by the app and plugin update surfaces through
profile-scoped metadata notifications. Active quota/throttling pauses API lookup and app download
controls, with focusable retry-deadline tooltips. Browser release links remain available. The green
retry notice expires two hours after the cooldown deadline. Other GitHub failures use red notices,
expire two hours after the failure, and leave request controls enabled, including when a service
error supplies Retry-After. Successful metadata requests clear the shared notice.

The failure message line shows the latest call's HTTP status, local response time and live
elapsed age when a call has been recorded. New rate-limit responses
retain whether the retry deadline came from Retry-After, quota reset, or ToolBelt’s fallback
backoff; older cached deadlines have an unknown source. Historical fallback waits are described
as precautionary rather than promising that GitHub’s limit has expired. Timeline request details
include available quota limit/remaining/used/resource, GitHub server Date, and request ID.
Request details also show the quota reset as a local timestamp with timezone,
separate from Retry-After or precautionary backoff timing.

The recovery warning also contains a shared 24-hour quota timeline for the profile. The
host records each HTTP release metadata call, asset download and redirect hop before
dispatch, and stores response status and quota headers as soon as they arrive. Shared
lookups and cooldown refusals add no HTTP row. `cache/github-history.json` retains only
the rolling day, across restarts; expired rows are pruned in storage and in the renderer.
The chart and table show remaining quota per response, missing-header/response states,
triggers and request details. Usage comparisons pair observations in the same origin,
authentication mode, resource, limit and reset window, showing GitHub's used-count change
beside host calls started between responses. These observations can suggest outside
traffic but cannot identify it or establish exact attribution across routing/IP changes
and concurrent requests. This history excludes independent plugin traffic and never
polls GitHub to fill gaps. Request credentials, query strings and bodies are not retained.
Quota analysis and per-call details start collapsed behind shared
plus/minus disclosures. Their height and opacity expand over 200 ms and collapse over
150 ms; reduced-motion settings disable these transitions. Disclosure state stays local
to the renderer, with keyboard-operable buttons and hidden content removed from tab order.
The entire recovery warning also starts collapsed, with its retry countdown following
the title so the deadline remains visible. The failure message carries the HTTP status,
local response time and elapsed age, without Show/Hide text or a separate response disclosure;
retry-source metadata remains in diagnostics rather
than a separate explanatory line. Disclosure content and the quota section have no divider.
Timeline request details open in an animated row spanning every table column; their
fields use the available width in a responsive grid rather than stretching one narrow cell.
Ready and warning recovery boxes align body text and the timeline control with the header
icon's left edge. The timeline uses a compact outline button
with a dropdown arrow; the inline failure metadata wraps when needed in narrow layouts.
