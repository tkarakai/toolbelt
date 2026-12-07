// The main window's remembered place and size (src/bun/window-frame.ts): which saved frames
// open as saved, which are brought back onto a display, which are dropped, and the store's file.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { placeFrame, WindowFrameStore } from "../src/bun/window-frame";

// A laptop screen under the menu bar, and a bigger monitor to its right.
const laptop = { x: 0, y: 25, width: 1512, height: 920 };
const monitor = { x: 1512, y: 0, width: 2560, height: 1415 };

describe("placing a saved frame", () => {
	test("a frame that fits opens as saved, on either display", () => {
		expect(placeFrame({ x: 100, y: 80, width: 1000, height: 700 }, [laptop, monitor])).toEqual({ x: 100, y: 80, width: 1000, height: 700 });
		expect(placeFrame({ x: 2000, y: 200, width: 1600, height: 1000 }, [laptop, monitor])).toEqual({ x: 2000, y: 200, width: 1600, height: 1000 });
	});

	test("nothing saved, a damaged value or a tiny window means the default", () => {
		for (const saved of [null, undefined, "x", { x: 1, y: 2 }, { x: 0, y: 0, width: Number.NaN, height: 600 }, { x: 0, y: 0, width: 50, height: 40 }])
			expect(placeFrame(saved, [laptop])).toBeNull();
	});

	test("on a monitor that's gone, the default", () => {
		expect(placeFrame({ x: 2000, y: 200, width: 1600, height: 1000 }, [laptop])).toBeNull();
	});

	test("bigger than its display now, it shrinks to fit", () => {
		expect(placeFrame({ x: 1600, y: 0, width: 2400, height: 1400 }, [laptop, { x: 1512, y: 0, width: 1920, height: 1055 }])).toEqual({ x: 1600, y: 0, width: 1920, height: 1055 });
	});

	test("the title bar stays on the display, so the window can always be dragged", () => {
		// Above the work area (under the menu bar) comes down; off the bottom comes up far enough.
		expect(placeFrame({ x: 100, y: -300, width: 1000, height: 700 }, [laptop])).toMatchObject({ x: 100, y: 25 });
		expect(placeFrame({ x: 100, y: 930, width: 1000, height: 700 }, [{ ...laptop, height: 1200 }])).toMatchObject({ y: 930 });
		expect(placeFrame({ x: 100, y: 930, width: 1000, height: 700 }, [laptop])).toMatchObject({ y: 905 });
		// Mostly off the left or right edge keeps a grabbable part on screen.
		expect(placeFrame({ x: -950, y: 100, width: 1000, height: 700 }, [laptop])).toMatchObject({ x: -880 });
		expect(placeFrame({ x: 1450, y: 100, width: 1000, height: 700 }, [laptop])).toMatchObject({ x: 1392 });
	});

	test("it goes on the display it overlaps most", () => {
		// Straddling the two screens, mostly on the monitor: kept where it is.
		expect(placeFrame({ x: 1400, y: 100, width: 1000, height: 700 }, [laptop, monitor])).toEqual({ x: 1400, y: 100, width: 1000, height: 700 });
	});

	test("no display information keeps the frame as saved", () => {
		expect(placeFrame({ x: 5, y: 6, width: 800, height: 600 }, [])).toEqual({ x: 5, y: 6, width: 800, height: 600 });
	});
});

describe("the saved frame's file", () => {
	const dirs: string[] = [];
	const fresh = () => {
		const dir = mkdtempSync(join(tmpdir(), "toolbelt-window-"));
		dirs.push(dir);
		return join(dir, "profile", "window.json");
	};
	afterEach(() => {
		for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	});

	test("written after the last change, read back by the next start", async () => {
		const file = fresh();
		const store = new WindowFrameStore(file, 20);
		expect(store.get()).toBeNull();
		store.save({ x: 10, y: 40, width: 900, height: 600 });
		store.save({ x: 12.4, y: 41, width: 901, height: 602 });
		expect(store.get()).toEqual({ x: 12, y: 41, width: 901, height: 602 });
		await Bun.sleep(60);
		expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ x: 12, y: 41, width: 901, height: 602 });
		expect(new WindowFrameStore(file).get()).toEqual({ x: 12, y: 41, width: 901, height: 602 });
	});

	test("flush writes a pending change at once; nonsense isn't kept", () => {
		const file = fresh();
		const store = new WindowFrameStore(file, 10_000);
		store.save({ x: 0, y: 0, width: 10, height: 10 });
		expect(store.get()).toBeNull();
		store.save({ x: 1, y: 2, width: 800, height: 500 });
		store.flush();
		expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ x: 1, y: 2, width: 800, height: 500 });
	});

	test("a damaged file means the default window", () => {
		const file = fresh();
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, "{not json");
		expect(new WindowFrameStore(file).get()).toBeNull();
	});
});
