// Swipe actions on table rows (capability `ui.row-swipe`, docs/remote-access.md "Touch"). On a
// touch screen, a sideways swipe on a row slides its cells aside and uncovers the row actions the
// plugin marked `swipe: "leading"` (swiped right) or `"trailing"` (swiped left); pulling it all the
// way runs the side's first one. The decisions are pure functions in `lib/touch.ts`.
//
// The row's cells move, not the row: a row's own transform belongs to row motion. The revealed
// buttons sit over the row in the table's scroller, covering the gap the cells leave. While a
// finger moves, styles are set directly (no render per frame); React renders the buttons once a
// swipe starts and whenever the table does, from the row's actions then.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Action } from "../../shared/protocol";
import { cn } from "@/lib/utils";
import { Icon } from "@/lib/icon";
import { EDGE_ZONE, fullSwipes, haptic, holdPageScroll, HOLD_MS, isFullSwipe, releaseVelocity, SWIPE_BUTTON, swipeActions, swipeIntent, swipeOffset, swipeRelease, type SwipeSide, type SwipeSides } from "@/lib/touch";

/** Opening and settling (ms), and closing, which is an exit. */
const SETTLE_MS = 200;
const CLOSE_MS = 150;
const EASE = "ease-out";

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const ms = (n: number) => (reducedMotion() ? 0 : n);

/** Where the open row sits in the scroller's content (px). */
type Rect = { top: number; left: number; width: number; height: number };

/** A row with its cells aside: being swiped, open or closing. */
type Swiped = {
	row: string;
	tr: HTMLTableRowElement;
	offset: number;
	/** Whether the full-swipe point is passed (for feedback when it's crossed). */
	full: boolean;
	sides: SwipeSides;
	width: number;
	/** Bumped by every gesture and close, so a close that finishes late leaves a newer swipe alone. */
	token: number;
};

const sidesOf = (actions: Action[]): SwipeSides => {
	const leading = swipeActions(actions, "leading"), trailing = swipeActions(actions, "trailing");
	return { leading: { count: leading.length, full: fullSwipes(leading) }, trailing: { count: trailing.length, full: fullSwipes(trailing) } };
};

/** Swallows the click that follows a gesture, so a swipe or the tap closing a row doesn't also
 *  select, open or press what's under the finger. */
function swallowNextClick() {
	const swallow = (ev: Event) => (ev.stopPropagation(), ev.preventDefault());
	window.addEventListener("click", swallow, { capture: true, once: true });
	setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 400);
}

export type RowSwipe = {
	/** From a row's `pointerdown`: starts watching a touch for a sideways swipe. */
	press: (e: React.PointerEvent<HTMLTableRowElement>, row: string, actions: Action[]) => void;
	/** The revealed buttons, drawn inside the scroller (which must be positioned). */
	panel: React.ReactNode;
};

/**
 * Swipe actions for the rows of one table. `wrap` is its scroller; `enabled` is false while the
 * table scrolls sideways, which a swipe would fight. `actionsOf` gives a row's actions now (null:
 * gone); `onRun` runs one as the row menu would.
 */
export function useRowSwipe({ wrap, enabled, actionsOf, onRun }: { wrap: RefObject<HTMLElement | null>; enabled: boolean; actionsOf: (row: string) => Action[] | null; onRun: (a: Action, row: string) => void }): RowSwipe {
	const [open, setOpen] = useState<{ row: string; rect: Rect } | null>(null);
	const swiped = useRef<Swiped | null>(null);
	const panelEl = useRef<HTMLDivElement | null>(null);
	const tokens = useRef(0);
	const live = useRef({ actionsOf, onRun });
	live.current = { actionsOf, onRun };

	/** Draws the swiped row `offset` px aside, sliding there over `duration` ms (0: at once). A
	 *  finger moving it (`moving`) feels the full-swipe point as it crosses it. */
	const show = useCallback((s: Swiped, offset: number, duration = 0, moving = false) => {
		s.offset = offset;
		const transition = duration ? `translate ${duration}ms ${EASE}` : "none";
		for (const td of Array.from(s.tr.cells)) {
			td.style.transition = transition;
			td.style.translate = offset ? `${offset}px 0` : "";
		}
		const full = isFullSwipe(offset, s.sides, s.width);
		if (full !== s.full && moving) haptic();
		s.full = full;
		const panel = panelEl.current;
		if (!panel) return;
		for (const box of Array.from(panel.querySelectorAll<HTMLElement>("[data-swipe-side]"))) {
			const leading = box.dataset.swipeSide === "leading";
			box.style.transition = duration ? `width ${duration}ms ${EASE}` : "none";
			box.style.width = `${Math.max(0, leading ? offset : -offset)}px`;
			box.toggleAttribute("data-full", full && (offset > 0) === leading);
		}
	}, []);

	/** Puts the swiped row back, then forgets it. */
	const close = useCallback((animate = true) => {
		const s = swiped.current;
		if (!s) return;
		const token = (s.token = ++tokens.current);
		const duration = animate ? ms(CLOSE_MS) : 0;
		show(s, 0, duration);
		const done = () => {
			if (swiped.current !== s || s.token !== token) return;
			for (const td of Array.from(s.tr.cells)) td.style.transition = "";
			swiped.current = null;
			setOpen(null);
		};
		if (duration) setTimeout(done, duration);
		else done();
	}, [show]);

	const measure = useCallback((tr: HTMLElement): Rect | null => {
		const scroller = wrap.current;
		if (!scroller) return null;
		const a = tr.getBoundingClientRect(), b = scroller.getBoundingClientRect();
		return { top: a.top - b.top + scroller.scrollTop, left: a.left - b.left + scroller.scrollLeft, width: a.width, height: a.height };
	}, [wrap]);

	const press = useCallback((e: React.PointerEvent<HTMLTableRowElement>, row: string, actions: Action[]) => {
		if (!enabled || e.pointerType !== "touch" || !e.isPrimary) return;
		// The screen's left edge belongs to the tools sheet (and iOS's back swipe).
		if (e.clientX <= EDGE_ZONE) return;
		const sides = sidesOf(actions);
		const tr = e.currentTarget;
		const prev = swiped.current;
		const again = prev?.row === row && prev.tr === tr ? prev : null;
		if (!sides.leading.count && !sides.trailing.count && !again) return;
		const id = e.pointerId, t0 = performance.now();
		let x0 = e.clientX;
		const y0 = e.clientY;
		let s: Swiped | null = null;
		let base = again?.offset ?? 0;
		const samples: { d: number; t: number }[] = [];
		const move = (ev: PointerEvent) => {
			if (ev.pointerId !== id) return;
			if (!s) {
				// A finger that rested first is a long press: the row's menu, or lifting it.
				if (performance.now() - t0 >= HOLD_MS) return end();
				const intent = swipeIntent(ev.clientX - x0, ev.clientY - y0);
				if (intent === "wait") return;
				if (intent === "scroll") {
					end();
					if (again) close();
					return;
				}
				holdPageScroll();
				// Starting here, so the row doesn't jump by the slop.
				x0 = ev.clientX;
				const width = tr.getBoundingClientRect().width;
				if (again) {
					again.token = ++tokens.current;
					again.sides = sides;
					again.width = width;
					s = again;
				} else {
					if (swiped.current) close(false);
					const rect = measure(tr);
					if (!rect) return end();
					s = { row, tr, offset: 0, full: false, sides, width, token: ++tokens.current };
					swiped.current = s;
					setOpen({ row, rect });
				}
				base = s.offset;
			}
			const d = base + ev.clientX - x0;
			samples.push({ d, t: performance.now() });
			if (samples.length > 20) samples.shift();
			show(s, swipeOffset(d, s.sides, s.width), 0, true);
		};
		const up = (ev: PointerEvent) => {
			if (ev.pointerId !== id) return;
			end();
			if (!s) {
				// A tap on an open row puts it back, and does nothing else.
				if (again) (swallowNextClick(), close());
				return;
			}
			swallowNextClick();
			const { to, side } = swipeRelease(s.offset, releaseVelocity(samples, performance.now()), s.sides, s.width);
			const sign = side === "leading" ? 1 : -1;
			if (to === "closed") return close();
			if (to === "open") return show(s, sign * s.sides[side].count * SWIPE_BUTTON, ms(SETTLE_MS));
			// All the way: the row goes off that side, its first action runs, and it comes back
			// (or leaves with the plugin's refresh, fading out where it is).
			const first = swipeActions(live.current.actionsOf(row) ?? [], side)[0];
			show(s, sign * s.width, ms(SETTLE_MS));
			if (first) live.current.onRun(first, row);
			const settled = s;
			setTimeout(() => swiped.current === settled && close(), ms(SETTLE_MS));
		};
		const cancel = (ev: PointerEvent) => {
			if (ev.pointerId !== id) return;
			end();
			if (s || again) close();
		};
		const end = () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			window.removeEventListener("pointercancel", cancel);
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
		window.addEventListener("pointercancel", cancel);
	}, [enabled, close, measure, show]);

	// While a row is open: a touch anywhere else, scrolling or resizing puts it back. A touch on
	// another row of this table is only that (no selecting or opening it).
	useEffect(() => {
		if (!open) return;
		const down = (ev: PointerEvent) => {
			const s = swiped.current;
			const target = ev.target as Element | null;
			if (!s || target?.closest?.("[data-swipe-side]") || s.tr.contains(target)) return;
			if (wrap.current?.contains(target)) swallowNextClick();
			close();
		};
		const scroller = wrap.current;
		const scrolled = () => close();
		const resized = () => close(false);
		window.addEventListener("pointerdown", down, true);
		scroller?.addEventListener("scroll", scrolled, { passive: true });
		window.addEventListener("resize", resized);
		return () => {
			window.removeEventListener("pointerdown", down, true);
			scroller?.removeEventListener("scroll", scrolled);
			window.removeEventListener("resize", resized);
		};
	}, [open !== null, close, wrap]);

	// Every time the table draws: a swiped row that's gone, or no longer offers the open side's
	// actions, goes back; one that moved takes its buttons along.
	useLayoutEffect(() => {
		const s = swiped.current;
		if (!open || !s) return;
		const actions = actionsOf(s.row);
		if (!s.tr.isConnected || !actions || !enabled) return close(false);
		s.sides = sidesOf(actions);
		const side = s.offset > 0 ? "leading" : "trailing";
		if (s.offset !== 0 && !s.sides[side].count) return close();
		const rect = measure(s.tr);
		if (rect && (Math.abs(rect.top - open.rect.top) > 0.5 || Math.abs(rect.left - open.rect.left) > 0.5 || Math.abs(rect.width - open.rect.width) > 0.5 || Math.abs(rect.height - open.rect.height) > 0.5)) setOpen({ row: s.row, rect });
	});

	// The buttons just drew: show them as far out as the row is.
	const panelRef = useCallback((el: HTMLDivElement | null) => {
		panelEl.current = el;
		const s = swiped.current;
		if (el && s) show(s, s.offset);
	}, [show]);

	const actions = open ? actionsOf(open.row) ?? [] : [];
	const pick = (a: Action, row: string) => {
		close();
		live.current.onRun(a, row);
	};
	const panel = open && (
		<div ref={panelRef} data-row-swipe className="pointer-events-none absolute z-[5]" style={open.rect}>
			{(["leading", "trailing"] as SwipeSide[]).map((side) => (
				<div key={side} data-swipe-side={side} className={cn("pointer-events-auto absolute inset-y-0 flex w-0 overflow-hidden", side === "leading" ? "left-0" : "right-0 flex-row-reverse")}>
					{swipeActions(actions, side).map((a, i) => (
						<button
							key={a.id}
							type="button"
							data-swipe-action
							onClick={() => pick(a, open.row)}
							className={cn(
								"flex min-w-0 flex-1 basis-0 items-center justify-center overflow-hidden transition-[flex-grow,opacity] duration-200 ease-out",
								a.tone === "destructive" ? "bg-[color-mix(in_oklab,var(--destructive)_16%,var(--background))] text-destructive" : i === 0 ? "bg-primary text-primary-foreground" : "bg-muted text-foreground",
								i > 0 && (side === "leading" ? "border-l border-background" : "border-r border-background"),
							)}
						>
							{/* A fixed width, so the label doesn't reflow while the button grows; two lines and the icon fit a 48 px row. */}
							<span className="flex shrink-0 flex-col items-center justify-center gap-1 px-1 text-center text-[11px] leading-tight font-medium" style={{ width: SWIPE_BUTTON }}>
								{a.icon && <Icon name={a.icon} className="size-4 shrink-0" />}
								<span className="line-clamp-2 w-full break-words">{a.label}</span>
							</span>
						</button>
					))}
				</div>
			))}
		</div>
	);
	return { press, panel };
}
