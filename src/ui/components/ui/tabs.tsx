import * as React from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { placeThumb } from "@/lib/sliding-thumb"
import { Tabs as TabsPrimitive } from "radix-ui"

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      className={cn(
        "group/tabs flex min-w-0 max-w-full gap-2 data-horizontal:flex-col",
        className
      )}
      {...props}
    />
  )
}

const tabsListVariants = cva(
  "group/tabs-list relative flex w-fit items-center justify-center rounded-lg p-[3px] text-muted-foreground group-data-horizontal/tabs:h-8 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col data-[variant=line]:rounded-none",
  {
    variants: {
      variant: {
        default: "bg-muted",
        line: "gap-1 bg-transparent",
        // The pane header's screen tabs (components/header-tab.tsx, index.css "Folder tabs").
        folder: "w-max justify-start gap-0 rounded-none bg-transparent p-0 px-2.5 group-data-horizontal/tabs:h-full",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function TabsList({
  className,
  variant = "default",
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> &
  VariantProps<typeof tabsListVariants>) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [edges, setEdges] = React.useState({left: false, right: false});
  React.useLayoutEffect(() => {
    const viewport = ref.current!;
    const list = viewport.firstElementChild as HTMLElement;
    const update = () => setEdges({left: viewport.scrollLeft > 1, right: viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 1});
    const reveal = () => {
      const active = viewport.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      if (active) {
        placeThumb(list, active);
        const v = viewport.getBoundingClientRect(), a = active.getBoundingClientRect();
        if (a.left < v.left + 24) viewport.scrollLeft -= v.left + 24 - a.left;
        else if (a.right > v.right - 24) viewport.scrollLeft += a.right - v.right + 24;
      }
      update();
    };
    const resize = new ResizeObserver(reveal);
    resize.observe(viewport);
    if (viewport.firstElementChild) resize.observe(viewport.firstElementChild);
    const mutation = new MutationObserver(reveal);
    mutation.observe(viewport, {subtree: true, attributes: true, attributeFilter: ["data-state"], childList: true});
    viewport.addEventListener("scroll", update, {passive: true});
    reveal();
    return () => { resize.disconnect(); mutation.disconnect(); viewport.removeEventListener("scroll", update); };
  }, []);
  const scroll = (direction: number) => ref.current?.scrollBy({left: direction * Math.max(100, ref.current.clientWidth * .7), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
  const folder = variant === "folder";
  const edge = folder ? "folder-tabs-edge z-10" : "bg-muted hover:bg-accent";
  return <div className={cn("relative isolate min-w-0 max-w-full overflow-hidden", folder ? "h-full" : "rounded-lg", variant === "default" && "bg-muted")}>
    <div ref={ref} className={cn("tab-viewport overflow-x-auto overflow-y-hidden overscroll-none", folder ? "h-full" : "group-data-horizontal/tabs:h-8")} onWheel={e => {
      const v = e.currentTarget;
      if (v.scrollWidth <= v.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.ctrlKey) return;
      if ((e.deltaY > 0 && v.scrollLeft + v.clientWidth < v.scrollWidth - 1) || (e.deltaY < 0 && v.scrollLeft > 0)) { v.scrollLeft += e.deltaY; e.preventDefault(); }
    }}>
      <TabsPrimitive.List data-slot="tabs-list" data-variant={variant} className={cn(tabsListVariants({ variant }), className)} {...props}>
        {/* The selection shape, sliding to the chosen tab (lib/sliding-thumb.ts). */}
        {folder ? <span data-slot="tabs-folder" role="presentation"><i /></span> : <span data-slot="tabs-thumb" role="presentation" />}
        {children}
      </TabsPrimitive.List>
    </div>
    {edges.left && <button type="button" tabIndex={-1} aria-label="Scroll tabs left" onClick={() => scroll(-1)} className={cn("absolute inset-y-0 left-0 flex w-6 items-center justify-center text-muted-foreground hover:text-foreground", edge)}><ChevronLeft className="size-3.5" /></button>}
    {edges.right && <button type="button" tabIndex={-1} aria-label="Scroll tabs right" onClick={() => scroll(1)} className={cn("absolute inset-y-0 right-0 flex w-6 items-center justify-center text-muted-foreground hover:text-foreground", edge)}><ChevronRight className="size-3.5" /></button>}
  </div>;

}

function TabsTrigger({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start hover:bg-accent hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 dark:text-muted-foreground dark:hover:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        // The chosen tab's fill or line is the list's sliding shape, not the tab's own.
        "group-data-[variant=line]/tabs-list:hover:bg-transparent data-active:text-foreground data-active:hover:bg-transparent dark:data-active:text-foreground",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("flex-1 text-sm outline-none", className)}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants }
