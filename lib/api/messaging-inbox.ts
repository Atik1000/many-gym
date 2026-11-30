"use client";

/**
 * Inbox organisation, blocking and the unread badge — routes newer than the committed OpenAPI document:
 *
 *   GET    /messaging/conversations/?container=…               — one container: inbox | requests | archived | spam
 *   GET    /messaging/conversations/{id}/                      — one conversation, with the viewer's flags
 *   POST   /messaging/conversations/{id}/move/                 — to inbox, archived or spam (never into requests)
 *   POST   /messaging/conversations/{id}/accept-request/       — a message request becomes an inbox chat
 *   POST   /messaging/conversations/{id}/block-messages/       — stop receiving this person's messages
 *   DELETE /messaging/conversations/{id}/block-messages/       — start again
 *   GET    /messaging/unread-count/                            — inbox conversations with something new
 *
 * Archived, spam and requests still receive messages, they just never notify. A first message from someone
 * who neither follows nor is followed by the person lands in requests. "Block messages" is not a block: the
 * other side can still write and still see the profile; their messages simply never arrive.
 */
import { firstAvailable } from "./fallback";
import { request } from "./http";

export type Container = "inbox" | "requests" | "archived" | "spam";
export const CONTAINERS: { id: Container; label: string }[] = [
  { id: "inbox", label: "Inbox" },
  { id: "requests", label: "Requests" },
  { id: "archived", label: "Archived" },
  { id: "spam", label: "Spam" },
];

export const listConversations = (q: { container: Container; gymId?: string | null; deviceId?: string; limit?: number }) =>
  request<unknown[]>("GET", "/api/v1/messaging/conversations/", {
    query: { container: q.container, gym_id: q.gymId ?? undefined, device_id: q.deviceId, limit: q.limit ?? 100 },
  });

export const conversationDetail = (id: string, q: { gymId?: string | null; deviceId?: string } = {}) =>
  request<unknown>("GET", `/api/v1/messaging/conversations/${encodeURIComponent(id)}/`, { query: { gym_id: q.gymId ?? undefined, device_id: q.deviceId } });

export const moveConversation = (id: string, container: Exclude<Container, "requests">, gymId?: string | null) => {
  const opts = { body: { container }, query: { gym_id: gymId ?? undefined } };
  return firstAvailable("messaging:move", [
    { path: "POST /messaging/conversations/{id}/move/", call: () => request<{ container: Container }>("POST", `/api/v1/messaging/conversations/${encodeURIComponent(id)}/move/`, opts) },
    { path: "PATCH /messaging/conversations/{id}/container/", call: () => request<{ container: Container }>("PATCH", `/api/v1/messaging/conversations/${encodeURIComponent(id)}/container/`, opts) },
  ]);
};

export const acceptRequest = (id: string) =>
  request<{ container: Container }>("POST", `/api/v1/messaging/conversations/${encodeURIComponent(id)}/accept-request/`, { body: {} });

export const blockMessages = (id: string) =>
  request<{ is_message_blocked_by_me: boolean }>("POST", `/api/v1/messaging/conversations/${encodeURIComponent(id)}/block-messages/`, { body: {} });

export const unblockMessages = (id: string) =>
  request<{ is_message_blocked_by_me: boolean }>("DELETE", `/api/v1/messaging/conversations/${encodeURIComponent(id)}/block-messages/`);

export type UnreadCount = { unread_conversations_count: number; browser_tab_title?: string; pin_locked?: boolean };

export const unreadCount = (q: { gymId?: string | null; deviceId?: string } = {}) =>
  request<UnreadCount>("GET", "/api/v1/messaging/unread-count/", { query: { gym_id: q.gymId ?? undefined, device_id: q.deviceId } });

// ---------------------------------------------------------------- the badge, shared app-wide

/**
 * How many inbox conversations have something new. Written by the messaging engine (the chat box or the
 * Messages page, whichever is mounted) and read by the top bar's Messages tab and the browser tab title.
 */
let unread = 0;
const UNREAD_EVENT = "manygym:unread-conversations";

export function setUnreadConversations(n: number) {
  const next = Math.max(0, Math.floor(Number(n) || 0));
  if (next === unread) return;
  unread = next;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(UNREAD_EVENT));
}

export const readUnreadConversations = () => unread;
export const subscribeUnreadConversations = (cb: () => void) => {
  window.addEventListener(UNREAD_EVENT, cb);
  return () => window.removeEventListener(UNREAD_EVENT, cb);
};
