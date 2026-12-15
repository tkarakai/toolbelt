"use client"

import { useEffect, useState } from "react"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"
import { installToastGestures } from "@/lib/touch"

/** Toasts go away sideways: a swipe down would pull the phone's page (or Safari) along with it. */
const SWIPE: ToasterProps["swipeDirections"] = ["left", "right"]

const Toaster = ({ ...props }: ToasterProps) => {
  useEffect(installToastGestures, [])
  // ToolBelt sets the `dark` class itself (lib/theme.ts); follow it rather than next-themes.
  const [theme, setTheme] = useState(() => (document.documentElement.classList.contains("dark") ? "dark" : "light"))
  useEffect(() => {
    const root = document.documentElement
    const o = new MutationObserver(() => setTheme(root.classList.contains("dark") ? "dark" : "light"))
    o.observe(root, { attributes: true, attributeFilter: ["class"] })
    return () => o.disconnect()
  }, [])

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group !z-[100]"
      // Every toast gets an X, and a swipe left or right dismisses it (`installToastGestures`).
      closeButton
      swipeDirections={SWIPE}
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          // Its own colors (themes.ts `toastTokens`), so a toast stands out from the page and cards.
          "--normal-bg": "var(--toast)",
          "--normal-text": "var(--toast-foreground)",
          "--normal-border": "var(--toast-border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        closeButtonAriaLabel: "Dismiss",
        classNames: {
          toast: "cn-toast",
          description: "text-(--toast-muted)!",
          // The 20 px X takes a fingertip-sized tap on touch screens.
          closeButton: "hover:!bg-accent hover:!text-accent-foreground hover:!border-border pointer-coarse:after:absolute pointer-coarse:after:-inset-3",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
