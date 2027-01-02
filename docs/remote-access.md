# Remote access

Remote access serves ToolBelt and every installed plugin to the owner's phone or tablet,
from anywhere and over slow connections, through Tailscale. This document is the reference
for how it works and why. [architecture.md](architecture.md) summarizes it and
[maintenance.md](maintenance.md) covers testing it.

The use is personal and private: the screens show the processes, packages and data on one
person's Mac. Remote access is **remote control of the Mac**. Plugins keep running on the Mac,
and every host action keeps its Mac meaning (clipboard, revealing files, opening terminals,
file icons). The remote device is another screen, keyboard and pointer, with the limits of a
small touch screen.

Non-goals: a native iPhone app, running plugins on the phone, cloud relays, plugin-sent
notifications, mobile-specific plugin screens. The one notification is ToolBelt's own, as an
agent asks for approval (see Push notifications).

| Area | Implementation |
| --- | --- |
| Shared types, close codes, badge total | `src/shared/remote.ts` |
| Tailscale CLI: discovery, status, Serve rule | `src/bun/tailscale.ts` |
| HTTP/WebSocket server, request checks, outgoing queue | `src/bun/remote-server.ts` |
| Which local user is behind a loopback connection | `src/bun/peer-owner.ts` |
| Paired devices, pairing codes, the devices file | `src/bun/pairing.ts` |
| Push: VAPID key, payload encryption, delivery | `src/bun/web-push.ts`, `src/bun/approval-notify.ts` |
| This device's push subscription | `src/ui/lib/push.ts` |
| Server lifecycle, owner, rule, reachability, devices | `src/bun/remote-access.ts` |
| App wiring: remote views, allowed methods, navigation | `src/bun/index.ts` (remote access section) |
| Browser connection: reconnects, heartbeat, visibility | `src/ui/lib/connection.ts`, `src/ui/lib/store.ts` |
| Device detection, key hints | `src/ui/lib/device.ts`, `index.css` |
| Narrow layout, touch gestures | `src/ui/App.tsx`, `components/mobile-tab-bar.tsx`, `components/tab-sidebar.tsx`, `lib/touch.ts`, `lib/hide-on-scroll.ts`, `hooks/use-mobile.ts`, `renderer/Render.tsx` |
| Connection banner, badge, service worker, install card | `src/ui/remote-client.tsx` |
| Install help rules (device, browser, steps) | `src/ui/lib/install.ts` |
| Voice link: rules, starting, This device help | `src/ui/lib/voice-link.ts`, `src/ui/VoiceLink.tsx`, `src/ui/RemoteAccess.tsx` |
| Settings → Remote Control | `src/ui/RemoteAccess.tsx` |
| Web app shell | `src/ui/public/sw.js`, `manifest.webmanifest`, `index.html`, copies in `electrobun.config.ts` |

## Setup

1. Install Tailscale on the Mac and the phone, sign both in to the same account, and enable
   MagicDNS and HTTPS certificates for the tailnet in the Tailscale admin console.
2. In ToolBelt, open Settings → Remote Control, check the Tailscale rows, choose **Create
   Tailscale rule…** and confirm, then turn remote access on.
3. Choose **Pair a device** and scan its QR code with the phone's camera. The page opens
   already paired and shows how to add ToolBelt to the home screen (on Android, an **Install
   ToolBelt** button). Opened from the home screen, the app pairs once more: choose **Type a
   code instead** and enter the code it shows. Later devices can be paired from the Mac or from
   a device that is already paired.

Recommended tailnet hygiene (the tab repeats it):

- Add only devices that lock automatically with a passcode or biometrics.
- Turn on device approval, so a newly signed-in device needs approval before it joins.
- Keep node key expiry on, so devices sign in again periodically.
- Remove a lost device in the admin console immediately.
- Give the Mac a nondescript machine name: Tailscale's HTTPS certificates appear in public
  Certificate Transparency logs, which publishes the machine and tailnet names (not content).
- If other people share the tailnet, restrict the port in the tailnet policy to your own
  devices (an ACL rule accepting only you → you:`<port>`, with no broader rule covering it).
  The owner check below already refuses them; the ACL adds a network layer underneath.

## Plugins run on the Mac; the phone is a remote surface

iOS does not allow an app to spawn Bun processes or download and run code, and the main
plugins (Processes, Upkeep) are about the Mac itself. The architecture already separates the
two halves: plugins send complete declarative trees over JSON lines, and the renderer is an
ordinary React web app. Remote access serves that renderer to other devices and bridges the web
view RPC over a WebSocket, the way the browser preview always has.

## Security: Tailscale, then pairing

Tailscale decides who can reach ToolBelt: device identity, encryption and the owner's account.
Pairing then decides which of the owner's browsers may use it: a work laptop, an old tablet or
a lost phone that is still signed in to the account gets nothing until it is approved, on the
Mac or from a device that is already paired (see Pairing). There is no ToolBelt password.

**Owner check.** `tailscale serve` adds a `Tailscale-User-Login` header to every request it
forwards and removes any copy the client sent. The server accepts a request only when that
header equals the login that owns the Mac (`tailscale status --json`: `Self.UserID` looked up in
`User`). That refuses:

- people using a node shared into the tailnet from another tailnet;
- tagged devices (servers, agent machines), which Tailscale never gives identity headers;
- anything that reaches the loopback port directly instead of through Serve, including a DNS
  rebinding page in a browser on the Mac.

Tailscale's guidance for identity headers matches this design: listen only on localhost, so
nobody off the Mac can bypass Serve and send their own headers. On the Mac, though, every
account and daemon shares loopback and could forge the header. **Peer-owner check**
(`src/bun/peer-owner.ts`): before the `/rpc` socket opens, the server looks up the process on
the client end of the loopback connection (`netstat -anv`, which reports any user's sockets)
and its user (`ps`). Through Serve that process is Tailscale itself: the App Store extension
runs as the signed-in user, the standalone and open-source daemons as root. Any other owner,
an unknown connection or a failed lookup is refused (403). Processes of the same user still
pass; they could already act as that user. Static files skip the check: they are the public UI
build.

Serving on an owner-only Unix socket (`tailscale serve unix:/path`) would avoid loopback
entirely, but the App Store build's network extension is sandboxed and can't connect to Unix
sockets outside its own container: such a rule answers 502 wherever the socket lives (checked
with Tailscale 1.104 under Application Support, `/tmp`, `$TMPDIR` and `~/Downloads`). Its
app-group container is protected from other apps.

The owner's login is read when remote access starts and on every
status refresh; while it is unknown the server refuses everything (503).

`checkRemoteRequest` also requires:

- a loopback peer (Serve);
- a `Host` on the allowlist: `localhost`, `127.0.0.1`, `[::1]` and the Mac's MagicDNS name;
- an absent `Origin`, or one equal to the request's own host. Browsers don't apply the
  same-origin policy to WebSockets, so this is what stops a page open on the phone from
  connecting to the Mac.

Responses carry CSP `frame-ancestors 'none'`, `nosniff` and `no-referrer`. `X-Forwarded-For`
(the device's tailnet IP) is read only from a loopback peer and only identifies the device in
the list; it never authorizes anything.

**Device security belongs to the device and the tailnet.** Anyone holding an unlocked, paired
device signed in to the owner's Tailscale account has full control of the Mac through ToolBelt.
ToolBelt cannot check whether a device has a passcode; that, and the tailnet hygiene above, are
the owner's responsibility.

Everything is available remotely, including plugin installation, approvals, updates, Settings →
Agents (turning agents on or off and each plugin's access) and the Remote Control tab itself. Remote connections get the same request handlers as a web view except
`popoverLayout` (the native popover's geometry) and `development`: plugin development mode
approves execution of local archives and stays on the Mac. `setShortcut` and `pauseShortcut`
also stay: the global shortcut is the Mac's, and a connection lost while recording would leave
it paused, so the Keyboard tab hides the shortcut recorder remotely. `standby` only reads: the Mac's
microphone is allowed and paused on the Mac, while `standbyListen` lets a paired device use its own
([architecture.md](architecture.md), "Standby microphone"). `push` works only for a
paired device's connection. Unknown methods fail closed. Of the web view messages, remote
connections may send `selectionChanged`, `quit`, `inView`, `viewHidden`, the voice messages, `standbyAudio` and `standbyStop`;
window commands (close, zoom, show, hide) are the Mac's.

A sleeping Mac can't be reached. **Keep the Mac awake** in Settings → Remote Control, also from a
paired device, stops it from going to sleep by itself while ToolBelt runs
([architecture.md](architecture.md#keep-awake)).

## Pairing

Every browser connection must present a paired device's token, or pair, before anything else
works. The owner and peer-owner checks still come first; pairing is a second gate, not a
replacement.

- **Who approves.** ToolBelt on the Mac, or on any device that is already paired: **Pair a
  device** works remotely too. That is deliberate. A paired device already has full control
  (it can install plugins, which run code on the Mac), so letting it approve more of the owner's
  devices adds no power, and it lets the owner pair a tablet away from the Mac. The new device
  must still be signed in to the owner's Tailscale account and pass the owner check, so a paired
  device can't let anyone else in. **Remove…** takes approval back from any device, including
  ones another device approved. Pairing proves possession of the Mac or of a paired device, not
  presence at the Mac.
- **Showing a code.** **Pair a device** in Settings → Remote Control (enabled once the server
  runs and the rule is ToolBelt's) starts a pairing: a six-digit code and a QR code linking to
  `…/?install#pair=<secret>`, a 256-bit one-time secret in the fragment, which browsers never
  send to the server. It lasts five minutes (`PAIRING_TTL_MS`); while the dialog is open, an
  expired or ended pairing is replaced by a new one. **Done** ends it, and so does turning
  remote access off. Five wrong codes end it too (`PAIRING_MAX_FAILURES`), which caps guessing
  at five tries per code shown.
- **The dialog.** It opens on the QR code alone, with one instruction: point the phone's camera
  (on a remote device, the other device's) at it and tap the link. The digits appear only after
  **Type a code instead** (for a device that can't scan, or the home-screen app), as two steps:
  open ToolBelt on the device, from its home screen or by opening the address shown (with
  **Copy**) in its browser; then type the code, shown as six tiles with when it is replaced.
  Devices paired meanwhile are listed in both views.
- **Pairing.** Scanning the QR code is the pairing: the page takes the secret out of the address
  before the router reads it and pairs at once, with nothing to type. Otherwise the device shows
  its pairing screen: three steps (open Settings → Remote Control on the Mac or a paired device,
  choose **Pair a device** then **Type a code instead**, enter the code) above a six-tile code
  field. The field has focus at once, so the code can be typed or pasted right away, and a
  six-digit code pasted anywhere on the screen counts; iOS shows its keyboard only after a tap,
  so the tiles are one large target. The sixth digit submits; a wrong code clears the field and
  says why. Within the five minutes any number of devices may pair, so a phone can pair its
  browser and then its home-screen app (iOS gives them separate storage), which types the code.
  Requests made meanwhile wait, and the page carries on once paired.
- **Tokens.** A paired device gets a random 256-bit token, kept in its local storage (in memory
  only if storage is refused, so it lasts until the page closes). ToolBelt stores only SHA-256
  hashes, with the name, pairing time, last use and push subscription, in `remote-devices.json` beside
  `settings.json`, written atomically with mode 0600. An unreadable file counts as no devices:
  everything pairs again rather than anything getting in.
- **Names.** The device's Tailscale name plus how ToolBelt runs there, e.g.
  `iphone (Home Screen app)` or `ipad (Safari)`, made unique with a number.
- **Removing.** In **Devices**, **Remove…** forgets a device and closes its connections with
  close code 4003: the client forgets its token and shows the pairing screen. From the device
  itself, the confirmation says that it loses access. Disconnect (4001) only ends a session; the
  pairing stays.

Protocol: after the socket opens, the client sends `{ kind: "hello", token? }`; the server
answers `{ kind: "paired", device }` and only then treats the connection as opened (it joins the
views, gets messages, may send requests), or `{ kind: "unpaired" }`. An unpaired connection may
send `{ kind: "pair", secret, label }` with the code or the QR secret and gets `paired` (with the
new `token`) or `{ kind: "pairFailed", error }`. Any request before that fails with "Pair this
device with your Mac first", and no messages are sent to it. The Mac's own window and popover
use Electrobun RPC and never pair. The preview's own server pairs only with
`PREVIEW_REQUIRE_PAIRING=1`, and `/remote?pairing=start` shows a code there.

## Loopback server published with Tailscale Serve

The app runs the server on `127.0.0.1` at a dedicated port (47380; ToolBelt Dev uses 47381 so
both can run), and a Tailscale Serve rule publishes the same port over HTTPS:
`https://<machine>.<tailnet>.ts.net:<port>/`. A dedicated port leaves 443 to other services;
Serve rules are per port and coexist.

- Tailscale obtains and renews the certificate. The service worker and Badging API need a
  secure context, and ToolBelt never handles certificates or keys.
- Nothing listens on the LAN, so there is no plain-HTTP exposure on shared Wi-Fi.
- The rule persists across restarts of Tailscale and ToolBelt.

Requests through Serve arrive from loopback, so the peer address does not distinguish the
phone from a local browser; the owner check does. The Mac's own window and popover keep using
Electrobun RPC and never pass through this server, so it needs no notion of a trusted local
client.

## The Tailscale CLI

Apps opened from Finder don't inherit the login shell's `PATH`, and the App Store build of
Tailscale doesn't put `tailscale` on `PATH` at all. `findTailscaleCli` checks `PATH`, then
`/opt/homebrew/bin`, `/usr/local/bin` and `/Applications/Tailscale.app/Contents/MacOS/Tailscale`,
and the tab shows which one it uses. Without one, the tab explains how to install it and nothing
Tailscale-dependent is offered.

The app bundle's binary acts as the CLI only when it believes a shell started it (`SHLVL` is
set) or when `TAILSCALE_BE_CLI` is set; otherwise it tries to open the Tailscale GUI, prints an
error and exits 0. ToolBelt opened from Finder has no `SHLVL`, so every call sets
`TAILSCALE_BE_CLI=1`. An exit 0 with empty output and an error on stderr counts as a failure.

Calling the CLI from another app can trigger a macOS privacy prompt with the App Store build,
so ToolBelt runs it only while remote access is on (a status refresh every 30 seconds) or when
the Remote Control tab reads or refreshes. Every call has a 15-second timeout. Tests inject a
fake runner and never touch a real Tailscale configuration.

## The Serve rule

ToolBelt changes Tailscale's configuration only after the owner confirms, in the Remote Control
tab.

- **Create.** With no rule on the port, the tab offers **Create Tailscale rule…**. The
  confirmation states the exact change (HTTPS on tailnet port `<port>` → `http://127.0.0.1:<port>`)
  and that it persists until removed. ToolBelt then runs
  `tailscale serve --bg --https=<port> http://127.0.0.1:<port>`.
- **Conflict.** If the port already has any other Serve configuration (another target, another
  mount, files, text, TCP forwarding or plain HTTP), ToolBelt never changes it; the tab names
  the target and asks for a different port.
- **Remove.** **Remove rule…** with a confirmation runs `tailscale serve --https=<port> off`, and
  only while the rule still forwards to ToolBelt's own address.
- **Verify.** While remote access is on and the rule is ToolBelt's, each refresh requests
  `/.well-known/toolbelt` through the `ts.net` address. The response carries a random ID
  generated at startup, so "Reachable" means the address really reaches this ToolBelt. This
  endpoint skips the owner requirement (it reveals only that ID) but keeps the other checks.
- **HTTPS not enabled.** Without `https` in `Self.CapMap`, the tab links to the admin console
  instead of offering the rule. MagicDNS off is reported the same way.
- **Port change.** Changing the port while ToolBelt's rule exists offers **Move the rule**
  (create the new rule, then remove the old one) or **Change port only**. A running server
  starts on the new port before the old one stops, and a port already in use is refused before
  the rule or the server moves.

Changes to the server, the rule and the port run one at a time, in order (the switch, port and
rule controls are disabled meanwhile), so repeated or crossing requests from the Mac and a
remote device can't start a second server or leave one running after the switch is off. A
surface holds at most one viewer count per connection: opening it again (a reconnect's resync)
or closing it twice doesn't change the host's count.

Quitting ToolBelt leaves the rule with nothing to forward to; Tailscale answers 502 until
ToolBelt runs again with remote access on. The service worker treats that as unreachable.

## Settings → Remote Control

- **Serve ToolBelt to your devices**: off by default. Off stops the server, closing every
  remote connection with the "off" close code; on starts it. Errors such as a port in use show
  here.
- **Address**: the address and a copy button, once the rule is ToolBelt's.
- **Port**.
- **Devices** and **Pair a device** (below, and Pairing).
- **Home-screen badge**: which plugins count toward the badge, and on a device that needs it,
  the button that asks for badge permission.
- **Tailscale**, last because it matters mainly during setup: labelled rows from `tailscale
  status --json` and `tailscale serve status --json` (CLI location, running state, account,
  MagicDNS name, HTTPS certificates, Serve rule, reachability), each problem with what to do,
  and the device-security reminder.

The tab works remotely too. Turning remote access off, removing the rule or changing the port
from a remote device cuts that device's own connection, so those confirmations add that access
stays lost until it is set up again at the Mac.

## Devices

Only paired devices can connect, so one list covers both: every paired device, one row per
browser or home-screen app (a phone's Safari and its home-screen app are two rows), connected
ones first, each with an icon for a phone, tablet or computer. A device that isn't connected
shows when it was last used (the end of its last connection). A connected one shows
"Connected", the path and round trip, and **Details**, which expands its connection: OS,
tailnet IP and path from the peer in `tailscale status --json` whose IP Serve forwarded,
connected since, windows (summed), data and screens sent, and when it was paired. Actions are in
the row's ⋯ menu: **Disconnect** (while connected) and **Remove…**, so the row stays one column
on a phone.

Per connected device, in Details: bytes sent (and an estimate after compression, from sampling
every eighth larger message with deflate) and received; screens sent and stale screens skipped;
the heartbeat round trip; and whether Tailscale reaches it directly or through a DERP relay
(`CurAddr`/`Relay`). A relay is often the real cause of slowness on cellular.

**Disconnect** closes that device's connections (not others from the same phone) with close
code 4001. The client stops
reconnecting and shows "Disconnected from your Mac" with **Reconnect**. Disconnect ends a
session left open; to keep a device out, remove its pairing (or the device in Tailscale).

## Multiple clients

The Mac window, popover and any number of remote connections share one host. Each remote
connection is a view of its own in `index.ts`: it receives every broadcast, tracks the surfaces
it opened and closes them when it goes away.

- A plugin's navigation goes back to the view that sent the event it is tagged with (the host
  honors navigation only within 10 seconds of that event, once): a remote view navigates only
  that device, and nothing moves if it has disconnected; an event from the Mac's window or
  popover opens the Mac window as before.
- The shared selection relay includes remote views, with the existing timestamp ordering.
- Renderer-local state (typing, scroll, widths, zoom, column layouts) stays per device.
- The client sends one `open` per surface however many components watch it, and one `close`
  when the last one stops, matching the server's per-view surface set.

## Renderer adaptation, invisible to plugins

Plugins don't learn that a client is remote or touch-based, and the protocol doesn't change.

1. **Main window only.** Remote clients (a browser not on `localhost`) and touch-first devices
   never get the popover: `#popover` is replaced by the main window. A remote client's sidebar
   starts with **For you** (`#/_foryou`) instead: every plugin's lines as the Mac's popover
   shows them (docs/architecture.md, "Lines"), with its count beside it. A line's buttons work
   there as on the Mac; one that leaves the line opens the plugin's screen on that device.
2. **No key hints without a keyboard.** When the primary pointer is touch
   (`(hover: none) and (pointer: coarse)`), `html[data-keyboard="none"]` hides `Kbd`, `KeyHint`
   and menu shortcuts. The Keyboard settings tab's reference list keeps them (`data-keep-keys`).
   Hints return on the first physical-keyboard evidence: iOS fires `keydown` for the on-screen
   keyboard too, so only keys it can't produce count (Tab, Escape, arrows, Page keys, F6, ⌘/⌃
   combinations, ⌥ outside text fields). `aria-keyshortcuts` is unaffected.
3. **Narrow screens** (below 768 px, `useIsMobile`; `usePhone` and the CSS `phone:` variant add
   "not the Mac's popover", which is narrow too and keeps its desktop behavior):
   - The sidebar is a sheet with finger-sized rows and Settings named, opened by the header's
     **Show tools** button (☰) or a swipe in from the left edge; choosing a tool closes it.
     Without window buttons (remote and touch devices) the header doesn't reserve their room,
     and it keeps clear of the notch and status bar (`safe-area-inset-*`).
   - A plugin's header tabs move to a bar along the bottom (`MobileTabBar`): icon over the
     screen title, the chosen tab's icon in a selection-color pill, clear of the home indicator.
     The header keeps the tool's name and the pane actions.
   - Sidebar tabs (Settings, and plugins with `"tabs": "sidebar"`) become a list instead
     (`TabList` in `components/tab-sidebar.tsx`), like iOS Settings: the tool's route without a
     screen (`#/toolbelt`, `#/<plugin>`) shows its tabs as rows, and choosing one opens that
     route with the screen as a page whose header has ‹ in place of ☰, and the tab's name. ‹ and a
     swipe in from the left edge go back to where the person came from, usually the list
     (`usePagedBack`); on a page with nothing before it (a notification's link) they open the
     list in its place. On the list, the swipe brings in the tools sheet as usual.
     The bar publishes its height as `--mobile-tab-bar`, which toasts and the install card sit
     above.
   - Back and Forward (the page history in [architecture.md](architecture.md)) sit after ☰, only
     when there is somewhere to go: ‹ once a page came before, › after going back. Beside ›, ‹
     stays in place, off when nothing is earlier. Wider touch screens (tablets) have both in the
     sidebar's header, as on the Mac. Tabs are steps too.
   - While the content scrolls down (24 px in one go), the header slides up and the tab bar
     down, giving their room to the content; scrolling up 12 px, reaching the top, a new tab or
     focus moving into a bar brings them back (`lib/hide-on-scroll.ts`, `SlideAway`). Content
     with little to scroll keeps them. Each bar's row collapses over 200 ms, so the content
     grows as the bar moves out. Within the bars' height of the content's end, scrolling up
     doesn't bring them back (`nextChrome`): they would take their room from the last rows, and
     iOS's bounce at the end scrolls up by itself. The last rows stay in view with no scroll
     correction; scrolling up away from the end brings the bars back.
   - Switching tools and tabs on a touch screen replaces the history entry instead of adding
     one (`setHash` in `App.tsx`): with no ToolBelt steps in the browser's history, iOS's own back swipe from the left edge (in Safari and in home-screen
     apps) has nothing to go back to, leaving the edge to the tools sheet. Pages can't block
     that system gesture, so it still wins when the tab came from another page.
   - Page toolbars narrower than 480 px stack: the filter box (taking the free width) and the
     actions as larger icon buttons on one row, the filters, controls and summary scrolling
     sideways on a row of their own.
   - The details drawer can't fit, so a tapped row opens its details or row pane in a sheet from
     the bottom (on phone-width windows and touch screens; a medium-width Mac window keeps clicks
     selecting), sliding its full height in 200 ms (grab handle; a downward swipe, a tap outside or Esc closes it;
     content scrolled down scrolls back first, see "Touch"). A tapped row
     without details opens or closes its children, and a tapped group heading collapses or
     expands; double clicks then do nothing more.
   - Dialogs, including resizable ones, are sheets along the bottom, up to 92% of the height,
     sliding in and out over 200 ms, with buttons 46 points tall in thumb reach (Cancel and a
     single action side by side, as an approval sheet's; more actions stack at full width) and
     no keyboard hints. They can't be moved or resized.
   - Rows in settings, cards, plugin cards and boxed forms wrap or stack before their text gets
     squeezed: a card's actions wrap below its title, a form field's control goes under its
     label at full width (switches stay beside it), a status value goes under its label.
   - A `stats` node puts up to two tiles on a row below 36rem of its own width (a phone, a
     drawer, the popover), up to four from there, with slightly smaller figures.
   - A page with a table among other content scrolls as a whole when it doesn't fit: the other
     content keeps its height and the table keeps at least 60% of the screen's height (12rem in
     a short wide window), scrolling its rows itself, instead of the table shrinking to nothing.

Plugin screens need no changes for any of this (see "Who is responsible" below).

## Touch

`src/ui/lib/touch.ts` holds the gestures, with the decisions as pure functions
(`test/touch.test.ts`). They apply to touch input only; mouse and trackpad behavior is
unchanged.

- **Long press** (450 ms, within 8 px): on a section heading of a table with a section focus
  ([plugins.md](plugins.md#section-focus)) it opens the heading's menu (Focus on, Add to focus…,
  Collapse). While focused, the ☰ button, the edge swipe and the bottom tab bar are away, the
  focus bar stays put while the header slides off on scroll, the picker is a bottom sheet, and
  only **Leave** ends the focus (a toast then offers **Return**). On a table row it opens the row's actions menu. On a row
  that can be reordered it lifts the row instead; dragging then moves it, releasing in place
  opens the menu. A long press lifts a sidebar tool or an arranged filter to drag it. A press
  that moves first is a scroll, so swiping a list or toolbar never starts a drag. While lifted,
  page scrolling is held off by a `touchmove` listener registered for the page's lifetime: WebKit
  only lets a listener cancel a touch's scrolling if it was there when the touch began. Android vibrates briefly; iOS has no web haptics.
- **Edge swipe**: from the left 24 px, 48 px mostly sideways opens the tools sheet. iOS claims
  the edge for its back gesture when there is a page to go back to; ToolBelt adds no history of
  its own on touch screens (see "Narrow screens"), so this only happens in a browser tab that
  came from another page. A swipe that starts on a toast is the toast's, never the edge's.
- **Toast swipe** (`installToastGestures`, sonner's own swipe with `swipeDirections` left and
  right): a toast goes away when swiped sideways, never down, which would drag Safari's page or
  the system's gestures along. Sonner picks a swipe's direction from its first pixel of movement,
  so capture-phase listeners hold the first 10 px (`TOAST_SLOP`) back from it: a sideways swipe
  whose finger first wobbles down still counts as sideways. A press on a toast's button (X,
  Undo) never starts a swipe, a touch on a toast never scrolls the page, and the 20 px X takes
  taps 12 px around it on coarse pointers.
- **Row swipe** (`renderer/row-swipe.tsx`, decisions in `touch.ts`): a sideways swipe on a table
  row slides its cells aside and uncovers the actions the plugin marked `swipe`
  ([plugins.md](plugins.md#swipe-actions)): `leading` ones when swiped right, `trailing` ones when
  swiped left, up to three a side, each 76 px wide with its icon over its label, the first in the
  primary color (a destructive one tinted red, the rest muted). `swipeIntent` decides once the
  finger has moved 10 px: mostly sideways is a swipe, held as one until the finger lifts (page
  scrolling held off), anything else scrolls for the rest of the touch; a finger that rested 450 ms
  first is a long press, and a touch in the left 24 px is the edge swipe's. Cells carry
  `touch-action: pan-y`, so vertical scrolling stays the browser's own. The row follows the finger
  up to its actions, then resists. Let go past half the actions (or flung, 0.5 px/ms), it stays
  open; pulled past 60% of the row and 56 px beyond its actions, the side's first action takes the
  whole side and letting go runs it (Android vibrates as the point is crossed), unless it's
  destructive. Settling takes 200 ms ease-out and closing 150 ms, none with reduced motion. One row
  is open at a time: a tap on it, a touch elsewhere, scrolling or resizing puts it back, and that
  tap neither selects nor opens anything. A revealed button runs the action as the row menu does
  (confirm, targets, `focus`). The cells move rather than the row, whose transform is row motion's,
  and the buttons sit over the row in the table's scroller. Tables that scroll sideways take no
  swipes; that scroll keeps the gesture.
- **Sheet drag** (`useSheetDrag`, one implementation for every sheet): the tools sheet (swiped
  left), the details sheet and the floating plugin's sheet (swiped down) follow the finger and
  close when pulled past 30% of their (smaller) height, or flung (0.5 px/ms, measured over the
  last 100 ms, and at least 32 px); otherwise they spring back. `sheetIntent` decides, once the
  finger has moved 6 px, whether a touch moves the sheet or scrolls its content:
  - Down moves the sheet when it starts on the grabber or header (`data-sheet-handle`), or on
    content that is at its top (every scrollable box under the finger, including a terminal's
    viewport, at `scrollTop` 0) and hasn't scrolled in the last 400 ms. So a swipe meant to
    scroll a long details sheet back up scrolls it, and neither the momentum that reaches the top
    nor the next swipe right after closes the sheet; a deliberate pull does.
  - Sideways is always a scroll, and once a touch is a scroll it stays one until the finger lifts.
  - Text fields, editors and open menus never start a drag.
- **Two heights** (iOS's medium and large detents) for the floating plugin's panel sheet: 58% of
  the screen and full height below the status bar. Up moves it only from the grabber or title
  bar, so a conversation keeps scrolling. Released, it settles on the nearest height (`settle`);
  a fling moves one step, so a hard swipe down from full height stops at the smaller height and
  only a swipe from there minimizes it. The grabber is a button (tap, Enter or Space toggles
  the height, `aria-expanded`), Esc minimizes, and each opening starts at the smaller height.
  While the on-screen keyboard is open the sheet sits on top of it and full height is the
  visible part (`visualViewport`), so the title bar and composer stay on screen. Movement is
  200 ms ease-out, none with reduced motion. Row details stay one height.
- **Floating button**: a minimized floating plugin is a round button above the tab bar. Moved
  6 px (`DRAG_SLOP`), it follows the finger instead of opening; let go, it settles at the nearer
  side, at its height as a share of the track between the header and the tab bar (`buttonSpot`),
  so it keeps its place when the screen turns. The spot is remembered per profile on that device
  (`toolbelt.floatingButton`). While it shows, pages and Settings end with room for it
  (`--floating-button-room`: its height and distance from the bottom, less the tab bar's; see
  `data-floating-button` in index.css), so their last lines scroll clear of it.
- **Targets and text**: row ⋯ and expand buttons get a larger hit area (`data-touch-target`),
  and text fields use 16 px so iOS doesn't zoom on focus. There's no tap highlight, no
  double-tap zoom delay on controls, no rubber-banding of the app, and rows don't select text
  or show the iOS callout on a long press. The document never scrolls, only the panes, and the
  panes fill the dynamic viewport (`h-dvh`): iOS can't shift the app (and its bottom tab bar)
  when something takes focus, and no gap opens under the bar as Safari's toolbars resize.
- On touch screens, Settings → Keyboard starts with a **Touch gestures** list; the keyboard
  reference follows, for a connected keyboard.

Not adopted: swiping between tabs (tab bars and tables scroll sideways), swipe actions on list
items (they show their actions as buttons already), and pull to refresh (plugins push updates
themselves).

## Secrets stay on the Mac

Plugin secrets ([plugins.md](plugins.md#secrets)) live in the Mac's Keychain, and trees carry only
whether each one is stored, so no value ever travels to a remote client. Typing a new value or
removing one works from a paired device: the value goes over the connection to the Mac's host,
which writes the Keychain exactly as for the window, and the plugin hears only the outcome.

## Who is responsible: the host

Plugins send declarative trees and never ship browser code, so layout is the host's: every
adaptation above applies to every plugin, and the protocol has no "narrow" or "touch" signal.
Plugins help by what they already declare: an `icon` on page actions and screens (icon buttons
and the tab bar need one), short screen titles, column minimum widths and `overflow` (which
columns hide first), concise toolbar `summary` text, and a row `pane` or `details` for what
needs room. Text that names keys ("Press ↵ …") reads oddly on a phone; describe the action
instead.

## Web app: manifest and service worker

**Manifest.** `manifest.webmanifest` (standalone display; 192 and 512 px icons, the 512 also
maskable) and the iOS meta tags in `index.html` (a 180 px `apple-touch-icon`) make ToolBelt
installable on the home screen and full screen without browser bars. The icons are full-bleed
renders of the app artwork (`bun run icons` writes `assets/web-app-icon{,-dev}-{180,192,512}.png`):
the macOS icon's transparent margin and shadow would show as a black frame on iOS. The build
copies the official or dev set into `views/ui/pwa/`; the preview serves them from `assets/`.

**Installing.** Web pages can't install themselves on iOS, and only Chromium on Android offers
a prompt, so `lib/install.ts` decides what to show from the user agent (iPadOS reports a Mac
with touch points) and whether ToolBelt already runs standalone:

- **Installed, or a computer:** nothing.
- **Android with a deferred `beforeinstallprompt`** (Chrome, Edge, Samsung Internet): an
  **Install ToolBelt** button that opens the browser's dialog.
- **iPhone/iPad Safari:** Share → Add to Home Screen → Add, with Share placed for the device
  and hints where people get stuck (Share hidden behind **More** in Safari's compact layout,
  Add to Home Screen further down the action list). Chrome and Edge on iOS get their own
  first step, with Safari as the fallback; other iOS browsers get **Copy address** (with
  `?install`, so Safari shows the steps on arrival).
- **Android without a prompt** (Firefox, Samsung Internet, Edge, or Chrome before it offers
  one): that browser's menu and the exact name of its item (Add to home screen / Install app,
  Add app to Home screen, Add page to → Home screen, Add to phone).

Steps are written with markers that `stepSegments` turns into pieces: `[icon:Label]` is what to
tap, drawn as a button-like chip with the icon people look for (Share, ⋯ More, ⋮ Menu, ≡ Menu,
Add); `**word**` is emphasis; a step's `hint` is a muted line under it.

`InstallCard` shows this once per device at the bottom of the screen (dismissal is kept in
local storage). The pairing QR code's link has `?install`, which shows it again on arrival and
is removed from the address. Settings → Remote Control on the phone has a **This device** section
with the same help. In the installed app's first launch, the card instead offers the badge
permission when the Mac has chosen badge plugins (iOS only asks from an installed app).

**Service worker** (`sw.js`, registered only on remote clients in a secure context):

- hashed build files under `/assets/` come from the cache once fetched; when a page with a new
  main script arrives, the asset cache starts over, so old builds don't pile up;
- the page itself is network-first, falling back to the cached copy (whose connection banner
  explains the Mac can't be reached) or, with nothing cached, a static "Can't reach your Mac"
  page. Gateway errors count as unreachable: Serve answers 502/504 while nothing listens
  behind it, and ToolBelt 503 while it can't read the owner;
- `/rpc` and `/.well-known/` are never intercepted;
- a push shows its notification, and tapping one focuses an open ToolBelt or opens it.

**Version safety.** The build ID is the main script's hashed file name. After each connection
the client asks the server for its build (`buildId`); on a mismatch it updates the service
worker and reloads once per build. The server sends `index.html`, `sw.js` and the manifest with
`no-cache` and `/assets/` as immutable.

## Talking from the Lock Screen

A web page can't put a control on the iPhone's Lock Screen or the Action button, but a Shortcut can,
and a Shortcut can open an address. ToolBelt's address with `?voice` opens it already talking.
Settings → Remote Control → **This device**, on a phone or tablet, shows the address while a floating
plugin takes voice. On an iPhone or iPad it shows the Shortcut's address (`shortcutVoiceLink`) with
**Copy Shortcut address**, how to set up the Shortcut, and **Open Shortcuts**
(`shortcuts://create-shortcut`); on other phones and tablets, the plain address with **Copy voice
address**. On the Mac (or any computer), the same tab shows **Voice address** under Address, with
**Copy voice address** and a pointer to the phone's This device section:

1. In Shortcuts, make a shortcut with one **Open URLs** action: `x-safari-https://<machine>.<tailnet>.ts.net:<port>/?voice`.
   Its name is what Siri answers to ("Talk to ToolBelt"). **Open URLs** opens the default browser,
   which may be Chrome; the `x-safari-` prefix opens Safari instead, where the microphone can stay
   allowed. The scheme is undocumented: it works from iOS 17 on (confirmed on iOS 26.6), not on iOS 16,
   which has neither the Action button nor Lock Screen controls. Where it fails, making Safari the
   default browser (Settings → Apps → Safari → Default Browser App) is the fallback.
2. Put it on the **Action button** (Settings → Action Button → Shortcut, iPhone 15 Pro and later), on
   the Lock Screen (touch and hold it → Customize → Lock Screen → replace a control with
   **Shortcut**, iOS 18 and later), or in Control Center. [Apple: Action button](https://support.apple.com/guide/shortcuts/apdfea15680b/ios),
   [Control Center](https://support.apple.com/guide/shortcuts/run-shortcuts-from-control-center-apd06a9201d4/ios).
3. **Run it once now:** unlock, pair Safari (its own pairing, apart from the Home Screen app: a code
   from **Pair a device**), and allow the microphone: the Settings app → Apps → Safari → **Microphone**
   (under Settings for Websites) → **Allow**. That setting covers every website in Safari; the
   per-site menu older iOS versions had (aA → Website Settings) isn't there in iOS 26's Safari, so
   the steps use the Settings app. Pairing and the permission then happen during setup, and later runs
   start listening without a tap.

What the person does: press the button (or tap the control, or ask Siri), unlock with Face ID when
iOS asks (a shortcut that opens an address always asks), and talk. The address opens in Safari
(through `x-safari-`), never in the Home Screen app, so Safari pairs once on its own. That suits voice:
Safari keeps the microphone **Allow**, while the Home Screen app asks for the microphone
again on every launch ([webkit.org/b/327237](https://bugs.webkit.org/show_bug.cgi?id=327237)).
A tab left from an earlier run went to the background when the phone locked, which ended its
conversation, so the new one holds the microphone.

**Starting.** At startup, before the router reads the address, `captureVoiceLink` takes `voice` out of
it, so a reload doesn't start talking again, and hides the install card for that visit. The request
waits for pairing, the plugin list and the floating plugins' trees, and lapses if the page is hidden
before it starts. `voiceTarget` picks the plugin: the one named, else the floating plugin whose sheet showed
last (on a phone) or whose window is in front, then the others in sidebar order, the first whose floating tree has a
composer with `voice`. A running plugin ahead in that order whose tree hasn't arrived holds the choice
for up to 15 seconds after the plugin list. With nothing to talk to, a toast says why (and opens the
named plugin when it exists). Then the window or sheet opens and `startVoice` runs unprompted: it
opens the microphone without a tap, and WebKit lets Web Audio start once the microphone captures
([webkit.org/b/180680](https://bugs.webkit.org/show_bug.cgi?id=180680)), so the opening tone and
answers play. Where the browser holds the microphone or the speaker back until a tap (permission set
to Ask, or Web Audio still suspended after 1.5 seconds), a **Talk to <plugin>?** dialog asks for one;
**Start talking** starts from within that tap, and a real refusal then says how to allow it.

**Not adopted: a native app.** Only an iOS app can be a Lock Screen control itself (a WidgetKit
`ControlWidget` running an App Intent) or record from one (`AudioRecordingIntent`, which requires a
Live Activity). Developer reports say such recording still has to start in the foreground, so it
wouldn't reliably skip unlocking either. It would need an App Store app with its own pairing, audio
pipeline and review, against this document's non-goal of a native iPhone app.

## Push notifications

The one notification ToolBelt sends a device is its own: an agent asks for approval
([agent-interface.md](agent-interface.md), "Notifications"). Plugins can't send any (they send badges
and in-window toasts, mostly replies to the person's own actions), so the protocol has no
interruption message. iOS freezes a Home Screen app soon after it leaves the screen, which ends its
connection, so the chime reaches only a device showing ToolBelt; a push reaches the others.

- **Off by default, twice.** Settings → Agent Access → Notifications → **On your devices** is one
  switch for every device (`notify.devices`); each device also turns push on for itself with
  **Turn on for this device**, which asks for the browser's permission (in a tap: browsers ask only
  then) and makes a push subscription. iOS and iPadOS offer push only to the Home Screen app (16.4
  or later), not Safari's tabs, so the card says to open it from there.
- **Subscription.** The device asks the Mac for its VAPID public key (`push` `key`), subscribes
  its service worker with it (`userVisibleOnly`), and sends the subscription (`subscribe`). The Mac
  keeps it with the device in `remote-devices.json` (one device per subscription endpoint), so
  removing a device stops its notifications, and accepts only an `https` endpoint of Apple's,
  Google's, Mozilla's or Microsoft's push service with well-formed keys, so a device can't make the
  Mac post elsewhere. Every connection sends the subscription again: a renewed one, or one made with
  a key the Mac no longer has, catches up (the device subscribes again). **Turn off for this device**
  forgets it on the Mac (`unsubscribe`) and unsubscribes.
- **Sending.** Each new approval goes to every subscribed device that isn't showing ToolBelt
  (`viewHidden`: the page tells the Mac when it hides or shows, and a closed page has no
  connection), while remote access is on. The payload (`{ title, body, tag, url }`, the approval's
  id as the tag) is encrypted for the device (RFC 8291 `aes128gcm`), signed with the Mac's VAPID
  key (RFC 8292, ES256, a `mailto:` subject at a reserved domain, so the push service learns nothing
  about the owner), with `Urgency: high` and a time to live of the agent's remaining wait. A 404 or
  410 means the subscription ended: the Mac forgets it. Other failures show under the device in
  Settings until a delivery works.
- **The VAPID key** is made once, in `remote-push.json` beside `settings.json` (mode 0600).
- **What leaves the tailnet.** Push is the only traffic that does: the Mac posts the encrypted
  payload to the browser's push service (Apple's for an iPhone), which can't read it, and the
  device fetches it from there. No ToolBelt server is involved. The service still learns that a notification
  went to that device, and when; the card in Settings says so beside its switch.
- **On the device.** `sw.js` shows every push as a notification (browsers end subscriptions that
  get pushes without one); tapping it focuses ToolBelt or opens it, where the approval waits. When
  the app gets the agents state, it closes notifications of approvals already answered or ended.
  iOS plays its own notification sound; web pages can't choose another.

**Home-screen badge.** `BadgeSync` sets the icon's badge with the Badging API from the chosen
plugins: the sum of their numeric badges (digit strings count), a plain dot when they only have
text badges, nothing otherwise (`badgeTotal`). The choice lives in the host's `settings.json`
(`remote.badgePlugins`) and arrives with `settings`, so every device shows the same total.
Accepted limits: the badge only updates while the app runs; on iOS it needs notification
permission, which the tab asks for on that device; that permission alone sends nothing.

## Bandwidth

Every render message is a complete tree for its surface, so any message other than the newest
for a surface can be dropped without losing information, and a reconnect only needs the current
trees.

1. **Measure.** The devices list shows bytes, screens, skipped screens, round trip and relay
   per device; `remote` in the debug channel's `/state` has the same.
2. **Only visible surfaces.** When the page is hidden the client closes its surfaces; when it
   is shown again on a live socket it reopens them and receives their current trees.
3. **Compression.** WebSocket `permessage-deflate`.
4. **Newest tree wins.** `OutboundQueue` sends straight through until the socket has more than
   256 KiB buffered. Then messages wait in order, a waiting tree is replaced by a newer one for
   the same surface (counted as skipped), and the queue flushes on `drain`. Nothing else is
   dropped. A voice conversation (`ui.voice`) streams about 43 KB/s of base64 microphone audio
   up and, while the plugin speaks, about 64 KB/s down (24 kHz), in order; a page that's hidden
   (a locked phone) ends its conversation.
5. **Caching.** Immutable hashed assets and the service worker's shell cache.
6. **Reconnect.** One connection owner per page (`createSocketTransport`). The server sends a
   heartbeat every 20 seconds; 50 seconds of silence counts as a dead socket. On becoming
   visible the client first probes the existing socket (any message within 3 seconds) and
   replaces it only if the probe fails; `online` reconnects at once. Reconnects use jittered,
   capped exponential backoff (1 s doubling to 30 s) that resets only after the connection has
   stayed up for 10 seconds; after "off" (4002) it retries every 15 seconds or more. Quitting
   ToolBelt, including the restart that finishes an update, closes connections with 4004: the
   client shows "Can’t connect to your Mac" with what to check and retries from the shortest
   delay, so it reconnects as soon as the new process listens. Requests in
   flight when the socket drops fail; plugin events are refused while offline and never queued,
   so an action taken offline can't run later. Other requests wait up to 15 seconds for the
   connection, and indefinitely before the page's first connection or while the pairing screen
   shows. The first connection fetches the plugin list again if it hasn't arrived.

Until the page has reached the Mac once (a fresh start, often from the home screen), a start
screen covers the app, which has no data yet: blank, then "Connecting to your Mac…" after
800 ms; if an attempt fails, "Can't reach your Mac" with what to check (the Mac awake, ToolBelt
running with remote access on, Tailscale connected on both devices) and **Try again**, while it
keeps retrying. The app's "no plugins installed" state appears only once the Mac has sent its
plugin list. After that first connection, the banner reports reconnecting, "Can't reach your
Mac" and remote access off (both in red, with **Retry now**), and the Disconnect dialog; an
unpaired connection shows the pairing screen. All of these are portalled to the end of the body
above every dialog and sheet (`z-[90]`, below toasts) with pointer events on, so a lost Mac stays
visible and clickable over an open sheet's blurred backdrop, such as the update sheet while the
Mac restarts.

## Deferred

- **Tree diffs (phase 2).** Patches against the last tree the client acknowledged, falling back
  to a full tree on mismatch. Built only if measurements show the need.
- **Plugin images over HTTP.** `pluginAsset` still returns data URLs over the RPC, so plugin
  images aren't HTTP-cached on remote devices.
- **Per-keystroke events.** Search and field events cost a round trip each; not yet audited
  for latency on slow links.
- **Clipboard and links.** A plugin's clipboard request writes the Mac's clipboard, and
  host-opened URLs open on the Mac.
- **Mac asleep.** Tailscale can't wake a sleeping Mac; the banner or the offline page shows.

## Prior art: T3 Code

T3 Code (`pingdotgg/t3code`) publishes its server the same way: loopback plus `tailscale
serve`. Unlike this design, it does not trust the network. Every client, including its own
desktop renderer, pairs with a single-use five-minute code (a QR link with the code in the URL
fragment) and receives a revocable session; each RPC method requires a scope, and revoking a
session closes its live sockets. That fits its use: multiple users, plain-HTTP LAN access, a
cloud relay, a native iOS app and MCP clients. ToolBelt keeps Tailscale's identity headers as
the first gate and adds pairing for the owner's own devices, without scopes: a paired device has
full control. Borrowed from it: the secret in the QR link's fragment, the Serve-based publishing, the
`/.well-known/` reachability probe, never touching a rule that isn't ToolBelt's, running the
CLI only while needed, and the reconnect policy.
