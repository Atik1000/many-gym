"use client";

/**
 * In-app notifications and push device tokens — `/api/v1/notifications/…`.
 *
 * The feed is one row per *item*, not per action: five likes on one post in a day are a single item ("Sara
 * and 4 others liked your post") with `actor_count` 5, and each new like bumps its `version`, moves it to the
 * top (`latest_activity_at`) and makes it unread again. Follow, mention and join requests get an item each,
 * carrying the request's current `request_status` and the decisions still open (`actions`).
 *
 * `unread-count/` feeds the bell's badge and counts items. An item is read one at a time (`PATCH {id}/read/`
 * with the `version` that was on screen — the server ignores a stale one, so opening an old copy can't hide a
 * like that arrived since), several at once (`batch-read/`) or all together (`mark-all-read/`), and is removed
 * one at a time (`DELETE {id}/`) or, for everything already read, with `clear-read/`.
 *
 * `preferences/` holds the per-category, per-channel switches (in-app, push, email).
 *
 * Whose notifications these are — the person's, or the gym's while the session is in gym context — comes from
 * the token. The spec also offers an optional `X-Gym-Context` header for that; it is not sent, because this app
 * always holds a token minted for the context it is showing (known-issues #42).
 *
 * `batch-read/` and `clear-read/` were missing from the deployment this was first written against (they are
 * served now), so each keeps a fallback built from the per-notification routes.
 *
 * New notifications also arrive live on the chat WebSocket as `notification.alert`; the socket re-broadcasts
 * them as a `NOTIFICATION_EVENT` window event so the bell does not need a connection of its own.
 */
import { firstAvailable } from "./fallback";
import { mediaUrl, request } from "./http";

export const NOTIFICATION_TYPES = [
  "post_liked", "reaction", "comment", "comment_reply", "follow", "follow_requested", "mention_requested",
  "post_shared", "story_shared", "workout_assigned", "diet_assigned", "member_invitation", "new_enquiry",
  "membership_expiring", "membership_expired", "member_request", "member_request_accepted", "member_request_rejected",
  "gym_invite", "system",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export type NotificationParty = { id: string; name: string; avatarUrl: string };

export type Notification = {
  id: string;
  /** One of `NOTIFICATION_TYPES`; anything the server adds later is shown as "system". */
  type: NotificationType;
  title: string;
  body: string;
  targetType: string;
  targetId: string;
  /** The server's own deep link (`/posts/{id}`, `/gyms/{id}/requests`). Not an app route — see `notificationHref`. */
  actionUrl: string;
  read: boolean;
  createdAt: string;
  /** When the newest action behind it happened — what the feed is ordered by. Falls back to `createdAt`. */
  latestAt: string;
  /** The revision that was fetched. Sent back when marking read, so a newer action isn't marked along with it. */
  version: number;
  /** How many different people are behind it (a grouped like), 0 when the server doesn't say. */
  actorCount: number;
  /** For a request: where it stands now (`pending`, `accepted`, `rejected`, `approved`, `declined`, `cancelled`, `unavailable`). */
  requestStatus: string;
  /** The decisions still open on a pending request, as the API paths to POST to. Empty once it is settled. */
  actions: Record<string, string>;
  /** The latest person who caused it, when there is one. */
  actor: NotificationParty | null;
  /** The gym page that caused it, when it was done as a gym. */
  actorGym: NotificationParty | null;
  /** The gym it is about. */
  gym: NotificationParty | null;
  /** The extra ids the server attaches (`comment_id`, `post_id`, `gym_id`, …). */
  data: Record<string, string>;
};

export type NotificationPage = { rows: Notification[]; hasMore: boolean; /** Pass back for the next page; null at the end. */ nextCursor: string | null };

/** Fired on `window` with the raw `notification.alert` payload as `detail`. */
export const NOTIFICATION_EVENT = "manygym:notification";

// ---------------------------------------------------------------- mapping

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

const party = (raw: unknown, nameKey: string, photoKey: string): NotificationParty | null => {
  const o = obj(raw);
  const id = str(o.id);
  return id ? { id, name: str(o[nameKey]), avatarUrl: mediaUrl(str(o[photoKey])) } : null;
};

/**
 * A decision URL is something the server hands us to POST to with the person's token, so only this API's own
 * paths are kept — never another origin.
 */
const apiPath = (url: string): string => {
  let path = url;
  if (/^https?:\/\//i.test(url)) { try { const u = new URL(url); path = u.pathname + u.search; } catch { return ""; } }
  return path.startsWith("/api/v1/") && !path.includes("..") ? path : "";
};
const actionsOf = (raw: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj(raw))) { const p = apiPath(str(v)); if (p) out[k] = p; }
  return out;
};

/** Reads a REST row and a `notification.alert` socket event alike (the event has no actor or gym). */
export function notificationFromApi(raw: unknown): Notification {
  const o = obj(raw);
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj(o.data))) if (typeof v === "string" || typeof v === "number") data[k] = String(v);
  const type = str(o.notification_type) || data.notification_type;
  return {
    id: str(o.id),
    type: (NOTIFICATION_TYPES as readonly string[]).includes(type) ? (type as NotificationType) : "system",
    title: str(o.title),
    body: str(o.body),
    targetType: str(o.target_type) || data.target_type || "",
    targetId: str(o.target_id) || data.target_id || "",
    actionUrl: str(o.action_url) || data.action_url || "",
    read: o.is_read === true,
    createdAt: str(o.created_at),
    latestAt: str(o.latest_activity_at) || str(o.created_at),
    version: Math.max(1, Math.floor(num(o.version))),
    actorCount: num(o.actor_count),
    requestStatus: str(o.request_status),
    actions: actionsOf(o.actions),
    actor: party(o.actor, "full_name", "profile_photo"),
    actorGym: party(o.actor_gym, "name", "logo_url"),
    gym: party(o.gym, "name", "logo_url"),
    data,
  };
}

// ---------------------------------------------------------------- reads

const ROOT = "/api/v1/notifications/";
const one = (id: string, tail = "") => `${ROOT}${encodeURIComponent(id)}/${tail}`;

export type NotificationFilter = {
  unread?: boolean;
  type?: NotificationType;
  /** Only notifications about one kind of thing (`post`, `comment`, `member_request`, …) … */
  targetType?: string;
  /** … or about one particular thing. */
  targetId?: string;
  /** The `nextCursor` of the page before; leave out for the first page. */
  cursor?: string | null;
  /** The server caps this at 100. */
  pageSize?: number;
};

/**
 * Latest activity first. `unread` narrows to what hasn't been read; `type` to one kind.
 *
 * Paged by cursor rather than page number: the feed reorders itself whenever a grouped item gets a new
 * action, and numbered pages would then repeat or skip rows.
 */
export async function listNotifications(o: NotificationFilter = {}): Promise<NotificationPage> {
  // The first cursor page is asked for with an empty `cursor=`, which the query builder would drop.
  const raw = await request<unknown>("GET", o.cursor ? ROOT : `${ROOT}?cursor=`, {
    query: {
      is_read: o.unread ? false : undefined, notification_type: o.type,
      target_type: o.targetType || undefined, target_id: o.targetId || undefined,
      cursor: o.cursor || undefined, page_size: Math.min(o.pageSize ?? 20, 100),
    },
  });
  // The cursor envelope is what is asked for; a page-number envelope or a bare array is read as one page.
  const env = obj(raw);
  const results = Array.isArray(raw) ? raw : Array.isArray(env.results) ? env.results : [];
  const rows = results.map(notificationFromApi).filter((n) => n.id);
  const nextCursor = str(env.next_cursor) || null;
  return { rows, hasMore: !!nextCursor && rows.length > 0, nextCursor };
}

/** One notification by id — e.g. to fill in the actor and gym a push or socket alert leaves out. */
export const getNotification = async (id: string): Promise<Notification> =>
  notificationFromApi(await request<unknown>("GET", one(id)));

export const unreadNotificationCount = async (): Promise<number> =>
  num(obj(await request<unknown>("GET", `${ROOT}unread-count/`)).unread_count);

// ---------------------------------------------------------------- writes

/**
 * Marks one item read, as of the `version` that was shown. If something new has joined the item since, the
 * server leaves it unread and answers with the current item — which is what comes back either way.
 */
export const markNotificationRead = async (id: string, version = 1): Promise<Notification> =>
  notificationFromApi(await request<unknown>("PATCH", one(id, "read/"), { body: { version: Math.max(1, version) } }));

/** POSTs one of an item's `actions` (accept, decline, approve). 409 means someone already answered it. */
export const answerNotification = (path: string): Promise<unknown> => {
  const safe = apiPath(path);
  if (!safe) return Promise.reject(new Error("That action isn't available."));
  return request<unknown>("POST", safe, { body: {} });
};

/** Returns how many were marked. */
export const markAllNotificationsRead = async (): Promise<number> =>
  num(obj(await request<unknown>("POST", `${ROOT}mark-all-read/`, { body: {} })).marked_read_count);

/** `batch-read/` takes at most this many ids per request. */
const BATCH_MAX = 100;

/** Marks these as read through `batch-read/` (100 at a time) where the server has it, one by one where it doesn't. */
export function markNotificationsRead(items: { id: string; version: number }[]): Promise<number> {
  const ids = items.map((i) => i.id);
  const versionOf = new Map(items.map((i) => [i.id, Math.max(1, i.version)]));
  if (!ids.length) return Promise.resolve(0);
  return firstAvailable<number>("notifications:batch-read", [
    {
      path: "POST /notifications/batch-read/",
      call: async () => {
        let marked = 0;
        for (let i = 0; i < ids.length; i += BATCH_MAX) {
          const part = ids.slice(i, i + BATCH_MAX);
          const versions = Object.fromEntries(part.map((id) => [id, versionOf.get(id) ?? 1]));
          marked += num(obj(await request<unknown>("POST", `${ROOT}batch-read/`, { body: { notification_ids: part, versions } })).marked_read_count);
        }
        return marked;
      },
    },
    {
      path: "PATCH /notifications/{notification_id}/read/",
      call: async () => (await Promise.allSettled(items.map((i) => markNotificationRead(i.id, i.version)))).filter((r) => r.status === "fulfilled").length,
    },
  ]);
}

export const deleteNotification = (id: string): Promise<void> => request<void>("DELETE", one(id));

/** Permanently removes every notification that has been read. Returns how many went. */
export function clearReadNotifications(): Promise<number> {
  return firstAvailable<number>("notifications:clear-read", [
    {
      path: "DELETE /notifications/clear-read/",
      call: async () => num(obj(await request<unknown>("DELETE", `${ROOT}clear-read/`)).deleted_count),
    },
    {
      // No bulk route here: find the read ones and remove each. Deleting shifts the pages, so re-read page 1.
      path: "DELETE /notifications/{notification_id}/",
      call: async () => {
        let deleted = 0;
        for (let round = 0; round < 20; round += 1) {
          const { rows } = await listNotifications({ pageSize: 100 });
          const read = rows.filter((n) => n.read);
          if (!read.length) break;
          const done = (await Promise.allSettled(read.map((n) => deleteNotification(n.id)))).filter((r) => r.status === "fulfilled").length;
          deleted += done;
          if (done < read.length || rows.length < 100) break;
        }
        return deleted;
      },
    },
  ]);
}

// ---------------------------------------------------------------- where a notification leads

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * The page in this app a notification opens, or null when there is nowhere useful to go.
 *
 * The server's `action_url` names routes this app doesn't have, so the destination is worked out from the
 * notification's type and target instead. `postHref` builds the link to one of the viewer's own posts (the
 * gym's post page in gym context) and may return null when it can't.
 */
export function notificationHref(n: Notification, ctx: { userId?: string; inGym?: boolean; postHref?: (postId: string) => string | null }): string | null {
  const gymId = n.gym?.id || n.data.gym_id || "";
  const actorHref = n.actorGym ? `/gyms/${n.actorGym.id}` : n.data.actor_gym_id ? `/gyms/${n.data.actor_gym_id}`
    : n.actor ? `/users/${n.actor.id}` : n.data.actor_id ? `/users/${n.data.actor_id}` : null;
  switch (n.type) {
    case "post_shared":
      // The target is the sharer's new post, which lives on their profile.
      return actorHref;
    case "story_shared": {
      // The target is the sharer's new moment: open it in their Moments.
      const gym = n.actorGym?.id || n.data.actor_gym_id, user = n.actor?.id || n.data.actor_id;
      return n.targetId && (gym || user) ? `/moments/${gym ? `gyms/${gym}` : user}/${n.targetId}` : actorHref;
    }
    case "member_invitation":
      return gymId ? `/gyms/${gymId}` : actorHref;
    case "new_enquiry":
      return "/enquiries";
    case "membership_expiring":
    case "membership_expired":
      // The gym's owner sees its members; the member sees the gym.
      return ctx.inGym ? "/members" : gymId ? `/gyms/${gymId}` : null;
    case "member_request":
      return "/members?view=requests";
    case "follow_requested":
      return "/connections?tab=requests";
    case "diet_assigned":
      return "/my-diet";
    case "workout_assigned":
      return null; // no "my routines" page yet
    case "member_request_accepted":
    case "member_request_rejected":
    case "gym_invite":
      return gymId ? `/gyms/${gymId}` : n.actorGym ? `/gyms/${n.actorGym.id}` : null;
    case "follow":
      // A push or socket alert carries no actor object, only `actor_id`.
      return actorHref ?? (n.targetType === "user" && n.targetId ? `/users/${n.targetId}` : null);
    default:
  }
  // A reply to a moment lands in the chat with that person; otherwise show the moment's owner (me).
  if (n.targetType === "moment" || n.data.moment_id) {
    const from = n.actor?.id || n.data.actor_id;
    return n.data.conversation_id && from ? `/messages?user=${encodeURIComponent(from)}` : ctx.userId ? `/users/${ctx.userId}` : null;
  }
  const postId = n.targetType === "post" ? n.targetId : n.data.post_id || (/\/posts\//.test(n.actionUrl) ? (n.actionUrl.match(UUID)?.[0] ?? "") : "");
  if (postId) return ctx.postHref?.(postId) ?? (ctx.userId ? `/users/${ctx.userId}` : null);
  if (n.targetType === "user" && n.targetId) return `/users/${n.targetId}`;
  if (n.targetType === "gym" && n.targetId) return `/gyms/${n.targetId}`;
  return null;
}

// ---------------------------------------------------------------- preferences

export const PREF_CATEGORIES = ["post_activity", "follows", "mentions", "assignments", "gym_activity", "system"] as const;
export type PrefCategory = (typeof PREF_CATEGORIES)[number];
export const PREF_CHANNELS = ["in_app", "push", "email"] as const;
export type PrefChannel = (typeof PREF_CHANNELS)[number];
export type NotificationPreference = { category: PrefCategory; channel: PrefChannel; enabled: boolean };

/** What applies until the person changes it: in-app and push on, email off. */
export const prefDefault = (channel: PrefChannel) => channel !== "email";

const prefOf = (raw: unknown): NotificationPreference | null => {
  const o = obj(raw);
  const category = str(o.category) as PrefCategory, channel = str(o.channel) as PrefChannel;
  return PREF_CATEGORIES.includes(category) && PREF_CHANNELS.includes(channel) ? { category, channel, enabled: o.enabled === true } : null;
};

/** Every category × channel switch. They belong to the person, the same in every gym. */
export async function notificationPreferences(): Promise<NotificationPreference[]> {
  const raw = await request<unknown>("GET", `${ROOT}preferences/`);
  const rows = Array.isArray(raw) ? raw : Array.isArray(obj(raw).results) ? (obj(raw).results as unknown[]) : [];
  return rows.map(prefOf).filter((p): p is NotificationPreference => !!p);
}

export const setNotificationPreference = async (p: NotificationPreference): Promise<NotificationPreference> =>
  prefOf(await request<unknown>("PATCH", `${ROOT}preferences/`, { body: p })) ?? p;

// ---------------------------------------------------------------- push device tokens

export type DevicePlatform = "android" | "ios" | "web";

export type Device = { id: string; deviceId: string; name: string; platform: DevicePlatform; active: boolean; lastSeenAt: string; createdAt: string };

const deviceOf = (raw: unknown): Device => {
  const o = obj(raw);
  const platform = str(o.platform);
  return {
    id: str(o.id),
    deviceId: str(o.device_id),
    name: str(o.device_name),
    platform: platform === "ios" || platform === "web" ? platform : "android",
    active: o.is_active !== false,
    lastSeenAt: str(o.last_seen_at),
    createdAt: str(o.created_at),
  };
};

/** The push tokens registered to the signed-in person (never the gym: devices belong to people). */
export async function listDevices(): Promise<Device[]> {
  const raw = await request<unknown>("GET", `${ROOT}devices/`);
  const rows = Array.isArray(raw) ? raw : Array.isArray(obj(raw).results) ? (obj(raw).results as unknown[]) : [];
  return rows.map(deviceOf).filter((d) => d.id);
}

/** Register an FCM token, or refresh one already known. Call on launch and whenever FCM rotates the token. */
export const registerDevice = async (d: { token: string; deviceId?: string; name?: string; platform?: DevicePlatform }): Promise<Device> =>
  deviceOf(await request<unknown>("POST", `${ROOT}devices/`, {
    body: { token: d.token, device_id: d.deviceId ?? "", device_name: d.name ?? "", platform: d.platform ?? "web" },
  }));

/** Stop pushes to this token — call before signing out, while the session can still authenticate. */
export const unregisterDevice = async (token: string): Promise<boolean> =>
  obj(await request<unknown>("POST", `${ROOT}devices/unregister/`, { body: { token } })).unregistered !== false;
