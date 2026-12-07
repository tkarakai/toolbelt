export function popoverPosition(
  bounds: { x: number; y: number; width: number; height: number },
  display: {
    bounds: { height: number };
    workArea: { x: number; y: number; width: number };
  },
  width = 380,
) {
  const convertedY = display.bounds.height - bounds.y - 1;
  const valid =
    bounds.width > 0 &&
    bounds.height > 0 &&
    bounds.x > 0 &&
    bounds.y > 0 &&
    convertedY >= display.workArea.y - 2 &&
    convertedY <= display.workArea.y + 64;
  return {
    x: Math.round(
      valid
        ? Math.min(
            Math.max(bounds.x - 2, display.workArea.x + 4),
            display.workArea.x + display.workArea.width - width - 4,
          )
        : display.workArea.x + display.workArea.width - width - 8,
    ),
    y: Math.round(
      valid ? display.bounds.height - bounds.y - 1 : display.workArea.y,
    ),
  };
}

export type PopoverLayout = { x: number; y: number; width: number; height: number };

/** The popover's width, and the most its sheet of lines grows before it scrolls. */
export const POPOVER_WIDTH = 380;
export const POPOVER_MAX_HEIGHT = 680;

/** The popover under its menu bar icon, as tall as its content up to `POPOVER_MAX_HEIGHT` and the screen. */
export function popoverLayout(
  bounds: { x: number; y: number; width: number; height: number },
  display: { bounds: { height: number }; workArea: { x: number; y: number; width: number; height?: number } },
  contentHeight: number,
): PopoverLayout {
  const area = display.workArea;
  const width = Math.min(POPOVER_WIDTH, Math.max(1, area.width - 8));
  const anchor = popoverPosition(bounds, display, width);
  const availableHeight = Math.max(1, (area.height ?? 1040) - Math.max(0, anchor.y - area.y));
  return { x: anchor.x, y: anchor.y, width, height: Math.round(Math.min(Math.max(120, contentHeight), POPOVER_MAX_HEIGHT, availableHeight)) };
}
