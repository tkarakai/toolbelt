// The selection shape that slides between the tabs of a group instead of jumping: the segmented
// `TabsList`, the pane header's folder tabs, the tab sidebar and the phone's tab bar. The group's
// list holds one shape (`data-slot="tabs-thumb"`, or the folder tabs' own) as a direct child; this
// tells it where the chosen tab is through `--tab-x`, `--tab-y`, `--tab-w` and `--tab-h` on the
// list, and index.css ("Sliding selection") moves it there. The list must be positioned.
import { useLayoutEffect, type RefObject } from "react";

/** Point the list's shape at `target`. It first appears in place, and only moves after that. */
export function placeThumb(list: HTMLElement, target: HTMLElement | null) {
	if (!target) return;
	let x = 0, y = 0;
	// Offsets, not client rects: they stay in the list's own pixels under zoom and while it scrolls.
	for (let el: HTMLElement | null = target; el && el !== list; el = el.offsetParent as HTMLElement | null) {
		x += el.offsetLeft;
		y += el.offsetTop;
	}
	list.style.setProperty("--tab-x", `${x}px`);
	list.style.setProperty("--tab-y", `${y}px`);
	list.style.setProperty("--tab-w", `${target.offsetWidth}px`);
	list.style.setProperty("--tab-h", `${target.offsetHeight}px`);
	if (!("placed" in list.dataset)) requestAnimationFrame(() => { list.dataset.placed = ""; });
}

/** Keep a list's shape on its chosen tab (`target`, a selector within the list) as tabs change and resize. Tabs mark the chosen one with `aria-selected`, radios (segmented fields) with `aria-checked`. */
export function useSlidingThumb(list: RefObject<HTMLElement | null>, target = '[role="tab"][aria-selected="true"]') {
	useLayoutEffect(() => {
		const el = list.current;
		if (!el) return;
		const place = () => placeThumb(el, el.querySelector<HTMLElement>(target));
		const resize = new ResizeObserver(place);
		resize.observe(el);
		const mutation = new MutationObserver(place);
		mutation.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-selected", "aria-checked"] });
		place();
		return () => { resize.disconnect(); mutation.disconnect(); };
	}, [list, target]);
}
