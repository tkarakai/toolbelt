// Who a browser preview connection is (scripts/preview.ts). The preview serves only loopback
// connections with a local Host header, so a connection that presented no paired device and came
// through no tailnet address is one of the preview's own browser tabs: it stands in for the Mac's
// window (`via: "window"`, shown as "You", may revert and restore). A connection that paired as a
// device (`PREVIEW_REQUIRE_PAIRING=1`) or names a tailnet address is a paired device
// (`via: "remote"`). Nothing a client sends chooses this: the server decides from the pairing it
// verified, so a device can't claim to be the window.
import type { PersonActor } from "./host";

export type PreviewClient = { device: { id: string; name: string } | null; ip: string | null };

/** The connection is a paired device, not one of the preview's own tabs. */
export const isDevice = (client: PreviewClient) => client.device !== null || client.ip !== null;

/** The actor of a preview connection's events, reverts and restores. */
export function previewActor(client: PreviewClient): PersonActor {
	if (!isDevice(client)) return { kind: "person", via: "window" };
	return { kind: "person", via: "remote", ...(client.device ? { device: client.device.name } : {}) };
}
