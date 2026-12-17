import { describe, expect, test } from "bun:test";
import { buttonSpot, DRAG_SLOP, dragFrame, edgeSwipe, EDGE_OPEN, EDGE_ZONE, FLING, FLING_MIN, holdStillEnough, HOLD_SLOP, PULL_SHARE, pullOffset, releaseVelocity, SCROLL_LOCK_MS, settle, sheetIntent, TOAST_SLOP, toastSwipeUndecided, VELOCITY_WINDOW, FULL_GAP, FULL_SHARE, fullAt, fullSwipes, isFullSwipe, SWIPE_BUTTON, SWIPE_MAX, SWIPE_SLOP, swipeActions, swipeIntent, swipeOffset, swipeRelease, type SwipeSides } from "../src/ui/lib/touch";

describe("long press", () => {
	test("a finger resting within the slop is still a long press", () => {
		expect(holdStillEnough(0, 0)).toBe(true);
		expect(holdStillEnough(HOLD_SLOP, 0)).toBe(true);
		expect(holdStillEnough(5, 5)).toBe(true);
	});
	test("drifting further is a scroll", () => {
		expect(holdStillEnough(HOLD_SLOP + 1, 0)).toBe(false);
		expect(holdStillEnough(0, -12)).toBe(false);
	});
});

describe("toast swipe", () => {
	test("a wobble at the start of a swipe doesn't decide its direction", () => {
		expect(toastSwipeUndecided(0, 0)).toBe(true);
		expect(toastSwipeUndecided(1, 3)).toBe(true);
		expect(toastSwipeUndecided(TOAST_SLOP - 1, 0)).toBe(true);
	});
	test("a real movement does", () => {
		expect(toastSwipeUndecided(TOAST_SLOP, 0)).toBe(false);
		expect(toastSwipeUndecided(-8, 8)).toBe(false);
	});
});

describe("edge swipe", () => {
	test("only starts at the left edge", () => {
		expect(edgeSwipe(EDGE_ZONE + 1, 100, 0)).toBe("cancel");
		expect(edgeSwipe(0, 10, 0)).toBe("track");
	});
	test("opens once far enough and mostly sideways", () => {
		expect(edgeSwipe(4, EDGE_OPEN, 4)).toBe("open");
		expect(edgeSwipe(4, EDGE_OPEN - 1, 0)).toBe("track");
		// Far enough, but as much down as across: not decided yet.
		expect(edgeSwipe(4, EDGE_OPEN, EDGE_OPEN)).toBe("track");
	});
	test("a vertical or backwards move is a scroll", () => {
		expect(edgeSwipe(4, 10, 40)).toBe("cancel");
		expect(edgeSwipe(4, -10, 0)).toBe("cancel");
	});
});

describe("sheet drag: what a touch becomes", () => {
	const base = { along: 0, across: 0, atTop: true, sinceScroll: Infinity, handle: false, canExpand: false };
	test("waits until it has moved far enough to tell", () => {
		expect(sheetIntent({ ...base, along: DRAG_SLOP - 1 })).toBe("wait");
		expect(sheetIntent({ ...base, along: -(DRAG_SLOP - 1) })).toBe("wait");
	});
	test("a pull down on content at its top, at rest, moves the sheet", () => {
		expect(sheetIntent({ ...base, along: DRAG_SLOP })).toBe("drag");
	});
	test("a pull down on scrolled content scrolls it back instead of closing", () => {
		expect(sheetIntent({ ...base, along: 40, atTop: false })).toBe("scroll");
	});
	test("content that just scrolled to its top (momentum) keeps the finger for a moment", () => {
		expect(sheetIntent({ ...base, along: 40, sinceScroll: 0 })).toBe("scroll");
		expect(sheetIntent({ ...base, along: 40, sinceScroll: SCROLL_LOCK_MS - 1 })).toBe("scroll");
		expect(sheetIntent({ ...base, along: 40, sinceScroll: SCROLL_LOCK_MS })).toBe("drag");
	});
	test("the grabber and header always move the sheet down", () => {
		expect(sheetIntent({ ...base, along: 40, atTop: false, sinceScroll: 0, handle: true })).toBe("drag");
	});
	test("up grows the sheet only from its handle, and only when it can grow", () => {
		expect(sheetIntent({ ...base, along: -40, handle: true, canExpand: true })).toBe("drag");
		expect(sheetIntent({ ...base, along: -40, handle: true, canExpand: false })).toBe("scroll");
		expect(sheetIntent({ ...base, along: -40, canExpand: true })).toBe("scroll");
	});
	test("a sideways move is a scroll", () => {
		expect(sheetIntent({ ...base, along: 8, across: 20 })).toBe("scroll");
		expect(sheetIntent({ ...base, along: 8, across: 20, handle: true })).toBe("scroll");
	});
});

describe("sheet drag: where it settles", () => {
	const one = [600];
	const two = [400, 800];
	test("a long enough pull closes a single-height sheet", () => {
		expect(settle(600 * PULL_SHARE, 0, one, 0)).toBe(-1);
		expect(settle(600 * PULL_SHARE - 1, 0, one, 0)).toBe(0);
	});
	test("a deliberate fling closes it however short the pull", () => {
		expect(settle(FLING_MIN, FLING, one, 0)).toBe(-1);
	});
	test("a fast flick of a few pixels (overscroll, momentum) doesn't", () => {
		expect(settle(FLING_MIN - 1, 3, one, 0)).toBe(0);
		expect(settle(FLING_MIN, FLING / 2, one, 0)).toBe(0);
	});
	test("a pull the other way never closes it", () => {
		expect(settle(-50, -2, one, 0)).toBe(0);
		expect(settle(0, 2, one, 0)).toBe(0);
	});
	test("two heights: a fling moves one step", () => {
		expect(settle(-FLING_MIN, -FLING, two, 0)).toBe(1);
		expect(settle(-FLING_MIN, -FLING, two, 1)).toBe(1);
		// Down from full goes to the smaller height, not closed, however hard.
		expect(settle(500, 3, two, 1)).toBe(0);
		expect(settle(FLING_MIN, FLING, two, 0)).toBe(-1);
	});
	test("two heights: a slow release goes to the nearest", () => {
		expect(settle(-150, 0, two, 0)).toBe(0);
		expect(settle(-250, 0, two, 0)).toBe(1);
		expect(settle(250, 0, two, 1)).toBe(0);
		expect(settle(150, 0, two, 1)).toBe(1);
	});
	test("two heights: closes only when pulled well below the smaller", () => {
		expect(settle(400 + 400 * PULL_SHARE, 0, two, 1)).toBe(-1);
		expect(settle(400 + 400 * PULL_SHARE - 1, 0, two, 1)).toBe(0);
		expect(settle(400 * PULL_SHARE, 0, two, 0)).toBe(-1);
	});
});

describe("sheet drag: release velocity", () => {
	test("is measured over the last moments of the drag", () => {
		const samples = [{ d: 0, t: 0 }, { d: 10, t: 900 }, { d: 60, t: 950 }, { d: 110, t: 1000 }];
		expect(releaseVelocity(samples, 1000)).toBe(1);
	});
	test("a finger that stopped before lifting has none", () => {
		expect(releaseVelocity([{ d: 0, t: 0 }, { d: 200, t: 50 }], 50 + VELOCITY_WINDOW + 1)).toBe(0);
		expect(releaseVelocity([{ d: 0, t: 0 }], 0)).toBe(0);
	});
});

describe("sheet drag: how the sheet follows", () => {
	test("a single-height sheet moves down freely, up with resistance", () => {
		expect(dragFrame(80, [600], 0)).toEqual({ height: 600, offset: 80 });
		expect(dragFrame(-100, [600], 0)).toEqual({ height: 600, offset: -20 });
	});
	test("two heights: it changes height between them, then moves", () => {
		expect(dragFrame(-100, [400, 800], 0)).toEqual({ height: 500, offset: 0 });
		expect(dragFrame(100, [400, 800], 1)).toEqual({ height: 700, offset: 0 });
		expect(dragFrame(500, [400, 800], 1)).toEqual({ height: 400, offset: 100 });
		expect(dragFrame(-500, [400, 800], 0)).toEqual({ height: 800, offset: -20 });
	});
});

describe("pull offset", () => {
	test("the sheet follows freely towards closing, with resistance the other way", () => {
		expect(pullOffset(80)).toBe(80);
		expect(pullOffset(-100)).toBe(-20);
		expect(Math.abs(pullOffset(-100))).toBeLessThan(100);
	});
});

describe("row swipe", () => {
	const sides = (leading: number, trailing: number, full = { leading: true, trailing: true }): SwipeSides => ({ leading: { count: leading, full: leading > 0 && full.leading }, trailing: { count: trailing, full: trailing > 0 && full.trailing } });
	const W = 390;
	test("a sideways move is a swipe, anything else a scroll, once it has moved far enough", () => {
		expect(swipeIntent(SWIPE_SLOP - 1, 0)).toBe("wait");
		expect(swipeIntent(SWIPE_SLOP, 0)).toBe("swipe");
		expect(swipeIntent(-12, 4)).toBe("swipe");
		expect(swipeIntent(4, 12)).toBe("scroll");
		// Diagonal leaves the list scrolling.
		expect(swipeIntent(10, 10)).toBe("scroll");
	});
	test("a side reveals the actions marked for it, in order, without disabled ones or switches, at most three", () => {
		const a = (id: string, extra: object = {}) => ({ id, ...extra });
		const actions = [a("start", { swipe: "leading" }), a("settle", { swipe: "trailing" }), a("off", { swipe: "trailing", disabled: true }), a("menu-only"), a("toggle", { swipe: "trailing", checked: true }), a("later", { swipe: "trailing" }), a("watch", { swipe: "trailing" }), a("delete", { swipe: "trailing" })] as { id: string; swipe?: "leading" | "trailing" }[];
		expect(swipeActions(actions, "leading").map((x) => x.id)).toEqual(["start"]);
		expect(swipeActions(actions, "trailing").map((x) => x.id)).toEqual(["settle", "later", "watch"]);
		expect(SWIPE_MAX).toBe(3);
	});
	test("a full swipe runs the first action, unless it's destructive", () => {
		expect(fullSwipes([{ swipe: "trailing" }])).toBe(true);
		expect(fullSwipes([{ swipe: "trailing", tone: "destructive" }, { swipe: "trailing" }])).toBe(false);
		expect(fullSwipes([])).toBe(false);
	});
	test("the row follows the finger up to its actions, or its width where a full swipe runs, then resists", () => {
		const s = sides(1, 2, { leading: true, trailing: false });
		expect(swipeOffset(50, s, W)).toBe(50);
		expect(swipeOffset(300, s, W)).toBe(300);
		expect(swipeOffset(-100, s, W)).toBe(-100);
		const max = 2 * SWIPE_BUTTON;
		expect(swipeOffset(-(max + 100), s, W)).toBe(-(max + 20));
		// A side with no actions barely moves.
		expect(swipeOffset(100, sides(0, 1), W)).toBe(20);
	});
	test("the full-swipe point is past the actions and most of the row", () => {
		expect(fullAt(1, W)).toBe(W * FULL_SHARE);
		expect(fullAt(3, 300)).toBe(3 * SWIPE_BUTTON + FULL_GAP);
		expect(isFullSwipe(W * FULL_SHARE, sides(1, 0), W)).toBe(true);
		expect(isFullSwipe(W * FULL_SHARE - 1, sides(1, 0), W)).toBe(false);
		expect(isFullSwipe(-W, sides(1, 1, { leading: true, trailing: false }), W)).toBe(false);
		expect(isFullSwipe(0, sides(1, 1), W)).toBe(false);
	});
	test("letting go opens past half the actions, runs the first past the full point, and follows a fling", () => {
		const s = sides(1, 2);
		expect(swipeRelease(SWIPE_BUTTON / 2, 0, s, W)).toEqual({ to: "open", side: "leading" });
		expect(swipeRelease(SWIPE_BUTTON / 2 - 1, 0, s, W)).toEqual({ to: "closed", side: "leading" });
		expect(swipeRelease(-SWIPE_BUTTON + 1, 0, s, W)).toEqual({ to: "closed", side: "trailing" });
		expect(swipeRelease(-SWIPE_BUTTON, 0, s, W)).toEqual({ to: "open", side: "trailing" });
		expect(swipeRelease(-W * FULL_SHARE, 0, s, W)).toEqual({ to: "full", side: "trailing" });
		// A fling opens a short pull and closes a long one.
		expect(swipeRelease(-20, -FLING, s, W).to).toBe("open");
		expect(swipeRelease(-140, FLING, s, W).to).toBe("closed");
		// Nothing to show on that side, or back where it started.
		expect(swipeRelease(40, FLING, sides(0, 2), W).to).toBe("closed");
		expect(swipeRelease(0, 0, s, W).to).toBe("closed");
	});
});

describe("floating button", () => {
	test("settles at the side nearer to where it was let go", () => {
		expect(buttonSpot(100, 390, 0, 500).side).toBe("left");
		expect(buttonSpot(300, 390, 0, 500).side).toBe("right");
	});
	test("keeps its height as a share of the track", () => {
		expect(buttonSpot(300, 390, 250, 500).at).toBe(0.5);
		expect(buttonSpot(300, 390, 0, 500).at).toBe(0);
	});
	test("past either end of the track, it stops at that end", () => {
		expect(buttonSpot(300, 390, -40, 500).at).toBe(0);
		expect(buttonSpot(300, 390, 620, 500).at).toBe(1);
		expect(buttonSpot(300, 390, 20, 0).at).toBe(0);
	});
});
