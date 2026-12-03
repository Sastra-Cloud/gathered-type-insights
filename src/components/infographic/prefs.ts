"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

/**
 * The look, size and wording each person last chose, kept in their browser. It is a convenience:
 * without storage (a private window, blocked site data) the choices last for the visit.
 */
const KEY = "insights:infographic:v1";
const listeners = new Set<() => void>();
let memory: string | null = null;

function read() {
  try {
    return localStorage.getItem(KEY) ?? memory;
  } catch {
    return memory;
  }
}

function write(value: string) {
  memory = value;
  try {
    localStorage.setItem(KEY, value);
  } catch {
    // Storage is unavailable; the in-memory copy carries the choice for this visit.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useSavedPrefs<T extends object>(restore: (saved: unknown) => T, toSave: (prefs: T) => Partial<T> = (prefs) => prefs): [T, (patch: Partial<T>) => void] {
  const raw = useSyncExternalStore(subscribe, read, () => null);
  const prefs = useMemo(() => {
    if (!raw) return restore(null);
    try {
      return restore(JSON.parse(raw));
    } catch {
      return restore(null);
    }
  }, [raw, restore]);
  const update = useCallback((patch: Partial<T>) => write(JSON.stringify(toSave({ ...prefs, ...patch }))), [prefs, toSave]);
  return [prefs, update];
}
