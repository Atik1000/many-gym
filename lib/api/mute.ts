"use client";

/**
 * Mute — hide one person's Posts and/or Moments from the signed-in viewer, without unfollowing them.
 *
 * `GET /users/{user_id}/mute/` loads the two switches (both `false` for someone never muted) and
 * `PATCH /users/{user_id}/mute/` saves whichever were sent, answering with both. The same routes exist under
 * `/auth/`. The setting is the viewer's own and the other person is never told.
 *
 * Hand-written: these routes are newer than the OpenAPI document `endpoints.ts` is generated from.
 */
import { firstAvailable } from "./fallback";
import { request } from "./http";

export type MuteSettings = { posts: boolean; moments: boolean };

const read = (raw: unknown): MuteSettings => {
  const o = (raw ?? {}) as Record<string, unknown>;
  return { posts: o.posts === true, moments: o.moments === true };
};

const call = (method: "GET" | "PATCH", userId: string, body?: Partial<MuteSettings>) => {
  const u = encodeURIComponent(userId);
  return firstAvailable<unknown>("mute", [
    { path: `${method} /users/{user_id}/mute/`, call: () => request(method, `/api/v1/users/${u}/mute/`, body ? { body } : {}) },
    { path: `${method} /auth/{user_id}/mute/`, call: () => request(method, `/api/v1/auth/${u}/mute/`, body ? { body } : {}) },
  ]).then(read);
};

export const getMute = (userId: string) => call("GET", userId);

/** Send only the switch that changed; the answer carries both as saved. */
export const setMute = (userId: string, patch: Partial<MuteSettings>) => call("PATCH", userId, patch);

/**
 * Fired on `window` once someone's mute settings have been changed, so feeds and the moments tray re-read
 * without (or with) their content. Announced when the sheet closes rather than per switch: the refresh
 * replaces the very post the sheet may have been opened from.
 */
export const MUTE_EVENT = "manygym:mute";
export type MuteChange = { userId: string; settings: MuteSettings };

export const announceMute = (change: MuteChange) =>
  typeof window !== "undefined" && window.dispatchEvent(new CustomEvent<MuteChange>(MUTE_EVENT, { detail: change }));

export function onMuteChange(cb: (change: MuteChange) => void): () => void {
  const on = (e: Event) => cb((e as CustomEvent<MuteChange>).detail);
  window.addEventListener(MUTE_EVENT, on);
  return () => window.removeEventListener(MUTE_EVENT, on);
}
