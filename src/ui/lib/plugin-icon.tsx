// A plugin's icon in the color the person chose for it (Settings → Plugins, a plugin's details;
// `settings.pluginColors`), the same everywhere the plugin shows: the window's sidebar, the popover's
// tool row and lines, Settings, Agent Access. Two looks:
//
// - `PluginGlyph`: the icon alone, its strokes in the color (text-colored hue shades, readable on
//   the page and inside a selected row like any tone).
// - `PluginTile`: the icon on a small square. Colored, the square fills with a strong shade of the
//   hue and the icon turns the shade's AA text color (themes.ts `shadeTokens`), a "negative" that
//   tells tools apart at a glance; plain, the bordered neutral square it always was.
//
// Without a color both look as they did before colors existed.
import { useRef, type CSSProperties } from "react";
import { HUES, type Hue } from "../../shared/protocol";
import { Icon } from "@/lib/icon";
import { useRovingFocus } from "@/lib/keyboard";
import { rpc, useSettings } from "@/lib/store";
import { textClass } from "@/renderer/colors";
import { cn } from "@/lib/utils";

/** The shade step a colored tile fills with (themes.ts `SHADE_STRENGTHS`). */
const TILE_STEP = 3;

/** The color chosen for a plugin's icon, if any. */
export function usePluginColor(plugin: string | undefined): Hue | undefined {
	const [settings] = useSettings();
	return plugin ? settings?.pluginColors?.[plugin] : undefined;
}

/** A colored tile's fill and icon color. */
export const tileStyle = (color: Hue): CSSProperties => ({ background: `var(--shade-${color}-${TILE_STEP})`, color: `var(--shade-${color}-${TILE_STEP}-foreground)`, borderColor: "transparent" });

/** The plugin's icon alone, its strokes in the plugin's color. */
export function PluginGlyph({ plugin, icon, className }: { plugin: string | undefined; icon: string | undefined; className?: string }) {
	const color = usePluginColor(plugin);
	return <Icon name={icon} className={cn(color && textClass(color), className)} />;
}

/**
 * The plugin's icon on a square: filled with the plugin's color, or the neutral bordered square
 * (`className` sizes and shapes it; its plain background and border apply only without a color).
 */
export function PluginTile({ plugin, icon, className, plain, iconClassName, children }: { plugin: string | undefined; icon: string | undefined; className?: string; /** The uncolored square's look. */ plain?: string; iconClassName?: string; children?: React.ReactNode }) {
	const color = usePluginColor(plugin);
	return (
		<span data-plugin-color={color} style={color ? tileStyle(color) : undefined}
			className={cn("flex shrink-0 items-center justify-center border transition-colors duration-200", !color && (plain ?? "bg-background text-foreground"), className)}>
			<Icon name={icon} className={iconClassName} />
			{children}
		</span>
	);
}

/** Colors offered for a plugin's icon, in the order of the color wheel, greys last. */
const CHOICES: readonly Hue[] = HUES;

/**
 * The swatches choosing a plugin's color, in its details in Settings → Plugins: the icon on each
 * color, plus None. A radio group: one Tab stop, arrows move and choose.
 */
export function PluginColorPicker({ plugin, icon, name }: { plugin: string; icon: string | undefined; name: string }) {
	const current = usePluginColor(plugin);
	const group = useRef<HTMLDivElement>(null);
	const onKeyDown = useRovingFocus(group, { items: "[role=radio]", orientation: "grid", selectOnFocus: true, current: "[aria-checked=true]" });
	const choose = (color: Hue | null) => { if ((color ?? undefined) !== current) void rpc.request.setPluginColor({ plugin, color }); };
	const swatch = "flex size-7 items-center justify-center rounded-lg border outline-none transition-[box-shadow,background-color,color] duration-200 focus-visible:ring-3 focus-visible:ring-ring aria-checked:ring-2 aria-checked:ring-foreground aria-checked:ring-offset-2 aria-checked:ring-offset-card";
	return (
		<div ref={group} role="radiogroup" aria-label={`${name}'s color`} onKeyDown={onKeyDown} className="flex flex-wrap gap-2">
			<button type="button" role="radio" aria-checked={!current} aria-label="No color" title="No color" onClick={() => choose(null)} className={cn(swatch, "bg-background text-foreground hover:bg-accent")}>
				<Icon name={icon} className="size-3.5" />
			</button>
			{CHOICES.map((color) => (
				<button key={color} type="button" role="radio" aria-checked={current === color} aria-label={hueName(color)} title={hueName(color)} onClick={() => choose(color)} style={tileStyle(color)} className={cn(swatch, "hover:brightness-95 dark:hover:brightness-110")}>
					<Icon name={icon} className="size-3.5" />
				</button>
			))}
		</div>
	);
}

const hueName = (h: Hue) => h[0]!.toUpperCase() + h.slice(1);
