"use client";

/**
 * Searching end-to-end encrypted chats without the server reading them.
 *
 *   POST /messaging/messages/search/  — find chats whose messages carry every one of a set of blinded tokens
 *   POST /messaging/search/index/     — attach blinded tokens to messages this browser has decrypted
 *   (send)  `search_tokens`           — the same tokens, attached to a message as it is sent
 *
 * A token is HMAC-SHA256(search key, "ManyGym-Search-v1|" + term), as hex. The search key is the person's own
 * 32 random bytes, made with their backup key and stored in the same recovery-code bundle (e2ee.ts), so every
 * device they restore on makes the same tokens. Without it the server holds tokens it can't reverse and
 * can't link to the words.
 *
 * Terms are each word (Unicode letters and digits, NFKC, lower-cased) plus its prefixes from 2 letters, so
 * typing "hel" finds "hello". A query word becomes one token, and every query word must match
 * (`match_mode: "all"`). Matched messages come back encrypted and are decrypted here for the snippet.
 */
import { request } from "./http";

const TERM_MIN = 2;
/** Longer words are indexed and searched by their first 24 characters. */
const TERM_MAX = 24;
/** The API's per-message cap. */
const TOKENS_MAX = 200;
const INDEX_BATCH = 100;
const enc = new TextEncoder();

const keyCache = new Map<string, Promise<CryptoKey>>();
function hmacKey(searchKeyB64: string) {
  let k = keyCache.get(searchKeyB64);
  if (!k) {
    const raw = Uint8Array.from(atob(searchKeyB64), (c) => c.charCodeAt(0));
    k = crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    keyCache.set(searchKeyB64, k);
  }
  return k;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function blind(searchKeyB64: string, term: string) {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(searchKeyB64), enc.encode(`ManyGym-Search-v1|${term}`));
  return hex(sig);
}

/** Words of a text, normalised the same way for indexing and for searching. */
export function wordsOf(text: string): string[] {
  const words = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words.filter((w) => [...w].length >= TERM_MIN).map((w) => [...w].slice(0, TERM_MAX).join("")))];
}

/** Every term a message is findable by: whole words first (so they survive the cap), then their prefixes. */
function termsOf(text: string): string[] {
  const words = wordsOf(text);
  const terms = new Set(words);
  for (const w of words) {
    const chars = [...w];
    for (let n = chars.length - 1; n >= TERM_MIN && terms.size < TOKENS_MAX; n--) terms.add(chars.slice(0, n).join(""));
  }
  return [...terms].slice(0, TOKENS_MAX);
}

/** The `search_tokens` for a message's text, or none when it has no searchable words. */
export async function tokensForMessage(text: string, searchKeyB64: string): Promise<string[]> {
  return Promise.all(termsOf(text).map((t) => blind(searchKeyB64, t)));
}

/** One token per query word (at most 20, the API's limit). */
export async function tokensForQuery(query: string, searchKeyB64: string): Promise<string[]> {
  return Promise.all(wordsOf(query).slice(0, 20).map((t) => blind(searchKeyB64, t)));
}

// ---------------------------------------------------------------- indexing what this browser decrypted

const indexedKey = (userId: string) => `manygym.search.indexed.v1:${userId}`;
const INDEXED_KEEP = 5000;

function indexedIds(userId: string): string[] {
  try {
    const raw = localStorage.getItem(indexedKey(userId));
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function rememberIndexed(userId: string, ids: string[]) {
  try {
    const all = [...indexedIds(userId), ...ids];
    localStorage.setItem(indexedKey(userId), JSON.stringify(all.slice(-INDEXED_KEEP)));
  } catch {
    /* storage unavailable: the server is simply sent these again next time */
  }
}

export type Indexable = { id: string; text: string };

/**
 * Collects decrypted messages and sends their tokens in batches a moment later, once per message per browser.
 * Fire-and-forget: if indexing fails the chat still works and those messages are tried again next time.
 */
export function createIndexer(userId: string, searchKey: () => string | null, gymId: () => string | null) {
  const queue = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let done = new Set(indexedIds(userId));

  const flush = async () => {
    timer = null;
    const key = searchKey();
    if (!key || !queue.size) return;
    const batch = [...queue].slice(0, INDEX_BATCH);
    batch.forEach(([id]) => queue.delete(id));
    try {
      const items = (await Promise.all(batch.map(async ([id, text]) => ({ message_id: id, tokens: await tokensForMessage(text, key) }))))
        .filter((i) => i.tokens.length);
      if (items.length) await request<unknown>("POST", "/api/v1/messaging/search/index/", { body: { items, gym_id: gymId() ?? undefined } });
      const ids = batch.map(([id]) => id);
      ids.forEach((id) => done.add(id));
      rememberIndexed(userId, ids);
    } catch {
      /* not marked as done, so a later visit tries again */
    }
    if (queue.size) timer = setTimeout(() => void flush(), 300);
  };

  return {
    add(items: Indexable[]) {
      if (!userId) return;
      for (const i of items) if (i.id && !i.id.startsWith("tmp-") && i.text.trim() && !done.has(i.id)) queue.set(i.id, i.text);
      if (queue.size && !timer) timer = setTimeout(() => void flush(), 1500);
    },
    /** Marks messages as indexed without sending anything: they went out with `search_tokens` already. */
    markSent(ids: string[]) {
      const fresh = ids.filter((id) => id && !done.has(id));
      if (!fresh.length) return;
      fresh.forEach((id) => done.add(id));
      rememberIndexed(userId, fresh);
    },
    reset() {
      queue.clear();
      done = new Set(indexedIds(userId));
    },
  };
}

// ---------------------------------------------------------------- search

export type SearchHit = {
  /** The conversation row as the server returned it, for the caller to map. */
  conversation: Record<string, unknown>;
  conversationId: string;
  /** Matched messages as stored (still encrypted), newest first. */
  matches: Record<string, unknown>[];
  /** How many messages matched, when the server says; otherwise the number returned. */
  total: number;
};

const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);

/**
 * `POST /messaging/messages/search/`. The response is grouped by chat; its schema isn't published, so this
 * reads the usual names for the list, the conversation and the matched messages.
 */
export async function searchMessages(tokens: string[], opts: { gymId?: string | null; limit?: number; signal?: AbortSignal } = {}): Promise<SearchHit[]> {
  if (!tokens.length) return [];
  const raw = await request<unknown>("POST", "/api/v1/messaging/messages/search/", {
    body: { tokens, match_mode: "all", limit: opts.limit ?? 20, matches_per_chat: 5, gym_id: opts.gymId ?? undefined },
    signal: opts.signal,
  });
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const groups = Array.isArray(raw) ? arr(raw) : arr(o.results ?? o.conversations ?? o.chats ?? o.data);
  return groups.map((g) => {
    const conv = (g.conversation && typeof g.conversation === "object" ? g.conversation : g) as Record<string, unknown>;
    const matches = arr(g.matches ?? g.matched_messages ?? g.messages ?? g.results);
    const id = String(g.conversation_id ?? conv.id ?? conv.conversation_id ?? "");
    const total = Number(g.match_count ?? g.total_matches ?? g.count ?? matches.length) || matches.length;
    return { conversation: conv, conversationId: id, matches, total };
  }).filter((h) => h.conversationId);
}
