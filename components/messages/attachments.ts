/**
 * Attachments never reach the server readable. Two ways, by size:
 *
 * - **Small (≤ 1 MB)**: the file rides inside the encrypted message, as base64 in a small JSON document with
 *   the caption. A plain text message stays plain text, so older messages read as before.
 * - **Larger**: the browser encrypts the file with a fresh AES-256-GCM key, uploads only those bytes to
 *   `POST /messaging/attachments/`, and the message carries the attachment id with the key and IV. Only the
 *   people the message is sealed for can read the key, so only they can open the file.
 *
 * The inline cap exists because the sealed JSON is base64'd twice (about 1.8× the file) and goes as a REST
 * JSON body, which Django caps at 2.5 MB by default.
 */
import { fetchAttachment, uploadAttachment } from "@/lib/api/messaging-inbox";

export const INLINE_MAX_BYTES = 1024 * 1024;
/** The upload route's limits, less the 16-byte GCM tag. */
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024 - 16;
export const MAX_FILE_BYTES = 25 * 1024 * 1024 - 16;
export const MAX_ATTACHMENT_LABEL = "25 MB, videos 100 MB";

export const ATTACHMENT_ACCEPT = ".png,.jpg,.jpeg,.webp,.mp4,.pdf,.doc,.docx,audio/*,.mp3,.wav,.m4a,.ogg,.py,.zip,.tar,.gz,.tgz,.rar,.7z";

const TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  mp4: "video/mp4",
  pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg",
  py: "text/x-python",
  zip: "application/zip", tar: "application/x-tar", gz: "application/gzip", tgz: "application/gzip", rar: "application/vnd.rar", "7z": "application/x-7z-compressed",
};

/** Where an uploaded attachment lives and how to open it. `gymId` is the inbox it was read in, for the download. */
export type RemoteFile = { id: string; key: string; iv: string; gymId?: string | null };
/**
 * `data` (base64) for a small file carried in the message, `remote` for an uploaded one. `localUrl` is the
 * sender's own preview while it sends; it is never put in a message.
 */
export type Attachment = { name: string; mime: string; size: number; data?: string; remote?: RemoteFile; localUrl?: string };
export type AttachmentKind = "image" | "video" | "audio" | "pdf" | "doc" | "code" | "archive" | "file";

const extOf = (name: string) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";

/** Why this file can't be attached, or null when it can. */
export function checkAttachment(file: File): string | null {
  const known = extOf(file.name) in TYPES || file.type.startsWith("audio/");
  if (!known) return "That file type can't be sent. Images (PNG, JPG, WebP), MP4 video, PDF, Word, audio, Python and archives can.";
  if (file.size === 0) return "That file is empty.";
  const video = extOf(file.name) === "mp4";
  if (file.size > (video ? MAX_VIDEO_BYTES : MAX_FILE_BYTES)) return `That file is ${formatSize(file.size)}. Attachments can be up to ${video ? "100 MB for a video" : "25 MB"}.`;
  return null;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const b64 = (bytes: Uint8Array) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const mimeOf = (file: File) => TYPES[extOf(file.name)] || file.type || "application/octet-stream";

/**
 * Turns a picked file into an attachment, ready to pack into a message. Call `checkAttachment` first.
 * A large file is encrypted and uploaded here, into the conversation it is for.
 */
export async function prepareAttachment(file: File, conversationId: string, gymId?: string | null): Promise<Attachment> {
  if (file.size <= INLINE_MAX_BYTES) return readAttachment(file);
  const raw = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, raw, await file.arrayBuffer());
  const key = new Uint8Array(await crypto.subtle.exportKey("raw", raw));
  const up = await uploadAttachment(conversationId, new Blob([sealed]), extOf(file.name) === "mp4", gymId);
  return {
    name: file.name, mime: mimeOf(file), size: file.size,
    remote: { id: up.attachment_id, key: b64(key), iv: b64(iv) },
    localUrl: URL.createObjectURL(file),
  };
}

/** An uploaded attachment's plaintext bytes: downloaded, then decrypted with the key from the message. */
async function openRemote(r: RemoteFile): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey("raw", unb64(r.key), "AES-GCM", false, ["decrypt"]);
  try {
    return await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(r.iv) }, key, await fetchAttachment(r.id, r.gymId));
  } catch (e) {
    if (e instanceof DOMException) throw new Error("That file couldn't be decrypted.");
    throw e;
  }
}

/** Reads a small file into an attachment carried inside the message. */
function readAttachment(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const url = String(r.result);
      resolve({ name: file.name, mime: mimeOf(file), size: file.size, data: url.slice(url.indexOf(",") + 1) });
    };
    r.onerror = () => reject(new Error("Couldn't read that file"));
    r.readAsDataURL(file);
  });
}

const MARK = "manygym.attachment";

/** The plaintext for a message with a file: JSON whose first key marks it, so plain text is never mistaken for one. */
export const packAttachment = (text: string, a: Attachment) =>
  a.remote
    ? JSON.stringify({ type: MARK, v: 2, text, file: { name: a.name, mime: a.mime, size: a.size, ref: { id: a.remote.id, key: a.remote.key, iv: a.remote.iv } } })
    : JSON.stringify({ type: MARK, v: 1, text, file: { name: a.name, mime: a.mime, size: a.size, data: a.data } });

/** Splits decrypted plaintext into the text to show and the attachment it carries, if any. */
export function unpackMessage(plain: string | null, gymId?: string | null): { text: string | null; attachment?: Attachment } {
  if (plain === null || !plain.startsWith(`{"type":"${MARK}"`)) return { text: plain };
  try {
    const o = JSON.parse(plain) as { text?: unknown; file?: { name?: unknown; mime?: unknown; size?: unknown; data?: unknown; ref?: { id?: unknown; key?: unknown; iv?: unknown } } };
    const f = o.file ?? {};
    const ref = f.ref;
    const remote = ref && typeof ref.id === "string" && /^[\w-]{1,64}$/.test(ref.id) && typeof ref.key === "string" && typeof ref.iv === "string"
      ? { id: ref.id, key: ref.key, iv: ref.iv, gymId } : undefined;
    const data = typeof f.data === "string" && f.data ? f.data : undefined;
    if (!data && !remote) return { text: plain };
    const name = (typeof f.name === "string" ? f.name : "").replace(/[\\/]/g, "_").slice(0, 200) || "file";
    return {
      text: typeof o.text === "string" ? o.text : "",
      attachment: { name, mime: typeof f.mime === "string" ? f.mime : "", size: Number(f.size) || (data ? Math.floor((data.length * 3) / 4) : 0), data, remote },
    };
  } catch {
    return { text: plain };
  }
}

/**
 * What to draw. Decided from our own list, never from the sender's `mime` alone: only these types are ever
 * rendered inline, everything else is a file card that downloads as bytes.
 */
export function kindOf(a: Attachment): AttachmentKind {
  const ext = extOf(a.name);
  if (["png", "jpg", "jpeg", "webp"].includes(ext) && a.mime === TYPES[ext]) return "image";
  if (ext === "mp4" && a.mime === "video/mp4") return "video";
  if (a.mime.startsWith("audio/") || ["mp3", "wav", "m4a", "ogg"].includes(ext)) return "audio";
  if (ext === "pdf") return "pdf";
  if (ext === "doc" || ext === "docx") return "doc";
  if (ext === "py") return "code";
  if (["zip", "tar", "gz", "tgz", "rar", "7z"].includes(ext)) return "archive";
  return "file";
}

/** The type to display an attachment as — only for the kinds `kindOf` allows inline, else "". */
function inlineMime(a: Attachment): string {
  const kind = kindOf(a);
  return kind === "image" ? TYPES[extOf(a.name)] : kind === "video" ? "video/mp4" : kind === "audio" && /^audio\/[\w.+-]+$/.test(a.mime) ? a.mime : "";
}

/** A `data:` URL for inline display of a small attachment, or "" (uploaded ones load with `loadInline`). */
export function inlineSrc(a: Attachment): string {
  if (a.localUrl) return a.localUrl;
  const mime = inlineMime(a);
  return mime && a.data ? `data:${mime};base64,${a.data}` : "";
}

/** Downloads and decrypts an uploaded attachment into an object URL to display. Revoke it when done. */
export async function loadInline(a: Attachment): Promise<string> {
  const mime = inlineMime(a);
  if (!mime || !a.remote) return "";
  return URL.createObjectURL(new Blob([await openRemote(a.remote)], { type: mime }));
}

/** Saves the attachment as a file, as opaque bytes so the browser never renders it. */
export async function downloadAttachment(a: Attachment) {
  const bytes = a.data ? unb64(a.data) : a.remote ? await openRemote(a.remote) : null;
  if (!bytes) return;
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = a.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
