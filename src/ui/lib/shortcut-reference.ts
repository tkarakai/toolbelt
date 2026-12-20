// The Keyboard settings tab's reference list (KeyboardShortcuts.tsx): ToolBelt's own shortcuts,
// one action per entry, grouped by where you use them, and the search over them. Keep it in step
// with the handlers it describes (App.tsx, lib/keyboard.tsx, renderer/Render.tsx).

export type ShortcutGroup = { id: string; title: string };
export type ShortcutEntry = {
	group: string;
	label: string;
	hint?: string;
	/** Alternatives, each a combination of caps: [["⌘", "F"], ["/"]]. */
	keys: string[][];
	/** The alternatives are one set (↑ ↓, ← →), shown together rather than joined by "or". */
	set?: boolean;
	/** Other words people may search for. */
	words?: string;
};

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
	{ id: "getting-around", title: "Getting around" },
	{ id: "panels", title: "Sidebar and panels" },
	{ id: "rows", title: "Lists and tables" },
	{ id: "dialogs", title: "Dialogs and menus" },
	{ id: "popover", title: "Menu bar popover" },
	{ id: "window", title: "Window" },
];

const k = (spec: string) => spec.split("|").map((alt) => alt.split("+"));
const e = (group: string, label: string, keys: string, more: Partial<ShortcutEntry> = {}): ShortcutEntry => ({ group, label, keys: k(keys), ...more });

export const SHORTCUTS: ShortcutEntry[] = [
	e("getting-around", "Switch tool", "⌘+1 … 9", { hint: "Hold ⌘ to see the numbers", words: "tool sidebar number" }),
	e("getting-around", "Go to a tab by its letter", "⌘+letter", { hint: "Plugin and Settings tabs show their letter while ⌘ is held", words: "tab plugin settings" }),
	e("getting-around", "Go to a tab by its place", "⌥+⌘+1 … 9", { hint: "Plugin, Settings and History tabs", words: "tab number position history" }),
	e("getting-around", "Back to the page before", "⌘+[", { hint: "Or the mouse's back button", words: "history previous return go" }),
	e("getting-around", "Forward again", "⌘+]", { hint: "Or the mouse's forward button", words: "history next go" }),
	e("getting-around", "Next tab", "⌃+⇥", { words: "tab switch" }),
	e("getting-around", "Previous tab", "⌃+⇧+⇥", { words: "tab switch back" }),
	e("getting-around", "Next area", "F6", { hint: "Sidebar, tabs, content, details", words: "focus region pane section" }),
	e("getting-around", "Previous area", "⇧+F6", { words: "focus region pane section back" }),
	e("getting-around", "Move within tools, tabs, choices and menus", "↑|↓|←|→", { set: true, words: "arrow navigate" }),
	e("getting-around", "Open ToolBelt settings", "⌘+,", { words: "preferences settings" }),
	e("getting-around", "Reach the latest notification", "⌥+T", { words: "toast notification message" }),
	e("panels", "Collapse or expand the sidebar", "⌘+B", { words: "hide show sidebar tools" }),
	e("panels", "Show or hide the details drawer", "⌥+⌘+B", { words: "inspector drawer details panel" }),
	e("panels", "Resize a focused edge", "←|→", { set: true, hint: "The sidebar, the details or a column", words: "width size drag" }),
	e("panels", "Reset a focused edge", "↵", { hint: "The sidebar and the tabs sidebar collapse or expand", words: "width size collapse" }),
	e("panels", "Move a focused column header", "⌥+←|⌥+→", { set: true, words: "column reorder" }),
	e("rows", "Filter", "⌘+F|/", { words: "search find" }),
	e("rows", "Move through rows", "↑|↓", { set: true, words: "select arrow" }),
	e("rows", "Expand or collapse a group", "→|←", { set: true, words: "open close tree folder" }),
	e("rows", "A page of rows up or down", "page up|page down", { set: true, hint: "fn ↑ and fn ↓ on a laptop", words: "page scroll" }),
	e("rows", "First or last row", "home|end", { set: true, hint: "fn ← and fn → on a laptop", words: "top bottom" }),
	e("rows", "Go into the details", "→", { words: "inspector drawer" }),
	e("rows", "Back to the rows", "esc", { words: "return leave details" }),
	e("rows", "Run the row's main action", "↵", { hint: "Shows all its actions when it has no main one", words: "enter open run" }),
	e("rows", "Show all of a row's actions", ".", { words: "menu actions more" }),
	e("rows", "Run a row action by its letter", "letter", { hint: "Letters show on hover and in the details", words: "action" }),
	e("rows", "Check a row for bulk actions", "space", { words: "bulk select tick checkbox" }),
	e("rows", "Deselect the row", "esc", { words: "clear unselect" }),
	e("rows", "Move the selected row up or down", "⌘+↑|⌘+↓", { set: true, hint: "In tables you can reorder", words: "reorder drag" }),
	e("dialogs", "Confirm a dialog", "⌘+↵", { words: "ok save submit done" }),
	e("dialogs", "Cancel a dialog", "esc", { words: "close dismiss" }),
	e("dialogs", "Open a picker, tick a box, press a button", "↵|space", { words: "select check" }),
	e("dialogs", "Choose in a “Which one?” menu", "1 … 9", { words: "number pick" }),
	e("popover", "Open a tool in this window", "letter", { hint: "Its letter is on the row", words: "popover menu bar" }),
	e("window", "Close the window", "⌘+W", { words: "hide" }),
	e("window", "Quit ToolBelt", "⌘+Q", { words: "exit" }),
];

export const MODIFIERS = ["⌃", "⌥", "⇧", "⌘"];

/** What each cap may be called when typed in the search field. */
const CAP_NAMES: Record<string, string> = {
	"⌘": "cmd command", "⌥": "opt option alt", "⌃": "ctrl control", "⇧": "shift",
	"↵": "return enter", "⇥": "tab", "↑": "up arrow", "↓": "down arrow", "←": "left arrow", "→": "right arrow",
	"page up": "pgup ⇞", "page down": "pgdn ⇟", esc: "escape", ",": "comma", ".": "period dot", "/": "slash",
};

const RANGE = "1 … 9";
const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
type Haystack = { tokens: Set<string> };
const haystacks = new Map<ShortcutEntry, Haystack>();
function haystack(s: ShortcutEntry): Haystack {
	let found = haystacks.get(s);
	if (!found) {
		const group = SHORTCUT_GROUPS.find((g) => g.id === s.group)?.title ?? "";
		// A range stands for each of its keys: "⌘1 … 9" is found by "⌘3" too.
		const alts = s.keys.flatMap((alt) => (alt.includes(RANGE) ? [alt, ...DIGITS.map((d) => alt.map((c) => (c === RANGE ? d : c)))] : [alt]));
		const keys = alts.map((alt) => `${alt.join("")} ${alt.join(" ")} ${alt.map((c) => CAP_NAMES[c] ?? "").join(" ")}`).join(" ");
		const text = `${s.label} ${s.hint ?? ""} ${s.words ?? ""} ${group} ${keys}`.toLowerCase();
		found = { tokens: new Set(text.split(/[\s()“”"]+/).filter(Boolean)) };
		haystacks.set(s, found);
	}
	return found;
}

/** A typed combination with its modifiers in the usual order (⌃⌥⇧⌘), so "⌘⌥b" reads as "⌥⌘b". */
const canonical = (word: string) => {
	const chars = [...word];
	const mods = MODIFIERS.filter((m) => chars.includes(m));
	return mods.length ? mods.join("") + chars.filter((c) => !MODIFIERS.includes(c)).join("") : word;
};

/** The entries matching every word of the query, in words ("drawer"), key names ("cmd b") or
 *  symbols ("⌥⌘B", "⌘+B"). Words match from the start of a word ("row" finds "rows", not
 *  "arrow"). A single character matches a whole key, not part of a word, so "b"
 *  finds ⌘B and not "tab"; a typed combination ("⌘B") matches that exact combination, not ⌥⌘B.
 *  An empty query matches everything. */
export function searchShortcuts(query: string, list: ShortcutEntry[] = SHORTCUTS): ShortcutEntry[] {
	const words = query.toLowerCase().split(/[\s+]+/).filter(Boolean).map(canonical);
	if (!words.length) return list;
	return list.filter((s) => {
		const { tokens } = haystack(s);
		return words.every((w) => {
			if ([...w].length === 1 || [...w].some((c) => MODIFIERS.includes(c))) return tokens.has(w);
			for (const t of tokens) if (t.startsWith(w)) return true;
			return false;
		});
	});
}
