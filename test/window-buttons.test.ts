import { expect, test } from "bun:test";
import { WINDOW_BUTTONS, windowButtonsTop } from "../src/shared/window-buttons";
import { ZOOM_STEPS } from "../src/ui/renderer/pure";

test("the window buttons are centered in the title bar at every zoom", () => {
	for (const bar of [48, 52])
		for (const zoom of ZOOM_STEPS) {
			const center = windowButtonsTop(bar * zoom) + WINDOW_BUTTONS.size / 2;
			expect(Math.abs(center - (bar * zoom) / 2)).toBeLessThanOrEqual(0.5);
		}
	expect(windowButtonsTop(48)).toBe(17);
});
