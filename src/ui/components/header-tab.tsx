import type { ComponentProps, ReactNode } from "react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { KeyHint } from "./key-hint";
import { cn } from "@/lib/utils";
import { ariaShortcut } from "@/lib/keys";

/**
 * A screen tab in the pane header, inside `<TabsList variant="folder">`: its name and shortcut.
 * The list draws the active tab's shape and slides it between tabs; the tab itself only shows its
 * hover line (index.css, "Folder tabs").
 */
export function HeaderTab({label, icon, shortcut, indicator, className, ...props}: ComponentProps<typeof TabsPrimitive.Trigger> & {
    label: string;
    icon?: ReactNode;
    shortcut: string;
    indicator?: ReactNode;
}) {
    return <TabsPrimitive.Trigger data-slot="tabs-trigger" aria-keyshortcuts={ariaShortcut(shortcut)} {...props} className={cn("folder-tab relative inline-flex h-full flex-none items-center rounded-lg px-3.5 text-sm font-medium whitespace-nowrap text-foreground/60 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 data-[state=active]:text-foreground dark:text-muted-foreground dark:hover:text-foreground dark:data-[state=active]:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4", className)}>
        <span className="inline-flex items-center gap-1.5">{icon}<span className="relative">{label}{indicator && <span className="absolute -right-[7px] -top-1 inline-flex">{indicator}</span>}</span></span>
        <KeyHint className="ml-1.5 shrink-0" keys={shortcut}/>
    </TabsPrimitive.Trigger>;
}
