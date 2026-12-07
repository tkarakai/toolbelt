import { COLLECTION, OVERLAY, isShown, ownsKey } from "./keyboard";

/** Renderer-only keyboard ownership for collections (tables, lists). Inside a dialog, and in
 * popover panes, a collection responds only while focused. On ordinary screens one collection
 * answers: the one holding focus, or, with focus elsewhere (a toolbar button, the page), the
 * screen's first table, so a page with two tables doesn't move both selections at once. Lists
 * outside the popover answer only while focused, so arrows still scroll a page that merely
 * contains one. A focused widget keeps its own keys (`ownsKey`): ←/→ on tabs or a segmented
 * control stay theirs. */
export function ownsCollectionKeyboard(element: HTMLElement | null, e?: KeyboardEvent): boolean {
  if (!element || !isShown(element)) return false;
  const target = (e?.target instanceof Element ? e.target : document.activeElement) ?? document.body;
  if (e && ownsKey(e, element)) return false;
  const overlay = target.closest(OVERLAY);
  if (overlay) return overlay.contains(element) && element.contains(target);
  if (document.querySelector(OVERLAY) && !element.closest(OVERLAY)) return false;
  const pane = element.closest<HTMLElement>("[data-keyboard-pane]");
  if (pane) return pane.dataset.keyboardActive === "true" && element.contains(document.activeElement);
  const focused = target.closest<HTMLElement>(COLLECTION);
  if (focused) return focused === element;
  if (!element.matches("[data-table-focus]")) return false;
  const first = [...document.querySelectorAll<HTMLElement>(`${COLLECTION}[data-table-focus]`)].find((el) => isShown(el) && !el.closest(OVERLAY));
  return first === element;
}

export function focusPopoverCollection(element: HTMLElement | null) {
  if (element?.closest("[data-keyboard-pane]")) element.focus({ preventScroll: true });
}

export { COLLECTION };
/** Hover moves the highlight only when the pointer itself moved. WebKit also sends
 * mouseenter/mousemove when content moves under a still pointer (a list re-sorting, a panel
 * resizing): those repeat the coordinates of the last real move and must not select. Keep
 * one tracker per collection. */
export function pointerTracker() {
  let last: { x: number; y: number } | null = null;
  return (e: { screenX: number; screenY: number }) => {
    const moved = !last || last.x !== e.screenX || last.y !== e.screenY;
    last = { x: e.screenX, y: e.screenY };
    return moved;
  };
}

/** Layout/scroll changes under a stationary pointer must not override keyboard selection. */
export function canHoverNavigate(element: HTMLElement | null): boolean {
  return element?.closest<HTMLElement>("[data-pointer-navigation]")?.dataset.pointerNavigation !== "false";
}
