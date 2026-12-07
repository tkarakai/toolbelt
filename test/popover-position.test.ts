import { test, expect } from "bun:test";
import { popoverPosition, popoverLayout } from "../src/shared/popover";
const display = {
  bounds: { height: 1156 },
  workArea: { x: 0, y: 25, width: 1800 },
};
test("unlaid-out native tray bounds fall back inside visible work area", () => {
  expect(
    popoverPosition({ x: 0, y: 0, width: 18, height: 18 }, display),
  ).toEqual({ x: 1412, y: 25 });
  expect(popoverPosition({ x: 0, y: 0, width: 0, height: 0 }, display)).toEqual(
    { x: 1412, y: 25 },
  );
});
test("laid-out Cocoa tray bounds anchor below menu bar within screen edges", () => {
  expect(
    popoverPosition({ x: 1700, y: 1130, width: 18, height: 18 }, display),
  ).toEqual({ x: 1416, y: 25 });
});
test("negative native tray geometry cannot position popovers below the display", () => {
  expect(
    popoverPosition(
      { x: 0, y: -33, width: 34, height: 22 },
      { bounds: { height: 1117 }, workArea: { x: 0, y: 33, width: 1728 } },
    ),
  ).toEqual({ x: 1340, y: 33 });
});

test("the popover is as tall as its content, within its limits and the screen, under its icon", () => {
  const tray = { x: 1700, y: 1130, width: 18, height: 18 };
  const frame = popoverLayout(tray, display, 250);
  expect(frame).toEqual({ ...popoverPosition(tray, display), width: 380, height: 250 });
  expect(popoverLayout(tray, display, 40).height).toBe(120);
  expect(popoverLayout(tray, display, 2000).height).toBe(680);
  const small = { bounds: { height: 450 }, workArea: { x: 100, y: 25, width: 300, height: 400 } };
  const tight = popoverLayout({ x: 0, y: 0, width: 0, height: 0 }, small, 600);
  expect(tight.width).toBe(292);
  expect(tight.x).toBeGreaterThanOrEqual(100);
  expect(tight.x + tight.width).toBeLessThanOrEqual(400);
  expect(tight.height).toBe(400);
});
