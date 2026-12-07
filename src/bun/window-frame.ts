// The main window's place and size: saved in `window.json` in the profile whenever the person
// moves or resizes it, and used when the window opens again (it's destroyed when closed), also
// after a restart. A saved frame that no longer fits the displays (a monitor unplugged, a
// smaller screen) is brought back onto one, or dropped for the default centered window.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type Frame = { x: number; y: number; width: number; height: number };
type Area = { x: number; y: number; width: number; height: number };

export const DEFAULT_WINDOW_SIZE = { width: 1180, height: 760 };
/** Smaller than this isn't a size the person chose (a glitch, a damaged file). */
const MIN = { width: 400, height: 300 };
/** How much of the window must stay on a display to grab it: its title bar's height, and this width. */
const GRAB = { width: 120, height: 40 };

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function asFrame(v: unknown): Frame | null {
	if (!v || typeof v !== "object") return null;
	const { x, y, width, height } = v as Record<string, unknown>;
	if (!finite(x) || !finite(y) || !finite(width) || !finite(height)) return null;
	if (width < MIN.width || height < MIN.height) return null;
	return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

const overlap = (f: Frame, a: Area) =>
	Math.max(0, Math.min(f.x + f.width, a.x + a.width) - Math.max(f.x, a.x)) * Math.max(0, Math.min(f.y + f.height, a.y + a.height) - Math.max(f.y, a.y));

/**
 * Where a saved frame opens on these displays' work areas (the screen without the menu bar and
 * Dock), or null for the default window. It goes on the display it overlaps most, no bigger
 * than that display, with its title bar on it so it can always be dragged. No display
 * information (it couldn't be read) keeps the frame as saved.
 */
export function placeFrame(saved: unknown, areas: Area[]): Frame | null {
	const frame = asFrame(saved);
	if (!frame) return null;
	const usable = areas.filter((a) => a.width >= MIN.width && a.height >= MIN.height);
	if (!usable.length) return areas.length ? null : frame;
	const area = usable.reduce((best, a) => (overlap(frame, a) > overlap(frame, best) ? a : best));
	if (overlap(frame, area) === 0) return null;
	const width = Math.min(frame.width, area.width);
	const height = Math.min(frame.height, area.height);
	// Partly off the side or the bottom is the person's choice; the title bar stays reachable.
	const x = Math.min(Math.max(frame.x, area.x - width + GRAB.width), area.x + area.width - GRAB.width);
	const y = Math.min(Math.max(frame.y, area.y), area.y + area.height - GRAB.height);
	return { x, y, width, height };
}

/** The saved frame in `file`: read once, written a moment after the last change. */
export class WindowFrameStore {
	private frame: Frame | null = null;
	private timer: ReturnType<typeof setTimeout> | undefined;

	constructor(private readonly file: string, private readonly delayMs = 400) {
		try {
			if (existsSync(file)) this.frame = asFrame(JSON.parse(readFileSync(file, "utf8")));
		} catch {
			// A damaged file means the default window.
		}
	}

	get(): Frame | null {
		return this.frame;
	}

	save(frame: Frame) {
		const next = asFrame(frame);
		if (!next) return;
		const same = this.frame && next.x === this.frame.x && next.y === this.frame.y && next.width === this.frame.width && next.height === this.frame.height;
		this.frame = next;
		if (same && !this.timer) return;
		clearTimeout(this.timer);
		this.timer = setTimeout(() => this.flush(), this.delayMs);
	}

	/** Writes a pending change now (the window closing, the app quitting). */
	flush() {
		if (!this.timer) return;
		clearTimeout(this.timer);
		this.timer = undefined;
		if (!this.frame) return;
		try {
			mkdirSync(dirname(this.file), { recursive: true });
			const temp = `${this.file}.${process.pid}.tmp`;
			writeFileSync(temp, JSON.stringify(this.frame));
			renameSync(temp, this.file);
		} catch (error) {
			console.error(`window: couldn't save ${this.file}: ${(error as Error).message}`);
		}
	}
}
