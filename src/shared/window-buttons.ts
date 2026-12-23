// The macOS window buttons in the main window's title bar. They don't scale with the app's zoom,
// but the bar does: the app centers them in it whenever its height changes.

/** The close button's left edge, and each button's size (px). */
export const WINDOW_BUTTONS = { left: 15, size: 14, gap: 6 };

/** The buttons' top edge, centered in a title bar this tall. */
export const windowButtonsTop = (barHeight: number): number => Math.round((barHeight - WINDOW_BUTTONS.size) / 2);
