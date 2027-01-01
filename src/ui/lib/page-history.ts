import type { NavigationSelection } from "../../shared/navigation";

/**
 * A step in the window's page history: a screen (a plugin's, Settings, History), with the item
 * that was selected there when the person left it. `selection` is null when nothing was selected,
 * and undefined for pages without a plugin selection (Settings, History). A page without a screen
 * is, on a phone, the list of a tool's tabs. `selection.details`: its details sheet was open.
 */
export type Page = { plugin: string; screen?: string; selection?: NavigationSelection | null };

/** How many steps the window keeps; the oldest go first. */
export const PAGE_HISTORY_LIMIT = 50;

/** Same screen, whatever is selected on it. */
export const samePage = (a: Page, b: Page) => a.plugin === b.plugin && (a.screen ?? "") === (b.screen ?? "");

/**
 * The window's Back and Forward, like a browser's. A route change adds a step (`arrive`), and so
 * does a jump to another item on the same screen (`push`). Choosing another item where you are
 * adds none: the step remembers what was selected when you left it, so Back shows that item again.
 * Moving (`go`) skips steps that can't be shown any more (a plugin removed or disabled). Kept in
 * memory only, for as long as the window is open.
 */
export function createPageHistory(limit = PAGE_HISTORY_LIMIT) {
	let pages: Page[] = [];
	let index = -1;
	// A move under way: arriving at its page isn't a new step.
	let expected: Page | null = null;
	let version = 0;
	const listeners = new Set<() => void>();
	const changed = () => {
		version++;
		listeners.forEach((l) => l());
	};
	const remember = (selection: NavigationSelection | null | undefined) => {
		if (index >= 0 && selection !== undefined) pages[index] = { ...pages[index], selection };
	};
	const target = (by: -1 | 1, usable: (p: Page) => boolean) => {
		let i = index + by;
		while (i >= 0 && i < pages.length && !usable(pages[i])) i += by;
		return i >= 0 && i < pages.length ? i : -1;
	};
	const history = {
		/** The page shown now. */
		current: (): Page | undefined => pages[index],
		/**
		 * A new step after the current one, dropping any forward steps. `leaving` is what was
		 * selected on the page being left.
		 */
		push(page: Page, leaving?: NavigationSelection | null) {
			remember(leaving);
			pages = [...pages.slice(0, index + 1), { plugin: page.plugin, ...(page.screen && { screen: page.screen }), ...(page.selection !== undefined && { selection: page.selection }) }];
			if (pages.length > limit) pages = pages.slice(pages.length - limit);
			index = pages.length - 1;
			expected = null;
			changed();
		},
		/**
		 * The window shows `page` now, however it got there (a tab, the sidebar, a link). A new
		 * step unless it's the page already shown or the one a move is going to. `leaving` reads
		 * what was selected on the page being left.
		 */
		arrive(page: Page, leaving: (from: Page) => NavigationSelection | null | undefined) {
			if (expected && samePage(expected, page)) {
				expected = null;
				return;
			}
			// A tab list exists only on a phone: wider (a turned phone), its step shows a tab.
			if (expected && expected.plugin === page.plugin && !expected.screen) return history.replace(page);
			expected = null;
			const here = pages[index];
			if (here && samePage(here, page)) return;
			history.push(page, here ? leaving(here) : undefined);
		},
		/** The step shown now is `page` instead: no step is added, and the others stay. */
		replace(page: Page) {
			expected = null;
			if (index < 0) return history.push(page);
			const here = pages[index];
			if (samePage(here, page)) return;
			pages[index] = { ...page, ...(page.selection === undefined && here.plugin === page.plugin && here.selection !== undefined && { selection: here.selection }) };
			changed();
		},
		/**
		 * Moves `by` steps (-1 Back, 1 Forward), past steps `usable` refuses, and answers the page
		 * to show (undefined when there is none). `selection` is what is selected now, kept for
		 * coming back.
		 */
		go(by: -1 | 1, selection: NavigationSelection | null | undefined, usable: (p: Page) => boolean): Page | undefined {
			const i = target(by, usable);
			if (i < 0) return undefined;
			remember(selection);
			const from = pages[index];
			index = i;
			expected = from && samePage(from, pages[i]) ? null : pages[i];
			changed();
			return pages[i];
		},
		/** Where a move would go, without moving: for the buttons' labels and whether they work. */
		peek: (by: -1 | 1, usable: (p: Page) => boolean): Page | undefined => {
			const i = target(by, usable);
			return i < 0 ? undefined : pages[i];
		},
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		/** Changes whenever the steps or the place among them do (for `useSyncExternalStore`). */
		version: () => version,
	};
	return history;
}

export type PageHistory = ReturnType<typeof createPageHistory>;
