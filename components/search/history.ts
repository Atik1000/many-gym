/**
 * Recent searches, kept in this browser per signed-in person (`manygym:search-history:<userId>`), newest
 * first. Read with `useSearchHistory`; every change notifies every search box on screen.
 */
import { useSyncExternalStore } from "react";

const MAX = 10;
const EVENT = "manygym:search-history";
const keyOf = (userId: string) => `manygym:search-history:${userId || "anon"}`;
const EMPTY: string[] = [];
let cache: { key: string; raw: string | null; list: string[] } | null = null;

function read(userId: string): string[] {
  if (typeof window === "undefined") return EMPTY;
  const key = keyOf(userId);
  const raw = localStorage.getItem(key);
  if (cache && cache.key === key && cache.raw === raw) return cache.list;
  let list: string[] = EMPTY;
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    list = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, MAX) : EMPTY;
  } catch { list = EMPTY; }
  cache = { key, raw, list };
  return list;
}

function write(userId: string, list: string[]) {
  localStorage.setItem(keyOf(userId), JSON.stringify(list.slice(0, MAX)));
  window.dispatchEvent(new Event(EVENT));
}

export function addSearch(userId: string, q: string) {
  const term = q.trim();
  if (!term) return;
  write(userId, [term, ...read(userId).filter((x) => x.toLowerCase() !== term.toLowerCase())]);
}
export const removeSearch = (userId: string, q: string) => write(userId, read(userId).filter((x) => x !== q));
export const clearSearches = (userId: string) => write(userId, []);

const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener("storage", cb); };
};

export function useSearchHistory(userId: string): string[] {
  return useSyncExternalStore(subscribe, () => read(userId), () => EMPTY);
}
