// How a view sends a line's button and a handled line's toast button to the main process.
import type { LineTransport } from "./lines";
import { rpc, sendEvent } from "./store";

export const lineTransport: LineTransport = {
	press: (plugin, line, action) => rpc.request.lineAction({ plugin, line, action }),
	toastButton: (plugin, action) => sendEvent(plugin, "toast", action.id, action.payload),
};
