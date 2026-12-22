import { useCallback, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";
import { keptInTab } from "./storage";

/**
 * What is written and not sent yet, per conversation or per thing a chat starts from: it stays while you look at
 * something else, and comes back with the page — also after a reload, until the tab closes. One store for the whole
 * page, as the same chat can be up twice (alone, and beside a thing). Files are kept in memory only.
 */
const KEY = "kw-draft:";
const files = new Map<string, unknown[]>();
const texts = new Map<string, string>();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
const tell = () => {
  for (const fn of listeners) fn();
};

const textOf = (key: string): string => {
  let text = texts.get(key);
  if (text === undefined) texts.set(key, (text = keptInTab.get(KEY + key) ?? ""));
  return text;
};

/** `useState("")` for a message field, kept under `key`. Empty it once the message is sent. */
export function useDraft(key: string): [string, Dispatch<SetStateAction<string>>] {
  const text = useSyncExternalStore(subscribe, () => textOf(key));
  const set = useCallback<Dispatch<SetStateAction<string>>>(
    (next) => {
      const value = typeof next === "function" ? next(textOf(key)) : next;
      putDraft(key, value);
    },
    [key],
  );
  return [text, set];
}

/** Put words into a message field from outside it: what a box on a slide asks, for the chat beside it. */
export function putDraft(key: string, text: string): void {
  texts.set(key, text);
  keptInTab.set(KEY + key, text || null);
  tell();
}

const NONE: never[] = [];

/** The files put to that message. */
export function useDraftFiles<T>(key: string): [T[], Dispatch<SetStateAction<T[]>>] {
  const list = useSyncExternalStore(subscribe, () => (files.get(key) as T[] | undefined) ?? (NONE as T[]));
  const set = useCallback<Dispatch<SetStateAction<T[]>>>(
    (next) => {
      const value = typeof next === "function" ? next((files.get(key) as T[] | undefined) ?? []) : next;
      if (value.length) files.set(key, value);
      else files.delete(key);
      tell();
    },
    [key],
  );
  return [list, set];
}
