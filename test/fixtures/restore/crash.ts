// Restores a snapshot and kills itself (SIGKILL, no catch or finally) at a transaction boundary:
// bun crash.ts <profile> <snapshot id> <boundary> [plugin]. test/history-restore.test.ts checks
// recovery; pointed at a scratch development profile (with its preview stopped), it leaves an
// interrupted restore for the app's or the preview's startup recovery.
import pkg from "../../../package.json";
import { PLUGIN, rig } from "./rig";

const [root, snapshot, point, plugin = PLUGIN] = process.argv.slice(2);
const r = rig(root, { hostVersion: pkg.version, fault: (p) => p === point && process.kill(process.pid, "SIGKILL") });
await r.manager.restoreData(plugin, r.history.restoreSource(plugin, snapshot!));
// Reaching here means the boundary was never crossed.
process.exit(3);
