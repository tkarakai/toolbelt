import { readUIEntries, writeUIEntry } from "./ui-storage";
// UI state that belongs to the renderer, not the plugin: filter text, expanded rows, the
// selected row, scroll positions… Kept per surface, so switching tools and back finds things as
// they were — and saved (localStorage), so closing the window or quitting doesn't forget them.
// Best effort: a row that's gone is simply not selected. `usePersisted` is for layout choices
// that aren't per surface (widths).
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";

const profile = new URLSearchParams(location.search).get("profile");
const storageKey = (key: string) =>
  profile ? `toolbelt.profile.${profile}.${key}` : key;
const STORE = storageKey("toolbelt.ui");
const session = new Map<string, unknown>(load());
const dirty = new Set<string>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function load(): [string, unknown][] {
  try {
    return readUIEntries(localStorage, STORE);
  } catch {
    return [];
  }
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      for (const key of dirty) {
        writeUIEntry(localStorage, STORE, key, session.get(key));
        dirty.delete(key);
      }
    } catch {}
  }, 300);
}

/** Read or write a surface's UI state outside React (scroll positions). */
export const uiState = {
  get: <T>(surface: string, name: string): T | undefined =>
    session.get(`${surface}\n${name}`) as T | undefined,
  set: (surface: string, name: string, value: unknown) => {
    const key = `${surface}\n${name}`;
    session.set(key, value);
    dirty.add(key);
    save();
  },
};

/** `<plugin>/<surface>` of the surface being rendered. */
export const SurfaceContext = createContext("");

type Set<T> = (next: T | ((prev: T) => T)) => void;

export function useUIState<T>(name: string, initial: T): [T, Set<T>] {
  const surface = useContext(SurfaceContext);
  const key = `${surface}\n${name}`;
  const [value, setValue] = useState<T>(() =>
    session.has(key) ? (session.get(key) as T) : initial,
  );
  const set = useCallback<Set<T>>(
    (next) =>
      setValue((prev) => {
        const v =
          typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        session.set(key, v);
        dirty.add(key);
        save();
        return v;
      }),
    [key],
  );
  return [value, set];
}

/** A saved choice's value outside React (what `usePersisted` reads). */
export function readPersisted<T>(key: string, initial: T): T {
  try {
    const raw = localStorage.getItem(storageKey(key));
    return raw === null ? initial : (JSON.parse(raw) as T);
  } catch {
    return initial;
  }
}

/** A saved layout choice; switching `key` reads that key's value instead. */
export function usePersisted<T>(key: string, initial: T): [T, (v: T) => void] {
  const [state, setState] = useState(() => ({ key, value: readPersisted(key, initial) }));
  let current = state;
  if (state.key !== key) {
    current = { key, value: readPersisted(key, initial) };
    setState(current);
  }
  const set = useCallback(
    (v: T) => {
      setState({ key, value: v });
      try {
        localStorage.setItem(storageKey(key), JSON.stringify(v));
      } catch {}
    },
    [key],
  );
  return [current.value, set];
}

/**
 * True while only the given modifiers are held (default ⌘; instantly, or after `delay` ms) — for
 * showing shortcut hints. Any other key, or letting go, hides them.
 */
export function useHeldModifiers(
  want: { meta?: boolean; alt?: boolean } = { meta: true },
  delay = 0,
): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const matches = (e: KeyboardEvent) =>
      e.metaKey === !!want.meta &&
      e.altKey === !!want.alt &&
      !e.ctrlKey &&
      !e.shiftKey;
    const reset = () => {
      clearTimeout(timer);
      timer = undefined;
      setHeld(false);
    };
    const down = (e: KeyboardEvent) => {
      if (matches(e)) {
        if (delay === 0) setHeld(true);
        else if (!timer) timer = setTimeout(() => setHeld(true), delay);
      } else reset();
    };
    const up = (e: KeyboardEvent) => {
      if (!matches(e)) reset();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", reset);
    return () => {
      reset();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", reset);
    };
  }, [want.meta, want.alt, delay]);
  return held;
}

/** Keyboard events that shouldn't drive lists: typing in a field, or inside a menu/dialog. */
export const isTyping = (e: KeyboardEvent) =>
  !!(e.target as HTMLElement | null)?.closest?.(
    "input, textarea, select, [contenteditable=true], [role=dialog], [role=menu], [role=listbox]:not([data-navigation-collection])",
  );
