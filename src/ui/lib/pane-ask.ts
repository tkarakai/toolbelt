import { createContext } from "react";

/**
 * Capability `ui.lazy-panes`: how a screen's tables say which rows' drawers they may show (table
 * id → row ids; null: none), so the plugin sends those rows with their `pane`. `asker` tells one
 * table's ask from another's. Null outside a plugin screen: nothing is asked for.
 */
export type PaneAsk = (asker: symbol, rows: Record<string, string[]> | null) => void;
export const PaneAskContext = createContext<PaneAsk | null>(null);
