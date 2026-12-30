// A plugin's call word was heard (capability `ui.voice-standby`): the main process asks one view to
// open the conversation. With ToolBelt in front that's the window, in the plugin's own floating
// window (`CallHere`); otherwise the call panel, a small window under the menu bar icon that never
// takes the keyboard (`CallPanel`, `#call`). It shows the exchange going on; the chat has the rest.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, X } from "lucide-react";
import { POPOVER_MAX_HEIGHT, POPOVER_WIDTH } from "../shared/popover";
import { onCall, rpc, sendEvent, treeOf, usePlugins, useSurface } from "@/lib/store";
import { callView } from "@/lib/call";
import { PluginTile } from "@/lib/plugin-icon";
import { SurfaceContext } from "@/lib/uistate";
import { startVoice, stopVoice, useVoice } from "@/lib/voice";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { FloatingSurface } from "@/renderer/floating-context";
import { SafeRender as Render } from "@/renderer/SafeRender";
import { VoiceStrip } from "@/renderer/voice";
import { useFloating } from "./Floating";

type Call = { plugin: string; surface: string; composer: string };
/** How long the panel stays after the conversation, to read the end of the answer; the pointer over it holds it. */
const LINGER_MS = 6000;
/** The plugin gets this long to show the composer it's called on. */
const TREE_WAIT_MS = 5000;

/** Starts talking once the plugin shows the composer. */
async function answer(call: Call, still: () => boolean) {
	const end = Date.now() + TREE_WAIT_MS;
	while (still() && !callView(treeOf(call.plugin, call.surface), call.composer).composer) {
		if (Date.now() > end) return false;
		await new Promise((r) => setTimeout(r, 30));
	}
	return still() && (await startVoice(call.plugin, call.surface, call.composer, { unprompted: true, called: true })) === "on";
}

/** In the main window: the plugin's floating window opens and talks. */
export function CallHere() {
	const f = useFloating();
	const open = useRef(f?.open);
	open.current = f?.open;
	useEffect(() => {
		onCall((call) => {
			open.current?.(call.plugin);
			void answer(call, () => true);
		});
		return () => onCall(null);
	}, []);
	return null;
}

export function CallPanel() {
	const [call, setCall] = useState<(Call & { n: number }) | null>(null);
	const latest = useRef(0);
	useEffect(() => {
		onCall((c) => {
			const n = ++latest.current;
			setCall({ ...c, n });
			void answer(c, () => latest.current === n).then((on) => {
				if (!on && latest.current === n) rpc.send.hideCall({});
			});
		});
		rpc.send.callReady({});
		return () => onCall(null);
	}, []);
	return (
		<>
			{call && <Panel key={call.n} call={call} done={() => (setCall(null), rpc.send.hideCall({}))} />}
			<Toaster position="top-center" />
		</>
	);
}

function Panel({ call, done }: { call: Call; done: () => void }) {
	const info = usePlugins().find((p) => p.manifest.id === call.plugin);
	const tree = useSurface(call.plugin, call.surface);
	const here = useVoice(call.plugin, call.surface, call.composer);
	const { composer, body } = callView(tree, call.composer);
	const [talked, setTalked] = useState(false);
	const [over, setOver] = useState(false);
	const panel = useRef<HTMLElement>(null);
	const scroll = useRef<HTMLDivElement>(null);
	const emit = useCallback((name: string, payload?: unknown) => sendEvent(call.plugin, call.surface, name, payload), [call.plugin, call.surface]);
	useEffect(() => {
		if (here.mine && !here.starting) setTalked(true);
	}, [here.mine, here.starting]);

	const ended = talked && !here.mine;
	const nothing = !body.length;
	useEffect(() => {
		if (!ended || over) return;
		const timer = setTimeout(done, nothing ? 400 : LINGER_MS);
		return () => clearTimeout(timer);
	}, [ended, over, nothing]); // eslint-disable-line react-hooks/exhaustive-deps

	// The native window is as tall as the panel; the end of the answer stays in sight.
	useLayoutEffect(() => {
		const el = panel.current;
		if (!el) return;
		let last = 0;
		const report = () => {
			if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
			const height = Math.ceil(el.offsetHeight) + 2;
			if (height !== last) void rpc.request.callLayout({ height: (last = height) }).catch(() => {});
		};
		report();
		const watch = new ResizeObserver(report);
		watch.observe(el);
		if (scroll.current?.firstElementChild) watch.observe(scroll.current.firstElementChild);
		return () => watch.disconnect();
	}, [nothing]);

	const name = info?.manifest.name ?? "";
	const close = () => {
		stopVoice();
		done();
	};
	return (
		<section
			ref={panel}
			aria-label={name}
			onPointerEnter={() => setOver(true)}
			onPointerLeave={() => setOver(false)}
			style={{ width: POPOVER_WIDTH, maxWidth: "100%", maxHeight: Math.min(420, POPOVER_MAX_HEIGHT) }}
			className="flex min-h-0 flex-col overflow-hidden rounded-xl border bg-popover/95 text-popover-foreground shadow-xl backdrop-blur-xl animate-in fade-in-0 duration-200 motion-reduce:animate-none"
		>
			<SurfaceContext.Provider value={`${call.plugin}/${call.surface}`}>
				<FloatingSurface.Provider value={true}>
					<div className="flex shrink-0 items-center gap-2 px-3 pt-2">
						{info && <PluginTile plugin={call.plugin} icon={info.manifest.icon} plain="border-transparent bg-primary text-primary-foreground" className="size-5 rounded-md" iconClassName="size-3" />}
						<span className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</span>
						<Button variant="ghost" size="xs" className="shrink-0 gap-1 text-muted-foreground" onClick={() => rpc.send.showWindow({ plugin: call.plugin })}>
							Open chat
							<ArrowUpRight className="size-3" />
						</Button>
						<Button variant="ghost" size="icon-sm" className="-mr-1.5 shrink-0 text-muted-foreground" aria-label="End and close" onClick={close}>
							<X />
						</Button>
					</div>
					{body.length > 0 && (
						<div ref={scroll} className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pt-1">
							<div className="space-y-2">
								{body.map((c, i) => (
									<Render key={i} node={c} emit={emit} />
								))}
							</div>
						</div>
					)}
					<div className={cn("shrink-0 p-2.5", ended && "text-center text-xs text-muted-foreground")}>
						{ended ? "Call again any time" : composer ? <VoiceStrip node={composer} here={here.mine ? here : { mine: true, starting: true, muted: false, elsewhere: null }} emit={emit} /> : <span className="px-1 text-sm text-muted-foreground">Starting…</span>}
					</div>
				</FloatingSurface.Provider>
			</SurfaceContext.Provider>
		</section>
	);
}
