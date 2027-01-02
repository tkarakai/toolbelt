# Changelog

## Unreleased
- **Plugins can set some of the rows under a row apart in a soft box** with its own short heading, which opens and closes it. While it's closed, the heading says what's inside.
- In a details drawer's sections, the blue unread dot now follows an item's title, so titles line up, and the dots on the section's line are level with their titles.

## 0.59.0 — 2027-01-02
- **Back and Forward on your phone and tablet.** ToolBelt now remembers the screens you visit there too, so after opening something from a person's details you can go back to that person, with the details open again. On a phone, ‹ appears beside ☰ once there's somewhere to go back to, and › after you've gone back. On a page opened from a list, such as a Settings tab, ‹ and the swipe from the left edge now go back to where you came from. On a tablet, both buttons are at the top of the sidebar, as on the Mac. A narrow ToolBelt window on the Mac works like the phone.

## 0.58.0 — 2027-01-01
- **Plugins can make the pills in a list's rows clickable**, to go from a row to another it names. Such a pill has a small arrow, and a larger touch area on a phone. On a computer, Back returns to the row you were on.

## 0.57.0 — 2026-12-31
- **You can see at a glance whether ToolBelt is listening for a call word, the same way on the Mac and on your phone.** An ear beside the plugin's microphone is violet and moves with the sound while this device listens, has a small phone or Mac on it when the other one does, and is crossed out when it can't listen now. A line above the text box says what changed for a few seconds. With the plugin's window closed, its place in the sidebar, or the round button on a phone, shows the ear too, and the menu bar icon has an ear beside it instead of a dot.
- **Move listening between the Mac and your phone from either one.** Tap the ear on the device that should listen. While it listens, the ear opens a menu to pause it (on the Mac) or stop it (on the phone); when it can't, the menu says why, with **Listen on battery too** where that's the reason.
- ToolBelt no longer puts quotes around what a plugin listens for, so a call word you recorded reads “Listening for your call word”.

## 0.56.0 — 2026-12-30
- **A plugin can wait for you to call it.** A plugin you talk to can now listen for its call word while nothing else is going on, so you can start a conversation without touching the Mac. ToolBelt asks you first, once per plugin, and always shows it: a dot beside the menu bar icon while it listens, and a row in the menu bar window that says what it listens for, or why it isn't listening, with Pause for an hour, until tomorrow or until you resume it. It listens only while the Mac is unlocked and plugged in (Settings → Listening can add battery), never while another app uses a microphone, and never with a Bluetooth headset or an iPhone's microphone. With a laptop's lid closed the Mac's own microphone is off, so it needs a wired one then. Plugins need an update to use it (`ui.voice-standby`).
- **When you call, the conversation comes to you.** With ToolBelt in front, the plugin's window opens and talks. Otherwise a small panel opens under the menu bar icon with the question and its answer, without taking the keyboard from what you're doing, and closes by itself afterwards.
- **Your phone can listen for the call word too.** With ToolBelt open on a paired phone, tap the ear beside the microphone and the phone listens in the Mac's place: call, and the conversation starts there without another tap, then it listens again. The screen stays on and goes dark after a minute without a touch. A phone's browser hears only while ToolBelt is in front, so locking the phone or switching apps stops it, and ToolBelt says so and offers Listen again. Pausing on the Mac stops it as well.

## 0.55.3 — 2026-12-30
- **Talking works again after your iPhone was locked or ToolBelt was in the background.** Starting a voice conversation could look normal while ToolBelt heard nothing: the bars didn't move and nothing you said arrived, until you restarted the app. Each conversation now starts with fresh audio. If the microphone still delivers nothing for 2 seconds, also in the middle of a conversation, ToolBelt opens it again by itself, and if that doesn't help it ends the conversation and tells you.
- Updated the libraries ToolBelt's interface is built with: its controls (Radix UI 1.9) and icons (Lucide 1.94), so plugins can name Lucide's newer icons too.

## 0.55.2 — 2026-12-30
- **ToolBelt can keep your Mac awake.** Turn on Keep the Mac awake in Settings → Remote Control (from a paired phone too), and the Mac doesn't go to sleep by itself while ToolBelt runs. The display can still turn off, and closing the lid still puts the Mac to sleep. It's off until you turn it on, and ToolBelt remembers it.

## 0.55.1 — 2026-12-23
- **A plugin's dialog no longer jumps the first time its size changes.** Picking another type in a dialog that shows other fields for it (World's Add term) eases the dialog to its new height. Before, that worked from the second change on. A dialog you've resized also keeps the size you gave it when its content changes.
- **A plugin update that needs a newer ToolBelt no longer shows as a failed check.** Settings → Plugins lists the update with the ToolBelt version it needs, and its review shows that version beside yours, with the release notes. Update stays off there until ToolBelt is new enough, and a button leads to ToolBelt's own update. The plugin you have keeps working, the update badges stay quiet about it, and once ToolBelt is updated the plugin's update is offered without another check.

## 0.55.0 — 2026-12-23
- A thin line now separates the sections of a sidebar, such as Floating in the main sidebar and Plugin settings in Settings, with even spacing around it. A collapsed sidebar shows the line too.
- **Plugins can give a page its own sidebar.** A plugin can list its items in a column at the left of a screen, such as the charts of accounts in Money's settings, and show the chosen one beside it. It looks and works like the sidebar of ToolBelt's Settings: drag it narrower or collapse it to a rail of colored two-letter tiles, drag items to reorder them (or press ⌘↑ and ⌘↓), right-click an item for its actions, and add one with the + under the list. ToolBelt remembers the chosen item, the width and whether it's collapsed. On a phone the items are a list that opens each as a page with a back button. Assistants can read the items, pick one to read and act on them. Plugins need an update to use it (`ui.page-sidebar`).
- **ToolBelt has a new logo:** five blades opening from one hub, like a pocket knife, gold to copper on brown. It's in the Dock, the menu bar, About, and on the home screen of a phone or tablet. When an update is available, the hub of the menu bar icon turns into the "!", so the icon keeps its shape and position. A phone that already has ToolBelt on its home screen may keep the old icon until you remove it and add it again.
- ToolBelt Dev and plugin development mode are now green instead of amber: the app icon, the menu bar icon and the development labels. Amber is now the official app's color.
- **The top left of the window is tidier.** The sidebar button sits beside the window buttons and stays exactly there when you collapse or open the sidebar. Next to it, the open sidebar shows ToolBelt's icon, its name when there's room, and at its right edge the Back and Forward buttons, which used to be in the screen's header. Collapsed, Back and Forward move up to the sidebar button, before the screen's name. At a smaller zoom, the button no longer crowds the window buttons.
- The red, yellow and green window buttons line up with the title bar's buttons at every zoom level.
- The development profile or sandbox now shows as a row at the bottom of the sidebar, rather than as a chip at its top.
- **An assistant can record something new in one go.** Telling it "I got a Visa from Summit Bank with an 8,000 dollar limit" is one request to it: the bank, the card and the card's limit. Before, a request with several changes was refused when a later one named something an earlier one makes (the card names the bank), and the assistant had to send them one by one. Now ToolBelt runs such a request in parts, each once what it builds on is there, and asks you for each part.
- **Plugins can tell an assistant how to work in them** (`agent.guide`): what kind of thing goes where, in which order a new one is recorded, and what to ask you after a change, so an assistant can lead you through the details of what you just added, one question at a time. Plugins need an update to use it.
- **What an assistant reads about a plugin is shorter**, by about a fifth for a plugin with large dialogs such as World: how a value is written and when a group of fields shows is said once, and a dialog that several actions open is described once. A local model starts answering sooner.
- An assistant's values for a dialog land in the right fields whatever order it gives them in. Before, an amount given before the type it belongs to could land in another field with the same label, and the change was refused.
- An assistant that names who is in a role, or names in any field that takes names, can write them the way it naturally does (one name, a list, or the role with its names); a name that isn't there yet is refused with what to make first.
- An assistant's change that names a row and no screen runs where that row is, when only one screen has both the row and the action. A row's fields set by its number go to the screen whose row has those fields; before, a number that was also something else on the first screen was refused there.
- An assistant's request that adds something and then names it by the title it expects it to get ("Northgate Insurance insures Gray Subaru Outback", for the policy it is adding) runs in one go, also when the title turns out differently; before, it was refused twice and the assistant sent the parts one by one.
- An assistant that names what it is about to add as the row to add it on ("New" on the row "Summit Bank") is no longer refused: the row is left out.
- An assistant's confirmation of a dialog that asks nothing, such as deleting a task with nothing under it, goes through however it says "go ahead". A local model that wouldn't send the empty answer such a dialog takes tried one made-up answer after another until its steps ran out, and the task stayed.
- An assistant that filters by a value another filter has ("stalled" under Status, where Workflow has it) is told which filter to use, so it finds the tasks instead of answering that there are none.
- A field's name an assistant writes one letter off, or cuts short, is read as the field it means. A small local model that makes such a slip repeats it when refused, and got stuck on it.
- A plugin is no longer stopped for sending too many messages while it answers many changes at once: several things added in one request could stop World.
- An assistant's refused calls no longer count toward its 60 changes a minute (30 before), so correcting a call doesn't make it wait.

## 0.54.0 — 2026-12-22
- A card no longer shows the text "// Clipped, not hidden: a table's sticky details drawer scrolls with the page, not the card." above it. 0.53.0 put this code comment on screen above every card, such as those in Money's settings.
- **A plugin you disabled stays disabled when it updates.** Updating a plugin, or restoring an earlier version of it, used to turn it back on, so a disabled plugin such as SDK Explorer came back with each of its releases. Now it updates while off and stays off until you enable it. Reinstalling a removed plugin still turns it on.
- **An update's review shows every release you'd skip.** When ToolBelt or a plugin is several versions behind, the review before Update lists the notes of each release since the installed version, newest first, each under its version and date with a link to its release page. When GitHub's list doesn't reach back that far, the review says older releases aren't listed and links to them all.

## 0.53.0 — 2026-12-22
- **Details drawers stay beside their table.** A table in a card puts its details drawer toggle in that card's header, beside the card's buttons, rather than in the middle above the page. A drawer no longer squeezes its table to nothing: however wide it was made, the table keeps at least 26 rem. A table whose rows only have groups, and no details, no longer gets an empty drawer, and in a card on a scrolling page the drawer's content stays in view while you scroll a long table.
- **Plugins can say a dropdown's choices once when they depend on what a dialog is about** (`agent.entry-options`), such as the roles of the kind of arrangement a term belongs to in World. Before, such a field was declared once for every shape it could take, and what an assistant reads about the plugin repeated it each time. Plugins need an update to use it.
- A figure tile with an empty label no longer keeps an empty line above its number, so the space above the number matches the space below it. World's Balance card uses this: the card's title already says "Balance".

## 0.52.0 — 2026-12-22
- **Lists whose items have settings can be grids.** A plugin's editable list (`options`) can show each item's own settings in its row, under column heads that explain themselves on hover or a tap (`ui.options-columns`): World uses it for the roles of a kind of arrangement. On a phone each item's settings stack under it.
- Plugins can make a box's dot the color of what a dialog edits: pressing it picks the color (`ui.card-color`). A dialog's short fields can share one line (`ui.form-row`), a tag field can say what empty means, like "Any kind" (`ui.tag-placeholder`), and a picker of one thing with an icon can be a dropdown that shows the icon, rather than a pill (`ui.tag-select`).
- Plugins can put an icon before a card's title, in boxes, dialog sections and drawer sections (`ui.card-icon`), so a dialog can show what kind of thing it edits at a glance.

## 0.51.0 — 2026-12-21
- **Tables use a phone's full width.** On a phone, a table's rows no longer start about 90 px in: groups indent by less, and the empty space kept for an expand arrow or an unread dot goes when no row has one. Money's Journal entries and Monetary obligations now show more of each name.
- A value that moves under a row's title on a phone, such as "Due Dec 18", keeps its color, so an overdue date stays red. It also stays whole while the row's other details shorten beside it.
- Text too long for its place now ends with … instead of being cut off mid-letter, such as an account name like "Studio current account" in a table column. Hover it to read it whole.
- In Settings → Language & Region, the Clock, First day of the week, Measurement system and Language choices now use the same text size as Region, Time zone and Currency.
- **Named buttons in a row's details.** A plugin can now write a section's main action as a button with its name, such as "Settle it" on a suggested settlement in Money, instead of an icon alone. On a phone the button moves under the section's title when they don't fit side by side. Plugins need an update to use it.

## 0.50.1 — 2026-12-21
- A card's "Last updated" time keeps the capital of a month, "Last updated Dec 12 4:18 AM", instead of "dec 12".
- In a text field, ⌘A selects all the text again, and ⌘C, ⌘V, ⌘X and ⌘Z edit it, even on a screen whose tab or floating window uses one of those letters as its shortcut. Before, ⌘A in a field of SDK Explorer switched to its Actions tab.
- A segmented control's highlight now moves to the option you pick, by keyboard or by tapping. Before, it stayed on the first option although the choice was made.

## 0.50.0 — 2026-12-21
- **Return saves a dialog from a one-line field.** Typing a name or an amount and pressing Return now saves, as on the web. Notes and other multi-line fields keep Return for a new line, and in an open list Return still picks the highlighted item.
- **Type to search a list field.** Typing on a closed searchable field, such as a payee, opens it already searching for what you typed, and the best existing match comes first, so Return picks it rather than adding what you typed as a new value. "Use …" for your own text is still there, under the matches.
- When a plugin puts you in a labels field, the keyboard lands on its Add button instead of the first label.
- **Two- to four-way choices as a segmented control.** Plugins can show a short choice, such as In or Out, as a row of segments you click or move through with the arrow keys; on a phone the segments wrap instead of overflowing. Plugins need an update to use it.
- **On a phone:** a long dialog title stays on one line with … and shows in full when you hover or tap it; a group's total sits beside or under its name instead of cutting the name off; a table with a column hidden for width can show that column's value, such as "Due Dec 28", under the row's title (plugins choose which); a screen of only tables scrolls as a whole; and a row's figures in its details sit two to a row, with a last one alone taking the full width.
- A table inside a card, such as a ledger in a plugin's settings, fills the card's width instead of leaving a gap after its last column, and on a phone keeps its text columns, wrapping long names, instead of hiding them.
- A row whose details hold only figures, such as an amount and a due date, now shows them in the details drawer instead of "No details for this row".
- Dates can show without the year, with the weekday, or as a month alone ("Jan 2027"), and plugins count "today" and write times in the time zone you chose in Settings → Language & region, instead of the Mac's. Automatic changes a plugin makes from another plugin's data read in plain words with your date format, such as "Settled: Rent, Jan 2027 is done (World)".
- **Plugin screens fit a phone better.** Stat tiles, such as a total and a count, sit two to a row on a phone, in a narrow drawer and in the menu-bar popover instead of squeezing four into one row; the wide window keeps up to four. The round button of a floating plugin, such as the Assistant, no longer covers the last lines of a page or of Settings: they now scroll up clear of it. A screen with a table under other content, such as cards, scrolls as a whole on a phone, and the table keeps a usable height, instead of shrinking to nothing and cutting off the cards above it.
- A list's second line, such as "Automatic, 12 months", is now in the normal font instead of a typewriter one; plugins keep the typewriter font for paths and ids.
- Picking another currency beside an empty amount, such as euros before you type the amount, now reaches the plugin, so it can keep your choice. Before, nothing was sent until you typed an amount.
- Date fields show the year whenever the date is more than about three months away, so January 1 of this year no longer reads as "Thu, Jan 1" in December. Dates near today still leave it out.
- In Settings → Language & Region, a choice your Mac doesn't set itself, such as the currency, the clock or the first day of the week, now says "Same as region (EUR · Euro)" once you've picked a region, because it follows that region. Before, it said "Same as Mac" with the region's value, which looked like a misread of your Mac.
- Agents reading a plugin's map now see an example amount for money fields, such as "1234.50 USD", instead of "1234.50 undefined".

## 0.49.0 — 2026-12-21
- **Settings → Language & Region.** Choose how ToolBelt writes numbers, amounts, dates and times: your region's format, 12- or 24-hour clock, the first day of the week, metric, US or UK measurements, your time zone and default currency. Each follows your Mac until you pick something else, and "Same as Mac" goes back. ToolBelt's own dates follow them, in History, timelines, chats and the date picker, whose weeks now start on the day you choose, instead of your browser's defaults. The language stays English for now. ToolBelt only reads your Mac's settings, never changes them.
- **Plugins show amounts and dates your way.** Plugins can hand ToolBelt amounts, dates, numbers and distances instead of finished text, and ToolBelt writes them in your format: €2,000.00 with a US region, 2.000,00 € in Germany. Change a setting and every screen redraws at once. Amount and number fields read what you type the same way, including your decimal mark, thousands separators and (12.50) for a negative amount. Agents read both your format and an unambiguous one, such as "€2,000.00 (2000.00 EUR)". Plugins need an update to use this. Plugin authors: see "Language & region" in docs/plugins.md.

## 0.48.0 — 2026-12-21
- **Add to a group from its header.** On a grouped list, hovering a group's header shows a + button at its right end: it opens the plugin's new item dialog with that group already filled in, and the groups above it too, so a task added under To do › Home starts in To do with the Home label. A selected header takes the plugin's New key (N) the same way, and the header's right-click menu and its summary in the details drawer offer it as well. Groups that can't take new items, such as Stalled, have none. A group header's count now comes right after its name, and its hover-only buttons (Focus and the new +) sit at the header's right end. Plugins need an update to use it. Plugin authors: a table's `groupAdd` with the new `ui.group-add` capability; see "Adding to a group" in docs/plugins.md.

## 0.47.0 — 2026-12-20
- **Plugins that share data tell each other when it changes.** A task you change in OnTrack shows up at once in World, and a person or thing you change in World shows up at once in OnTrack, instead of when you next open the screen or up to 30 seconds later. Nothing new to allow: it rides on the permission you already gave one plugin to use the other. The plugins need an update to use it. Plugin authors: `ctx.services.notify` and `onServiceChange` with the new `services.changes` capability; see "When a provider's data changes" in docs/plugins.md.
- A voice conversation left muted now ends after 10 minutes, and while it's muted the screen can sleep. Before, a forgotten Mute kept the microphone held, the Mac's screen awake and other devices locked out for as long as the window stayed open.
- **A voice conversation moves to where you are.** Starting to talk on your phone while the Mac (or another device) still holds the conversation now moves it to the phone, instead of refusing with "already talking on another screen". The other screen ends its side and says "Talking moved to iPhone". A screen that shows another device's conversation has a **Talk here** button for the same thing, and a phone that opens ToolBelt during a conversation shows where it is right away.
- A voice conversation whose microphone stops sending sound for 30 seconds while not muted, such as the Mac's window being hidden mid-conversation, now ends by itself. Before, it could stay on for hours, keeping the Mac's microphone open and its screen awake, and block talking from any other device.

## 0.46.1 — 2026-12-20
- A long pill, such as a task's World connection in a narrow drawer, stays on one line and shortens its text with … instead of wrapping onto two cramped lines. Hover it to read it whole.

## 0.46.0 — 2026-12-20
- **Back and Forward, like a browser.** ToolBelt remembers the screens you visit in its window: tabs, tools, Settings, and the jumps a plugin makes, such as opening an arrangement from a person's details. The ‹ and › buttons at the start of the header, ⌘[ and ⌘], and your mouse's side buttons go back and forward through them, and each screen comes back with the row you had selected. Hover a button to see where it goes.
- **Plugins can open each other's screens.** A plugin can now take you to another plugin's screen with the item selected there, such as a task's World connection opening that person or thing in World, and Back takes you back. Plugin authors: `ctx.navigate(screen, { plugin, select })` with the new `navigate.plugins` capability; see "Navigating to a screen" in docs/plugins.md.
- In lists of two-line items, such as a drawer's linked records or roles, each item's icon now sits on its title's line instead of halfway down the item, level with the timeline dot. Its date or count on the right and its buttons line up with the title too.
- **Pills say what they are, without repeating their label.** A field that holds one kind of value now shows the value alone ("Insurance" under Kind, not "Kind: Insurance"), and a pill shows its value's icon when the plugin gives one (a chosen icon, a kind's icon). Fields with several keys, like a task's labels, keep "Key: value". A pill that must always have a value, such as a kind's icon, has no × to remove it: click it to choose another.
- **Services in Settings → Plugins read in two directions.** Each plugin's Services section now says what it **Gets from other plugins** (pick which plugin provides each) and what it **Shares with other plugins**. Sharing now lists the plugins that want each service, with what they use it for and a switch to allow or stop each, so you can allow a connection from either plugin's page. A service no installed plugin provides reads by name ("Tasks") instead of its id, and ids and API versions move to a small line underneath.
- The sidebar's bottom is tidier. Floating plugins such as the Assistant have their own Floating group below your tools, instead of a row each above Settings, so the bottom stays History and Settings however many you install. The amber development profile or sandbox label is now a small chip at the top of the sidebar, next to the collapse button; in the collapsed sidebar it stays an icon above History.
- A plugin's settings now live in Settings, not among your tools. Settings has a Plugin settings section with an entry for each plugin that has settings, and a plugin with several settings pages gets tabs inside its entry. A plugin whose only screen is its settings, such as a service other plugins use, no longer takes a row in the sidebar or a place in the popover's row of tools. A plugin left with one screen of its own shows no tabs. A cog at the right of a plugin's header opens its settings, as does a link in its details in Settings → Plugins. If a plugin that lives only in Settings stops working, the sidebar's Settings cog shows a red dot and names it. The ⌘1–9 shortcuts count only the plugins in the sidebar. Plugins need an update to mark their settings screens; until then their screens stay tabs. Plugin authors: see "Screens and their roles" in docs/plugins.md.

## 0.45.0 — 2026-12-19
- Starting a voice conversation from your iPhone's Lock Screen or Action button now works when Chrome or another browser is your default: on an iPhone or iPad, Settings → Remote Control → This device gives the Shortcut an address starting with `x-safari-https://`, so it opens in Safari, where the microphone stays allowed, instead of asking for it on every run. The setup now allows the microphone in the Settings app (Apps → Safari → Microphone → Allow), since iOS 26's Safari moved the Website Settings menu the steps used to point to. If you set up the Shortcut before, change the start of its address from `https://` to `x-safari-https://`.
- On a phone, the round button that opens a floating plugin such as the Assistant can be dragged out of the way. Let go, it moves to the nearer side of the screen at that height, between the header and the tab bar, and stays there the next time.

## 0.44.0 — 2026-12-17
- An agent can do two things to one task in one approval when the second only becomes possible after the first, such as moving a stalled task back to To do and then starting work on it, or stopping watching a task and then starting it. ToolBelt used to refuse the whole request before asking because the task didn't offer the second step yet. The approval says that such a step runs once the earlier one has changed the task, and that if it still can't run then, it and the steps after it don't run, while the steps before it stay done.
- A plugin that fails keeps the reason it failed for, such as an invalid declaration, in Settings → Plugins and its log. A message it had already sent could put "Unexpected ready message" or "Message before ready" in its place, and a plugin that failed while starting could still be reported as started.

## 0.43.0 — 2026-12-17
- Agents also find the other task of a relation by what you call it. Asking to make a new task "need the travel document" or "a subtask of the tooth doctor booking", when no task is called that, now gets the agent what OnTrack's search finds for those words, such as "Renew passport" or "Book a dentist appointment", for every such task at once. The agent relates the task your words clearly mean, or asks you when more than one could be; ToolBelt never picks one itself.
- When you add a related item in a picker, such as a task another task needs in OnTrack, a plugin can find items by what you mean, not only by their words. Type a few words and pause: after the matches by words, a group such as "By meaning" lists what the plugin's own search finds, or a quiet line says why it can't right now. Arrow keys move through it like any other row. OnTrack needs an update to use it.

## 0.42.0 — 2026-12-17
- Agents find items you describe in other words when a plugin's own search understands them, such as OnTrack's search by meaning. Asking to "mark the thing about the tooth doctor done" when no task is called that now reaches "Book a dentist appointment": ToolBelt passes the agent what OnTrack's search finds for those words, without another search, and the agent changes the task your words clearly mean, or asks you when more than one could be; ToolBelt never picks one itself. Searching across screens also lists what each plugin's search finds that the words don't, marked as found by that search, and says when a plugin's search didn't answer in time.

## 0.41.0 — 2026-12-17
- Pasting a list into a one-line box that adds things, such as OnTrack's new subtask box, adds one item per line instead of running the lines together. OnTrack needs an update to use it.
- Plugins can now provide services to other plugins, such as a search that finds tasks by meaning, and use services other plugins provide. Nothing passes until you allow it: in Settings → Plugins, a plugin's Services section picks which installed plugin it may use each service from, and a provider lists the plugins allowed to use it. When you stop one, or switch it to another provider, you can also ask the provider it leaves to delete what it keeps for that plugin, and removing a plugin with its data asks its providers to do the same. A plugin you haven't allowed yet can tell you every installed plugin that provides what it needs. The install review shows what a plugin provides and uses. Plugin authors: see "Services" in docs/plugins.md (SDK `ctx.services`, capability `services`).
- You can start a voice conversation from your iPhone's Lock Screen, the Action button or Siri: a Shortcut opens ToolBelt already listening. Settings → Remote Control → This device, on the phone, shows how to set it up and the address to use (`…/?voice`; `?voice=<plugin>` talks to a given plugin, otherwise the one you talked to last); on the Mac, the same tab shows it as Voice address, under Address. Its last step runs the shortcut once during setup, to pair Safari and allow its microphone. iOS asks you to unlock first, and the address opens in Safari, which pairs once on its own. With the microphone set to Allow for the site in Safari's Website Settings, ToolBelt starts listening without a tap; otherwise one tap on **Start talking** does.
- On a phone or tablet, swiping a row left or right shows its quick actions, as in Mail: tap one, or swipe all the way to run the first. Plugins choose which actions go on each side; OnTrack needs an update to use them. A tap, a scroll or a touch elsewhere puts the row back. Every action is still in the row's ⋯ menu, its long-press menu and its details, and nothing changes with a mouse, trackpad or keyboard.

## 0.40.0 — 2026-12-16
- An agent's approval shows what it picked in a dialog, worded as the dialog asks it, with the items its answer reaches under it: deleting a task in OnTrack shows "Keep them" or "Delete them too" right in the approval, the tasks under it nested below and in red when they go too. Before, it showed only under Look. OnTrack needs an update to use it.
- A plugin can mark a dialog question as required, with no default, such as whether deleting a task deletes the tasks under it. An agent that leaves it unanswered is told to take the answer from your words or ask you, and you're never asked to approve a change that can't run. The question starts with nothing picked. OnTrack needs an update to use it.
- An agent that only opens a dialog is told nothing was changed yet, rather than "Done", so it no longer says it deleted a task it didn't. It can press a dialog's button with nothing to fill in one call, and is told why a question it answered isn't asked here (such as when the task has no subtasks). The `toolbelt act` command gains `--submit` for the same.
- An agent that answers a dialog that asks nothing (deleting a task without subtasks) with a made-up field such as "confirm" is told the dialog asks nothing and to pass no values, instead of only that no form has that field. A small local model used to try one guess after another and give up without deleting.
- The Repeats popover is simpler: it opens on the controls that build the rule. The box for typing a rule ("every 2nd tue") is gone; the controls make every rule it could read. A plugin's answers that aren't a schedule, such as "As soon as I settle it", are no longer listed again above the controls: pick them in the Repeats menu, where they already were. Agents still describe rules in words.

## 0.39.0 — 2026-12-16
- A plugin's Repeats field can offer answers that aren't a schedule, listed above the rules with a line saying what each means, such as "As soon as I settle it" for a shopping list whose next one is made the moment you settle this one. Picking one closes the popover at once; the button then reads it. Agents can pick it by its name too. OnTrack needs an update to use it.
- Agents think ahead for you. A request that doesn't say what to make ("add a task") or misses something the change can't do without (who a watched task waits on), or would reach more than you named without saying whether (deleting a task that has subtasks), gets one short question first, and nothing changes until you answer. A complete request is made at once, filling in what your words imply ("it expires in ten days" sets the due date). After a change, an agent may offer one thing your words point to that you didn't ask for, such as putting a new task under the offsite task you named, or marking a task you settled because you won't do it as Completion: Abandoned. It offers once and drops it if you say no.
- ToolBelt can notify you when an agent needs your approval: a macOS notification on the Mac, and a push notification on your phone or tablet even when ToolBelt isn't open there. Turn each on in Settings → Agent Access → Notifications; on a phone or tablet, also tap **Turn on for this device** there (on iPhone and iPad, in the Home Screen app). Tapping a notification opens ToolBelt. Mac notifications stay on the Mac; push notifications go through Apple or Google, encrypted so they can't read them.
- When you tap the keyboard during a voice conversation, the box makes clear you're still in it: it says "Add to the conversation…" instead of the plugin's "Ask a follow-up…", takes the keyboard straight away, and in the chat panel keeps the voice strip's violet edge. "Listening" beside it still brings the strip back.
- On a phone or tablet, a notification (toast) goes away when you swipe it left or right, and reliably: a swipe whose finger first wobbles down a little used to do nothing, and a swipe starting near the screen's left edge went back a page or brought in the tools instead. Swiping a toast down no longer dismisses it, so it can't drag the page or Safari along, also on the Mac, where you drag it sideways or click its X. Its X takes a fingertip-sized tap.
- A batch in which two steps set different labels of one task (Assignee, then Completion) runs fully. The later step failed with "the form isn't the same", blaming whichever step ran just before it, because the first step's label had changed the field's value.

## 0.38.0 — 2026-12-15
- When an agent asks for your approval, ToolBelt plays a chime as the question appears on every screen you have open, the Mac and each paired device, so you hear it wherever you are and can answer on whichever is nearest. Settings → Agent Access → Sounds turns it off or picks its sound for all your devices at once: Whistle (the default), Kalimba, Steel drum, Music box, Droplets, Cuckoo, Harp, Vibes, Glass, Bell, Ding-dong, Arpeggio, Marimba, Bloom or Ping, each played as you choose it.
- Each time an agent's change runs after you approve it, or because you let it make changes for a while, every screen you have open plays a short robotic sound. When an agent makes several changes in quick succession, the sounds play a beat apart and each a little higher, like a tiny tune. Settings → Agent Access → Sounds turns it off or picks the sound for all your devices: Servo (the default), Blip, Beep-boop, Chirp, Bloop, Pixel or Trill.
- Choosing a tab slides the highlight to it instead of jumping, in every tab group: the tabs inside Settings (such as Access, Connect and Activity in Agent Access), a plugin's segmented controls, the tabs down the side of Settings, History and plugins that use them, and the tab bar along the bottom on a phone. With Reduce motion on, it moves at once.
- A plugin's screen tabs in the window's header look like folder tabs: the open screen's tab is part of the page below it, with a line in the theme's color under its name, and it slides to the tab you pick. Pointing at another tab shows a grey line under it. The header is lightly tinted, and the plugin's icon and name sit on their own darker panel at its start, in History and Settings too.
- A plugin's dialog reads as sections: a titled part, such as "This task" and "The other task" in OnTrack's relation type window, now has a heading that stands out from the field labels, its fields set in a little under it, and a line above it, and a titled box inside a dialog becomes a section like the others instead of a box in a box.
- When a plugin's dialog grows or shrinks because a part of it appears or goes (turning a switch that shows more fields), its height now changes smoothly instead of jumping. With Reduce motion on, it changes at once.
- On a phone, a plugin's dialog buttons are as tall as an agent approval's (46 points), and Cancel and a single action sit side by side, without keyboard hints.
- A plugin's window can show what it is about so it stands out, such as the task a Delete window deletes: on a soft panel, its name large and never cut short, even on a phone.
- A plugin's window can ask a question with its answers side by side as cards, each saying what picking it does ("Keep them: #44 and #45 move to the top level" or "Delete them too: 7 tasks in all"), instead of a menu or a switch. Arrow keys move between them; the one that deletes is outlined in red when picked.
- A plugin's window can keep a frame around what reads as one thing, such as the tasks a Delete window asks about, instead of making it a section.
- A switch in a plugin's window stays on the same line as its label instead of wrapping the label into a narrow column or dropping under it on a phone.
- When an agent asks to change an occurrence of a repeating item, the approval shows which one it is as the item's row does: its number before its name and the occurrence after it ("#79 Milk ↻ Dec 2026"), in the headline, each item of several, the cards in Details and the list of what it acts on, on the Mac and on a paired phone. An agent told that two steps of a batch get in each other's way is told which occurrence too.
- Agents are told which occurrence of a repeating task they act on, everywhere ToolBelt names it to them: "Done: ran Settle on #4 Pay rent (Nov 2026)", what you were shown when asked, toasts, the choices when their words fit several occurrences ("#4 Pay rent (Nov 2026)", "#5 Pay rent (Dec 2026)"), and History. Before, every occurrence read as just its number and name, so an agent couldn't tell which one a change was about.

## 0.37.0 — 2026-12-15
- A plugin can say that an item holds a list of things, such as a task's relations or its updates, each with actions of its own. Agents then read it as a list and add to it or act on one of its items ("remove the relation to the donation list") by your words for it, instead of treating it as a value to overwrite. An agent that tried to remove a relation by clearing it used to be told the change was done when nothing had changed; now it is told to use the item's own action. OnTrack needs an update to use it.
- An agent is told when a change it asked for changed nothing because things were already that way ("Already there: Part of → #130 Donation list. Nothing changed."), instead of "Done". Such a request isn't an error, and nothing is added to History for it; Agent Activity shows it as "already so". When an agent adds several things at once and some can't be added, it is told which were added, which were there already and which failed, with the reason, and sending the same request again is harmless. Setting a field to the value it already has is answered at once, without asking you.
- History lists each thing added through an Add button (a relation) on its own, instead of only the last of several added one after another.

## 0.36.0 — 2026-12-15
- Asked for something no plugin is named after (a shopping list, a reminder, a note to self), an agent more often just adds it where it fits closest, such as a task in OnTrack, instead of asking first or saying ToolBelt has no such thing. ToolBelt now tells agents to make it in their first step, as the plugin's map says such things are kept; a plugin says how in its map (OnTrack 0.34.0 does).
- An agent that names an item in other words than its title finds it without looking it up first: "the passport renewal" finds "Renew passport", "the gym cancellation task" finds "Cancel the gym membership", and the same goes for an item named as another's relation (a subtask's parent). A word may be in another form (renewal and renew, quotes and quote), the words in another order, and "the", "my" or a trailing "task" are left aside. When the words fit two items nothing is changed and the agent is told which they are; words that are merely alike (review and renew) fit nothing.
- A plugin that declares its map can say an action, a field or a form is offered in one case or another ("in the Inbox, or Scheduled and not yet accepted") instead of working the cases into one made-up fact. Agents read both cases in the plugin's map ("either (state Inbox) or (state Scheduled or Settled; not accepted)") and in the reason an action isn't offered for an item.

## 0.35.0 — 2026-12-14
- A plugin can now declare everything its screens offer to agents, and ToolBelt makes the plugin's map for agents from that declaration alone instead of working it out from what the screens happened to show. The map then says exactly which items offer each action (by facts such as an item's state), the fields of every window, and what a plugin and each screen is for. ToolBelt checks every screen such a plugin shows against its declaration and refuses one that differs, so a map can't promise something the screen doesn't do. Plugins that haven't been updated work as before; OnTrack, Upkeep, OnDisk and the SDK Explorer will follow.
- A declared map keeps the person's own words (label names and values, kinds) in a part of its own, the vocabulary. An agent reads it alone when those may have changed (`read_map` with `part: "vocabulary"`, `toolbelt map <plugin> --vocabulary`) and keeps the rest of the map until the plugin is updated.
- In a plugin that declares its map, an agent that names an action an item doesn't offer is told why ("It is for rows where state is open; this row has state: done"), also for the actions in an item's details, and a window whose field appears only once another is set, or that is made of several forms, is filled in one step.
- Such a plugin can say when saving a window asks you first (only when something would be lost, say), and its map tells agents so. A label, kind or other word of yours longer than 200 characters no longer makes a screen of such a plugin fail: the screen shows it in full and the map shortens it.

## 0.34.1 — 2026-12-14
- A plugin can tell agents what a field's choices mean where their names don't say it, such as which relation makes a task a subtask of another, and agents read it in the plugin's map. With it, an agent asked for a subtask more often creates it in one step instead of looking the other task up first.
- An agent that names a task the way you said it gets it right more often, without looking it up first. "Daniel's 1:1 notes" finds "Prepare 1:1 notes for Daniel", several items go by their words in one change (as one item already did), and a plugin's map now tells agents that no read is needed to find an item. When the words fit no item, the refusal lists the items that come closest, so the agent can ask you which one you meant right away.
- A new item's relation given among its labels by mistake (a parent task listed under Labels) is set as the relation it is, instead of the change being refused and sent again.

## 0.34.0 — 2026-12-13
- A plugin with a window that floats over ToolBelt, such as the Assistant, can know which plugin and screen you have open under it, and hears when you switch. ToolBelt tells only plugins that ask for it in their manifest (`in-view`), and only which screen it is, never what the screen shows. With several screens open (the Mac's window, a paired phone) it is the one you used last. The Assistant needs an update to use it.

## 0.33.0 — 2026-12-13
- Agents connected to ToolBelt, the Assistant included, learn a plugin from its map instead of reading its screens to find out what they offer. A map says, for every screen of a plugin, its filters, each action and which items offer it, the windows an action opens with their fields, and an item's fields with the values they take. ToolBelt makes the map from what the plugin declares and shows; a plugin needs no change. In tests with the local Qwen model, requests such as "create X as a subtask of Y" went from four or five steps to one or two.
- Agents are told which plugins they can use, and what each is for, as soon as they connect, so they no longer ask ToolBelt for its status first.
- Agents make every change with one tool, `change`, in place of `run_action`, `fill_form` and `run_batch`; the list of tools they get went from ten to seven (`read_map` is new; `list_screens` and `list_plugins` are no longer listed). An agent set up with the old tool names needs its instructions updated. The `toolbelt` command line keeps `act`, `fill` and `batch`, and gains `toolbelt map [plugin]`.
- Screen reads for agents are shorter and faster: they no longer repeat what the map says (the lists of actions, what each field takes), and ToolBelt no longer opens a plugin's windows behind the scenes on every read to learn their fields.

## 0.32.0 — 2026-12-13
- Focus on a few sections of a table and nothing else, in plugins that offer it. Press the ◎ button on a section's header (or `F` with the header selected) and only that section stays: the other sections, the filter row, the sidebar and the tabs are put away, and a bar at the top names what you focus on. ⌘-click several headers' buttons (or `⇧F`) and press `↵` to focus on them together, or press `F` anywhere to choose from a list that remembers your last focus. Filters and search still apply. Press Escape twice to leave (the first press says so), or **Leave**; everything returns as it was. The focus is yours on every device: on a phone, long press a heading or use the ◎ button in the header, and **Leave** ends it. Agents keep seeing and reaching every section.

## 0.31.0 — 2026-12-13
- The bundled SDK Explorer is 0.12.0 (was 0.8.0). It adds a Lines tab that sends sample lines to the menu bar popover (its quick view is gone), shows the long-list features (drawers sent only when needed, Show 4 older, shared-list relation fields), refuses an agent's field change when the field changed since the agent read it, and declares its revertible actions `revertible: true`. New profiles get it; existing ones update it from its releases.
- History names changes to rows that no screen shows, such as a plugin's settings, by the name the plugin gives them ("Upkeep settings") instead of the row's id ("Row settings"), in its changes, a row's history, revert messages and what agents read with `read_history`. Plugins built with SDK 0.22.0 or newer can give that name.

## 0.30.0 — 2026-12-13
- Agents connected to ToolBelt, the Assistant included, are told to set everything in the call that creates or changes an item (labels, dates, relations, a description), such as a new task made as another task's subtask in one step, and to name the related task by words from its title instead of looking up its number first.
- An agent can name a related task, or any other value picked from a list, by its words in any order: "DNS switch" finds "#12 Switch DNS to the new host", as it already does when naming a row. Before, the words had to appear exactly as written, so the change was refused and the agent had to look the task up first.
- Paired devices have History too: the History screen (Changes and Restore), each plugin's history in Settings → Plugins → History, and **Revert** in a row's history. A revert or restore made on a phone is credited to that phone. Before, all of this was on the Mac only.

## 0.29.1 — 2026-12-12
- An approval's Look view of an item is now fully read only. The Workflow dropdown (and any other dropdown or menu there) no longer opens, the Add relationship button is gone, and no field offers Add, remove, clear, preset or drag controls or reacts on hover: each shows only its value.

## 0.29.0 — 2026-12-12
- A Markdown text field in a row's drawer (such as a task's notes) has an edit button (a pencil at its top right), so a field that is only a link can still be edited: clicking a link opens it in your browser, clicking elsewhere or the pencil edits. On a phone or tablet the pencil is always shown.

## 0.28.1 — 2026-12-12
### Fixed

- A batch whose steps change the same item now runs all of them. A later step that filled in
  fields failed with "The screen changed while the person was deciding" whenever an earlier step
  of the same batch had changed how that item's row reads.
- A batch whose steps are sure to stop each other is refused before you are asked, so it no longer
  runs halfway: a change to an item an earlier step deletes, a delete of an item an earlier step
  changes, or one field set twice. The agent is told which steps and how to split them.
- When an earlier step of a batch moves an item out of the agent's view (settling a task while
  only open ones are listed), later steps you approved for that item still run. When a later step
  can't run because of an earlier one, the agent is told which step, instead of "The screen
  changed while the person was deciding".
- An approval for filling in fields shows the item's number on its pill before the name, and says
  which fields change ("Change Labels", "wants to change Labels on #117 Flowers") instead of the
  form's internal name.
- With an approval's details open, the countdown runs steadily to the five-minute limit instead of
  dropping ten seconds and jumping back.

## 0.28.0 — 2026-12-12
- Approving an agent's change: Details starts with one line saying what the agent did on the plugin's own screen ("Claude filled in OnTrack's New task form and wants to press Save."), on a quiet strip with a Look button to see that form or task as the agent has it. An arrow line ("which adds this task", "which changes this task", "which deletes this task") leads into the plugin's description of the change (a new item on its own card, with its labels as pills); the form's values and the plugin's "says" text are no longer repeated, and only reaching outside the plugin is called out. An item's number always comes before its name. On a phone the "asks to change" line and the countdown stay in place while Details scrolls, and the toggle reads "Less".

## 0.27.0 — 2026-12-12
- Agents can no longer overwrite a change made since they read a task. Changing a row's tags (a task's Assignee, Priority or any label) needs the values the agent read (`old_values`, `toolbelt fill --old Tag=VALUE`); if the person or another agent changed one meanwhile, nothing is changed and the agent is told what it holds now. Any other field takes old values too. ToolBelt checks again just before the plugin applies the change, so two agents claiming the same task can't both get it, and changing one label no longer puts back another that changed in between.

## 0.26.1 — 2026-12-12
- An agent's batch of changes to several tasks' fields (in OnTrack, say) runs once you allow it, instead of stopping with "the screen changed while the person was deciding" and making the agent ask for each change on its own.
- The change approval dialog now matches its agreed design: a batch is headed "n changes in <plugin>", the headline's chips, numbers and changes are set as designed, and Details shows each change's now and after in one table (long descriptions with the old text folded), new items and unchanged facts on cards. On a phone the sheet has a grab handle, Details takes the place of what's under the headline, and Deny and Allow are taller (46 px) and easier to tap.

## 0.26.0 — 2026-12-12
- A new dialog for approving an agent's changes: it leads with what happens, in large type (the verb, the item's name and number, its facts and what changes, such as Workflow → Settled), with the seconds left shown as a ring. Details opens beside it on the Mac, or under it on a phone, with each change's now and after, what stays as it is and what ToolBelt checked, with View details for each row. Plugins that describe their changes this way get the full layout; others show what ToolBelt resolved, as before.
- Agents can ask for several changes at once (`run_batch`, `toolbelt batch`). You see them together, numbered in the order they run, and allow or deny all of them with one answer. Nothing runs until you allow; if one fails, the rest stop and the ones before it stay done, so you can revert them in History.
- Allowing an agent's changes for a while now offers this session, 1 hour or today. Grants you already gave for longer keep their end.

## 0.25.0 — 2026-12-12
- Coming back to the Mac after a while away (the screen locked or asleep, the window covered or minimized) no longer shows old toasts with Undo buttons that can no longer work: a toast lasts its few seconds by the clock, whether or not the window was showing. Live screens such as CPU graphs no longer play back fast through the time you were away; they show where things are now.
- Coding agents that use ToolBelt through MCP keep its tools when they start before ToolBelt does (or while agents are off): `toolbelt mcp` no longer quits, so the client no longer marks ToolBelt failed for the rest of the session. Its tools say ToolBelt isn't reachable, naming the socket they looked for, until it is, and then work without restarting the agent.
- `toolbelt` commands take `--client NAME` (or `TOOLBELT_CLIENT`) to name the agent behind them in approvals, grants and the activity log, so "allow for an hour" given to one agent no longer covers every script that uses the command.
- While a `toolbelt act` or `fill` waits for your answer, it says so once on stderr instead of waiting silently.
- Agents can clear a date with `null` (as the clear button does) and remove a tag with the text `null`; `toolbelt fill --set Tag=a --set Tag=b` sends both values.
- `toolbelt` refuses `--row --json` (an option with no value) and `--details=maybe`, and reads `--details=false` as off, instead of taking `--json` as the row or turning details on.
- On a phone or tablet, holding a table row (a task in a list) and dragging it moves the row again, instead of scrolling the whole list while the row stays put.
- On a phone, the update dialog's from and to versions fit side by side (or wrap to two lines) instead of running off the screen.
- On a phone or tablet, while ToolBelt restarts after an update or quits, the banner says it can’t connect to your Mac and what to check, instead of claiming that remote control is turned off. It reconnects as soon as ToolBelt is back.

## 0.24.0 — 2026-12-10
- Agents see what a screen's add dialog asks for before they use it: a read lists a toolbar action that opens a dialog with its fields (`New task (dialog "New task": Name, Workflow, Due, …)`), so an agent fills it right the first time instead of guessing a field's name, being refused and trying again.

## 0.23.1 — 2026-12-09
- The popover's Quit is a button you can click, or reach with Tab and press with ↵ or Space, not only a ⌘Q hint.
- In a details drawer, an Add button that adds to the sections under it (a task's Add relationship) sits with them: the divider goes above the button, not between it and the first section. With no such section yet, the divider stays below the button.

## 0.23.0 — 2026-12-09
- **Long lists with details drawers work.** A plugin can now send a row's details only while someone may look at it: the selected row and the rows beside it, on the Mac and on paired devices, and the rows an agent reads or acts on. A plugin that does stays quick and within ToolBelt's limits with thousands of rows, where before a few hundred rows with drawers could make the screen fail with "Protocol complexity limit". While a row's details are on their way, the drawer shows its actions and, after a moment, placeholder lines.
- Plugins can draw many pickers over the same long list of values (such as a task's relations to any other task) without repeating the list in each, which keeps large screens quick.
- A table section can offer to show rows the plugin left out, with a button on its header such as "Show 100 older" (also in the section's details when its header is selected).

## 0.22.1 — 2026-12-08
- The update dialog shows the new version's commit next to its number, as it already did for the installed version. Releases published from now on carry it.
- After ToolBelt updates itself (or you install a newer version yourself), it says which version it was updated to, and from, when it reopens.

## 0.22.0 — 2026-12-08
- **Choose a color for each plugin.** In a plugin's details in Settings → Plugins, pick one of the theme's colors. Its icon then shows in that color everywhere the plugin appears: a filled tile in the popover's tool row and lines, Settings, Agent Access and History, and colored strokes in the sidebar.
- **The popover works fully from the keyboard.** Tab and ⇧Tab go round the header's buttons, the list, an open line's buttons and the tool row (now reachable with Tab, ←/→ moving along it), wrapping at either end. A line is highlighted only while the list has focus, so you can always tell where the keyboard is; every other control shows the same focus ring. ↑/↓ from any control bring you back to the list. In the list, Home/End jump to the first or last line, Space opens or closes a line, and each group's "+N more" can be reached and opened with ↵.
- The popover's Available updates panel is no longer cut off at the left edge.
- On a phone or tablet, the disconnected banner shows sharp and clickable above any open sheet or dialog, for example while the Mac restarts after an update.
- **Details drawer sections are easier to tell apart.** Section titles are larger and in the body text color, with a soft divider and more room between sections.
- **A task's description sits in a box like the Add an update field**, filled or empty, instead of beside a vertical line, and looks the same while you edit it.
- A field's chosen labels (a task's Labels) are shorter, more compact pills.
- Toasts have their own background, tinted with the theme's accent color, so they stand out from the page.

## 0.21.0 — 2026-12-08
- Agents change things in one step where it used to take several, which makes a small local model several times faster and makes it ask you once instead of twice:
  - A row can be named by words from its title (or its number, `#12`) instead of its id. Words that fit several rows are refused with the candidates, and nothing is done.
  - `run_action` with `values` opens a dialog (New task…, Watch…), fills it and submits it in one call. `fill_form` finds the form from the fields given, and a tag can be set by its name (`{"Priority": "High"}`) without replacing the row's other tags.
  - `read_screen` with `row` reads one row with its details, notes, forms and what each of its actions does, instead of the whole screen.
  - An action that isn't offered is refused with the actions that are and what each does.
  - An action on several rows asks you once for all of them, unless it's one that always asks (deleting, reaching outside ToolBelt).
  - Names are accepted as ToolBelt prints them, with the id in brackets (`Project [label:1]`).
- The `toolbelt` command has the same: `toolbelt read --row`, `toolbelt act --set FIELD=VALUE` to fill a dialog, and `toolbelt fill` without naming the form.
- Reads are shorter: long choice lists are cut to a few examples, search returns at most 20 rows, and action lists show labels without ids unless two share a label. A change's result lists the rows the call named and only counts the others.
- The instructions and tool descriptions agents get are shorter and say how to do each kind of change in one call.

## 0.20.0 — 2026-12-07
- The menu bar popover is now one list of what your tools have for you, most pressing first: waiting on you, late or at risk, coming up, and when you have a minute. Open a line to read a short note and a few facts, and only then use its buttons. Small things happen right there (and can be undone for a few seconds); a button marked ↗ opens the ToolBelt window on that item and finishes there, so nothing is deleted or updated from the popover. ↑ ↓ move, ↵ opens a line and then presses its main button, ⌘G regroups by tool or as one list.
- A row of tool icons along the bottom of the popover opens each tool, with a count on the ones that have something for you, and **Open App** opens the window. Settings and Quit moved into the menu at the top right.
- The menu bar icon shows how many things are waiting on you.
- Settings → For You chooses how lines are grouped, how many show per group, what gets in (overall and per tool), and what the menu bar number counts.
- On a paired phone or tablet, **For you** at the top of the tools list shows the same lines, with the same buttons.
- Quick views are gone from the popover. A plugin that hasn't been updated for lines shows there as its icon until it is.
- Agents see each readable plugin's lines in `toolbelt_status`, read-only.

## 0.19.0 — 2026-12-07
- A plugin can now say you're done with a row, for example a task you just watched, scheduled or settled. If that row is selected, the table moves on: beside the details drawer, the next row in the same section is selected (or the previous one if it was last); on a phone, the details sheet closes instead of staying open on a row you're finished with.

## 0.18.2 — 2026-12-07
- The ToolBelt window opens where you left it, at the size you left it, after you close it or restart. If that place no longer fits your screens (a monitor unplugged, a smaller display), it's moved back onto one, or opens centered.
- Clicking or tapping a toolbar filter or menu button again closes its menu. With touch, a second tap used to close it and open it again straight away.
- In a details drawer's History, each day's heading now stands out at the line as the header for that day's changes, and the line breaks at it, instead of running through it at the same indent as the changes.

## 0.18.1 — 2026-12-07
- A details drawer highlights at most one item at a time, however many sections with lists it has. Hovering or picking an item in one section clears the others, and a section shows nothing highlighted once the pointer or keyboard leaves it.

## 0.18.0 — 2026-12-07
- Details drawer sections read more clearly: a section's summary sits on the right of its title, right against its buttons, and the whole title line opens and closes it. A section's main button (Add) is a small filled button, so it can't be mistaken for the section's arrow, and its picker opens right where you clicked. The line through a section's items now runs under the section's title.
- A plugin can keep a box open under a closed section, such as the place to write an update, and can time a section's summary ("Last updated 3h ago"), written as History writes times.
- A row's History can end with when the row was created (OnTrack: a task's creation).
- A selected item in a drawer section's list no longer stays highlighted after you move elsewhere.
- Every plugin's details drawer has a new floating dock for its actions instead of the button footer and top bar. The main action is labeled and filled, the others are icons that show their name and key on hover, and everything else is under ⋯ (or press .). A wider drawer shows more labels; on a phone it becomes a bar of labeled icons.
- Pickers that choose among a plugin's records can show them as rich rows, with suggestions first and the reason for each, and the choices you can't pick dimmed with why (OnTrack: a task's relationships). ⌘↵ adds one and keeps the picker open for the next.

## 0.17.0 — 2026-12-07
- A section of a details drawer can show a small bar beside its title, one mark for each thing in it, so you can read how it stands while it's closed; its items' dots on the section's line take the same colors (OnTrack: a task's subtasks and what it needs, settled ones green).
- Plugins can put an Add button on a drawer section that opens the picker straight at the right kind of thing (OnTrack: **Add child…** on a task's Children).
- On a phone or other touch screen, swiping a toolbar or tab bar sideways no longer opens the filter or menu you first touched. Menus there open when you lift your finger after a tap, so a swipe only scrolls. With a mouse they still open on press.
- A search box or filter that's narrowing what you see stands out more: it gets a solid outline and a tint in the theme's accent color in every theme, light and dark. Before, in the default theme the outline was nearly black and the tint barely showed.

## 0.16.2 — 2026-12-06
- Remote Control works again when ToolBelt is opened from Finder and uses the Tailscale CLI inside Tailscale.app. That copy of the CLI could stop answering ToolBelt (it tried to open the Tailscale app instead), and paired devices then showed only “Unknown host”. The Remote Control tab now also shows the error Tailscale reports instead of a JSON parse error.
- A row's history (the timeline in a details drawer, such as a task's in OnTrack) is easier to read. Each change is one line under its day: the field, its new value and when. Click a line to open it: the old value, struck through, sits above the new one with an arrow between them, and **Revert** is there. The dot on the line says who made the change (you, a paired device, or an agent, each agent in its own color), and a legend above names the dots and counts each one's changes.
- The legend filters a row's history by who made each change: when more than one of you, your paired devices and agents changed the row, click one or more of them to see only their changes. It finds their changes however far back they are, and **Show more** then pages through theirs only.
- Plugins can show a small pill right after a row's or list item's title, which stays whole when the title is cut short (OnTrack: each occurrence of a repeating task names its year, month or day).
- Colored pills keep their colors in a selected row or item. Each keeps the tint it has in an unselected row, with a thin outline in its own hue so it stands out from the selection, in every theme, light and dark. Before, most of them faded to near-gray on the selection.
- The Add plugin dialog's fields have more room between each label and its box, “(optional)” is set apart from the Release tag label, and the prereleases checkbox matches the app's other checkboxes.

## 0.16.1 — 2026-12-03
- Settings → Keyboard is easier to scan: shortcuts are grouped by where you use them (getting around, sidebar and panels, lists and tables, dialogs and menus, the menu bar popover, the window), with one action per row, hints on a second line and each key drawn as its own cap. Links at the top jump to each group, and a search field (⌘F or /) finds a shortcut by what it does or by its keys, such as “drawer”, “cmd b” or “⌥⌘B”.
- The tabs sidebar in Settings, and in plugins that put their tabs in a sidebar, has its own background: the sidebar's color with a faint wash of the theme's accent hue. Drag its edge to make it wider or narrower. Drag it far to the left, double-click the edge or use the button at its bottom to collapse it to a rail of icons, and expand it the same way. On the rail, each tab's name and shortcut show beside it on hover or keyboard focus. ToolBelt remembers the width and whether it's collapsed. In a window too narrow for the column and the page beside it, the tabs fold to the rail by themselves until there's room again.
- Settings → Plugins is reorganized into tabs, like Agent Access: **Installed**, **History** and **Development**. The Installed tab shows the number of available updates, and **Add plugin** opens a dialog for installing from GitHub.
- Installed plugins are a compact list: each row shows the plugin's version (or "0.2.0 → 0.6.0" when an update is waiting), its update status and when it was last checked. Click a row to expand it into Installed, Updates and Details sections, laid out like About's App card; an expanded plugin is set apart from the rows around it.
- Each plugin has its own **Check for updates** button, in its row and in its Updates section. **Check all** still checks every plugin.
- Search the installed plugins (press /) and filter them by Updates, Issues, Disabled or Local.
- The plugin list works from the keyboard: ↓ from the search goes to the plugins, ↑/↓ move between them, → expands and ← collapses one, and Esc leaves the search. Checking a plugin or changing it from its menu keeps your place.
- A plugin's "needs an update" screen opens its details in Settings → Plugins.
- History's two parts, Changes and Restore, are tabs in a second sidebar, like Settings; ⌥⌘1 and ⌥⌘2 or ⌃⇥ switch between them, and History remembers the last one. On a narrow window History opens on a list of the two.
- History → Changes can be searched (what changed, its items, the plugin, who, the error) and filtered by result (done, failed, no answer), by kind (edits, changes that reached outside, destructive ones, reverts and restores) and by time, besides plugin and who.
- On a narrow window or phone, History's change list keeps every column in view: each change's time sits under its outcome, and the plugin and who under the change. When History can't read its data it says so instead of “No changes yet” or a spinner that never ends. The time filter's popover no longer touches the right edge of a phone screen.
- History → Changes works from the keyboard like a plugin's table: ⌘F or / goes to the search, ↑ ↓ move between changes, → opens one and ← closes it. After a revert, focus goes back to the change. The time filter's quick ranges and the Restore dialog's snapshot choices are one Tab stop each, moved through with the arrow keys; the time filter opens on the range you chose.
- Settings → Appearance is one Theme gallery: the Light / Dark / System switch sits beside its title, and each theme is previewed only in the colors you see now, so switching schemes repaints the gallery. With System chosen, it says whether the device is in light or dark mode now. The gallery fits its pane, up to four themes in a row. The scheme switch is a radio group like the gallery, so screen readers announce a choice rather than tabs. In the gallery, ← and → step through the themes in order across rows and ↑ and ↓ move between rows; neither group wraps around at its ends. The separate Color scheme cards, the cards around each group and the selection ring are gone; the chosen theme has the selection tint.
- Settings → About is reorganized: the App card has an Installed section (version, channel, build date) and an Updates section that holds the update status, when ToolBelt last checked (date, time and how long ago), the Check for updates button and any available update. The copyright line is gone.

## 0.16.0 — 2026-12-03
- Sections in a details drawer (OnTrack's Series, Parent, Children…) put their content on a timeline's line, exactly as History does: a dot for each item, the line running from the first dot to the last. A plugin can mark one list item as `current` (OnTrack: the occurrence you're looking at), and its dot is filled.
- A plugin can mark a form field as a sub-field of the one before it: its label is indented beside a dim guide line, in the drawer and in dialogs (OnTrack: "Counts from" and "Appears" under "Repeats").
- In a drawer's property sheet, a field's description shows when you point at its label.
- A highlighted list item without buttons of its own keeps showing its date or other detail on the right, instead of a blank space.
- The repeat field's Daily no longer offers weekday buttons, which narrowed "every 2 days" to the days that also fell on the picked weekdays. Pick days with Weekly. A daily rule that already has days shows them as **Only on**.
- The History screen lists only changes: a pick a plugin didn't act on, such as choosing Snoozed in OnTrack's Workflow field (which only opens its dialog), no longer shows as a “Not handled” change. Agents reading history don't see them either.
- A form field without a label is recorded under its id in words, such as “Due date” for `dueDate`, instead of the raw id.
- On a phone, reaching the end of a screen no longer brings the header and tab bar back over its last rows, and the screen no longer jumps around to show them again. Near the end the bars stay hidden; scrolling up brings them back.
- The sidebar's Settings item shows its name next to the cog.
- Holding ⌘ shows the shortcuts of the sidebar's bottom items too: Settings (⌘,) and floating tools, such as ⌘J.
- Settings' Remote Access tab is now Remote Control, and Agents is now Agent Access. Plugins comes right after Keyboard.
- Settings' tabs are a second sidebar beside the page instead of a row in the header, each with its icon and name; holding ⌘ shows their shortcuts, like the tools. On a phone, Settings opens on a list of its tabs, and each opens as a page with a back button; a swipe in from the left edge goes back to the list, and another brings in the tools.
- Plugins can show their screens' tabs the same way, with `"tabs": "sidebar"` in their manifest.

## 0.15.0 — 2026-12-01
- A plugin can ask how something repeats with a repeat field: type it the way you say it ("every 2nd Tuesday", "every other Friday", "last business day of the month", "Dec 10 yearly"), or build it with controls for how often, which days and when it ends, and see the next dates it falls on before you close it.
- The active item in the sidebar, tabs, lists and tables is a soft tint of the theme's accent color with normal text, instead of an inverted, high-contrast fill. Every theme keeps AA contrast for text and status colors on it.
- Hover is a lighter fill than a selection in a list or table that doesn't have focus, so hovering a row no longer looks like selecting it. The sidebar's hover is matched to the sidebar's own color.
- A plugin can offer to make a new value right from a tag field's picker: after **+ Add** and a key, a button under the list (OnTrack: **New task**) starts from what you typed, instead of only picking an existing value. ↵ still picks the highlighted one.

## 0.14.1 — 2026-12-01
- The bundled SDK Explorer is 0.8.0: its Actions tab shows per-record history. Item actions record what they changed, each item's drawer ends with its history, a change can be reverted (one is always refused, and one is refused when the item moved on since), a share code shows masked, and its cache folder is left out of snapshots. New profiles get it; existing ones update it from its releases.
- The History screen names the items a dialog's change touched ("Save · “Fix the login bug”"), from what the plugin recorded, instead of showing the action alone.
- An open History screen no longer lists a change twice when it updates, and a change reverted since says so without reopening the screen.

## 0.14.0 — 2026-12-01
- A task's details (and any row's, in plugins that support it) can show its history: each change, newest first, with when, who made it (you, a paired device or an agent), the field and what it was before and after, values a plugin marks sensitive hidden. On the Mac, **Revert** puts a change back after you confirm, and says why when it can't ("Title changed again since", or the plugin's own reason). A revert is marked as one, and a change put back says “Reverted” and can't be reverted twice. Paired devices show the history without Revert. It updates as changes are made.
- The History screen names reverts after the change they undid ("Reverted “Snooze”") and takes you to that change. Each change opens to what it did to each row, and an agent's change to what the agent asked for, with a link to it in Settings → Agents → Activity. **Revert…**, in an opened change, reverts it as a whole, such as a snooze of several tasks (what was put back already is skipped), and says which items couldn't be put back; a revert that put back only some of them reads “Partly done”.
- Settings → Plugins → History also shows how much space each plugin's records of changes take, and **Delete history…** deletes them with the snapshots.
- Agents can read what changed in a plugin, who changed it and what it was before (a new `read_history` tool; `toolbelt history <plugin>` in the terminal), by row, by time and by who, so "what did you change yesterday?" is one call. Only plugins agents may read are readable, sensitive values stay hidden, every read is in the agent activity log, and agents still can't revert or restore. Agents also see a row's history when they read its details.
- ToolBelt now keeps what each change did to each item: which field changed, from what to what, and who changed it. Form fields in drawers and settings are recorded for every plugin (showing option names, and hiding values a plugin marks sensitive; Keychain secrets are never recorded), and plugins can describe their own changes. Records are kept for 90 days (up to 100 MB per plugin), separately from the plugin's data, so restoring a snapshot doesn't lose them; they're deleted with the plugin's data or by **Delete history…**.
- A change can be reverted later, a change at a time: a form field is set back to what it was, and plugins that support it put back their own changes. A revert is refused, with why, if the item changed again since or is gone, and a change to several items (a bulk snooze) is reverted as a whole, saying which items couldn't be. Every revert is recorded in the change journal as a change of its own, so it can be reverted too. Only you, on the Mac, can revert; agents and paired devices can't.

## 0.13.0 — 2026-12-01
- The bundled SDK Explorer is 0.7.0: its floating window (⌘J) shows this release's additions: **Answer with steps** plays a work log, **Show 4 earlier messages** loads older ones, a context ring fills with each answer, and a microphone starts a fixture voice that plays a tone back. New profiles get it; existing ones update it from its releases.
- Chats read like a work log: under each question, the agent's tool calls, thoughts and what it said between them fold into one line, "Worked for 1m 28s", above the answer, which is plain text without a bubble or avatar, with the time it came above it. Every step opens and closes with a short animation. While it works the line shimmers and its steps show as they happen, in plain words ("Read 3 screens", "Thought for 4s"), and waiting for your approval stands out in amber. Plugins can send thoughts, a tool call's status and whether they're still working (`ui.conversation-steps`).
- Floating windows no longer show "esc" hints (in the box, on the minimize button's tooltip, under the voice strip and on their dialogs' Cancel). Esc works as before.
- Floating plugins can show a small ring in their title bar (`meter`, capability `ui.floating-meter`): filled to a value, amber or red as it nears a limit, with a moving highlight while busy and a tooltip saying what it measures. The Assistant plugin uses it for how full the chat's context is.
- An agent that asks to show you a screen now tells its app it's waiting for you, as it already did for changes, so a chat (or a voice) can say so.
- You can talk to plugins that take voice, such as asking the Assistant a question out loud: tap the microphone beside its box, or press ⌘⇧ and its shortcut letter (⌘⇧K). While you talk, the box becomes a strip that shows what the plugin is doing (listening, still listening through a pause, thinking, speaking), what it heard, and End; Esc ends the conversation too. Its answers play through your speaker, and it can stop talking when you talk over it. It works on your phone through remote access as well; one screen holds the microphone at a time, and the others show where you're listening. macOS asks for the microphone the first time. Mute pauses the microphone without ending the conversation, and in a minimized window the window's buttons stay beside the strip.
- Long chats can show their earlier messages on request: a "Show earlier messages" button above the first message loads more, and the chat keeps its place.
- A card without a title or buttons no longer shows a stray "0" above its content, and a warning under a floating window's chat (such as an agent that can't reach ToolBelt) is no longer hidden behind the box.
- The sidebar marks an open floating window with a small dot instead of a line (brighter for the one in front).

## 0.12.0 — 2026-12-01
- A History screen (History in the sidebar, on the Mac) lists every change made through plugins' screens, newest first, named as the plugin's screens name the action and the tasks or rows it touched, with who made it (you, a paired device or an agent) and how it went, filtered by plugin and by who. It also shows problems ToolBelt's start check found in the change journal.
- Restore a plugin's data to an earlier time: on the History screen, choose **Restore…**, pick a time, and ToolBelt offers the newest snapshot at or before it. Before you confirm it says how many changes will be lost and by whom (changes that failed aren't counted), and which ones reached outside the plugin and won't be undone. ToolBelt snapshots the current data first, so a restore can itself be undone, and keeps that snapshot until the next restore. A plugin that's busy can say no, and its data stays as it is; folders a plugin leaves out of snapshots, its secrets and ToolBelt's settings are never touched. A snapshot from an older version of a plugin's data is updated by the plugin's migration; one from a newer version isn't offered. Restores are recorded in the change journal.
- Settings → Plugins → History shows how much space each plugin's snapshots take, sets the size limit per plugin (1 GB by default) and has **Delete history…**, which deletes a plugin's snapshots and keeps its change journal entries.
- ToolBelt now keeps snapshots of each plugin's data: after you or an agent change something through its screens (once things are quiet for 10 seconds), when a plugin starts with data that changed while ToolBelt wasn't looking, and before a plugin update. Snapshots share what didn't change, so a 20 MB file with one changed task costs about one small piece; they're kept for 30 days (everything from the last day, then hourly for a week, then daily) under 1 GB per plugin, and deleted with the plugin's data. Plugins can leave folders such as caches out, or opt out.
- The change journal is now one file per month (`journal/changes-<YYYY-MM>.jsonl`), each starting where the month before ended, so the hash chain still covers every entry; the existing `changes.jsonl` stays as the first file. Files are deleted once their month ended a year ago.
- The `toolbelt` command keeps one session across pipes, `$(…)` and the new shell an AI agent starts for each command, so an agent's open dialog, its draft and changes you allowed "for this session" carry over between its commands. Setting `TOOLBELT_SESSION` to a label makes every command run with it one session, from any shell.
- Sandbox mode, for testing plugins without touching real software or services: plugins in a sandboxed plugin development profile, the browser preview (unless `PREVIEW_SANDBOX=0`) or a scratch ToolBelt started with `TOOLBELT_SANDBOX=1` get `TOOLBELT_SANDBOX=1` and are expected to use fakes. Settings → Plugins → Plugin development has a Sandbox switch, on for new profiles and saved with each profile; the sidebar footer, popover header and window title say "sandbox" next to the profile. ToolBelt never runs your own profile's plugins sandboxed.

## 0.11.0 — 2026-11-29
- Approval dialogs have View details: before allowing an agent's change you can open everything the details drawer shows for each item it acts on (and a dialog's full content before its Save), as it was when the agent asked, read only and without the plugin's buttons. With several items, step through them with previous and next. While you look, the agent waits longer for your answer, up to 5 minutes from when it asked, and the countdown shows it. If an item you're asked to delete changes before you allow it, nothing is deleted and the agent is told it changed since you looked.
- Approval dialogs can show what a change will do in the plugin's own words: plugins that support it describe the change under "<Plugin> says" while the dialog opens (or say they couldn't, with what the action does), and View details outlines what changes: amber with the old and new value, red and struck through for what goes, green for what's added. Each item shows how many changes it has. When an agent fills in a form, ToolBelt marks each field it sets the same way, for every plugin. The agent is told what you were shown.
- Plugins can keep a single field for you: agents see it as yours, with what to use instead, and can't fill it.
- The bundled SDK Explorer is 0.6.0: its Actions tab shows approval previews (a change, an addition, a removal, a decline, a timeout) and a field kept for you. New profiles get it; existing ones update it from its releases.
- View details shows every value at one text size, so several-line notes no longer look larger than one-line fields on a phone.
- Saving an edit to a timeline entry (such as an OnTrack update) with ⌘↵ saves it once; it used to be sent a second time as the editor closed, so the plugin and the change journal saw two edits. Text, notes and date fields in forms and drawers likewise send one change when you press ↵ (or ⌘↵) and then leave the field.
- Checked rows in a table no longer outlive what you acted on: rows a bulk action moves into a collapsed group (such as archived ones) are unchecked, so the next bulk action doesn't reach rows you can't see, and rows that leave the table don't come back checked when they return (after an undo or a cleared filter). Rows you hid by collapsing a group yourself stay checked, and the selection bar says how many are hidden.
- Dragging a row to just above a stand-in row (a parent task shown in another group) tells the plugin the real task it stands for, as the stand-in's other actions do.

## 0.10.1 — 2026-11-29
- Approval dialogs have one Allow button: its menu chooses between allowing once and allowing changes for a while (or, for showing you a screen, how long), and the button and the line above it say which it will do. Every dialog starts on Allow once; choosing in the menu doesn't answer until you press the button.
- Agents know which plugins they may change: ToolBelt's status tells them each plugin's access, and when a plugin supports acting but you allow agents only to read it, they're told that it's your choice in Settings → Agents → Plugin access, instead of that the plugin doesn't allow it.
- An agent writing text for an action that a row's menu and its details both offer (such as OnTrack's Add update) gets the one that takes text, instead of being refused, so adding an update asks you once.

## 0.10.0 — 2026-11-28
- **Plugins need upgrading.** ToolBelt speaks plugin protocol 3 and runs only plugins built for it; older plugins show that they need an update until their next release. Plugins now declare what each of their actions does (whether it only changes the view, changes their data, reaches outside ToolBelt or deletes something), which lets ToolBelt ask you before an agent changes anything.
- AI agents can make changes for you in plugins you allow to act: run a screen's actions and fill in its forms, as you would, in a copy of the screen of their own, so their open dialogs and drafts never appear on your screens. Before a change, ToolBelt asks you on your Mac window and paired devices, showing what it will do as ToolBelt sees it (the action, the plugin, the items it acts on, the plugin's own question and a dialog's values), never the agent's own description. Allow once, Deny, or for everyday changes "Allow changes in <plugin>" for a time you choose; deleting, anything that can't be undone or reaches outside ToolBelt, and actions a plugin asks you to confirm still ask every time. Settings → Agents → Access lists these grants under Making changes, each with Revoke, and Plugin access offers "Read and act" for plugins that support it. An agent's change shows its toasts to you as from the agent, so Undo stays yours; its clipboard text and navigation never touch your Mac. Every change is in the activity log and the change journal. The `toolbelt` command gains `act` and `fill`.
- ToolBelt keeps a journal of every change made through plugin screens: who made it (you on the Mac, the menu bar, a paired device, or an agent), which action, which items and when, without storing what was typed or shown. Each entry is chained to the one before it, so an entry edited or removed afterwards shows up when ToolBelt starts.
- AI agents can connect with the current MCP version (2026-07-28) as well as earlier ones: ToolBelt answers requests that carry their own version without a handshake, says which versions it speaks, and sends screen updates over the new subscription streams, which survive a ToolBelt restart. Agents that still use the older handshake work as before.
- ToolBelt checks every plugin action against what the screen offers before the plugin gets it, from the Mac window, the menu bar and paired devices alike: a click on a row that has just gone, a disabled button or an action the screen no longer shows is dropped, and a toast says "That item changed. Try again." Disabled buttons on a row's details and on list items now look disabled too.
- When a plugin answers an action by showing another screen, it shows it on the device you acted on, even if you (or another device) acted elsewhere in the meantime; before, it could land on whichever screen acted last. If that device has disconnected, nothing moves.
- Agents opening many views of one plugin can no longer get it stopped for rendering too often: the render limit now applies to each open view, and a plugin keeps at most six agent views open, closing the longest idle one first.
- A choice or segmented control that a plugin refused to change (such as a locked view) goes back to the value the plugin kept, instead of showing the refused choice until you reload.
- Agents asking for a filter or control value a screen doesn't allow are told which values it allows, instead of quietly reading the defaults. `toolbelt read --sort TABLE=` returns a table to unsorted.

## 0.9.1 — 2026-11-28
- On a phone, a row whose details are an editable pane (such as an OnTrack task) opens in a sheet that fits the screen. A long task used to open taller than the screen, showing only its bottom, and a swipe down to see its top closed the sheet instead of scrolling it.

## 0.9.0 — 2026-11-27
- On a phone, the header and tab bar coming back at the bottom of a list no longer cover its last rows: the end of the list stays in view above the tab bar.
- AI agents can show you a specific task or row with its details open: on your Mac window and paired devices, the row is selected, scrolled into view, and its details drawer (or sheet on a phone) opens, after you allow it like any shown screen. If the row is hidden by the view (a filter or search), nothing changes and the agent is told which filter hides it and how to show it. The `toolbelt show` command takes `--row`.
- Tooltips follow the pointer across a row of icon buttons: moving from "Minimize to the sidebar" straight to the next button shows that button's label instead of keeping the first one.
- A floating chat's input floats over the bottom of the conversation as a raised, rounded tray with a send button, and the chat scrolls underneath it without hiding the last message. On a phone, the bottom sheet stays above the keyboard, keeps clear of the home indicator and doesn't zoom in when you start typing; the ask bar gets the same send button.
- Chat messages show when they were sent in a way that still makes sense days later: the time today, the weekday and time within a week ("Mon 14:03"), the date and time before that ("Nov 20, 14:03"). Hovering or focusing a time shows the full date. Floating chats now show times too, once per run of messages.
- On a phone, a swipe down on a tall sheet that's scrolled down (such as a long task's details) scrolls it back up instead of closing it. A sheet closes when pulled down by its handle or header, or from content already at its top, and only with a deliberate pull or fling: the momentum of a scroll reaching the top, or a quick flick, no longer closes it.
- On a phone, a floating plugin's sheet (such as an agent chat) can be swiped down to minimize it like other sheets, and dragged up by its handle or title bar to full height; a swipe down from full height returns it to its usual height. Tapping the handle toggles the height, Esc minimizes it, and with the keyboard open the sheet stays above it.

## 0.8.0 — 2026-11-27
- The bundled SDK Explorer is 0.4.0: ⌘J opens its floating window, a demo of floating plugins (ask bar, panel, busy sidebar item). New profiles get it; existing ones update it from its releases.
- AI agents can name a filter, its options, a column or a page control the way the screen shows it ("Workflow", "Archived") as well as by id. When a name could mean two filters, the one offering the asked-for options is used, and the result says how names were read.
- When an agent reads a screen, each filter shows its id and option values where they differ from the labels, and a filter that hides rows says which ones and how to include them.
- Agent searches say which rows the screens' default filters hid (such as archived tasks), and when no line has every word, they show the closest lines instead of nothing.
- Agents are told what a plugin's badge means, not to ask again after the person declines showing a screen, and which plugins exist when they name one that doesn't.
- Plugin cards can be collapsible: their header opens and closes them, ToolBelt remembers whether each is open, and a plugin can open one to point you to it (such as a setup guide after a failed test). Plugins set `collapsible` and `open` on a `card` and declare capability `ui.collapsible-cards`.

- Plugins can name a Lucide icon by any of its aliases or former names (`history`, `trash-2`), not only its current one; unknown names still show a box.
- **Plugin secrets in the Keychain.** Plugins can keep API keys and tokens in your login Keychain instead of their settings: you type them into the plugin's form, ToolBelt saves them itself, and the field then reads "Saved in Keychain" with Replace and Remove. Environment variables a plugin keeps in the Keychain work the same way, with a lock to choose Keychain or plain settings. Secret values never appear on screen again, in plugin settings, logs, agent reads or on paired devices. Each plugin's items are its own (bound to its publisher), listed as "ToolBelt · <plugin> · <name>" in Keychain Access; removing a plugin with its data deletes them. Plugins declare the new `secrets` capability.

## 0.7.1 — 2026-11-27
- Floating windows grow out of their sidebar icon when they open and shrink back into it when you minimize them. Before, they faded somewhere near the item.
- Expanding a floating window from its ask bar back into a panel animates, like folding it back did.
- A floating window's title bar buttons are the same size as elsewhere in ToolBelt.
- Floating panels without a chat (such as a plugin's settings) scroll, so their lower parts can be reached, and their forms put each label above its control.
- Ask bar suggestions can be grouped under headings and show a time, so a floating plugin can offer "Continue" with your recent chats above its starter questions. Plugins set `group`, `meta` or `metaAt` on suggestions.
- On a phone, the bottom sheet's title switches between floating tools, an ask bar's sheet is only as tall as it needs, and its suggestions are sized for touch.

## 0.7.0 — 2026-11-26
- Agent screen reads are much shorter: rows come one line each unless an agent asks for `details: true` (or `toolbelt read --details`), and the result says how. On a 12-task OnTrack board this cut a read from about 12,000 to 3,000 characters, and the JSON form from about 88,000 to 9,000.
- With details, a row's drawer no longer repeats its title, subtitle or section, or lists empty fields, empty timelines and duplicate counts; JSON gives a drawer field's chosen labels instead of every row repeating all the choices, and leaves out more display-only fields (colors, shades, keyboard shortcuts, column hiding).
- **Floating plugins.** A plugin can have a window over the main screen instead of (or besides) screens: an ask bar that grows into a panel, which you move, resize and minimize into its item at the bottom of the sidebar, above Settings. It doesn't block the screen behind it, so you keep clicking, filtering and switching tools while it's open. Several can be open at once; their item or their ⌘ shortcut opens one where it was, brings it to the front, or minimizes it. On a paired phone, one shows at a time in a bottom sheet. Plugins declare `floating` and capability `ui.floating`, and render a `floating` node.
- Plugins that start an AI agent get the command for ToolBelt's MCP server in `TOOLBELT_AGENT_COMMAND` (the SDK's `agentCommand()`), and `toolbelt mcp --client NAME` names the session in grants and the audit log.

## 0.6.1 — 2026-11-26
- **ToolBelt 0.6.0 didn't start when plugins built for the previous version were installed**: it quit while reading them. ToolBelt now always starts. Such a plugin shows "needs an update" on its screen and in Settings → Plugins, where you update it; its data is kept.
- No plugin can stop ToolBelt from starting: an installation ToolBelt can't use is set aside, untouched, and Settings → Plugins says why; a damaged plugin list starts no plugins, is kept as it was, and is reported there too.

## 0.6.0 — 2026-11-26
- **Plugins need upgrading.** ToolBelt speaks plugin protocol 2 and runs only plugins built for it; older plugins show that they need an update. Plugins must declare `agent.access`, so Settings → Agents no longer has plugins that are "Not declared".
- Every screen you have open, here and on paired devices, shows the same search, filters and sort, and ToolBelt remembers them across restarts and plugin updates: set a filter on your phone and the window follows.
- Agents read their own copy of a screen and can search, filter and sort it in the same call, without changing what you see. Before, agents saw whatever your screen happened to show, and your search could hide what they were looking for. `list_screens` tells agents which searches, filters and sorts each screen offers; `toolbelt read` takes `--search`, `--filter`, `--sort` and `--control`, and `--person` reads exactly what your screens show.
- Ask an agent to show you something ("show me my finished tasks") and it switches your open ToolBelt screens to it, filtered the way it chose. The first time, your screens ask whether to allow it and for how long (up to 30 days, never forever); the agent tells you about devices that don't have ToolBelt open, and opens the window on your Mac only if you agree. A "Shown by" note on the page offers Restore to put back your view. Settings → Agents lists the agents you allowed, with Revoke.
- Agents reading ToolBelt over MCP get the whole screen: Claude Code showed only a screen's metadata, without its rows, because results also carried structured data that it displays instead of the text. Tools now return text by default, and structured data (with ISO times) only when asked for with `format: "json"`.
- Agent search says which screens it couldn't read (such as a crashed plugin's) instead of reporting nothing found there.
- Agent reads are more accurate: `details: false` also trims JSON, an offset past the end of a table says so, an unknown table is refused with the screen's tables, `max_rows: 0` gives only table sizes, multi-line values no longer break the layout, rows list only the actions that apply to them, and headings no longer show plugins' internal ids.
- Agents can name plugins and screens in any case or by title, and get suggestions for mistyped ones.
- A crashed plugin is reported to agents as unavailable (logged as a failure, not a refusal), without its stale badge, and its screens leave the MCP resource list until it runs again.
- The `toolbelt` command rejects unknown options instead of ignoring them.
- Agent reads stay within a size limit, in text and JSON: long tables stop at a whole row and say which offset to continue from, instead of cutting text mid-value or returning megabytes of JSON. A row limit now counts nested rows (such as process trees), reads default to 50 rows, and JSON leaves out icons, widths and other display-only fields.
- Agent search groups matches by row and shortens long lines, so one process no longer shows up three times with its whole command line.
- A plugin that sends a screen ToolBelt can't display (for example one too large to show) no longer stops: that screen shows an error saying why, the plugin's other screens keep working, and the screen comes back with the plugin's next valid update. Opening such a screen, by you or by an agent, used to leave the whole plugin stopped until it was restarted.
- Agents no longer see likely secrets in plugin text that the plugin didn't mark sensitive, such as tokens, passwords and API keys in process command lines and URLs; ToolBelt masks them as ••••••.
- Agents connected over MCP keep working across a ToolBelt restart or update: the server stays connected to the agent, says ToolBelt is restarting while it's away, and reconnects by itself. Before, the agent's MCP server showed as failed until it was reconnected by hand.
- `toolbelt_status` also lists plugin updates, and the plugin list uses the same words for a plugin's state.
- The `toolbelt` command bundled with ToolBelt Dev talks to ToolBelt Dev, and one script's or shell's calls show up as one session in Settings → Agents → Activity.
- Settings → Agents → Connect warns when its commands point into a development build, whose agent setup stops working once that build is removed.
- Agents can page a row's nested rows (such as a process's many children) with `parent`, and paging notes say that offsets count top-level rows while `max_rows` counts nested ones too. When a resource read is cut short, its note names the next resource URI to read.
- Agent text marks line breaks inside values with ⏎ instead of /, leaves out empty form fields and duplicate empty-list counts, and no longer repeats a long command line in a row's details or under each child process.
- `toolbelt_status` says which ToolBelt build is answering (its app location and process), so agents can tell two builds of the same version apart.
- MCP screen resources can be paged: `toolbelt://screens/{plugin}/{screen}?table=…&offset=…&max_rows=…&details=false`.

## 0.5.3 — 2026-11-25
- Settings → Agents is available on paired phones and tablets too: turn agents on or off, change what each plugin shares, and see connected agents and their activity, like on the Mac.

## 0.5.2 — 2026-11-25
- Settings → Plugins shows each plugin's compatibility and details under its card: what ToolBelt, Bun, platform and protocol it requires and whether this Mac meets them, its required and optional capabilities and which ones this ToolBelt supports, the SDK it was built with, whether it declares agent access, its data schema, and when its release and any available update were published. Release dates appear for plugins installed or updated from now on.

## 0.5.1 — 2026-11-25
- Date fields understand dates in the past: “3d ago”, “2 weeks ago”, “-1m” and “last fri”.
- Settings → Agents lets AI agents on this Mac read your plugins' screens, so you can ask Claude Code, Codex or Claude Desktop about your tasks, updates and more. Agents connect through ToolBelt's MCP server or the new `toolbelt` command (status, screens, read, search, plugins), and the tab shows the commands to set them up for Claude Code, Codex and other MCP clients, each with a Remove command to undo it. It's off until you turn it on. Agents can only read: they see what each plugin allows, which you can lower per plugin, and never see secrets marked as such. The tab is split into Access (the switch, a status summary and what agents may read of each plugin), Connect (setup commands) and Activity (who's connected now, and everything agents asked for). The activity log is kept for good and shown in a table that updates live and can be searched and filtered by plugin, result and agent mode, and by time: a quick range or any From–To range, to look into past activity.
- Plugins can declare how far AI agents may go with them (`agent.access`: none or read). A plugin that doesn't say, such as one made before agent access existed, stays hidden from agents unless you allow it under Settings → Agents → Access, which marks it as not declared.

## 0.4.0 — 2026-11-25
- On a phone, every screen fits and is usable one-handed: plugin and Settings tabs sit in a bar along the bottom, toolbars stack (search and buttons, then filters), and settings, cards and forms stack instead of squeezing their text into a narrow column.
- On narrow screens, tapping a row opens its details (or its editor, such as an OnTrack task) in a sheet from the bottom; before, details weren't reachable at all. Tapping a group heading collapses or expands it, and dialogs open as bottom sheets with their buttons in reach.
- Touch gestures: swipe in from the left edge to show your tools, swipe a sheet away to close it, and touch and hold a row for its actions (or to drag it, where rows can be moved). Touch and hold also moves tools in the sidebar and filters in the toolbar, so swiping no longer starts a drag. Settings → Keyboard lists the gestures on touch screens.
- On touch screens, text fields no longer make iOS zoom in, and small row buttons are easier to hit.
- On a phone, the header and tab bar slide out of the way while you scroll down and come back when you scroll up, and sheets slide all the way in and out. Switching tools and tabs no longer adds browser history, so iPhone's back swipe doesn't compete with swiping in your tools.
- Fixed: dragging tools in the sidebar to reorder them did nothing.
- Settings → Remote Access serves ToolBelt and its plugins to your phone or tablet through Tailscale. ToolBelt creates the Tailscale Serve rule after you confirm, and can remove it. Only your Tailscale account can connect, and each phone, tablet or browser pairs once: choose Pair a device on the Mac (or on a device that's already paired) and scan its QR code, or type its six-digit code. The tab shows the address, your devices (paired ones, with live connection details and data use while connected, which you can disconnect or remove), and Tailscale's status.
- On a phone, ToolBelt installs to the home screen as a web app: it reconnects by itself, starts without re-downloading the app over slow links, and can show the total of chosen plugins' badges on its icon.
- Scanning the pairing QR code opens install help for that phone: the exact Add to Home Screen steps on iPhone and iPad, or an Install ToolBelt button on Android.
- On touch screens, key hints stay hidden until you use a keyboard. Narrow windows get a button to show the tools list.
- Focus rings appear only when you use the keyboard: opening a window, the popover, a dialog or a quick view, or clicking, no longer outlines what has focus.
- The page toolbar's scroll buttons look like the tab strip's.

## 0.3.24 — 2026-11-24
- Toasts have an X button to dismiss them.
- Plugins can offer a duration field: a length of time edited in place as days, hours and minutes, with arrow keys, typing and a menu of presets.
- A plugin's filter menu can follow the plugin's own structure: sections with a name and a divider between them, instead of moving options with no matches below a divider.

## 0.3.23 — 2026-11-24
- Fixed: the selected item of a plugin list (such as a related task in a details drawer) hid its pills, the id and state, behind the selection color.
- Plugin lists can indent items that have no icon by an icon's width.

## 0.3.22 — 2026-11-24
- Fixed: the page toolbar's scroll strip showed a scrollbar while scrolling, and the scrollbar made the header taller.
- Fixed: hovering an item of a list in the details drawer (such as a task's Parent or Blocks) closed the drawer and cleared the table's selection.
- In plugin forms whose pills link to what they name, only the value is the link now; the pill's name (such as "Blocks:") opens the picker to change the value again.

## 0.3.21 — 2026-11-24
- Plugin page toolbars stay on one row at any width. When the search, filters and other controls don't fit, they scroll sideways with a trackpad swipe or touch, with no scrollbar: a fade and a ‹ or › button show where controls are cut off (click it to scroll), and a control you Tab to, or search via /, scrolls into view. Dragging a filter to an edge scrolls too. On narrow windows, toolbar buttons such as New task become icon buttons with their name and key in a tooltip.

## 0.3.20 — 2026-11-24
- In plugin lists, a status dot sits left of the unread dot, as in tables.
- Plugin lists can link each item to what it names (click or ↵), with pills before the title and on the second line, and a form's pills can link to what they name.

## 0.3.19 — 2026-11-24
- Plugins can let you move through dimmed stand-in rows with the keyboard and act on them as the real row, with every copy of the selected row softly highlighted.
- Plugins can put a status dot beside the unread dot, draw a group's title as a colored pill, show a details drawer's actions as buttons at its bottom, put a note such as an id above a drawer's title, and put a pill such as an id before a row's title.
- Plugin forms can add the same kind of tag several times, such as several tasks a task blocks.
- The unread dot of a row with nested rows sits left of its chevron, so titles line up.
- Form labels in plugin dialogs line up across the whole dialog; long labels wrap.

## 0.3.18 — 2026-11-24
- Plugins can nest rows under rows from other groups with a dimmed stand-in, let you drag nested rows and drop a row onto another, and offer a menu of choices in the toolbar.

## 0.3.17 — 2026-11-24
- Plugins can nest table sections up to ten levels deep, and dim a section and its rows.
- Plugin filters can group the list too: a Group by switch at the top of a filter's menu, filters you drag (or move with ⌥← ⌥→) to set the grouping order and across a divider to start or stop grouping, sliding to their new place with their menu. A filter can offer Reset to its starting selection.
- When a row moves into a collapsed group, the group's header flashes instead of the row just disappearing.

## 0.3.16 — 2026-11-23
- Plugins can show an editable list of choices in their forms: rename items in place, add them from the last row, remove them, drag them into order, and give each its own color from a swatch.
- Value pickers in plugin forms can show each value in its own color.
- Plugins can show a rainbow dot for something whose parts each have their own color.

## 0.3.15 — 2026-11-23
- Plugins can draw a table cell's text or a list item's title in any color, bold or italic.
- Quick-view items show their status dot right before the title, next to the unread dot, instead of before the icon.

## 0.3.14 — 2026-11-23
- Keyboard first: everything in ToolBelt can now be used without a mouse, and you can always see where the keyboard is.
  - F6 and ⇧F6 move between the sidebar, the tabs, the screen and the details drawer, and come back to where you were in each. A screen takes the keyboard when it opens, so the arrow and Page keys scroll it right away.
  - Focus rings are stronger and show on every control. A list or table you tab into with nothing selected shows a ring, and any arrow key selects its first row (←/→ too, which used to do nothing). A list or table without the keyboard shows its selection in a quieter color, so the full selection color always marks where your keys go.
  - Arrow keys stay with what you're on: ←/→ on screen tabs, a segmented control or a radio group no longer also move the table. Lists on a screen take arrows only once you're in them, so the arrows scroll a page that merely contains a list.
  - The sidebar's tools, the color scheme and the theme choices are one Tab stop each; arrows move between them (and pick a scheme or theme). Tab no longer stops at every row's ⋯ button (`.` opens it).
  - Return on a row without a main action opens its ⋯ menu (as `.` does) instead of doing nothing.
  - Tables: Page Up/Down move a screenful of rows, ⌘↑/⌘↓ move the selected row in tables you can reorder (into the next section at its edge), → goes into the details drawer for any row, and ⌥←/⌥→ move a focused column header. The sidebar, details drawer and column edges can be focused and resized with ←/→ (↵ resets).
  - Closing a dialog puts the keyboard back where it was, also for dialogs opened from a key, a menu or a plugin; when the thing you were on disappears (a deleted row), focus moves to its list instead of getting lost.
  - Fixed: Tab could not leave a terminal output view. Tab, Esc and F6 now leave it, and the arrow and Page keys scroll it.
  - Fixed: the closed details drawer's controls could be reached with Tab although they weren't visible.
  - Tab now reaches every button, link and pop-up menu on every Mac. Before, with macOS's Keyboard navigation setting off (the default), Tab skipped them: the filters, a dialog's buttons, the due date and labels pickers, the details drawer's ⋯ menu and its other buttons.
  - In plugin dialogs, ⌘↵ runs the main button (Save, Snooze, Watch…) from anywhere, and the button shows ⌘↵. Return no longer submits from a field: like Space, it opens the focused picker (a date, a list), ticks a checkbox or flips a switch, presses the focused button, or starts a new line.
  - Column headers and resize edges say what their keys do while they have keyboard focus.
  - Removing a plugin starts on “Keep plugin” rather than on the “delete data” checkbox.
  - Screen readers hear tables, lists and their selected row, row levels and expanded state, and buttons' shortcuts without the key pictures read as part of their names. Settings → Keyboard lists the new keys.
- Fixed: a link to a screen a plugin doesn't have opens its first screen instead of loading forever.
- Grouped tables indent consistently: everything inside a section or group has its open/close arrow (or unread dot) start right where the group's icon, or its title without one, starts, whatever icon the group shows. Tables with checkboxes line up the same way.
- Lists move: when rows are reordered, whether by a plugin, by dragging or with ⌥↑/↓ (a plugin's move keys), they slide to their new places over 300 ms instead of jumping, and a dropped row slides in from where you let go. New rows fade in, removed rows fade out before the others close the gap, and expanding or collapsing a group slides the rows below. This works in tables, lists, timelines and the menu-bar quick view. Searching, filtering and sorting still update at once, and Reduce Motion turns it all off.
- Fixed: the update badge on the sidebar's settings cog is no longer cut off at its top and right edge.
- Quitting from the menu-bar popover now closes the popover and its quick view and asks in their place: the Quit ToolBelt? confirmation appears where the menu was, with its top-left corner in the same spot, and nothing behind it dimmed or blurred.
- Fixed: with the quick view open, clicking the empty space next to it or under the menu (or above the quick view) closes the popover, like clicking anywhere else on the screen.

## 0.3.13 — 2026-11-22
- Grouped tables line up: a section's or group's tasks now start exactly where its title does (the unread dot sits just before them), and a group inside it has its open/close arrow under the title too, instead of fixed steps that lined up with nothing.
- Plugins can give a toast's button a ⌘ shortcut, such as ⌘Z for Undo. The button shows the key, and pressing it while the toast is up works like clicking. In a text field ⌘Z still undoes your typing.
- Plugin development mode: test unreleased plugin archives in ToolBelt itself. Settings → Plugins → Plugin development relaunches ToolBelt with a separate, named development profile where you open a built `.tar.gz`, optionally have rebuilds install automatically (switch it per plugin under Installed Plugins; the same version can be rebuilt there, and the choice is remembered), and read diagnostics. Released plugins don't run while you're in development mode, nothing carries over to your normal plugins, and quitting always brings ToolBelt back in normal mode. This replaces the standalone Plugin Tester app, which is no longer built or published.
- Plugin tables can have sub-sections inside a section, such as Working, Snoozed and Watching under Progressing. They look like sections, indented under their parent, show even when empty (for example “Nothing snoozed”), collapse on their own and remember it, and take rows you drag into them. Collapsing the parent hides them.
- Fixed: a row you select in the menu-bar quick view is now revealed in the main window even inside a section that starts collapsed.
- Fixed: in an open action menu (a row's ⋯ menu, the drawer's ⋯ menu or a split button's alternatives), pressing an action's shown key now runs that action, as clicking it would, instead of only moving the highlight to an item starting with that letter. Other letters still jump to matching items, and an action with several targets asks which one (1…9 pick).

## 0.3.12 — 2026-11-15
- Plugins can let you edit a row right in the details drawer: a title you click to rename, properties that look like text until you hover them, a description that turns into an editor when you click it, and a box to write updates. A slim bar above shows the row's actions as icons, with everything in a ⋯ menu.
- → on a row moves into its details drawer (opening it if it's closed); Esc comes back to the list. Plugins can choose what Return does on a row, such as starting an update in the drawer.
- Plugins can show a box to write something new (an update, a quick task), let you edit a timeline entry's text in place, and ask for a line of text before running an action, such as adding an update from the menu-bar quick view.
- Fixed: after you moved through a list with the arrow keys, ← / → and Tab could still act on the screen tabs (switching screens) because focus had stayed there. Moving through the list now brings the keyboard into it.

## 0.3.11 — 2026-11-15
- A new date and time picker for plugin forms. The field reads its value in words (“Fri, Nov 20 · 2:30 PM”, “in 5 days”) and shows “No date” when there is none, instead of a placeholder that looked like a date. Type dates the way you say them (“fri 5pm”, “+3d”, “next mon”, “nov 20”), pick a quick choice, move through the month with the arrow and Page keys, and type a time as “930”, “2pm” or “14:00” (↑/↓ change it by 15 minutes). ⌫ clears it.
- Plugins can show timelines: dated notes in Markdown, such as a task's status updates. Move through them with ↑/↓, edit with the plugin's key, and delete with ⌫ (after confirming).
- The details drawer can show Markdown, for example a task's description and updates, with their own edit and delete buttons.
- Dialogs can focus a chosen field when they open or when the plugin switches forms, so you can type at once.
- Fixed: Return in a confirmation (such as “Delete this task?”) confirms, as its key hint says; focus used to start on Cancel.

## 0.3.10 — 2026-11-15
- Plugin tables can look like a document: one background, no lines between rows or tinted section headers, and rounded hovered and selected rows. Sections, nesting, the keyboard, dragging and the details drawer work as before.
- Plugin tags can show shades of their color, for example High, Medium and Low from strongest to lightest. Every shade keeps its text readable in every theme.
- Plugin toolbar buttons can have a shortcut key, shown on the button (for example N for New task).
- Dialogs are easier to use from the keyboard: the first field has focus when a dialog opens, Return in a one-line field saves, ⌘Return saves from any field, and Tab no longer gets stuck in Markdown editors. Dialog forms line up their labels and use the dialog's width, and resizable dialogs open at a comfortable size.
- Fixed: an empty section (such as an empty Pinned) couldn't be selected with the arrow keys, so the selection disappeared when you arrowed onto it.
- Fixed: on screens with two tables, the arrow keys moved the selection in both.
- When an action you run removes the selected row or moves it into a collapsed section, the selection moves to the next row instead of disappearing.
- Fixed: rows whose tag list was empty showed a stray “0” under their name.

## 0.3.9 — 2026-11-15
- Plugins can show more kinds of form fields: several lines of text, a Markdown editor that styles what you type as you type it, a date with an optional time, color swatches, a searchable list, and colored label pills you add, change and remove in place.
- Plugin tables can have fixed sections that show even when empty, mark rows unread (a bold title and a blue dot), and let you drag rows to reorder them or move them between sections. While you drag, a line shows where the row will land and a label says what the drop does (for example “Settle”); Escape cancels.
- Plugin shortcuts can use ⌥ and ⇧, for example ⌥↑ to move a row up.

## 0.3.8 — 2026-11-15
- Table rows animate when a plugin's refresh changes them. Rows that change places slide to their new position (200 ms), and removed rows fade out where they were (150 ms) before the rows below close the gap. New rows already faded in. Your own changes (sorting, filtering, typing, collapsing, clicking), the first paint and Reduce motion change the table at once. A refresh that removes more than 30 rows doesn't fade them.
- When a plugin stops with “Invalid protocol message”, the message now says why: the field that was wrong, nesting deeper than the protocol allows, too many values, or output that isn't JSON.

## 0.3.7 — 2026-11-15
- Tables and lists keep your scroll position when the plugin refreshes. They used to scroll the selected row back into view (and reopen its collapsed parents) on every refresh, for example every two seconds in Processes. They now do that only when the selection changes.

## 0.3.6 — 2026-11-15
- Plugin buttons can be split buttons: the button runs the main action and its chevron opens alternatives (for example Update ▾ Review first). Row menus list the alternatives under their action, and their shortcut keys work on the selected row.
- Plugins can take you to one of their screens, with an item selected, right after you act on them (for example a toast's Show button). Plugins can't switch screens or bring the window forward on their own.
- Show or hide the details drawer with ⌥⌘B (View → Toggle Details).
- The sidebar, details drawer and Settings icon buttons in the window no longer show a permanent shortcut hint. Hovering or focusing them shows a card with what clicking will do now ("Collapse sidebar", "Show details", "Open settings") and its keys.
- Column dividers in table headers are always visible, so it's clear where to drag.
- A manual "Check for updates" (app or plugins) now always reports the result, including when everything is up to date.
- Development builds keep their orange menu-bar icon when the update badge shows.
- Dragging a column's edge now moves only that edge, under the pointer: the columns to its right give up or take the width, and nothing to its left shifts. Double-clicking an edge restores both neighbouring columns.
- Table sparklines sit before their value, so the newest point is next to the number it matches.
- Folder group headers show the directory as a blue pill beside the violet branch pill, and group item counts are pills too.
- The details drawer stays open or closed as you leave it for each plugin, whatever you select. Toggle it from the panel button at the top right of the pane. The drawer no longer has its own close button.
- Selection shared between the window and the menu-bar quick view no longer jumps back when copies of an earlier change arrive late, and quick-view hover no longer selects items that move under a still pointer.

## 0.3.5 — 2026-11-14
- Tables size columns from declared widths: only growing columns follow the window, and other columns hide by priority once those reach their minimum. Drag a header edge to resize a column (double-click restores its default) or drag a header to reorder columns; ToolBelt remembers both per plugin table. Sparklines and port chips show again whenever their cells have room.

## 0.3.4 — 2026-11-12
- Allow manual app release checks in development builds after GitHub cooldowns expire, while keeping scheduled app checks and self-installation disabled.

- Align recovery message text and the quota timeline control with the header icon in both ready and warning boxes; use a compact dropdown-style timeline button without its call-count subtitle.

- Expand timeline request details across the full table width, with response fields arranged in columns to reduce scrolling.

- Show the parsed local timestamp beside GitHub’s x-ratelimit-reset value in request details.

- Place Keyboard second in Settings, after Appearance, with tab navigation following the displayed order.

- Collapse the update warning into its title and live retry time, and remove extra explanatory lines and dividers.

- Keep quota analysis collapsed initially with animated, keyboard-accessible disclosures, respecting reduced motion. The failure message shows the latest call’s HTTP status, time and age; response diagnostics live in the timeline.

- Show a rolling 24-hour GitHub quota timeline inside update recovery warnings, with every host release lookup, download and redirect, response quota details, and observed usage changes beside ToolBelt call counts.

## 0.3.3 — 2026-11-12
- Keep Quit and Cancel side by side in the popover quit confirmation.

- Show when GitHub failures were received and their live age, label GitHub-supplied versus fallback retry times, and retain quota and request diagnostics in response details.

- Share GitHub recovery notices across About and Plugins, expire retry/error notices after two hours, and explain rate-limit-disabled request buttons with retry-deadline tooltips. Other GitHub failures stay retryable and show their failure time in a red notice.

- Show one section-wide amber notice while update checks are paused, switching to a green retry notice after the cooldown. Plugin review includes release notes and a publisher link to the exact release; drag dialogs by their header and resize with an unobtrusive corner grip.

- Explain app and plugin release-check failures, show retry timing, and respect GitHub cooldowns. Cache release metadata with ETags, share concurrent lookups, and retain previously found releases with their last successful check time.
- Explain manual app installation and the macOS verification warning in the README and Settings/About manual guide, including copied instructions.

- Retry transient disk-image creation and verification contention for app and Plugin Tester packaging before failing the build.

## 0.3.2 — 2026-11-12
- Collapse the popover quick view before showing quit confirmation to avoid blurring the desktop between panels.

- Give dialog headings framed icons matching the plugin cards in Settings.

- Refine update guidance, plugin card separation, shortcut navigation and reflection, dialog headings, activity controls, and scrolling feedback across app and plugin screens.

## 0.3.1 — 2026-11-12
- Support segmented page toolbar controls with hover and keyboard-focus explanations.

- Copy app and plugin manual update instructions, including their release link, for saving elsewhere.

- Preview failed update checks, cached availability and the always-available manual guide in the development update simulator.

- Offer calm recovery cards for failed app and plugin update checks, with always-available browser release guides and explicit plugin-tag review through the verified installer.

## 0.3.0 — 2026-11-11

- Include app artwork in standalone Plugin Tester build staging so shared update screens bundle successfully.

- Open plugin and app repository links from Settings in the default browser.

- Keep app update release notes in the review dialog instead of repeating them on About.

- Share header tab geometry between Settings and plugins so label-to-shortcut spacing matches.

- Match the sidebar Settings shortcut background to shared keyboard hints.

- Use the app artwork without a redundant Running status, capitalize Install New Plugin, and retain recent check activities across restarts without replaying old error toasts.

- Position update badges at the top right of icons and tab labels, and match the About app release card to installed plugin cards.

- Remember the Settings tab, guide update navigation with consistent exclamation badges, and preview app update stages in development without installation.
- Show release-review errors as toasts, distinguish explicitly requested plugin tags, and resize dialogs from the dragged edge.

- Show recent timestamped plugin activity and update-check error toasts, clarify installed release metadata and Reload controls, and allow moving release review dialogs.

- Separate installed plugin releases, future update preferences and discovered update channels; preserve update preferences when installing another release.
- Add inline channel selectors, delayed check-time tooltips and resizable release reviews with explicit Install/Update actions.

- Keep Settings section geometry stable, lock tab strips to horizontal scrolling, and add a short Privacy Policy.
- Redesign Installed Plugins cards with icons, status pills, independent versions, reload controls and grouped action menus. Check all plugins from the section header; review available updates separately.

- Activate new and existing main windows on navigation, preserve header drag areas beside tabs, and blend tab overflow controls into the strip.
- Use shared grouped sections for Keyboard and Plugins, with project repository links alongside published license files.

- Refine Settings with illustrated color schemes, icon tabs and Command-letter shortcuts; close direct Settings navigation onto the first available plugin.
- Compact license notices, link published license files, and highlight live search matches with the shared search color.

- Organize Settings into Appearance, Plugins, Keyboard and About tabs, consolidate tool management, and route update navigation to About.
- Improve shared hover contrast, keyboard pane navigation, overflow tab scrolling and nested searchable license notices. Escape from the popover restores the preceding application.
- Add dependency acknowledgments, release commit labels and NetSense LLC copyright notices.

- Preserve a newer Latest when recovering an older stable app or plugin release; serialize publication across release tags.

- Retry an untagged release using its original merged PR or exact source commit, even after main advances; refuse conflicting tags and missing or expired frozen candidates.

- Validate SDK release-only PRs and SDK candidates without building native app disk images; retain complete SDK checks and full app CI for implementation changes.

- Start popover and first quick-view entrance animations on visible renderer frames so reopening the native window reliably animates.

- Add About ToolBelt to the macOS app menu, using the standard version and app information panel.
- Standardize the displayed app name as ToolBelt and add a native menu bar tooltip.
- Use neutral update indicators and a compact popover header summary with delayed hover details for app and plugin updates; activation opens Settings at Updates.
- Keep the app shortcut beside its name and add Settings with its shortcut to the popover footer.

## 0.2.2 — 2026-11-11
- Align column-bound group totals with their table values, including when groups are collapsed or columns resize.

## 0.2.1 — 2026-11-11
- Keep the selected plugin’s quick view beside the popover list, aligned to its row with a
  slight overlap on the side with room. Hover, Up/Down and plugin hotkeys select; click or
  Enter opens the main window. Plugins without quick views keep the compact list. Remove
  the redundant Open Toolbelt button from the popover footer.
- Side arrows switch keyboard focus between the list and quick view, restoring each
  selection. Active and inactive selections use distinct fills, with a subtle active-pane
  border. One selected item per plugin stays synchronized between the main window and quick
  view; Enter from either pane carries it into the main window. Remove Command+Enter hints
  and behavior. Delay the first quick view by 200 ms without moving the menu, with directional
  reveal and close transitions from the selected plugin row.
- Drag plugins to reorder them in the menu-bar popover or window sidebar, with animated
  pickup and placement, spring-driven sway, and one saved order shared by both surfaces.

## 0.2.0 — 2026-11-11
- Non-interactive release PR preparation and verified CI publication through the shared SDK release tooling. App updates recognize release candidates and select the exact app DMG.

- Install, enable, disable, update and remove independent prebuilt GitHub plugin packages without restarting Toolbelt.
- Review publisher identity, compatibility and exact package bytes before execution; show lifecycle diagnostics, notify-only updates, channel preferences and safe cancellation.
- Keep plugin data on removal by default, offer explicit deletion and confirmed CLI-cleanup navigation, and recover compatible code or matching managed-data snapshots.
- Ship the removable SDK Explorer and publish the public SDK plus standalone Plugin Tester with the app. Processes and Upkeep are installed separately from their own repositories.
- Render versioned plugin assets and declarative screens with shared main-window and menu-bar components, bounded protocol validation and per-plugin failure containment.
- Generated app bundles stay out of Spotlight and app launchers, preventing duplicate official Toolbelt entries alongside the installed release.

## 0.1.0 — 2026-11-09

- Replaced the belt artwork with Running's process-list icons: midnight-blue official and
  amber dev Dock icons, matching menu bar glyphs and a red update badge.
- Releases include three downloads, matching Running: the desktop DMG, the bundled
  `running` terminal UI for Bun, and a standalone terminal UI with Bun embedded.

- App and folder headers show matching-command memory totals (RSS), independent of expansion. Memory sorting ranks groups by their largest command; totals are informational and include nested jobs without recounting expanded child processes.

- Filter selectors match the fixed-width search field’s height. Dropdown searches retain typing focus, scroll only vertically, and stay open when Show all clears selections.

- Fixed selected-row contrast for neutral status pills (including idle), placeholders, path labels, branch pills and open action buttons.

- The menu bar popover fits its tools, up to six rows, then scrolls without a scroll bar.
  Each tool has a visible letter shortcut that opens it in the main window.
- Processes tabs use ⌘P, ⌘K and ⌘S, with visible hints and an inverted active-tab selection.
  Settings in the sidebar is a cog with ⌘,; dialogs and action buttons show their shortcuts.
- Processes includes terminal shell scripts, including commands that do not listen on a port.
- Kept commands support notes and an environment editor with multiple editable variables,
  inclusion controls, removal and secret masking. Saved variables are used when starting commands.
- Kept commands offer Start in the default terminal, a Start in… submenu/dropdown for other
  installed terminals, and Reveal directory in Finder. Settings explains the default terminal.
- Known AI agents have colored badges and bundled logos where available. Codex is blue,
  Claude amber; agents waiting for input have pulsing fuchsia dots.
- Agent and State filters share the row-dot classification, show zero-count options below
  a divider, and support searching options without changing selections. Active filters and
  nonempty search fields have a highlighted border and tinted background.
- CMUX processes show saved workspace/surface names; Jump to terminal targets that surface.
  tmux sessions share one TMUX section, grouped by directory, with session names alongside titles.
- Compact rows show one port plus an overflow count and one ellipsis that opens the standard
  labeled action menu with icons, shortcut hints and submenus. Truncated descriptions expose
  their full text on hover. Removed Refresh; the list updates automatically.
- Selected rows preserve readable semantic colors, tested for contrast in every theme.
  Fixed group-selection styling and switch/checkbox state styling and positioning.
- Row actions support keyboard shortcuts and target selection for individual child processes;
  details list the processes a command started, with Peek/Open actions.
- Folders emphasize their project name; branches have violet pills; heavy CPU and memory
  have warning colors; running kept commands have a bookmark.
- Toolbelt explicitly activates its process before handing focus to a terminal, to retain
  its place in the macOS application switcher.
- Toolbelt Dev has a separate bundle identity, preferences, amber Dock/menu-bar icons,
  a DEV badge and a global shortcut that can coexist with the official app.
- Right-click menus stay available in text fields and selected text. Keyboard navigation
  keeps rows visible below the table header and restores list focus after menus close.

- The spike: Toolbelt as an Electrobun app — a main window with a sidebar of tools that
  collapses to icons, each tool's tabs, tables with groups, row actions and an inspector,
  forms and stats, all drawn with shadcn/ui; a menu bar icon whose popover lists the tools and
  shows their quick views; ⌃⌥⇧T opens it from anywhere. Plugins are Bun programs speaking a
  JSON-lines protocol (v0). *Processes* drives
  [running](https://github.com/tkarakai/running)'s engine.
- Keyboard everywhere: ⌘1…9 switch tools (hold ⌘ to see the numbers), ⌥⌘1…9 and ⌃⇥ switch
  tabs, ⌘F or / filters, ↑/↓/→/← move through and expand rows, ↵ runs a row's main action,
  `.` opens its menu; the popover works with ↑/↓/↵/←/esc and ⌘↵ opens the window. ⌘W closes it.
- Rows can have children: a command's other processes expand under it.
- The details drawer is resizable; filters, expanded rows and selection are kept per screen.
- The popover shortcut works without extra permissions and can be changed on Toolbelt's page.
- The popover hangs from the menu bar like a macOS menu; the window's header drags it; the
  collapsed sidebar's corner is one continuous bar.
- Themes: Graphite, Nord, Solarized, Gruvbox, Catppuccin, Tokyo Night and Rosé Pine, each light
  and dark, with Light / Dark / System — every one checked for WCAG AA contrast. Selected rows
  and items stand out in the theme's selection color.
- Search matches much more (PID, ports, folders, agent, branch, child processes…), tolerates a
  typo, and highlights the hits.
- Processes: AI agents show working / idle time, model and tokens; Restart and Force stop.
- A real app icon. The menu bar icon stays highlighted while the popover is open.
- Processes ships running: its engine and its terminal UI are vendored and bundled with the
  app (no checkout needed). Its Settings has one section for the `running` command and its zsh
  hook: where the bundled TUI is, what a new terminal finds (path, version, hook loaded),
  Install (puts `running` on your PATH via `~/.local/bin` and the hook in `~/.zshrc`; an existing
  `running` is moved aside, not overwritten), Remove (deletes exactly what Install added) and
  Check again. Sort, order and "show apps" left Settings: they're on the Processes toolbar.
- ⌘Q quits, ⌘, opens Toolbelt's settings, ⌘B toggles the sidebar (menu items); ⌘ hints show
  instantly; double-clicking the title bar zooms the window.
- Plugins can show long-running work: cards with actions, label/value details, progress bars
  (with elapsed time), command logs that follow the newest line, and Markdown (release notes;
  links open in the browser, raw HTML is never interpreted). Plugins can open their own dialogs,
  tables can have checkboxes with actions for the selected rows, and times can be shown
  relative to now ("in 2h 14m"), kept current by Toolbelt. Each plugin gets a data folder
  (`TOOLBELT_DATA_DIR`).
- Processes has everything running's TUI has: sections by terminal (Orca, tmux, Detached…),
  folders with their git branch, jobs started from jobs nested under them; output and agent
  conversations; keep / edit / forget (with undo) / reorder kept commands; copy the command
  line; "why is it still running"; jobs whose launcher exited; apps hidden until asked for;
  CPU and memory sparklines; sort from the toolbar; shell integration status.
- Tables group in levels (sections, then folders) with indentation; folders in their own color.
- Quitting asks first (⌘Q, Quit buttons) — ↵ quits, esc stays, ⌘Q twice quits.
- The menu bar icon really stays highlighted while the popover is open.
- Search hits are a warmer yellow and no longer shift monospace text.
- **Motion is part of the design**: the popover opens and closes with an animation; tabs,
  tools and Toolbelt's page fade in; the details drawer slides open and closed; dialogs, menus,
  newly expanded rows, group chevrons and the zoom indicator all move — 200 ms by default, and
  almost none for people who ask macOS for reduced motion.
- **Zoom**: ⌘+ / ⌘- / ⌘0 (View menu) scale the window's text, with a short-lived indicator in
  the top right. Inside the output dialog they zoom only the terminal (or the conversation).
- **Narrow windows** hide columns from the right and keep the first one; plugins can rank
  columns (`priority`) and set the main column's `minWidth`. Long group headers truncate
  instead of widening the table.
- **Sort by clicking column headers** (again to reverse); the arrow shows the order. Processes'
  toolbar sort buttons are gone, and "Show apps" is a switch.
- **Every row can be selected**, group headers included: ↑/↓ no longer skip them, ←/→ or ↵
  collapse and expand a group, and its drawer shows what it holds.
- **Row menus and the drawer group their actions** (plugins say which belong together:
  `Action.group`). The open "⋯" button no longer turns invisible on a selected row.
- **The details drawer** has a header with the status and ports, small CPU / memory / uptime
  tiles with trends, details in sections (Command, Network, Agent, Process) with copy buttons,
  long values folded, and its actions arranged by group with Stop and Force stop apart.
- **Apps show their macOS icons** — app rows, and sections for apps and terminal apps (Orca,
  Ghostty…). Plugins can use any app's or file's icon (`app:/path`, `file:/path`).
- **Peek** (was "Show output") opens a dialog you can resize and maximize, showing output in a
  real terminal emulator: colors, wrapping that follows the width (or off, scrolling sideways,
  for full-screen programs — the wrap button switches), up to 1,000 lines. Agents get a
  **Conversation** view that looks like a chat: your messages, the agent's answers as
  Markdown, and its tool calls folded into compact rows. "Show in terminal" is now
  **Jump to terminal**.
- **Toolbelt remembers where you were**: each tool's tab, and each screen's selected row,
  expanded rows, collapsed groups, filter and scroll position — across closing the window and
  restarts. Processes remembers "Show apps" and where kept commands start.
- Esc on Toolbelt's page, or its new close button, goes back to the tool you came from.
- Toolbelt updates itself from GitHub releases: it checks at launch and every 6 hours (and
  after waking, and when the window opens if it's been an hour); a newer version puts a red dot
  on the menu bar icon, on *Toolbelt* in the sidebar and in the popover. Toolbelt's page shows
  the version, when it last checked (*Check now*), and what's new; *Update* downloads the disk
  image with progress (cancellable), checks its checksum, bundle id, version and signature,
  swaps the app in place and reopens it. *Check for Updates…* is in the app menu. Dev builds
  don't update themselves.
