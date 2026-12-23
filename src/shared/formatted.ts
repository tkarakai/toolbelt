// Plugin trees as the renderer draws them and agents read them: every typed value (capability
// `ui.typed-values`, src/shared/formats.ts) already formatted into text by the person's
// preferences. The renderer formats a tree when it arrives (src/ui/lib/store.ts) and again when a
// preference changes; the host formats agents' copies (`readable` in src/bun/host.ts).
import type { Formatted } from "./formats";
import type * as P from "./protocol";

export type Node = Formatted<P.Node>;
export type Cell = Formatted<P.Cell>;
export type Row = Formatted<P.Row>;
export type DetailItem = Formatted<P.DetailItem>;
export type GroupLabel = Formatted<P.GroupLabel>;
export type Dialog = Formatted<P.Dialog>;
export type FilledHistory = Formatted<P.FilledHistory>;
export type PageSidebar = Formatted<P.PageSidebar>;
