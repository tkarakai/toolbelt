# Maintenance

Start with [architecture.md](architecture.md) for ownership and invariants and
[plugins.md](plugins.md) for public author/update contracts. Keep reference documentation
aligned with current code. Temporary plans, review screenshots and execution logs are not
maintained repository documentation.

## Local development and checks

Use macOS and Bun 1.4.4, matching CI:

```sh
bun install --frozen-lockfile
bunx electrobun prepare
bun run typecheck
bun test
bun run views
```

`bun run dev` starts ToolBelt Dev with its own identity, profile, green icon and shortcut
⌃⌥⇧⌘T. The official shortcut defaults to ⌃⌥⇧T. `TOOLBELT_CONFIG_DIR` overrides the profile.
`bun run preview` builds the seed/UI and serves the real host/manager at localhost:5174;
`PORT` selects another port. It uses an independent preview profile and runs plugins in sandbox
mode ([plugins.md](plugins.md#sandbox-mode)); `PREVIEW_SANDBOX=0` turns that off. `/#popover` chooses
the popover surface on page load, so reload after changing the hash. The preview's own tabs act as
the Mac's window (they show as "You" and may revert and restore); connections that pair under
`PREVIEW_REQUIRE_PAIRING=1` act as paired devices, whose reverts and restores are theirs (`src/bun/preview-actor.ts`). Besides the debug
routes below it serves `POST /development` (a `DevelopmentRequest` as JSON, as the app's debug
channel takes it: [plugin-development.md](plugin-development.md#automation)) and `POST
/event?plugin=<id>&surface=<surface>&name=<event>[&device=<name>]` with the payload as a JSON body:
a person's event as the window, or as a paired device by that name, checked against the person's
screen like a click (it opens the screen for the event when no tab has it), answered with its
outcome once it settles.
`bun run preview` and `bun run views` first run `scripts/devkit.ts`, which prepares the
git-ignored Electrobun devkit (`.hutch/devkit`, imported by `vite.config.ts`) with `bun run
devkit` when a fresh checkout or worktree lacks it; `dev`, `build` and `typecheck` prepare it
themselves, and `bun test` doesn't need it.

`bun run build` creates the official-identity app and update bundle under `build.noindex/`
and `artifacts/`. `bun run dmg` creates a verified disk image from the real update-bundle
app. `bun scripts/run-evaluation.ts` copies a built app outside the checkout and launches
with temporary profile, renderer preferences, TUI installation home and distinct shortcut
(prefix `TOOLBELT_SANDBOX=1` to run its plugins in sandbox mode).
Generated apps are unregistered from Launch Services after builds.

Dev and app builds share a lock. If an existing dev session is running, leave it alone and
build a disposable source copy with separate config/ports.

## Testing remote access

The browser preview simulates Tailscale: it never runs the real CLI. Its pretend remote server
listens on `REMOTE_PORT` (default 47389, away from the app's 47380/47381), and
`/remote?scenario=ok|missing|stopped|nohttps|conflict` chooses what the pretend CLI reports.
To see devices, connect WebSockets to the pretend server's `/rpc` with
`Tailscale-User-Login: owner@example.com` and an `X-Forwarded-For` tailnet IP (100.64.0.2 and
100.64.0.3 are known peers). Check phone layouts with `chrome-devtools-axi emulate --viewport
"390x844x3,mobile,touch"` (also 375×667): no popover, no key hints, the **Show tools** sheet
and its edge swipe, the bottom tab bar, stacked toolbars, details and dialogs as bottom sheets,
no horizontal overflow or squeezed text, the connection banner when the server stops. Check
every plugin screen and Settings tab with real data (a copy of a Dev profile in a temporary
`TOOLBELT_CONFIG_DIR`), and check the wide window and the popover haven't changed. Gestures can
be driven from `chrome-devtools-axi eval` with synthetic `PointerEvent`s (`pointerType:
"touch"`) and `TouchEvent`s. Add `--user-agent` with an iPhone or
Android string and open `/?install` to see the install card; desktop Chrome fires
`beforeinstallprompt` on localhost, so Android shows the button (don't press it in the
automation browser).

For a native check, run ToolBelt Dev with a temporary `TOOLBELT_CONFIG_DIR` whose
`settings.json` has `"remote": {"enabled": true, "port": <free port>}` and a distinct debug port.
`/state` reports `remote`; requests to the port need the owner's login header. Never create,
change or remove Serve rules on a real Tailscale configuration in tests; `test/` uses fake
runners, and only the owner creates rules, from the Remote Control tab.

## Previewing app updates

In ToolBelt Dev, open Settings → About → Updates and use **Development preview**.
Choose **Check failed / manual guide** to preview the GitHub recovery card and DMG instructions, **Check failed / cached update** for previously discovered availability, or **No update / manual link** for the always-available fallback. Retrying a simulated check preserves its selected scenario. Choose Available to review the confirmation, then select download, verification,
installation, restart or failure stages inside the dialog. Off restores live state.
The browser preview accepts `/update?recovery=quota`, `throttled`, `missing`, `network` or
`service` to exercise recovery cards; quota/throttling simulate a twelve-minute cooldown.
`/update?updatedFrom=0.0.9` shows the toast of the first launch after an upgrade.
This renderer-only simulation intercepts update actions and never downloads, replaces
or restarts an app. The browser preview also has its existing simulated update flow.

## Tests by boundary

| Change | Checks |
| --- | --- |
| Renderer/layout/theme | Renderer-pure, validation and theme tests; real wide/narrow browser and native screens, dialogs, inspector and tool expansion |
| Manifest/protocol/capabilities | Package, validation, SDK/fake-host and malformed/flood fixtures; update SDK Explorer coverage |
| Event payloads/action resolver | `test/actions.test.ts` (every addressable node, refusals, payload bytes) and the host's refusal tests; a new node or event shape updates `src/shared/actions.ts` with its renderer call site. Click real actions in the preview (row menu, split button, dialog, composer, drawer field) and check the plugin still gets them |
| Language & region | `test/formats.test.ts` (formats, parsing and round trips across regions; pinned tables, so they hold on Linux CI), `test/preferences.test.ts` (the Mac's values, picks, the service), `test/sdk-preferences.test.ts` (the fake host), `test/typed-values.test.ts` (the `typed-values/ledger` fixture through the host), validation and agent tests. Preview with an isolated `TOOLBELT_CONFIG_DIR`, `TOOLBELT_MAC_PREFERENCES` standing in for the Mac and `PREVIEW_PLUGIN_DIRS=test/fixtures/typed-values`: change Settings → Language & region and check the ledger, History and the date picker redraw. Never write the Mac's defaults |
| Installer/lifecycle/data | Packages, activation-integrity, owned-process and power-recovery tests; real package install/prepare/probe/restore/remove with isolated data |
| Assets | Asset-path/content validation tests and rendered icons/images on both surfaces |
| Manager | Real service/RPC/UI review/install, channel/check/cancel/cleanup/remove/recovery and reactive state; backend validation remains authoritative |
| Development mode | Development tests; preview with `TOOLBELT_DEVELOPMENT_PROFILE`; isolated native enter/exit relaunch, refusal, local load/watch/reset, sandbox toggle |
| Sandbox mode | Development, host, packages and SDK tests (environment per mode and profile, never on the app's own profile, `ctx.sandbox`, the preview default); the "sandbox" row in the sidebar's footer (an icon when collapsed; a chip in the narrow screen's tools sheet), popover and window title |
| Remote access | Tailscale, remote-server, remote-access and remote-client tests; preview Tailscale scenarios and phone emulation; isolated native server and owner-check probe |
| Plugin services | `test/services.test.ts`: manifest and message contract, permissions file, broker over fake endpoints (caller identity, undeclared, unauthorized naming every provider, API versions, limits, timeouts, providers stopping, holds, forgets) and over real plugin processes (a faked caller ignored, an oversized answer, a crash mid-call), change signals over fake endpoints and real processes (who hears them, merging, `all` past the limit, `caller`, `yours`, the rate limit, drops logged once, strict validation both ways), SDK over the fake host, Settings → Plugins allowing, stopping and moving a use (with and without deletion); `test/sdk.test.ts` for `ctx.services.notify` and `onServiceChange` |
| Record facets (`src/sdk/facets.ts`) | `test/facets.test.ts`: every facet's checks and limits, unknown properties ignored, policies and memories, repeating dates, and `reconcile` over every status-to-status move with and without mirror, changes by hand (by comparison and `manual`), missed and repeated signals, random sequences reconciled twice, existence, phase, conditions and due dates before and after the person's edit; docs/plugins.md, "Record facets", and SDK Explorer's coverage with them |
| Plugin secrets | `test/secrets.test.ts` (memory backend, host write path, SDK); `TOOLBELT_TEST_KEYCHAIN=1 bun test test/secrets.test.ts` also round-trips the real login Keychain under a throwaway service it deletes. Preview keeps secrets in memory (`PREVIEW_KEYCHAIN=1` uses the preview profile's own Keychain services) |
| Voice (`ui.voice`) | `test/voice.test.ts` (validation, host sessions against `test/voice-fixtures`, `VoiceRoutes`, SDK over the fake host); the browser preview with a fake microphone (Chrome `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`) and a source plugin (`PREVIEW_PLUGIN_DIRS=/path/to/plugin`, which runs those folders instead of the installed packages); a real microphone on the Mac app and a paired phone. The voice link (`test/voice-link.test.ts`): open `/?voice` in the phone emulation (with `--use-file-for-fake-audio-capture=<silent WAV>`, since the `talker` fixture reads samples as commands); Chrome counts DevTools navigation as a tap, so leave out `--use-fake-ui-for-media-stream` to see the **Start talking** dialog |
| Call word standby (`ui.voice-standby`) | `test/standby.test.ts` (rules, `Standby` with a pretend helper, host sessions against `test/voice-fixtures/sleeper`, SDK over the fake host); `test/standby-mic.test.ts` (the helper, macOS only; opens no microphone); the browser preview with `PREVIEW_PLUGIN_DIRS=$PWD/test/voice-fixtures/sleeper`: `GET /standby?locked=1` changes what its pretend microphone sees, and POSTing raw 16 kHz PCM16 to `/standby` whose first sample is 9 calls the fixture, in the newest tab (`/#call` is the panel). A paired device listening: `PREVIEW_REQUIRE_PAIRING=1`, with the page under another host name (a small proxy that rewrites `Host` and `Origin`, at `http://phone.localhost:<port>`), since `localhost` is the Mac's window. Headless Chrome needs `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream --disable-audio-output`. In the app, the debug channel's `/call?plugin=<id>` opens a call and `/state` has `standby`, `call` and `trayImage` (with `-ear` while the Mac listens) |
| Screen in view (`in-view`) | `test/host.test.ts` (the `floater` fixture declares it: told when ready, on changes and after a restart; plugins that don't declare it told nothing; `InViewRoutes`' screen used last) and `test/sdk.test.ts` (`ctx.inView`, `onInView`, the fake host's `inView`); in the preview, a source plugin that declares it (`PREVIEW_PLUGIN_DIRS`) while switching plugins and opening Settings, read from the development diagnostics' `host-message` entries |
| Change journal | `test/journal.test.ts`: entries per actor from a real fixture process, what isn't journaled, coalescing, outcomes, no values, the chain's checks, an unwritable journal, plugin removal, monthly files (headers, the chain across files, the old `changes.jsonl` as the first file, retention, a clock going back) |
| History (snapshots) | `test/history.test.ts`: cutting stability and sizes, SQLite page cutting, dedup across snapshots, byte-for-byte rebuilds, exclusions, retention tiers and the cap, crash leftovers and failed snapshots, clones during write-then-rename, and with the notes fixture: change, start and upgrade snapshots, coalescing, holds, an unwritable history and the debug routes. Exercise real snapshots through the preview's `/history` routes on its own profile |
| History (records, revert) | `test/history-records.test.ts` (the `records/tasks` fixture, and `journal/ledger` as a plugin without records): records validation and caps, secret records refused, records of unjournaled events ignored, host field records (select labels, coalescing, sensitive masking, page forms), the right `seq`, field reverts (success, a stale value, the field or row gone, a revert reverted), action reverts (success, `InvalidInput`, undeclared, external, nothing to revert), bulk partial reverts, the `toolbelt:revert` entry and chain, agents and paired devices refused, pruning by age and cap, Delete history and removal, records across a restore, a damaged and a locked database; `test/sdk-records.test.ts` for `ctx.recorded`, `onRevert` and the fake host. Exercise a scratch protocol-3 plugin built against the local SDK in the preview on a sandboxed development profile: load it with `development` `load` over the RPC socket, send events, read `/history/records` and revert with `POST /history/revert` |
| History (views) | `test/history-views.test.ts` (the `records/tasks` fixture): `history` nodes filled for the window, devices and agents, masking, refills, paging, Revert from a node and its refusals, the History screen's entries, `ui.history`, the preview's actor split and the naming helpers; scenario `33-history` for `read_history` and `toolbelt history`. In the preview with the demo above: a drawer's timeline, Revert and a refusal, Show more, the History screen's opened entries, an entry revert with a partial failure, a revert's name and Show that change, an agent's change with Open in Agents › Activity, the popover's quick view, a paired connection (`PREVIEW_REQUIRE_PAIRING=1`) without Revert, wide and phone widths, light and dark |
| History (restore, screen) | `test/history-restore.test.ts` (rig in `test/fixtures/restore/`): round trips keeping excluded folders, undo, a busy plugin's refusal, failures before and after the swap, helper leases, migration from an older schema, newer and unmigratable schemas never offered, unreadable lists, protected snapshots across restarts, SIGKILL at every boundary with recovery and one journal entry, malformed restore journals, preview counts, entries filters (plugin, who, result, kind, time, search words, through the request) and paging, the overview and the debug routes. In the preview (a sandboxed development profile with SDK Explorer): the History tabs in the second sidebar, Changes' search and filters, Restore… with the time picker and chips, the preview, a refusal (SDK Explorer's Defer switch), Delete history…, wide and phone widths, light and dark, and an interrupted restore with `crash.ts` |
| Agent interface | Agents unit tests, agent scenarios over MCP and the CLI, MCP conformance; optional MCP Inspector smoke check (`TOOLBELT_MCP_INSPECTOR=1`). Serializer or tool changes: add or update a scenario ([docs/agent-interface.md](agent-interface.md#testing)). Declared-map changes (the declaration schema, `declarePlugin`, `renderProblem`, `declaredMap`): `test/sdk-declared.test.ts`, `test/host-declared.test.ts` (the `agents-declared/chores` fixture, broken on purpose with `TOOLBELT_TEST_CHORES_BREAK`) and scenario `37-declared-map`; keep docs/plugins.md, "Declaring the interaction map", and the map's wording in docs/agent-interface.md with them. Acting or approval changes: the acting scenarios (`setup.acting`, the `errands` fixture), `test/agent-act.test.ts`, conformance on both eras, and the approval dialog and Settings → Agent Access → Making changes in the preview at desktop and phone widths, light and dark (a disposable copy whose preview loads `test/fixtures/agents-act`, driven with `toolbelt act`/`fill` on its socket) |
| App updater/packaging | Updater unit tests, clean app builds, mounted DMG identity/version/signature and disposable updater rehearsal |

Plugin behavior belongs in plugin repositories. Host tests use generic valid/broken fixtures;
consume real released archives for integration without maintaining duplicate plugin source.
Use fake software providers and scratch commands for mutating actions. Run real plugin archives
in sandbox mode: the preview (its default), a sandboxed development profile, or
`TOOLBELT_SANDBOX=1` with a scratch `TOOLBELT_CONFIG_DIR`, and confirm with process monitoring
that the plugin starts no real tools.

## Debugging

Host GitHub traffic is retained in `cache/github-history.json` within the profile
(normally `~/Library/Application Support/Toolbelt`). One record is persisted before
each release metadata request, asset download and redirect hop, then updated when response
headers arrive or a network error occurs. Records include a UUID, local start/response epoch
milliseconds, process ID, trigger, sanitized endpoint, conditional/authenticated flags,
HTTP status, and an allowlist of GitHub date/request ID/quota/retry headers. Bodies,
credentials and query strings are excluded; custom feed paths remain visible. Failed
logging never blocks checks. Missing responses remain visible after restart.

History keeps every call from the rolling last 24 hours, pruning on load, write and read,
plus once per minute while the profile client is running. There is no older rotation.
The app and plugin recovery warnings share the same history. The quota timeline shows
remaining quota samples, one table row per HTTP call, response details, and changes in
GitHub used count beside ToolBelt calls started between comparable responses. Comparisons
require the same origin, authentication mode, resource, limit and reset window. Shared
lookups and cooldown refusals make no call and add no row. Headers absent from downloads
or failures remain unknown, never zero. Older rows also expire in the renderer without
network requests. The first version starts a new history; old checks cannot be reconstructed.

GitHub anonymous quota belongs to the public IP. A larger usage rise than recorded calls
can suggest outside traffic, but overlapping requests, IP changes and regional routing
prevent exact attribution. Plugin-owned requests and other applications are outside this
host history. Diagnostics send no additional GitHub requests.

For a disposable native run:

```sh
TOOLBELT_CONFIG_DIR=/tmp/toolbelt-debug-profile TOOLBELT_SANDBOX=1 TOOLBELT_DEBUG_PORT=47811 bun run dev
curl http://127.0.0.1:47811/state
curl -X POST 'http://127.0.0.1:47811/eval?target=window' -d 'document.title'
```

App controls include `/popover`, `/hide`, `/window?plugin=<id>&screen=<id>`, `/window-frame?x=&y=&width=&height=` (moves and sizes the open window, as dragging it would), `/call?plugin=<id>&surface=&composer=` (as when a call word is heard) and `/close`.
The debug channel is local and enabled for development, or stable runs with an explicit
update feed/debug setting. `window.__tbEvent(plugin, surface, name, payload)` sends plugin
events; `window.__tbPerf` records render timing. Hidden windows are throttled by WebKit.
`/state` reports the mode and plugin profile; POST `/development` drives plugin development
mode (see [plugin-development.md](plugin-development.md#automation)).

The change journal ([architecture.md](architecture.md#change-journal)) is checked at start: problems
are logged on stderr as `change journal: N problems in …` with each line number and kind, and
write failures as `change journal: can't write …`. `/state` carries a `journal` summary (entries,
last `seq`, break count, `writable`, `error`, `dropped`). `GET /journal?limit=N` returns the full
status with every break the check found (the first 100, each naming its file) and `newest`: the
newest N entries across files (default 50, at most 1,000), newest first. It only reads; nothing
edits or deletes entries. The browser preview serves the same `/journal`.

Snapshots ([architecture.md](architecture.md#history)) log failures on stderr as `history: can't
snapshot <plugin>: …` (once per distinct error) and pruning failures as `history: can't prune …`.
`/state` carries `history.plugins`. The debug channel and the browser preview (on its own profile)
serve:

- `GET /history`: the status of every plugin's history;
- `GET /history/snapshots?plugin=<id>`: its snapshots, oldest first (id, time, reason, journal
  `seq`, version, schema, exclusions, file count, bytes);
- `GET /history/size?plugin=<id>`: its bytes on disk, measured now, and its snapshot count;
- `POST /history/snapshot?plugin=<id>`: takes a snapshot now and returns it with what it cost
  (`cloneMs`, `cutMs`, files read and reused, pieces written and their bytes);
- `GET /history/points?plugin=<id>`: the snapshots it can be restored to, oldest first (`migrate`
  when its migration converts one);
- `GET /history/preview?plugin=<id>&snapshot=<id>` (or `at=<ms>`: the newest point at or before
  it): what a restore would lose, as the History screen shows it;
- `POST /history/restore?plugin=<id>&snapshot=<id>` (or `at=<ms>`): restores it, by the person,
  through the real transaction; a refusal or failure answers 409 with the reason;
- `POST /history/delete?plugin=<id>`: deletes its history, snapshots and records (its journal
  entries stay);
- `GET /history/records?plugin=<id>` with `row=<id>` (a row's records) or `seq=<n>` (a journal
  entry's), else the newest; `before=<record id>` and `limit=` page: records newest first, sensitive
  values masked, never revert payloads;
- `POST /history/revert?plugin=<id>&seq=<n>` (optionally `record=<id>`): reverts the entry's
  records as the person in the window, returning which were reverted, which weren't and why, and
  the `toolbelt:revert` entry's `seq` when anything reached the plugin.

### Per-record history in the preview

`test/fixtures/records/tasks` doubles as a demo plugin (two tasks with a drawer form, revertible
actions, a refused revert and a `history` node in each drawer); it stays a test fixture, never
bundled. `demo.ts` beside it builds it as a local archive (`--out`, default
`$TMPDIR/toolbelt-tasks-demo`), loads it into a preview on a development profile and makes sample
changes as you and as a paired "iPhone":

```sh
export TOOLBELT_CONFIG_DIR=$(mktemp -d) PORT=5180 REMOTE_PORT=47480
TOOLBELT_DEVELOPMENT_PROFILE=history-demo bun run preview   # sandboxed by default
bun test/fixtures/records/tasks/demo.ts --port 5180         # in another terminal
```

Then open `http://localhost:5180/#/tasks`, select a task (its drawer ends with History) and open
`http://localhost:5180/#/_history`. The sample changes include a bulk snooze whose revert puts back
#13 and refuses #12, a snooze that reverts, a pin whose revert the plugin always refuses, and form
fields (a title from the iPhone, a status, a sensitive token). For an agent's change, start the
preview with `PREVIEW_AGENTS=1` and a short `TOOLBELT_AGENT_SOCKET`, run `bun src/cli/toolbelt.ts
--socket <socket> fill tasks main task --row 12 --set Title="Pay invoice soon"`, allow it in the
browser, then read it back with `toolbelt history tasks`. `--build-only` builds the archive
without a running preview; `--no-changes` loads it without sample changes. Remove the scratch
`TOOLBELT_CONFIG_DIR` afterwards.

Records failures log as `history: can't write|read|prune …/records.sqlite: …` (once per distinct
error) and show in `/history` as `records.error`. A damaged database is set aside as
`records.damaged-<time>.sqlite` and a new one started; delete that copy once it's no longer of
interest. Never edit `records.sqlite` while ToolBelt runs: a lock makes ToolBelt skip records.

```sh
curl -X POST 'http://127.0.0.1:5174/history/snapshot?plugin=sdk-demo'
```

Never delete pieces, lists or `restore.json` by hand; pruning keeps every piece a list uses and
the snapshot before the latest restore. An interrupted restore is a transaction in
`plugins/transactions/` like an interrupted upgrade, recovered at the next start; never delete it
to unblock anything. To rehearse one, stop the preview on a scratch development profile and run
`bun test/fixtures/restore/crash.ts <profile> <snapshot> <boundary> <plugin>`, which kills itself at
that boundary, then start the preview again and check the data and `/journal`.

Protocol stdout must remain JSON-lines; diagnostics use stderr. Inspect manager activity,
errors and development-mode diagnostics before restarting. Never edit active package files: integrity
verification rejects bytes that differ from the approved archive. Use a new plugin version
or a fresh isolated development profile instead of weakening this check.

SDK release-only CI and candidate builds use `bun run sdk:check` for the SDK runtime and
its bundled release-tool dependencies. Changes outside the exact SDK release metadata
allowlist keep full app CI. See [releases.md](releases.md#product-specific-validation).

CI runs on Linux except where macOS is required. The Linux `Test` job validates the release
request, selects the scope, runs the SDK checks or the SDK typecheck and every test but
`test/hotkey.test.ts` and `test/standby-mic.test.ts`, and packages the SDK. The `macOS app` job runs only the macOS-bound
work: the Electrobun devkit and app typecheck, the Carbon hotkey and standby helper tests, the app build with its
signature check and the disk image; it is skipped for SDK release-only diffs. Keep new tests
platform-neutral (fake `hdiutil`, injected executables) so they run on Linux; tests that load
macOS frameworks belong in the macOS job's explicit list.

## Maintaining SDK, renderer and demo

`src/shared/protocol.ts` defines public nodes/events. `src/shared/package.ts` defines package
metadata, capabilities and limits; `validation.ts` implements runtime checks. Keep all three,
the React renderer, SDK exports and tests consistent. Preserve compatible older SDKs; negotiate
optional capabilities through `Context.capabilities` and increment protocol major only for
an incompatible transport contract. The SDK diagnostic version is `SDK_VERSION`.

Build its distributable with `bun run sdk:package`. The archive includes TypeScript sources,
package exports, runtime validators, author package validation and fake-host utilities, and
must work without a ToolBelt checkout. Publish immutable SDK assets and pin them in plugin
repos. Run plugin contract tests and SDK Explorer coverage when changing public behavior.

The seed is an independently built archive from `toolbelt-sdk-demo`. To update it, publish
and verify the demo package in its own repo, then use `bun run seed:update --tag <tag>` (it takes the release's `darwin-arm64` archive, else its `portable` one) to open a PR updating the exact URL/SHA-256 in
`seed.config.json`. `bun run plugins` verifies/materializes it into ignored `build-seed/`.
Never replace that step with source compilation. Verify fresh profile installation and that
removed/disabled/installed selections persist across subsequent app starts and seed versions.

## Plugin update operations

The manager checks public GitHub releases every six hours and on manual request. Stable is
the default; prereleases are explicit. The publisher/id binding, exact archive and compatibility
are reviewed before execution. Updates defer when plugin work cannot safely stop. A running
CLI helper can block version/data changes until it exits. See [plugins.md](plugins.md) for
publishing an update, migrations, immutable versions and schema-aware recovery.

Keep pending approvals leased until install/discard/expiry. Keep live helper leases and
historical packages/snapshots intact during collection. Never manually delete transaction,
backup or registry entries to unblock an upgrade. Use an isolated profile to reproduce
recovery failures and preserve the affected user's data.

For changes spanning the host and plugins, follow the brief sequencing and pinning guidance
in [releases.md](releases.md#coordinating-app-sdk-and-plugin-changes). Release-only PRs
remain separate from implementation PRs, with complete checks for the products released.

## Releases

[releases.md](releases.md) is the authoritative app and SDK runbook. It identifies
which commands publish, exact prerequisites/artifacts, tag/draft/verification/publication
steps, SDK/plugin dependency ordering and failure recovery. Release commands prepare version PRs; merging a validated release PR authorizes CI publication. Local build/package commands do not publish.
Read that runbook before invoking any publication command.

## Updater rehearsal

To rehearse an app update, build old/new versions in a disposable source copy (temporary
version changes only there), copy the old signed app out of its DMG into a temporary folder,
and serve the new DMG plus a GitHub-style JSON feed using `Bun.serve`. Feed fields include
`tag_name`, asset `name`, `size`, `digest` and `browser_download_url`. Launch with
`TOOLBELT_UPDATE_FEED`, `TOOLBELT_CONFIG_DIR` and a distinct `TOOLBELT_DEBUG_PORT`/shortcut.
Check compatibility rejection before download, busy-plugin refusal, bad hash preservation,
signed swap/relaunch and retained managed data. Never use the daily installed app. Stop only
owned PIDs, detach owned mounts and remove owned Launch Services registrations afterward.

App disk-image creation and verification mounts retry only `Resource busy` and
`Resource temporarily unavailable` errors, with five attempts and 1/2/4/8-second delays.
Other errors fail immediately; exhausted retries still require inspecting and retrying the release.
