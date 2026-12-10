"use client";

/**
 * The messaging engine behind both the Messages page and the floating chat box — the full `/messaging/*`
 * surface, real-time over WebSocket with a REST fallback.
 *
 * Live delivery, typing indicators and read receipts ride the socket in `lib/api/messaging-socket.ts`; message
 * history, conversation creation and key registration use the REST endpoints. Messages are end-to-end
 * encrypted (`lib/api/e2ee.ts`): the server stores ciphertext only, so anything written by a client on a
 * different scheme shows as locked rather than being guessed at.
 *
 * When the socket is down, sending falls back to `POST /conversations/{id}/messages/` and Refresh reloads
 * history — so chat keeps working, just without the live updates.
 *
 * **Two inboxes.** A person has their own conversations (`user_to_user`, and `user_to_gym` where they wrote to
 * a gym); a gym has its conversations with people. An account acting for a gym can switch between the two;
 * an account with no gym only has the personal one.
 *
 * **Keys.** Nobody can be written to until their browser has published a key, so the device is registered as
 * soon as this mounts — and because the chat box is on every page, simply being signed in is enough.
 *
 * **History on every device.** Messages are sent in the v2 envelope format (see `lib/api/e2ee.ts`): wrapped for
 * the other side's devices and backup key, and for this device and the person's own backup key. The backup key
 * is protected by a 5-digit Pin Code — `keyState` says whether this browser still needs it set ("setup") or
 * entered ("restore"). The Pin Code is set once, reset only through Forgot Pin Code (mail OTP), and must be
 * entered on each device every 30 days: until it is, the server holds back person-to-person messages and
 * releases them all when it is entered (`pin_activated`).
 *
 * **Containers.** Inbox, Requests, Archived and Spam (`lib/api/messaging-inbox.ts`). Only the inbox notifies
 * or counts towards the badge; a first message from a stranger lands in Requests.
 *
 * **Attachments** travel inside the encrypted plaintext (`./attachments.ts`) and are always sent over REST, so a
 * size refusal comes back as an error rather than a dropped socket frame.
 *
 * Only one instance should be mounted at a time (each owns a socket): the chat box steps aside on `/messages`.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/components/AuthProvider";
import { asArray } from "@/lib/api/adapters";
import * as api from "@/lib/api/endpoints";
import { ApiError, currentGymId } from "@/lib/api/http";
import {
  authProofFor, createMaster, deviceKeys, isEnvelope, isX25519Public, loadMaster, open as openMessage, openBackup, openEnvelope, publicBundle,
  saveMaster, sealBackup, sealFor, supported, type MasterKey, type Reader,
} from "@/lib/api/e2ee";
import { PIN_SESSION_DAYS, backupStatus, forgotPin, messageHistory, resetPin, saveBackup, verifyPin, verifyResetOtp, type BackupStatus } from "@/lib/api/messaging-keys";
import {
  acceptRequest, blockMessages, conversationDetail, deleteConversation, listConversations, moveConversation, readUnreadConversations, setUnreadConversations, subscribeUnreadConversations,
  unblockMessages, unreadCount, CONTAINERS, type Container,
} from "@/lib/api/messaging-inbox";
import { unblockUser } from "@/lib/api/user-settings";
import { createIndexer, searchMessages, tokensForMessage, tokensForQuery, wordsOf } from "@/lib/api/message-search";
import { MessagingSocket, type ServerEvent, type SocketStatus, type WireMessage } from "@/lib/api/messaging-socket";
import { packAttachment, prepareAttachment, unpackMessage, type Attachment } from "./attachments";

export type Conversation = {
  id: string; title: string; sub: string; unread: number; avatarUrl?: string; lastAt?: string; targetUserId?: string; targetGymId?: string;
  container?: Container;
  /** Held back by the server until this device enters the Pin Code. */
  pinLocked?: boolean;
  /** False when I blocked them or their account is deactivated — `disabledReason` replaces the composer. */
  canMessage?: boolean;
  canViewProfile?: boolean;
  blockedByMe?: boolean;
  /** "Block messages": their messages never arrive, but they can still write and I can still reply. */
  messageBlockedByMe?: boolean;
  deactivated?: boolean;
  disabledReason?: string;
};
export type Scope = "personal" | "gym";
/** The moment a message is a reply to (`nonce: "moment_reply"`): enough to show what was replied to. */
export type MomentReply = { momentId: string; mediaUrl: string; thumbnailUrl: string; caption: string };
export type Message = { id: string; mine: boolean; at: string; text: string | null; locked: boolean; read?: boolean; pending?: boolean; moment?: MomentReply; attachment?: Attachment };

/**
 * A reply to a moment reaches the chat as a message the **server** wrote, so it is not encrypted to anyone:
 * `nonce` is the literal `moment_reply` and `ciphertext` is base64 JSON describing the moment and the text
 * (which is also in `message`). Read here instead of being handed to the decryptor, which would report it as
 * unreadable. Null for any other message.
 */
export function momentReplyOf(r: { ciphertext?: unknown; nonce?: unknown; message?: unknown }): { text: string; moment: MomentReply } | null {
  if (r.nonce !== "moment_reply") return null;
  let o: Record<string, unknown> = {};
  try {
    const bytes = Uint8Array.from(atob(String(r.ciphertext ?? "")), (c) => c.charCodeAt(0));
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (parsed && typeof parsed === "object") o = parsed as Record<string, unknown>;
  } catch { /* the plain `message` still carries the text */ }
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    text: s(r.message) || s(o.message),
    moment: { momentId: s(o.moment_id) || s(o.story_id), mediaUrl: s(o.media_url), thumbnailUrl: s(o.thumbnail_url), caption: s(o.caption) },
  };
}
/** One chat in the message-text search results, with the matched messages decrypted for the snippet. */
export type SearchResult = { conversation: Conversation; total: number; hits: { id: string; text: string | null; at: string; mine: boolean }[] };

const str = (v: unknown) => (v == null ? "" : String(v));
const flag = (a: unknown, b: unknown, fallback: boolean) => (typeof a === "boolean" ? a : typeof b === "boolean" ? b : fallback);

function toConversation(raw: unknown, meId: string): Conversation {
  const o = (raw ?? {}) as Record<string, unknown>;
  const parts = asArray<Record<string, unknown>>(o.participants);
  const other = parts.find((p) => str(p.user_id ?? p.id) !== meId) ?? parts[0] ?? {};
  const op = (o.other_party ?? {}) as Record<string, unknown>;
  const fullNameOf = (x: Record<string, unknown>) => str(x.full_name) || `${str(x.first_name)} ${str(x.last_name)}`.trim();
  return {
    id: str(o.id ?? o.conversation_id),
    title:
      str(op.name) || fullNameOf(op) || str(o.title ?? o.name) || str(other.user_full_name) || fullNameOf(other) ||
      str(other.display_name ?? other.name ?? other.gym_name ?? op.email ?? other.user_email ?? other.email) ||
      "Conversation",
    // The server can't read messages, so its preview is a fixed "🔒 Encrypted Message" unless it is
    // something it does know (a reply to a moment). Only the second kind says anything.
    sub: /encrypted message/i.test(str(o.last_message_preview)) ? "" : str(o.last_message_preview),
    avatarUrl: str(op.avatar_url ?? op.profile_picture_url ?? other.avatar_url ?? other.profile_picture_url) || undefined,
    lastAt: str(o.last_message_at) || undefined,
    unread: Number(o.unread_count ?? other.unread_count ?? 0) || 0,
    targetUserId: str(op.user_id ?? (op.type === "user" ? op.id : undefined) ?? other.user_id) || undefined,
    targetGymId: str((op.type === "gym" ? op.id : undefined) ?? other.gym_id) || undefined,
    container: (["inbox", "requests", "archived", "spam"] as const).find((k) => k === str(o.container)),
    pinLocked: o.pin_locked === true,
    canMessage: flag(o.can_send_message, op.can_send_message, true),
    canViewProfile: flag(o.can_view_profile, op.can_view_profile, true),
    blockedByMe: flag(o.is_blocked_by_me, op.is_blocked_by_me, false),
    messageBlockedByMe: flag(o.is_message_blocked_by_me, op.is_message_blocked_by_me, false),
    deactivated: flag(o.is_other_user_deactivated, op.is_deactivated, false),
    disabledReason: str(o.disabled_reason ?? op.disabled_reason) || undefined,
  };
}

export type KeyState = "unknown" | "setup" | "restore" | "ready";

/**
 * Everyone a message to this bundle's owner must be readable by: each registered device (by device id) and,
 * for a person, their backup key as `backup:<user_id>`.
 */
function bundleReaders(bundle: unknown, userId?: string): Reader[] {
  const o = (bundle ?? {}) as { devices?: unknown; backup_key?: { backup_public_key?: unknown } | null };
  const devices = Array.isArray(bundle) ? (bundle as unknown[]) : asArray<unknown>(o.devices);
  const out: Reader[] = devices
    .map((d) => d as { device_id?: unknown; identity_key?: unknown })
    .filter((d) => str(d.device_id) && isX25519Public(d.identity_key))
    .map((d) => ({ id: str(d.device_id), publicKey: str(d.identity_key) }));
  const backup = o.backup_key?.backup_public_key;
  if (userId && !Array.isArray(bundle) && isX25519Public(backup)) out.push({ id: `backup:${userId}`, publicKey: backup });
  return out;
}

/**
 * The server returns `{user_id|gym_id, devices:[{identity_key,…}]}`. A user can have several registered
 * devices (old browsers, other sessions); pick the most recently registered one whose identity key is a
 * valid 32-byte X25519 public key, so a stale or malformed entry doesn't break encryption. Only used to
 * read v1 messages, which were keyed to one identity.
 */
function bundleIdentityKey(bundle: unknown): string | null {
  // The schema documents a bare array of device bundles; the server has been seen answering
  // `{user_id|gym_id, devices: [...]}`. Read whichever arrives.
  const devices = Array.isArray(bundle)
    ? (bundle as Array<{ identity_key?: string }>)
    : asArray<{ identity_key?: string }>((bundle as { devices?: unknown } | null | undefined)?.devices);
  for (let i = devices.length - 1; i >= 0; i--) {
    const key = str(devices[i]?.identity_key);
    if (!key) continue;
    try {
      if (atob(key).length === 32) return key; // raw X25519 public key is 32 bytes
    } catch {
      /* not valid base64 — skip */
    }
  }
  return null;
}

/** Which account + gym this browser's key was last published for, so each page load doesn't publish it again. */
let publishedFor = "";

/** `readQuery`: honour `?user=<id>` in the address bar (the Messages page does; the chat box doesn't). */
export function useMessaging({ readQuery = false }: { readQuery?: boolean } = {}) {
  const toast = useToast();
  const { me } = useAuth();
  const gymId = currentGymId();
  const meId = me?.userId ?? "";
  // Which inbox is showing. An account with no gym only has the personal one.
  const [choice, setChoice] = useState<Scope | null>(null);
  const scope: Scope = !gymId ? "personal" : choice ?? "gym";
  /** The gym this inbox belongs to — null for the personal inbox, even while the session acts for a gym. */
  const scopeGym = scope === "gym" ? gymId : null;
  const scopeGymRef = useRef<string | null>(scopeGym);
  useEffect(() => { scopeGymRef.current = scopeGym; }, [scopeGym]);
  /** `?user=<id>` — someone to open a personal conversation with, once the personal inbox has loaded. */
  const [wanted, setWanted] = useState<string | null>(null);
  const [startProblem, setStartProblem] = useState("");
  const lastListReload = useRef(0);

  const [list, setList] = useState<Conversation[]>([]);
  /** Which container of the inbox is showing. */
  const [container, setContainer] = useState<Container>("inbox");
  /** This browser's device id: the 30-day Pin Code session is tracked per device. Null until read (or unsupported). */
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const deviceIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!supported()) return;
    let live = true;
    void deviceKeys().then((d) => { if (live) { deviceIdRef.current = d.deviceId; setDeviceId(d.deviceId); } }).catch(() => null);
    return () => { live = false; };
  }, []);
  /** Calls wait for the device id, so a Pin Code session isn't judged against the bare token. */
  const deviceReady = !!deviceId || !supported();
  const did = deviceId ?? undefined;
  const [loading, setLoading] = useState(true);
  const [listScope, setListScope] = useState<Scope | null>(null); // which inbox `list` currently holds
  const [active, setActive] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [peerKey, setPeerKey] = useState<string | null>(null);
  /** Who a message in the open conversation must be readable by on the other side (v2). */
  const [peerReaders, setPeerReaders] = useState<Reader[]>([]);
  /** The other person's backup key, for Compare keys. */
  const [peerBackupKey, setPeerBackupKey] = useState<string | null>(null);
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  /** The open conversation has messages older than the ones loaded (history loads newest first). */
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [master, setMaster] = useState<MasterKey | null>(null);
  const [registered, setRegistered] = useState(false);
  const [starting, setStarting] = useState(false);
  const [status, setStatus] = useState<SocketStatus>("closed");
  const [peerTyping, setPeerTyping] = useState(false);

  // Refs the socket callbacks read without re-subscribing.
  const socketRef = useRef<MessagingSocket | null>(null);
  const activeRef = useRef<Conversation | null>(null);
  const peerKeyRef = useRef<string | null>(null);
  const peerReadersRef = useRef<Reader[]>([]);
  /** The gym's other devices (staff browsers), so a reply sent as the gym stays readable to them. */
  const gymReadersRef = useRef<Reader[]>([]);
  const pendingRef = useRef<string[]>([]); // optimistic temp ids awaiting their ack
  /** Attachments in flight over REST, by ciphertext → temp id, so our own socket echo can't duplicate them. */
  const restPendingRef = useRef<Map<string, string>>(new Map());
  const seenRef = useRef<Set<string>>(new Set());
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSentRef = useRef(0);
  // Mirror the latest state into refs so the socket's event callbacks read current values.
  // (The synchronous flows also set these directly where ordering matters.)
  useEffect(() => { activeRef.current = active; }, [active]);
  useEffect(() => { peerKeyRef.current = peerKey; }, [peerKey]);
  useEffect(() => { peerReadersRef.current = peerReaders; }, [peerReaders]);

  /**
   * Opens a stored or live message: v2 with this device or the restored backup key, v1 with the peer's identity
   * key. `text` is what to show and search; a file sent with it comes back as `attachment`.
   */
  const decode = useCallback(async (r: { ciphertext?: unknown; nonce?: unknown; encrypted_keys?: unknown; message?: unknown }, legacyPeer: string | null) => {
    const reply = momentReplyOf(r);
    if (reply) return { text: reply.text };
    const cipher = str(r.ciphertext);
    const nonce = str(r.nonce);
    if (!cipher || !nonce) return { text: null };
    // An uploaded file downloads through the inbox it was read in.
    const gym = scopeGymRef.current;
    if (isEnvelope(r.encrypted_keys)) return unpackMessage(await openEnvelope(cipher, nonce, r.encrypted_keys, meId), gym);
    return unpackMessage(legacyPeer ? await openMessage(cipher, nonce, legacyPeer) : null, gym);
  }, [meId]);

  // ---- message search: tokens for what this browser decrypts, kept per person and inbox ----
  const masterRef = useRef<MasterKey | null>(null);
  useEffect(() => { masterRef.current = master; }, [master]);
  const indexerRef = useRef<ReturnType<typeof createIndexer> | null>(null);
  useEffect(() => {
    indexerRef.current = meId ? createIndexer(meId, () => masterRef.current?.searchKey ?? null, () => scopeGymRef.current) : null;
  }, [meId, scopeGym]);
  const index = (items: { id: string; text: string | null }[]) =>
    indexerRef.current?.add(items.filter((i): i is { id: string; text: string } => !!i.text));

  /** The badge: inbox conversations with something new (the server's count; archived, spam and requests never count). */
  const inboxUnreadRef = useRef<number | null>(null);
  const refreshUnread = useCallback(async () => {
    if (!deviceReady) return;
    try { setUnreadConversations((await unreadCount({ gymId: scopeGym, deviceId: did })).unread_conversations_count); }
    // A deployment without the count: inbox conversations with something new, as last loaded.
    catch { if (inboxUnreadRef.current !== null) setUnreadConversations(inboxUnreadRef.current); }
  }, [scopeGym, did, deviceReady]);

  const loadList = useCallback(async () => {
    if (!deviceReady) return;
    setLoading(true);
    try {
      const rows = await listConversations({ container, gymId: scopeGym, deviceId: did });
      const mapped = asArray<unknown>(rows).map((r) => toConversation(r, meId));
      // The personal inbox must not show a gym's conversations with its members (and vice versa), even if a
      // deployment answers from the token's gym context regardless of `gym_id`.
      const kindOf = (r: unknown) => str((r as { conversation_type?: unknown })?.conversation_type);
      const raw = asArray<unknown>(rows);
      const shown = mapped.filter((c, i) => {
        if (scopeGym) return true;
        const ownGymSide = kindOf(raw[i]) !== "user_to_user" && !c.targetGymId && !!gymId;
        return !ownGymSide;
      // A deployment without containers ignores `container` and has no such field: everything is the inbox.
      }).filter((c) => (c.container ?? "inbox") === container);
      setList(shown);
      if (container === "inbox") inboxUnreadRef.current = shown.filter((c) => c.unread > 0).length;
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't load conversations");
      setList([]);
    } finally {
      setLoading(false);
      setListScope(scopeGym ? "gym" : "personal");
    }
    void refreshUnread();
  }, [scopeGym, gymId, meId, toast, container, did, deviceReady, refreshUnread]);

  useEffect(() => {
    void Promise.resolve().then(loadList);
  }, [loadList]);
  const reloadRef = useRef<() => Promise<void>>(async () => undefined);
  /** Set once `openConversation` exists, below. */
  const afterPinRef = useRef<() => Promise<void>>(async () => undefined);
  useEffect(() => { reloadRef.current = loadList; }, [loadList]);

  // ---- live incoming message: decrypt and place it ----
  const placeIncoming = useCallback(
    async (wire: WireMessage, bump: boolean) => {
      const cid = str(wire.conversation_id);
      const id = str(wire.id);
      if (id && seenRef.current.has(id)) return;
      const cur = activeRef.current;
      const mine = str(wire.sender_user_id) === meId && str(wire.sender_user_id) !== "";

      if (cur && cid === cur.id) {
        // Decrypt against the other party's identity key (for our own echo, that's the peer too).
        const { text, attachment } = await decode(wire, peerKeyRef.current);
        if (id) seenRef.current.add(id);
        const restTmp = mine ? restPendingRef.current.get(str(wire.ciphertext)) : undefined;
        if (restTmp) restPendingRef.current.delete(str(wire.ciphertext));
        if (mine && (restTmp || pendingRef.current.length) && masterRef.current) indexerRef.current?.markSent([id]); // sent with its tokens
        else index([{ id, text }]);
        setMessages((prev) => {
          // Our own attachment, echoed before its REST response came back.
          if (restTmp) {
            const i = prev.findIndex((m) => m.id === restTmp);
            if (i >= 0) {
              const next = prev.slice();
              next[i] = { ...next[i], id: id || restTmp, pending: false };
              return next;
            }
          }
          // Reconcile our own optimistic copy if its ack hasn't landed yet.
          if (mine && pendingRef.current.length) {
            const tmp = pendingRef.current.shift()!;
            const i = prev.findIndex((m) => m.id === tmp);
            if (i >= 0) {
              const next = prev.slice();
              next[i] = { ...next[i], id: id || tmp, pending: false };
              return next;
            }
          }
          if (prev.some((m) => m.id === id)) return prev;
          return [...prev, { id: id || crypto.randomUUID(), mine, at: str(wire.sent_at), text, locked: text === null, moment: momentReplyOf(wire)?.moment, attachment }];
        });
        // We're looking at it — tell the server it's read.
        if (!mine) socketRef.current?.markRead(cid);
      } else if (bump && !mine) {
        // Not on screen, but still searchable: messages to more than one device open without the peer's key.
        if (isEnvelope(wire.encrypted_keys)) void decode(wire, null).then(({ text }) => index([{ id, text }]));
        // Not the open conversation: raise its unread badge so the list reflects the new message.
        let known = false;
        setList((l) => {
          known = l.some((c) => c.id === cid);
          return l.map((c) => (c.id === cid ? { ...c, unread: c.unread + 1 } : c));
        });
        // A first message from someone new: the conversation isn't in the list yet. Reload this inbox — the
        // server only returns conversations that belong to it, so nothing from the other inbox leaks in.
        queueMicrotask(() => {
          if (known || Date.now() - lastListReload.current < 3000) return;
          lastListReload.current = Date.now();
          void reloadRef.current();
        });
      }
    },
    [meId, decode],
  );

  const onEvent = useCallback(
    (e: ServerEvent) => {
      switch (e.type) {
        case "new_message":
          void placeIncoming((e as Extract<ServerEvent, { type: "new_message" }>).message, true);
          break;
        case "incoming_notification": {
          const n = e as Extract<ServerEvent, { type: "incoming_notification" }>;
          void placeIncoming(n.message, true);
          if (typeof n.unread_conversations_count === "number") setUnreadConversations(n.unread_conversations_count);
          break;
        }
        case "connection_established": {
          const n = (e as { unread_conversations_count?: unknown }).unread_conversations_count;
          if (typeof n === "number") setUnreadConversations(n);
          break;
        }
        case "unread_count_update": {
          const d = (e as Extract<ServerEvent, { type: "unread_count_update" }>).data;
          if (typeof d?.unread_conversations_count === "number") setUnreadConversations(d.unread_conversations_count);
          if (d?.pin_locked) setBackup((b) => (b && b.has_backup ? { ...b, pin_required: true, pin_session_active: false } : b));
          break;
        }
        case "pin_required": {
          // A person-to-person message came in while this device's Pin Code session is off: it is held back.
          const cid = str((e as { conversation_id?: unknown }).conversation_id);
          setBackup((b) => (b && b.has_backup ? { ...b, pin_required: true, pin_session_active: false } : b));
          let known = false;
          setList((l) => { known = l.some((c) => c.id === cid); return l.map((c) => (c.id === cid ? { ...c, pinLocked: true } : c)); });
          queueMicrotask(() => {
            if (known || Date.now() - lastListReload.current < 3000) return;
            lastListReload.current = Date.now();
            void reloadRef.current();
          });
          break;
        }
        case "pin_activated": {
          // Entered here or on another device with this session: held messages are released — load them.
          const n = (e as { unread_conversations_count?: unknown }).unread_conversations_count;
          if (typeof n === "number") setUnreadConversations(n);
          void afterPinRef.current();
          break;
        }
        case "message_sent_ack": {
          const ack = e as Extract<ServerEvent, { type: "message_sent_ack" }>;
          const tmp = pendingRef.current.shift();
          if (tmp) {
            if (ack.message_id) seenRef.current.add(ack.message_id);
            if (ack.message_id && masterRef.current) indexerRef.current?.markSent([ack.message_id]);
            setMessages((prev) => prev.map((m) => (m.id === tmp ? { ...m, id: ack.message_id || tmp, at: ack.sent_at || m.at, pending: false } : m)));
          }
          break;
        }
        case "typing_indicator": {
          const d = (e as Extract<ServerEvent, { type: "typing_indicator" }>).data;
          const cur = activeRef.current;
          if (!cur || d.conversation_id !== cur.id || d.user_id === meId) break;
          setPeerTyping(d.is_typing);
          if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
          if (d.is_typing) typingTimerRef.current = setTimeout(() => setPeerTyping(false), 4000);
          break;
        }
        case "read_receipt": {
          const d = (e as Extract<ServerEvent, { type: "read_receipt" }>).data;
          const cur = activeRef.current;
          if (!cur || d.conversation_id !== cur.id || d.read_by_user_id === meId) break;
          setMessages((prev) => prev.map((m) => (m.mine ? { ...m, read: true } : m)));
          break;
        }
        case "error":
          // Room-join races produce benign "Unauthorized conversation access." noise; surface real ones only.
          if (!/unauthorized conversation access/i.test(str((e as { message?: string }).message))) {
            toast(str((e as { message?: string }).message) || "Messaging error");
          }
          break;
      }
    },
    [meId, placeIncoming, toast],
  );

  // ---- socket lifecycle ----
  useEffect(() => {
    if (!supported() || !deviceId) return;
    // One connection per inbox: the personal one connects without `gym_id`, so it receives what is sent to
    // the person rather than to the gym they manage. Switching inbox reconnects.
    const sock = new MessagingSocket({ onStatus: setStatus, onEvent }, { gymId: () => scopeGymRef.current, deviceId: () => deviceIdRef.current });
    scopeGymRef.current = scopeGym;
    socketRef.current = sock;
    sock.connect();
    return () => {
      sock.close();
      socketRef.current = null;
    };
    // onEvent is stable except for meId/toast which don't change within a session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeGym, deviceId]);

  // Switching inbox leaves whatever conversation was open behind.
  useEffect(() => {
    void Promise.resolve().then(() => {
      setActive(null);
      activeRef.current = null;
      setMessages([]);
      setPeerKey(null);
      peerKeyRef.current = null;
      setStartProblem("");
    });
  }, [scope]);

  // Keep the socket's event handler current (it captured meId/peerKey) without tearing down the connection.
  useEffect(() => {
    socketRef.current?.setHandlers({ onEvent, onStatus: setStatus });
  }, [onEvent]);

  /**
   * Publishes this browser's public key bundle so other people can message it. The person's own key is always
   * registered — with or without a gym — and the gym's as well when the session acts for one.
   */
  const registerDevice = useCallback(async (quiet = false) => {
    if (!supported()) {
      if (!quiet) toast("This browser can't do end-to-end encryption");
      return;
    }
    const who = `${meId}:${gymId ?? ""}`;
    if (quiet && publishedFor === who) { setRegistered(true); return; }
    if (!quiet) setBusy(true);
    try {
      const b = await publicBundle();
      await api.messagingKeysRegisterCreate({ ...b, device_name: "Admin panel" });
      if (gymId) {
        await api
          .messagingKeysGymRegisterCreate({ ...b, device_name: "Admin panel", gym_id: gymId })
          .catch(() => null); // only a gym owner may register the gym bundle
      }
      setRegistered(true);
      publishedFor = who;
      if (!quiet) toast("This device can now receive encrypted messages");
    } catch (e) {
      // Left unregistered, the button stays available to try again.
      if (!quiet) toast(e instanceof ApiError ? e.message : "Couldn't register this device");
    } finally {
      if (!quiet) setBusy(false);
    }
  }, [gymId, meId, toast]);

  // Opening Messages is what makes someone reachable: without a published key nobody can encrypt to them,
  // and "press Register first" is a step two people starting a chat would both have to know about.
  useEffect(() => {
    if (!meId) return;
    void Promise.resolve().then(() => registerDevice(true));
  }, [meId, registerDevice]);

  // ---- Pin Code / backup key ----
  const loadBackup = useCallback(async () => {
    if (!meId || !supported() || !deviceId) return;
    setMaster(loadMaster(meId));
    try { setBackup(await backupStatus(deviceId)); } catch { /* leave it unknown: no prompt rather than a wrong one */ }
  }, [meId, deviceId]);
  useEffect(() => { void Promise.resolve().then(loadBackup); }, [loadBackup]);

  // The session ends on the server at `pin_session_expires_at`, with nothing sent to say so: ask again at
  // that moment, and whenever the tab comes back (a laptop can sleep straight through it).
  const expiresAt = backup?.pin_session_active ? backup.pin_session_expires_at ?? null : null;
  useEffect(() => {
    const onVisible = () => { if (!document.hidden) void loadBackup(); };
    document.addEventListener("visibilitychange", onVisible);
    const ms = expiresAt ? new Date(expiresAt).getTime() - Date.now() : NaN;
    // setTimeout can't count past ~24.8 days; a longer wait is re-armed by the next status read.
    const timer = Number.isFinite(ms) ? setTimeout(() => void loadBackup(), Math.min(Math.max(ms, 0) + 1000, 2_000_000_000)) : null;
    return () => { document.removeEventListener("visibilitychange", onVisible); if (timer) clearTimeout(timer); };
  }, [expiresAt, loadBackup]);
  /** Days one device stays unlocked after its Pin Code is entered. */
  const pinDays = backup?.pin_session_lifetime_days || PIN_SESSION_DAYS;

  /** This device's 30-day Pin Code session has run out (or never started): new messages are held back. */
  const pinLocked = !!backup?.has_backup && !!backup.pin_required;
  const keyState: KeyState = !backup ? "unknown"
    : !backup.has_backup ? "setup"
      : pinLocked || !master || master.publicKey !== backup.backup_public_key ? "restore"
        : "ready";
  /** This browser holds the key the current Pin Code protects, so a reset can keep history readable everywhere. */
  const holdsBackupKey = !!master && !!backup?.backup_public_key && master.publicKey === backup.backup_public_key;

  /** After a Pin Code is set, entered or reset: re-read the status, the inbox (held messages are released) and the open chat. */
  const afterPin = () => afterPinRef.current();

  /** Sets the Pin Code — once. Keeps this browser's backup key if it has one, otherwise makes it. */
  const setupCode = async (code: string) => {
    const m = loadMaster(meId) || (await createMaster());
    await saveBackup(await sealBackup(m, code), did);
    saveMaster(meId, m);
    setMaster(m);
    await afterPin();
  };

  /** Enters the Pin Code: proves it, takes the backup key back, and starts this device's 30-day session. */
  const restoreCode = async (code: string) => {
    const st = backup ?? (await backupStatus(did));
    if (!st.salt || !st.kdf_iterations) throw new Error("This Pin Code backup can't be opened here.");
    const r = await verifyPin(await authProofFor(code, st.salt, st.kdf_iterations), did);
    const m = await openBackup(r.encrypted_key_bundle, r.nonce, r.salt || st.salt, r.kdf_iterations || st.kdf_iterations, code);
    saveMaster(meId, m);
    setMaster(m);
    await afterPin();
  };

  /** Forgot Pin Code, step 1: mails a one-time code; returns the masked address. */
  const requestPinReset = async () => (await forgotPin()).email;
  /** Step 2: checks the mailed code before a new Pin Code is asked for. */
  const checkResetOtp = async (otp: string) => { await verifyResetOtp(otp.trim()); };
  /**
   * Step 3: the new Pin Code. Seals the same backup key when this browser has it, so history stays readable
   * on every device; otherwise a new key, and older messages stay readable only where they already are.
   */
  const finishPinReset = async (otp: string, code: string) => {
    const m = (holdsBackupKey && loadMaster(meId)) || (await createMaster());
    await resetPin(otp.trim(), await sealBackup(m, code), did);
    saveMaster(meId, m);
    setMaster(m);
    await afterPin();
  };

  // The gym's own devices, for replies sent as the gym.
  useEffect(() => {
    gymReadersRef.current = [];
    if (!scopeGym) return;
    let live = true;
    void api.messagingKeysGymList(scopeGym).then((b) => { if (live) gymReadersRef.current = bundleReaders(b); }).catch(() => null);
    return () => { live = false; };
  }, [scopeGym]);

  // `/messages?user=<id>`: remember who was asked for and show the personal inbox.
  useEffect(() => {
    if (!readQuery) return;
    const id = new URLSearchParams(window.location.search).get("user");
    if (!id) return;
    void Promise.resolve().then(() => {
      setWanted(id);
      setChoice("personal");
    });
  }, [readQuery]);

  /**
   * Opens the conversation with a person, creating it if there isn't one. From the gym inbox it is the gym
   * writing to them (`user_to_gym`); from the personal inbox it is one person writing to another.
   */
  const startWith = async (targetUserId: string) => {
    setStartProblem("");
    if (targetUserId === meId) {
      setStartProblem("That's your own account — pick someone else to message.");
      return;
    }
    setStarting(true);
    try {
      const conv = await api.messagingConversationsCreate({
        conversation_type: scopeGym ? "user_to_gym" : "user_to_user",
        target_user_id: targetUserId,
        source_gym_id: scopeGym ?? undefined,
      });
      const row = toConversation(conv, meId);
      // The other side of a person-to-person chat is that person, whatever the response happens to embed.
      const fixed = scopeGym ? row : { ...row, targetUserId: row.targetUserId ?? targetUserId, targetGymId: undefined };
      setList((l) => (l.some((x) => x.id === fixed.id) ? l : [fixed, ...l]));
      await openConversation(fixed);
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      const said = e instanceof ApiError ? e.message : "";
      setStartProblem(
        status === 403
          ? `${said || "They aren't accepting messages from you."} People accept messages from their followers by default — follow them, then try again.`
          : status === 404
            ? "That account wasn't found. It may have been deleted or deactivated."
            : said || "Couldn't start that conversation.",
      );
    } finally {
      setStarting(false);
    }
  };

  /** The other side's keys: the gym's bundle for a gym, the person's (devices + backup key) for a person. */
  const fetchPeerKeys = async (c: Conversation) => {
    const bundle = c.targetGymId
      ? await api.messagingKeysGymList(c.targetGymId).catch(() => null)
      : c.targetUserId
        ? await api.messagingKeysUserList(c.targetUserId).catch(() => null)
        : null;
    const readers = bundleReaders(bundle, c.targetGymId ? undefined : c.targetUserId);
    return { legacy: bundleIdentityKey(bundle), readers, backup: readers.find((r) => r.id.startsWith("backup:"))?.publicKey ?? null };
  };

  const openConversation = async (c: Conversation) => {
    setActive(c);
    activeRef.current = c;
    setMessages([]);
    setPeerKey(null);
    peerKeyRef.current = null;
    setPeerReaders([]);
    peerReadersRef.current = [];
    setPeerBackupKey(null);
    setHasOlder(false);
    setPeerTyping(false);
    pendingRef.current = [];
    seenRef.current = new Set();
    setBusy(true);
    // Subscribe to the live room immediately (the socket re-joins this on any reconnect).
    socketRef.current?.setActiveConversation(c.id);
    try {
      const keys = await fetchPeerKeys(c);
      const key = keys.legacy;
      setPeerKey(key);
      peerKeyRef.current = key;
      setPeerReaders(keys.readers);
      peerReadersRef.current = keys.readers;
      setPeerBackupKey(keys.backup);

      const detail = await conversationDetail(c.id, { gymId: scopeGym, deviceId: did }).catch(() => null);
      if (detail) {
        // Keep what we already know about who is on the other side if the detail doesn't repeat it.
        const d = toConversation(detail, meId);
        setActive((a) => (a && a.id === c.id ? { ...a, ...d, targetUserId: d.targetUserId ?? a.targetUserId, targetGymId: d.targetGymId ?? a.targetGymId, title: d.title === "Conversation" ? a.title : d.title } : a));
      }

      // Newest page first, so a long conversation opens on its latest messages; older pages load on demand.
      const page = await messageHistory(c.id, { gymId: scopeGym, deviceId: did });
      setMessages(await toMessages(page.rows, key));
      setHasOlder(page.hasOlder);
      // Mark read over both channels: REST persists it, the socket notifies the other side live.
      await api.messagingConversationsReadCreate(c.id, {}).catch(() => null);
      socketRef.current?.markRead(c.id);
      setList((l) => l.map((x) => (x.id === c.id ? { ...x, unread: 0 } : x)));
      void refreshUnread();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't open that conversation");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    afterPinRef.current = async () => {
      await loadBackup();
      await loadList();
      const cur = activeRef.current;
      if (cur) await openConversation(cur);
    };
  });

  /** Stored rows → bubbles, decrypted with whatever this browser holds. */
  const toMessages = async (rows: Record<string, unknown>[], legacyPeer: string | null) => {
    const out = await decodeRows(rows, legacyPeer);
    for (const r of rows) if (str(r.id)) seenRef.current.add(str(r.id));
    index(out);
    return out;
  };
  const decodeRows = (rows: Record<string, unknown>[], legacyPeer: string | null) =>
    Promise.all(rows.map(async (r): Promise<Message> => {
      const { text, attachment } = await decode(r, legacyPeer);
      const id = str(r.id);
      return {
        id: id || crypto.randomUUID(),
        mine: str(r.sender_user_id ?? r.sender_id) === meId,
        at: str(r.sent_at ?? r.created_at),
        text,
        locked: text === null,
        read: str(r.delivery_status) === "read" || !!r.read_at,
        moment: momentReplyOf(r)?.moment,
        attachment,
      };
    }));

  /** The next page of older messages (`before` the oldest one shown), added above the current ones. */
  const loadOlder = async () => {
    const c = activeRef.current;
    const oldest = messages.find((x) => !x.id.startsWith("tmp-"))?.id;
    if (!c || !oldest || loadingOlder || !hasOlder) return;
    setLoadingOlder(true);
    try {
      const page = await messageHistory(c.id, { before: oldest, gymId: scopeGym, deviceId: did });
      const older = await toMessages(page.rows, peerKeyRef.current);
      if (activeRef.current?.id !== c.id) return; // switched conversation meanwhile
      setMessages((prev) => [...older.filter((o) => !prev.some((p) => p.id === o.id)), ...prev]);
      setHasOlder(page.hasOlder && older.length > 0);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't load earlier messages");
    } finally {
      setLoadingOlder(false);
    }
  };

  const withPerson = !!active && !active.targetGymId;
  /** Something on the other side to encrypt to — a device or, for a person, their backup key. */
  const canSend = peerReaders.length > 0;
  const noKeyNote = withPerson
    ? "They haven't signed in on this version yet, so there is no key to encrypt to. Once they sign in, press Refresh."
    : "This gym hasn't published an encryption key yet. Once its owner signs in, press Refresh.";

  /** Leaves the open conversation: nothing is marked read while no thread is on screen. */
  const closeConversation = () => {
    setActive(null);
    activeRef.current = null;
    setMessages([]);
    setPeerKey(null);
    peerKeyRef.current = null;
    setPeerReaders([]);
    peerReadersRef.current = [];
    setPeerBackupKey(null);
    setHasOlder(false);
    setPeerTyping(false);
    socketRef.current?.setActiveConversation(null);
  };

  const emitTyping = () => {
    const cur = activeRef.current;
    if (!cur || status !== "open") return;
    const now = Date.now();
    if (now - lastTypingSentRef.current < 1500) return; // throttle
    lastTypingSentRef.current = now;
    socketRef.current?.typing(cur.id, true);
  };

  /**
   * Sends the draft — or `quick`, a ready-made message such as a thumbs-up, leaving the draft alone. With
   * `file`, the draft goes as its caption. Resolves false when nothing was sent.
   */
  const send = async (quick?: string, file?: File): Promise<boolean> => {
    const text = (quick ?? draft).trim();
    if ((!text && !file) || !active) return false;
    if (active.canMessage === false) { toast(active.disabledReason || "You can't send messages to this person right now."); return false; }
    if (!canSend) { toast(noKeyNote); return false; }
    let attachment: Attachment | undefined;
    // Shown straight away from the picked file; a large one is encrypted and uploaded below.
    const preview = file ? URL.createObjectURL(file) : "";
    if (quick === undefined) setDraft("");
    const tmpId = `tmp-${crypto.randomUUID()}`;
    const optimistic: Message = {
      id: tmpId, mine: true, at: new Date().toISOString(), text, locked: false, pending: true,
      attachment: file ? { name: file.name, mime: file.type, size: file.size, localUrl: preview } : undefined,
    };
    setMessages((m) => [...m, optimistic]);
    let sealedCipher = "";
    try {
      if (file) {
        attachment = await prepareAttachment(file, active.id, scopeGym);
        if (attachment.localUrl && attachment.localUrl !== preview) URL.revokeObjectURL(attachment.localUrl);
        attachment = { ...attachment, localUrl: preview };
      }
      const mine = await deviceKeys();
      const own = loadMaster(meId);
      // The other side, this browser, the person's own backup key (their other devices), and — writing as a
      // gym — the gym's other staff browsers.
      const readers: Reader[] = [
        ...peerReadersRef.current,
        { id: mine.deviceId, publicKey: mine.publicKey },
        ...(own ? [{ id: `backup:${meId}`, publicKey: own.publicKey }] : []),
        ...(scopeGym ? gymReadersRef.current : []),
      ];
      const sealed = await sealFor(attachment ? packAttachment(text, attachment) : text, readers);
      // Blinded words, so this message turns up when its sender searches (nothing readable leaves).
      const searchTokens = own ? await tokensForMessage(text, own.searchKey) : [];
      const base = {
        ...sealed,
        ...(searchTokens.length ? { search_tokens: searchTokens } : {}),
        sender_type: (scopeGym ? "gym" : "user") as "gym" | "user",
        sender_device_id: mine.deviceId,
      };

      // Prefer the socket (live + ack); fall back to REST when it's not connected. Attachments always use REST.
      const viaSocket = !attachment && (socketRef.current?.sendMessage({ conversation_id: active.id, ...base }) ?? false);
      if (viaSocket) {
        pendingRef.current.push(tmpId); // reconciled by message_sent_ack / our own new_message echo
      } else {
        if (attachment) { sealedCipher = sealed.ciphertext; restPendingRef.current.set(sealedCipher, tmpId); }
        const saved = await api.messagingConversationsMessagesCreate(active.id, { ...base, sender_gym_id: scopeGym ?? undefined });
        const realId = str((saved as { id?: string })?.id);
        if (realId) seenRef.current.add(realId);
        if (realId && searchTokens.length) indexerRef.current?.markSent([realId]);
        setMessages((prev) => prev.map((m) => (m.id === tmpId ? { ...m, id: realId || tmpId, pending: false } : m)));
      }
      return true;
    } catch (e) {
      // Roll the optimistic bubble back so the person knows it didn't go.
      setMessages((prev) => prev.filter((m) => m.id !== tmpId));
      if (preview) URL.revokeObjectURL(preview);
      if (quick === undefined) setDraft(text);
      toast(e instanceof ApiError ? e.message : file ? (e as Error)?.message || "Couldn't send that file" : "Couldn't send that message");
      return false;
    } finally {
      if (sealedCipher) restPendingRef.current.delete(sealedCipher);
    }
  };

  // Once the personal inbox has loaded, open the conversation `?user=` asked for — the existing one if there
  // is one — and drop the parameter so a refresh doesn't ask again.
  useEffect(() => {
    if (!wanted || !meId || scope !== "personal" || listScope !== "personal" || loading || starting) return;
    const id = wanted;
    void Promise.resolve().then(async () => {
      setWanted(null);
      if (readQuery) window.history.replaceState(null, "", window.location.pathname);
      const existing = list.find((c) => c.targetUserId === id && !c.targetGymId);
      if (existing) await openConversation(existing);
      else await startWith(id);
    });
    // openConversation/startWith are recreated every render; the guards above make this run once per request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, meId, scope, listScope, loading, starting, list]);

  /** Reloads the inbox and, when the open conversation is waiting on the other person's key, looks again. */
  const refresh = async () => {
    void loadBackup();
    await loadList();
    const cur = activeRef.current;
    if (cur && !peerReadersRef.current.length && (await fetchPeerKeys(cur)).readers.length) await openConversation(cur);
  };


  /** Opens — or starts — the personal conversation with a person, from anywhere. */
  const openWithUser = (userId: string) => {
    setChoice("personal");
    setWanted(userId);
  };

  // ---- search history this browser hasn't indexed: the latest page of each chat, at most twice a day ----
  useEffect(() => {
    if (!master || !meId || loading || listScope !== scope || !list.length) return;
    let live = true;
    const mark = `manygym.search.backfill.v1:${meId}:${scopeGym ?? "personal"}`;
    void (async () => {
      let seen: Record<string, number> = {};
      try { seen = JSON.parse(localStorage.getItem(mark) ?? "{}") as Record<string, number>; } catch { /* start over */ }
      for (const c of list) {
        if (!live) return;
        if (Date.now() - (seen[c.id] ?? 0) < 12 * 3600_000) continue;
        try {
          const page = await messageHistory(c.id, { gymId: scopeGym, deviceId: did });
          // Without the peer's legacy key only multi-device (v2) messages open; v1 ones are simply skipped.
          index(await decodeRows(page.rows, null));
          seen[c.id] = Date.now();
          try { localStorage.setItem(mark, JSON.stringify(seen)); } catch { /* tried again next visit */ }
        } catch {
          /* tried again next visit */
        }
      }
    })();
    return () => { live = false; };
    // decodeRows/index are recreated every render; this runs when the inbox or the key changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [master, meId, loading, listScope, scope, scopeGym, list.length]);

  // ---- containers and blocking ----
  /** Applies a change to a conversation wherever it shows: the list and the open thread. */
  const patchConversation = (id: string, patch: Partial<Conversation>) => {
    setList((l) => l.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    setActive((a) => (a && a.id === id ? { ...a, ...patch } : a));
    if (activeRef.current?.id === id) activeRef.current = { ...activeRef.current, ...patch };
  };
  const labelOf = (k: Container) => CONTAINERS.find((x) => x.id === k)?.label ?? k;

  /** Archive, mark as spam, or move back to the inbox. Nothing can be moved into Requests. */
  const moveTo = async (c: Conversation, to: Exclude<Container, "requests">) => {
    try {
      await moveConversation(c.id, to, scopeGym);
      patchConversation(c.id, { container: to });
      // It has left the container on screen — and the open thread with it.
      if (to !== container) {
        setList((l) => l.filter((x) => x.id !== c.id));
        if (activeRef.current?.id === c.id) closeConversation();
      }
      toast(to === "inbox" ? "Moved to Inbox" : `Moved to ${labelOf(to)} — you won't be notified about new messages`);
      void refreshUnread();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't move that conversation");
    }
  };

  /** Deletes the conversation for this account, if the server supports it; the error says so when it doesn't. */
  const remove = async (c: Conversation) => {
    try {
      await deleteConversation(c.id, scopeGym);
      setList((l) => l.filter((x) => x.id !== c.id));
      if (activeRef.current?.id === c.id) closeConversation();
      toast("Conversation deleted");
      void refreshUnread();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't delete that conversation");
    }
  };

  /** A message request becomes a normal inbox conversation. */
  const accept = async (c: Conversation) => {
    try {
      await acceptRequest(c.id);
      patchConversation(c.id, { container: "inbox" });
      if (container !== "inbox") setList((l) => l.filter((x) => x.id !== c.id));
      toast("Request accepted — it's in your Inbox now");
      void refreshUnread();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't accept that request");
    }
  };

  /** "Block messages" on or off: their new messages stop (or start) arriving. Not a block of the person. */
  const setMessageBlock = async (c: Conversation, on: boolean) => {
    try {
      const r = on ? await blockMessages(c.id) : await unblockMessages(c.id);
      patchConversation(c.id, { messageBlockedByMe: typeof r?.is_message_blocked_by_me === "boolean" ? r.is_message_blocked_by_me : on });
      toast(on ? "You won't receive new messages from them" : "You'll receive their messages again");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : on ? "Couldn't block their messages" : "Couldn't unblock their messages");
    }
  };

  /** Lifts a full block of the person ("You have blocked this person. Click here to unblock."). */
  const unblockPerson = async (c: Conversation) => {
    if (!c.targetUserId) return;
    try {
      await unblockUser(c.targetUserId);
      const fresh = await conversationDetail(c.id, { gymId: scopeGym, deviceId: did }).catch(() => null);
      const d = fresh ? toConversation(fresh, meId) : null;
      patchConversation(c.id, d
        ? { canMessage: d.canMessage, canViewProfile: d.canViewProfile, blockedByMe: d.blockedByMe, disabledReason: d.disabledReason }
        : { canMessage: true, blockedByMe: false, disabledReason: undefined });
      toast("Unblocked");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't unblock them");
    }
  };

  const unread = useSyncExternalStore(subscribeUnreadConversations, readUnreadConversations, () => 0);

  /**
   * Searches message text in this inbox. Needs the search key from the Pin Code backup; returns null
   * when it isn't on this device (the caller says so), [] when nothing matches.
   */
  const searchText = async (query: string, signal?: AbortSignal): Promise<SearchResult[] | null> => {
    const key = masterRef.current?.searchKey;
    if (!key) return null;
    if (!wordsOf(query).length) return [];
    const hits = await searchMessages(await tokensForQuery(query, key), { gymId: scopeGym, signal });
    return Promise.all(hits.map(async (h) => {
      const known = list.find((c) => c.id === h.conversationId);
      const conversation = known ?? { ...toConversation(h.conversation, meId), id: h.conversationId };
      const decoded = await decodeRows(h.matches, null);
      return {
        conversation,
        total: Math.max(h.total, decoded.length),
        hits: decoded.map((d) => ({ id: d.id, text: d.text, at: d.at, mine: d.mine })),
      };
    }));
  };

  return {
    searchText,
    me, meId, gymId, scope, setScope: setChoice,
    list, loading, unread, container, setContainer,
    active, messages, busy, hasOlder, loadingOlder, loadOlder, draft, setDraft, peerKey, canSend, peerBackupKey, peerTyping,
    registered, starting, startProblem, withPerson, noKeyNote,
    keyState, backup, master, pinLocked, pinDays, holdsBackupKey, setupCode, restoreCode, requestPinReset, checkResetOtp, finishPinReset,
    moveTo, remove, accept, setMessageBlock, unblockPerson,
    openConversation, closeConversation, startWith, openWithUser, send, emitTyping, refresh, registerDevice,
  };
}

export type Messaging = ReturnType<typeof useMessaging>;
