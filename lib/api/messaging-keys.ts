"use client";

/**
 * Messaging routes newer than the committed OpenAPI document, so hand-written:
 *
 *   GET    /messaging/people/search/            — people to message, from the caller's follows + followers only
 *   GET    /messaging/keys/backup/status/            — is there a Pin Code, is this device's 30-day session live
 *   POST   /messaging/keys/backup/                   — set the Pin Code (once only: a second call is 409)
 *   POST   /messaging/keys/backup/verify-pin/        — prove the code: starts a 30-day session, releases held messages
 *   POST   /messaging/keys/backup/forgot-pin/        — mail a reset OTP
 *   POST   /messaging/keys/backup/verify-reset-otp/  — check that OTP before asking for a new code
 *   POST   /messaging/keys/backup/reset-pin/         — new code with the OTP; ends every other device's session
 *
 * The Pin Code protects the backup key that lets any of the person's devices read their history. It is set
 * once; after that the only way to a new one is Forgot Pin Code. Each device must enter it again every 7
 * days, and until it does the server holds back person-to-person messages (`pin_locked` conversations, empty
 * history), then releases them all at once.
 *
 * The backup is always sent in the API's *zero-knowledge client bundle* mode: the browser derives the
 * encryption key and the `auth_proof` from the 5-digit code itself, so neither the code nor the private key
 * ever reaches the server. The API's other mode (`{"pin_code": "12345"}`) has the server generate and
 * hold the private key, which would let the server read every message — see docs/e2ee-compare-keys.md.
 *
 * Every call carries this browser's `device_id`, because the 30-day session belongs to the device.
 */
import { firstAvailable } from "./fallback";
import { ApiError, request } from "./http";

// ---------------------------------------------------------------- people search

export type MessagePerson = {
  user_id: string;
  profile_id: string | null;
  email: string;
  first_name: string;
  last_name: string;
  full_name: string;
  avatar_url: string | null;
  is_private: boolean;
  is_following: boolean;
  is_follower: boolean;
  relationship: "mutual" | "following" | "follower";
  /** False when their "who can message me" setting rules the caller out. */
  can_message: boolean;
  /** The existing person-to-person conversation, if there is one. */
  conversation_id: string | null;
  /** False until they have a device key or a backup key to encrypt to. */
  has_e2ee_keys: boolean;
};

export async function searchPeopleToMessage(q: string, limit = 20, signal?: AbortSignal): Promise<MessagePerson[]> {
  const r = await request<{ count: number; results: MessagePerson[] } | MessagePerson[]>("GET", "/api/v1/messaging/people/search/", {
    query: { q: q.trim() || undefined, limit },
    signal,
  });
  return Array.isArray(r) ? r : r.results ?? [];
}

// ---------------------------------------------------------------- key backup

/** How long one device stays unlocked after its Pin Code is entered, when the server doesn't say. */
export const PIN_SESSION_DAYS = 30;

export type BackupStatus = {
  has_backup: boolean;
  /** False once a Pin Code exists: it can only be set once. */
  can_set_pin?: boolean;
  /** True when no Pin Code is set, or this device has a live 30-day session. */
  pin_session_active?: boolean;
  /** A Pin Code exists and this device's session has run out (or never started). */
  pin_required?: boolean;
  pin_session_expires_at?: string | null;
  pin_session_lifetime_days?: number;
  secret_type: "pin" | "passphrase" | null;
  pin_length: number;
  kdf_algorithm: "pbkdf2_sha256" | "argon2id" | null;
  kdf_iterations: number | null;
  cipher_algorithm: "chacha20_poly1305" | "aes_256_gcm" | null;
  salt: string | null;
  backup_public_key: string | null;
  backup_key_fingerprint: string | null;
  key_version: number;
  failed_attempts: number;
  max_attempts: number;
  remaining_attempts: number;
  is_locked: boolean;
  locked_until: string | null;
  requires_auth_proof: boolean;
  has_recovery_bundle: boolean;
  last_restored_at: string | null;
};

/** What the browser computes from the code; matches the client-bundle fields of `POST /keys/backup/`. */
export type BackupBundle = {
  backup_public_key: string;
  encrypted_key_bundle: string;
  nonce: string;
  salt: string;
  kdf_algorithm: "pbkdf2_sha256";
  kdf_iterations: number;
  cipher_algorithm: "aes_256_gcm";
  secret_type: "pin";
  pin_length: 5;
  auth_proof: string;
};

export type RestoreResponse = {
  message: string;
  mode: "secret" | "recovery";
  encrypted_key_bundle: string;
  nonce: string;
  salt: string;
  kdf_iterations: number;
  cipher_algorithm: string;
  backup_public_key: string;
  key_version: number;
  pin_session_active?: boolean;
  pin_session_expires_at?: string | null;
};

export const backupStatus = (deviceId?: string) =>
  request<BackupStatus>("GET", "/api/v1/messaging/keys/backup/status/", { query: { device_id: deviceId } });

/** Sets the Pin Code. The server refuses a second one with 409 — use the forgot flow instead. */
export const saveBackup = (b: BackupBundle, deviceId?: string) =>
  request<{ backup_public_key: string; key_version: number; pin_session_active?: boolean }>("POST", "/api/v1/messaging/keys/backup/", { body: { ...b, device_id: deviceId } });

/** Proves the code: hands back the encrypted backup and starts this device's 30-day session. */
export const verifyPin = (authProof: string, deviceId?: string) => {
  const body = { auth_proof: authProof, device_id: deviceId };
  // The API publishes both; a deployment from before the Pin Code session only has restore/.
  return firstAvailable("messaging:verify-pin", [
    { path: "POST /messaging/keys/backup/verify-pin/", call: () => request<RestoreResponse>("POST", "/api/v1/messaging/keys/backup/verify-pin/", { body }) },
    { path: "POST /messaging/keys/backup/restore/", call: () => request<RestoreResponse>("POST", "/api/v1/messaging/keys/backup/restore/", { body }) },
  ]);
};

/** Forgot Pin Code, step 1: mails a one-time code. Answers with the masked address it went to. */
export const forgotPin = () => request<{ message: string; email: string }>("POST", "/api/v1/messaging/keys/backup/forgot-pin/", { body: {} });

/** Step 2: checks the mailed code (it is not used up — reset-pin consumes it). */
export const verifyResetOtp = (otp: string) =>
  request<{ message: string; verified: boolean }>("POST", "/api/v1/messaging/keys/backup/verify-reset-otp/", { body: { otp_code: otp } });

/** Step 3: the new Pin Code, as a fresh client bundle. Signs every other device out of its Pin Code session. */
export const resetPin = (otp: string, b: BackupBundle, deviceId?: string) =>
  request<{ key_version: number; pin_session_active: boolean; pin_session_expires_at: string | null }>("POST", "/api/v1/messaging/keys/backup/reset-pin/", {
    body: { otp_code: otp, ...b, device_id: deviceId },
  });

/** The lockout details a wrong code comes back with (403). */
export function codeProblem(e: unknown): { message: string; remaining: number | null; lockedUntil: string | null } {
  if (!(e instanceof ApiError)) return { message: e instanceof Error && e.message ? e.message : "Couldn't check that code. Try again.", remaining: null, lockedUntil: null };
  const d = e.details as { remaining_attempts?: number; is_locked?: boolean; locked_until?: string | null };
  const remaining = typeof d.remaining_attempts === "number" ? d.remaining_attempts : null;
  const lockedUntil = d.is_locked ? d.locked_until ?? null : null;
  if (e.status === 403) {
    if (lockedUntil) return { message: `Too many wrong Pin Codes. Try again after ${new Date(lockedUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`, remaining: 0, lockedUntil };
    return { message: remaining !== null ? `That Pin Code isn't right. ${remaining} attempt${remaining === 1 ? "" : "s"} left.` : "That Pin Code isn't right.", remaining, lockedUntil };
  }
  if (e.status === 409) return { message: "You already have a Pin Code. Use Forgot Pin Code to set a new one.", remaining, lockedUntil };
  return { message: e.message, remaining, lockedUntil };
}

// ---------------------------------------------------------------- message history (newest first, cursor paging)

export const HISTORY_PAGE = 50;

/**
 * One page of a conversation's stored messages, newest first (`order=desc`), optionally strictly older than
 * `before` (a message id). Returned oldest → newest so it can be drawn as-is. The generated client can't send
 * `order`/`before`, hence this call. `hasOlder` is a guess from a full page: one extra empty request at the
 * very start of a long conversation is the price of not needing a count.
 */
export async function messageHistory(conversationId: string, opts: { before?: string; limit?: number; gymId?: string | null; deviceId?: string } = {}) {
  const limit = opts.limit ?? HISTORY_PAGE;
  const rows = await request<unknown[]>("GET", `/api/v1/messaging/conversations/${encodeURIComponent(conversationId)}/messages/`, {
    query: { order: "desc", limit, before: opts.before, gym_id: opts.gymId ?? undefined, device_id: opts.deviceId },
  });
  const list = Array.isArray(rows) ? rows : [];
  return { rows: list.slice().reverse() as Record<string, unknown>[], hasOlder: list.length >= limit };
}
