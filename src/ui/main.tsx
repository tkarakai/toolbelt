import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "./lib/scroll-activity";
import App from "./App";
import Popover from "./Popover";
import { CallPanel } from "./Call";
import { Toaster } from "@/components/ui/sonner";
import { UpdatedToast } from "./Updates";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setTheme } from "@/lib/theme";
import { useSettings } from "@/lib/store";
import { installToastKeys } from "@/lib/plugin-toast";
import { inApp, installKeyboardDetection, popoverAllowed, remoteClient } from "@/lib/device";
import { installInputModality } from "@/lib/input-modality";
import { BadgeSync, captureInstallPrompt, ConnectionBanner, InstallCard, registerServiceWorker } from "./remote-client";
import { arrivedToTalk, captureVoiceLink } from "./VoiceLink";

/** Keeps this view's colors in step with ToolBelt's appearance settings. */
function ThemeSync() {
	const [settings] = useSettings();
	useEffect(() => {
		if (settings) setTheme(settings.theme, settings.mode);
	}, [settings?.theme, settings?.mode]);
	return null;
}

// Remote and touch devices always get the main window (docs/remote-access.md).
if ((location.hash === "#popover" || location.hash === "#call") && !popoverAllowed) history.replaceState(null, "", location.pathname + location.search);
const isCall = location.hash === "#call";
/** A small window of the menu bar, not the main one: its sheet of lines, or the call panel. */
const isPopover = location.hash === "#popover" || isCall;
document.documentElement.dataset.surface = isPopover ? "popover" : "window";
if (remoteClient) document.documentElement.dataset.remote = "";
if (!isPopover) installToastKeys();
installKeyboardDetection();
installInputModality();
registerServiceWorker();
captureInstallPrompt();
if (!isPopover) captureVoiceLink();

// No web-page right-click menu (Back, Reload, Inspect Element) — this is an app. It stays where
// it's useful: in text fields (cut, copy, paste) and on selected text (copy, look up).
document.addEventListener("contextmenu", (e) => {
	const editable = (e.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable=true]");
	const selected = !!window.getSelection()?.toString().trim();
	if (!editable && !selected) e.preventDefault();
});

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		{/* Tooltips hold no controls, so they aren't hoverable: a hoverable one keeps its grace area
		    open on the way to a neighbouring trigger and blocks that trigger's own tooltip. */}
		<TooltipProvider delayDuration={400} disableHoverableContent>
			<ThemeSync />
			{isCall ? <CallPanel /> : isPopover ? <Popover /> : <App />}
			{/* On a phone, toasts span the width just above the bottom tab bar. */}
			{!isPopover && <Toaster position="bottom-right" mobileOffset={{ bottom: "calc(var(--mobile-tab-bar, env(safe-area-inset-bottom)) + 12px)", left: 12, right: 12 }} />}
			{!remoteClient && !isPopover && <UpdatedToast />}
			{!inApp && <ConnectionBanner />}
			{/* Opened to talk (the voice link): home-screen help would cover the conversation. */}
			{!inApp && !isPopover && !arrivedToTalk() && <InstallCard />}
			{remoteClient && <BadgeSync />}
		</TooltipProvider>
	</StrictMode>,
);
