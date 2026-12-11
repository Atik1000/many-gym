"use client";

/**
 * The two halves of a chat — the list of conversations and the open thread — shared by the Messages page and
 * the floating chat box. All state lives in `useMessaging`; these only draw it.
 */
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LuCircleDashed,
  LuArchive, LuArchiveRestore, LuArrowLeft, LuBan, LuBuilding2, LuCheck, LuCheckCheck, LuChevronDown, LuDownload, LuEllipsis, LuFile, LuFileArchive, LuFileAudio, LuFileCode,
  LuFileText, LuInbox, LuLoaderCircle, LuLock, LuMailQuestion, LuMaximize2, LuMessageCircle, LuMessageSquareOff, LuPaperclip, LuPlay, LuRefreshCw, LuSearch, LuSend,
  LuShieldAlert, LuShieldCheck, LuSmile, LuSquarePen, LuThumbsUp, LuTrash2, LuUser, LuX,
} from "react-icons/lu";
import { Avatar, ConfirmModal } from "@/components/ui/parts";
import { mediaUrl } from "@/lib/api/http";
import { findMomentLink } from "@/lib/api/stories";
import { followPeople, onAudienceChange, type FollowPerson } from "@/lib/api/social";
import MomentPreview from "./MomentPreview";
import CompareKeys from "./CompareKeys";
import NewMessage from "./NewMessage";
import PinCodeModal, { type PinMode } from "./PinCode";
import { CONTAINERS, type Container } from "@/lib/api/messaging-inbox";
import type { Conversation, Message, Messaging, MomentReply, SearchResult } from "./useMessaging";
import { wordsOf } from "@/lib/api/message-search";
import {
  ATTACHMENT_ACCEPT, MAX_ATTACHMENT_LABEL, checkAttachment, downloadAttachment, formatSize, inlineSrc, kindOf, loadInline, type Attachment, type AttachmentKind,
} from "./attachments";

const iconBtn = "grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted outline-none transition-colors hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-40";

// ---------------------------------------------------------------- Pin Code prompt

/**
 * The nudge to set the Pin Code, or to enter it — on a new device, or every 30 days. Shown above the
 * conversations and above a thread; opening it shows the Pin Code dialog.
 */
export function KeyBanner({ m }: { m: Messaging; compact?: boolean }) {
  const [mode, setMode] = useState<PinMode | null>(null);
  if (m.keyState !== "setup" && m.keyState !== "restore" && !mode) return null;
  const restore = m.keyState === "restore";
  const text = !restore ? "Set a 5-digit Pin Code to keep your messages readable on all your devices."
    : m.pinLocked && m.holdsBackupKey ? `It's been ${m.pinDays} days since you entered your Pin Code here. New messages are waiting until you enter it.`
      : "Enter your Pin Code to see your messages on this device.";
  return (
    <>
      {(m.keyState === "setup" || restore) && (
        <div className={`mx-3 mb-2 flex items-start gap-2.5 rounded-xl ${restore ? "bg-warn-bg text-warn" : "bg-primary-50 text-primary-ink"} px-3 py-2.5 text-[13px]`}>
          <LuLock size={15} className="mt-0.5 shrink-0" />
          <span className="flex-1">
            {text}{" "}
            <button onClick={() => setMode(restore ? "restore" : "setup")} className="font-semibold underline">{restore ? "Enter Pin Code" : "Set Pin Code"}</button>
          </span>
        </div>
      )}
      <PinCodeModal key={mode ?? "none"} m={m} mode={mode} onClose={() => setMode(null)} />
    </>
  );
}

/** "New message" — opens the follows + followers people search. Personal inbox only (the endpoint is the person's). */
export function NewMessageButton({ m, className }: { m: Messaging; className: string }) {
  const [open, setOpen] = useState(false);
  if (m.scope !== "personal") return null;
  return (
    <>
      <button aria-label="New message" title="New message" onClick={() => setOpen(true)} className={className}><LuSquarePen size={17} /></button>
      <NewMessage m={m} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

// ---------------------------------------------------------------- conversation list

type View = "chats" | "followers" | "following";

/**
 * The chats. There are no Chats / Followers / Following tabs: an empty inbox offers "Message a follower", which
 * shows who follows this inbox's owner (the gym, or the person); picking someone opens the conversation with
 * them, creating it if needed, and "Back to chats" returns.
 */
export function ConversationList({ m, compact = false, onPick }: { m: Messaging; compact?: boolean; onPick?: (c: Conversation) => void }) {
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>("chats");
  const [people, setPeople] = useState<{ key: string; rows: FollowPerson[]; failed: boolean } | null>(null);
  const [composing, setComposing] = useState(false);
  const q = query.trim().toLowerCase();
  const rows = q ? m.list.filter((c) => c.title.toLowerCase().includes(q)) : m.list;
  const size = compact ? 40 : 48;

  // Whose followers: the gym's in the gym inbox, the person's own in the personal one.
  const ownerId = m.scope === "gym" ? m.gymId : m.meId;
  const ownerKind = m.scope === "gym" ? "gym" : "user";
  const key = view === "chats" || !ownerId ? "" : `${ownerKind}:${ownerId}:${view}`;
  // Re-read the open list when a follow changes it — one made here, or someone following this account.
  const [tick, setTick] = useState(0);
  useEffect(() => onAudienceChange(() => setTick((n) => n + 1)), []);
  useEffect(() => {
    if (!key || !ownerId || view === "chats") return;
    let live = true;
    followPeople({ id: ownerId, kind: ownerKind }, view)
      .then((list) => live && setPeople({ key, rows: list, failed: false }))
      .catch(() => live && setPeople({ key, rows: [], failed: true }));
    return () => { live = false; };
  }, [key, ownerId, ownerKind, view, tick]);
  const loaded = people?.key === key ? people : null;
  const shown = (loaded?.rows ?? []).filter((p) => p.id !== m.meId && (!q || p.name.toLowerCase().includes(q)));

  const message = async (p: FollowPerson) => {
    const existing = m.list.find((c) => c.targetUserId === p.id && (m.scope === "gym" || !c.targetGymId));
    if (existing) await m.openConversation(existing);
    else await m.startWith(p.id);
    setView("chats");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <KeyBanner m={m} compact={compact} />
      <div className="px-3 pb-2">
        <label className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-muted focus-within:border-primary focus-within:ring-3 focus-within:ring-primary-50">
          <LuSearch size={16} className="shrink-0" />
          <input aria-label={view === "chats" ? "Search conversations" : "Search people"} placeholder={view === "chats" ? "Search conversations" : "Search people"} value={query} onChange={(e) => setQuery(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted" />
        </label>
        {m.gymId && (
          <div role="group" aria-label="Inbox" className="mt-2 flex gap-1.5">
            {([["gym", m.me?.gymName || "Gym", LuBuilding2], ["personal", "Personal", LuUser]] as const).map(([k, text, Icon]) => (
              <button key={k} aria-pressed={m.scope === k} onClick={() => m.setScope(k)}
                title={k === "gym" ? "Conversations between the gym and people — replies are sent as the gym" : "Your own conversations — replies are sent as you"}
                className={`flex min-w-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-semibold ${m.scope === k ? "bg-primary text-on-primary" : "bg-background text-muted hover:text-foreground"}`}>
                <Icon size={14} className="shrink-0" /><span className="truncate">{text}</span>
              </button>
            ))}
          </div>
        )}
        {view === "chats" && <FolderPicker m={m} />}
        {view !== "chats" && (
          <button onClick={() => setView("chats")} className="mt-2 inline-flex items-center gap-1.5 text-[13px] font-semibold text-muted hover:text-foreground">
            <LuArrowLeft size={15} />Back to chats
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 pt-1">
        {view !== "chats" ? (
          !loaded ? (
            <Skeleton size={size} />
          ) : shown.length === 0 ? (
            <p className="px-4 py-10 text-center text-muted">
              {loaded.failed ? "Couldn't load that list." : q ? "Nobody matches that." : view === "followers" ? "No followers yet." : "Not following anyone yet."}
            </p>
          ) : (
            <ul className="grid gap-0.5">
              {shown.map((p) => (
                <li key={p.id} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-background">
                  <Avatar name={p.name} size={size} src={mediaUrl(p.avatarUrl)} />
                  <Link href={`/users/${p.id}`} className="min-w-0 flex-1 hover:underline">
                    <span className="block truncate font-semibold">{p.name}</span>
                    <span className="block truncate text-[13px] text-muted">{view === "followers" ? "Follows you" : "Following"}</span>
                  </Link>
                  <button aria-label={`Message ${p.name}`} title={`Message ${p.name}`} disabled={m.starting} onClick={() => void message(p)}
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary text-on-primary shadow-[0_4px_10px_-4px_rgba(74,140,40,.6)] outline-none transition-colors hover:bg-primary-600 focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50">
                    <LuMessageCircle size={17} />
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : m.loading ? (
          <Skeleton size={size} />
        ) : q ? (
          <SearchView m={m} query={query} rows={rows} size={size} onPick={onPick} />
        ) : rows.length === 0 ? (
          <div className="px-4 py-10 text-center text-muted">
            <p>{m.container === "requests" ? "No message requests. Messages from people you don't follow, and who don't follow you, wait here."
              : m.container === "archived" ? "No archived conversations."
                : m.container === "spam" ? "Nothing in spam."
                  : "No conversations yet."}</p>
            {m.container === "inbox" && (
              <button onClick={() => setView("followers")} className="mt-2 inline-flex items-center gap-1.5 font-semibold text-primary-ink"><LuMessageCircle size={16} />Message a follower</button>
            )}
            {m.container === "inbox" && m.scope === "personal" && (
              <button onClick={() => setComposing(true)} className="mt-2 flex w-full items-center justify-center gap-1.5 font-semibold text-primary-ink"><LuSquarePen size={16} />New message</button>
            )}
          </div>
        ) : (
          <ul className="grid gap-0.5">
            {rows.map((c) => <ChatRow key={c.id} m={m} c={c} size={size} onPick={onPick} />)}
          </ul>
        )}
      </div>
      <NewMessage m={m} open={composing} onClose={() => setComposing(false)} />
    </div>
  );
}

const FOLDER_ICONS: Record<Container, React.ComponentType<{ size?: number; className?: string }>> = {
  inbox: LuInbox, requests: LuMailQuestion, archived: LuArchive, spam: LuShieldAlert,
};

/** Inbox / Requests / Archived / Spam — a native select under the styled face, so keyboard and screen readers get the real thing. */
function FolderPicker({ m }: { m: Messaging }) {
  const Icon = FOLDER_ICONS[m.container];
  const label = CONTAINERS.find((k) => k.id === m.container)?.label ?? "Inbox";
  return (
    <div className="relative mt-2 flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3.5 py-2.5 shadow-[0_1px_2px_rgba(18,22,18,.05)] focus-within:border-primary focus-within:ring-3 focus-within:ring-primary-50">
      <Icon size={17} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate font-semibold">{label}</span>
      {m.container === "inbox" && m.unread > 0 && <span className="rounded-full bg-bad px-1.5 py-0.5 text-[10px] font-bold text-white">{m.unread}</span>}
      <LuChevronDown size={17} className="shrink-0 text-muted" />
      <select aria-label="Folder" value={m.container} onChange={(e) => m.setContainer(e.target.value as Container)}
        className="absolute inset-0 cursor-pointer opacity-0">
        {CONTAINERS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
      </select>
    </div>
  );
}

/** "2:50 AM" today, "Mon" this week, otherwise "Nov 16" — the short form for the list. */
function shortStamp(t: number, now = Date.now()): string {
  const d = new Date(t);
  if (new Date(now).toDateString() === d.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (now - t < 6 * 86_400_000) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function ChatRow({ m, c, size, onPick, children }: { m: Messaging; c: Conversation; size: number; onPick?: (c: Conversation) => void; children?: React.ReactNode }) {
  const on = m.active?.id === c.id;
  const at = c.lastAt ? time(c.lastAt) : 0;
  return (
    <li>
      <button onClick={() => { void m.openConversation(c); onPick?.(c); }} aria-current={on}
        className={`relative flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${on ? "bg-primary-50/70 before:absolute before:inset-y-1.5 before:-left-1 before:w-1 before:rounded-full before:bg-primary" : "hover:bg-background"}`}>
        <Avatar name={c.title} size={size} src={mediaUrl(c.avatarUrl)} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className={`min-w-0 flex-1 truncate ${c.unread ? "font-extrabold" : "font-bold"}`}>{c.title}</span>
            {!children && at > 0 && <span className={`shrink-0 text-xs ${c.unread ? "font-semibold text-primary-ink" : "text-muted"}`}>{shortStamp(at)}</span>}
          </span>
          {children ?? (
            <span className="flex items-center gap-2">
              <span className={`min-w-0 flex-1 truncate text-[13px] ${c.unread ? "font-semibold text-foreground" : "text-muted"}`}>
                {c.unread ? `${c.unread} new message${c.unread === 1 ? "" : "s"}` : c.sub || (c.lastAt ? <><LuLock size={11} className="mr-1 inline" />Encrypted message</> : "No messages yet")}
              </span>
              {c.unread > 0 && <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full bg-primary" />}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** Marks the words of `text` that start with a query word — the same prefix rule the search tokens use. */
function Highlight({ text, words }: { text: string; words: string[] }) {
  const parts = text.split(/([\p{L}\p{N}]+)/u);
  return (
    <>
      {parts.map((part, i) => {
        const w = part.normalize("NFKC").toLowerCase();
        return words.some((q) => w.startsWith(q)) ? <mark key={i} className="rounded bg-primary-50 px-0.5 font-semibold text-primary-ink">{part}</mark> : <span key={i}>{part}</span>;
      })}
    </>
  );
}

const SEARCH_DELAY = 300;

/**
 * The chats view while searching: conversations whose name matches, then messages whose text matches
 * (`useMessaging.searchText`, blinded tokens, so the words never reach the server).
 */
function SearchView({ m, query, rows, size, onPick }: { m: Messaging; query: string; rows: Conversation[]; size: number; onPick?: (c: Conversation) => void }) {
  const words = wordsOf(query);
  const wordKey = words.join(" ");
  const [state, setState] = useState<{ key: string; results: SearchResult[] | null; failed: boolean } | null>(null);
  const search = m.searchText;
  const searchRef = useRef(search);
  useEffect(() => { searchRef.current = search; }, [search]);

  useEffect(() => {
    if (!wordKey) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      searchRef.current(wordKey, ctl.signal)
        .then((results) => setState({ key: wordKey, results, failed: false }))
        .catch((e) => { if ((e as Error)?.name !== "AbortError") setState({ key: wordKey, results: [], failed: true }); });
    }, SEARCH_DELAY);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [wordKey, m.master, m.scope]);

  const done = state?.key === wordKey ? state : null;
  const results = done?.results ?? [];
  const noKey = done !== null && done.results === null;
  const heading = "px-2 pb-1 pt-3 text-[12px] font-bold uppercase tracking-wide text-muted";

  return (
    <div aria-live="polite">
      {rows.length > 0 && (
        <>
          <h3 className={heading}>Chats</h3>
          <ul className="grid gap-0.5">{rows.map((c) => <ChatRow key={c.id} m={m} c={c} size={size} onPick={onPick} />)}</ul>
        </>
      )}
      {words.length === 0 ? (
        rows.length === 0 && <p className="px-4 py-10 text-center text-muted">No conversation matches that.</p>
      ) : (
        <>
          <h3 className={heading}>Messages</h3>
          {!done ? (
            <p className="flex items-center gap-2 px-2 py-3 text-[13px] text-muted"><LuSearch size={14} className="animate-pulse" />Searching messages…</p>
          ) : noKey ? (
            <p className="px-2 py-3 text-[13px] text-muted">
              <LuLock size={13} className="mr-1 inline" />
              {m.keyState === "restore" ? "Enter your Pin Code to search message text on this device." : "Set a Pin Code to search message text. Your messages are encrypted, so search works from a key only your devices hold."}
            </p>
          ) : done.failed ? (
            <p className="px-2 py-3 text-[13px] text-muted">Couldn&apos;t search messages. Try again in a moment.</p>
          ) : results.length === 0 ? (
            <p className="px-2 py-3 text-[13px] text-muted">No messages match that.</p>
          ) : (
            <ul className="grid gap-0.5">
              {results.map((r) => {
                const first = r.hits.find((h) => h.text) ?? r.hits[0];
                const more = r.total - 1;
                return (
                  <ChatRow key={r.conversation.id} m={m} c={r.conversation} size={size} onPick={onPick}>
                    <span className="block truncate text-[13px] text-muted">
                      {first?.mine && "You: "}
                      {first?.text ? <Highlight text={first.text} words={words} /> : <><LuLock size={11} className="mr-1 inline" />Encrypted message</>}
                    </span>
                    {more > 0 && <span className="block text-[12px] text-muted">+{more} more matching message{more === 1 ? "" : "s"}</span>}
                  </ChatRow>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function Skeleton({ size }: { size: number }) {
  return (
    <ul aria-hidden className="grid gap-1">
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className="flex items-center gap-3 px-2 py-2">
          <span style={{ width: size, height: size }} className="shrink-0 animate-pulse rounded-full bg-background" />
          <span className="grid flex-1 gap-1.5"><span className="h-3 w-1/2 animate-pulse rounded bg-background" /><span className="h-2.5 w-1/3 animate-pulse rounded bg-background" /></span>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- thread

const time = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
};

/** "3:42 PM" today, "Mon 3:42 PM" this week, otherwise "Nov 16, 3:42 PM". */
function stamp(t: number, now = Date.now()): string {
  const d = new Date(t);
  const clock = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (new Date(now).toDateString() === d.toDateString()) return clock;
  if (now - t < 6 * 86_400_000) return `${d.toLocaleDateString([], { weekday: "short" })} ${clock}`;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${clock}`;
}

const GROUP_GAP = 2 * 60_000; // messages closer than this from the same side read as one run
const STAMP_GAP = 15 * 60_000; // a quiet spell longer than this starts a new run

const EMOJI = ["😀", "😂", "😍", "🥰", "😎", "🤔", "😢", "👍", "🙏", "💪", "🔥", "🎉", "❤️", "💯", "👏", "🏋️"];

/** "Today", "Yesterday", a weekday this week, otherwise the date — for the separator pill. */
function dayLabel(t: number, now = Date.now()): string {
  const d = new Date(t);
  const today = new Date(now);
  if (today.toDateString() === d.toDateString()) return "Today";
  if (new Date(now - 86_400_000).toDateString() === d.toDateString()) return "Yesterday";
  if (now - t < 6 * 86_400_000) return d.toLocaleDateString([], { weekday: "long" });
  return d.toLocaleDateString([], { month: "short", day: "numeric", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}

/** What a moment reply was about: the moment's picture and caption, above the reply's own text. */
function MomentReplyCard({ moment, mine }: { moment: MomentReply; mine: boolean }) {
  const still = mediaUrl(moment.thumbnailUrl || moment.mediaUrl);
  const video = /\.(mp4|mov|webm)(\?|$)/i.test(still);
  // A moment expires or is deleted, and its file goes with it: show a plain tile, not a broken image.
  const [gone, setGone] = useState(false);
  const tile = "h-12 w-16 shrink-0 rounded-lg bg-black object-cover";
  return (
    <span className={`mb-1.5 flex items-center gap-2.5 rounded-xl px-1.5 py-1.5 text-left ${mine ? "bg-on-primary/[.07]" : "bg-surface"}`}>
      {still && (gone
        ? <span title="This moment is no longer available" className={`grid h-12 w-16 shrink-0 place-items-center rounded-lg ${mine ? "bg-on-primary/10" : "bg-background"}`}><LuCircleDashed size={18} className="opacity-60" /></span>
        : video
          ? <video src={still} muted playsInline preload="metadata" onError={() => setGone(true)} className={tile} />
          // eslint-disable-next-line @next/next/no-img-element
          : <img src={still} alt="" loading="lazy" onError={() => setGone(true)} className={tile} />)}
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 text-[12px] font-semibold opacity-80"><LuCircleDashed size={13} />{mine ? "Replied to a moment" : "Replied to your moment"}</span>
        {moment.caption && <span className="block truncate text-[13px] opacity-80">{moment.caption}</span>}
      </span>
    </span>
  );
}

const FILE_ICONS: Record<AttachmentKind, React.ComponentType<{ size?: number; className?: string }>> = {
  image: LuFile, video: LuFile, audio: LuFileAudio, pdf: LuFileText, doc: LuFileText, code: LuFileCode, archive: LuFileArchive, file: LuFile,
};

/**
 * An uploaded attachment, opened for display: downloaded and decrypted once `wanted`, then shown from an
 * object URL that is freed again when the bubble goes. Small attachments already sit in the message.
 */
function useInline(a: Attachment, wanted: boolean) {
  const [loaded, setLoaded] = useState<{ url: string; error: string } | null>(null);
  const local = inlineSrc(a);
  const need = wanted && !local && !!a.remote;
  useEffect(() => {
    if (!need) return;
    let live = true;
    let url = "";
    loadInline(a)
      .then((u) => { url = u; if (live) setLoaded({ url: u, error: "" }); else URL.revokeObjectURL(u); })
      .catch((e: Error) => live && setLoaded({ url: "", error: e.message || "Couldn't load that file." }));
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
    // The attachment is identified by its id; a new object for the same file must not reload it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [need, a.remote?.id]);
  return { src: local || loaded?.url || "", error: loaded?.error ?? "", loading: need && !loaded };
}

/** A file in a bubble: pictures and MP4 inline, audio with a player, everything else as a card that downloads. */
function AttachmentView({ a, mine }: { a: Attachment; mine: boolean }) {
  const kind = kindOf(a);
  // Pictures open by themselves; an uploaded video or audio (up to 100 MB) waits until it is played.
  const [play, setPlay] = useState(false);
  const { src, error, loading } = useInline(a, kind === "image" || play);
  const [saving, setSaving] = useState("");
  const save = () => {
    setSaving("…");
    downloadAttachment(a).then(() => setSaving(""), (e: Error) => setSaving(e.message || "Couldn't download that file."));
  };
  if (kind === "image" && (src || loading)) {
    return (
      <button type="button" onClick={save} title={`Download ${a.name}`} className="mb-1 block overflow-hidden rounded-xl">
        {src
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={src} alt={a.name} className="max-h-72 w-auto max-w-full object-contain" />
          : <span aria-label={`Loading ${a.name}`} className="block h-48 w-64 max-w-full animate-pulse bg-black/10" />}
      </button>
    );
  }
  if (kind === "video" && src) return <video src={src} controls autoPlay={play} playsInline preload="metadata" className="mb-1 max-h-72 max-w-full rounded-xl bg-black" />;
  const Icon = FILE_ICONS[kind];
  const playable = (kind === "video" || kind === "audio") && !!a.remote && !src;
  return (
    <span className="mb-1 block min-w-[220px]">
      <span className={`flex items-center gap-2.5 rounded-xl px-2 py-2 ${mine ? "bg-on-primary/[.07]" : "bg-surface"}`}>
        {playable
          ? <button type="button" onClick={() => setPlay(true)} disabled={loading} aria-label={`Play ${a.name}`} title="Play"
              className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${mine ? "bg-on-primary/10" : "bg-primary-50 text-primary-ink"}`}>
              {loading ? <LuLoaderCircle size={20} className="animate-spin" /> : <LuPlay size={20} />}
            </button>
          : <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${mine ? "bg-on-primary/10" : "bg-primary-50 text-primary-ink"}`}><Icon size={20} /></span>}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold">{a.name}</span>
          <span className="block text-xs opacity-75">{error || (saving && saving !== "…" ? saving : formatSize(a.size))}</span>
        </span>
        <button type="button" onClick={save} disabled={saving === "…"} aria-label={`Download ${a.name}`} title="Download"
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-60 ${mine ? "hover:bg-on-primary/10" : "hover:bg-background"}`}>
          {saving === "…" ? <LuLoaderCircle size={17} className="animate-spin" /> : <LuDownload size={17} />}
        </button>
      </span>
      {kind === "audio" && src && <audio src={src} controls autoPlay={play} preload="metadata" className="mt-1.5 h-9 w-full" />}
    </span>
  );
}

function Bubbles({ messages, title, avatar, lockedNote }: { messages: Message[]; title: string; avatar: string; lockedNote: string }) {
  return (
    <>
      {messages.map((msg, i) => {
        const prev = messages[i - 1];
        const next = messages[i + 1];
        const at = time(msg.at);
        const newDay = at > 0 && (!prev || !time(prev.at) || new Date(time(prev.at)).toDateString() !== new Date(at).toDateString());
        const quiet = !prev || newDay || (at && time(prev.at) && at - time(prev.at) > STAMP_GAP);
        const joinsPrev = !!prev && !quiet && prev.mine === msg.mine && at - time(prev.at) < GROUP_GAP;
        const nextAt = next ? time(next.at) : 0;
        const nextBreaks = !!next && (nextAt - at > STAMP_GAP || (nextAt > 0 && new Date(nextAt).toDateString() !== new Date(at).toDateString()));
        const joinsNext = !!next && !nextBreaks && next.mine === msg.mine && nextAt - at < GROUP_GAP;
        // A run of bubbles shares one squared-off edge on the sender's side, like a single block.
        const shape = msg.mine
          ? `${joinsPrev ? "rounded-tr-md" : ""} ${joinsNext ? "rounded-br-md" : ""}`
          : `${joinsPrev ? "rounded-tl-md" : ""} ${joinsNext ? "rounded-bl-md" : ""}`;
        const media = !msg.locked && msg.attachment && ["image", "video"].includes(kindOf(msg.attachment));
        return (
          <div key={msg.id}>
            {newDay && (
              <div role="separator" className="flex items-center gap-3 py-4">
                <span className="h-px flex-1 bg-line" />
                <span className="rounded-full bg-background px-3 py-1 text-xs font-semibold text-muted">{dayLabel(at)}</span>
                <span className="h-px flex-1 bg-line" />
              </div>
            )}
            <div className={`flex items-end gap-2 ${joinsPrev ? "mt-0.5" : "mt-3"} ${msg.mine ? "justify-end" : ""}`}>
              {!msg.mine && (joinsNext ? <span className="w-8 shrink-0" /> : <Avatar name={title} size={32} src={avatar} />)}
              <div title={at ? stamp(at) : undefined}
                className={`max-w-[75%] whitespace-pre-wrap break-words rounded-[20px] leading-snug ${media ? "p-1.5" : "px-4 py-2.5"} ${shape} ${msg.mine ? "bg-primary text-on-primary" : "bg-background text-foreground"} ${msg.pending ? "opacity-70" : ""}`}>
                {msg.locked ? (
                  <span className={`flex items-center gap-1.5 ${msg.mine ? "text-on-primary/70" : "text-muted"}`}><LuLock size={14} className="shrink-0" />{lockedNote}</span>
                ) : (<>
                  {msg.moment && <MomentReplyCard moment={msg.moment} mine={msg.mine} />}
                  {msg.attachment && <AttachmentView a={msg.attachment} mine={msg.mine} />}
                  {msg.text && <span className={media ? "block px-2.5 pb-1" : ""}>{msg.text}</span>}
                </>)}
                {!msg.locked && !msg.moment && msg.text && (() => { const link = findMomentLink(msg.text); return link ? <MomentPreview link={link} mine={msg.mine} /> : null; })()}
              </div>
            </div>
            {!joinsNext && (
              <p className={`mt-1 flex items-center gap-1 text-[11px] text-muted ${msg.mine ? "justify-end pr-1" : "pl-10"}`}>
                {msg.pending ? "Sending…" : at > 0 && new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                {msg.mine && !msg.pending && (msg.read
                  ? <LuCheckCheck size={14} aria-label="Seen" className="text-primary-ink" />
                  : <LuCheck size={14} aria-label="Sent" />)}
              </p>
            )}
          </div>
        );
      })}
    </>
  );
}

/**
 * The open conversation: header, bubbles, composer. `onBack` shows a back arrow (always in the chat box, and
 * on small screens on the page, where the list and the thread take turns); `onClose` and `fullHref` are the
 * chat box's close and open-in-full controls.
 */
export function Thread({ m, compact = false, onBack, onClose, fullHref }: { m: Messaging; compact?: boolean; onBack?: () => void; onClose?: () => void; fullHref?: string }) {
  const c = m.active;
  const box = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [picking, setPicking] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [menu, setMenu] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pinMode, setPinMode] = useState<PinMode | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileProblem, setFileProblem] = useState("");
  const filePicker = useRef<HTMLInputElement>(null);
  // Keep the newest message in view: on opening a thread, on every new message, and when "typing" appears.
  // Older messages loading in above don't count — those keep the reader where they were.
  const lastId = m.messages[m.messages.length - 1]?.id;
  const firstId = m.messages[0]?.id;
  const typing = m.peerTyping;
  const openId = c?.id;
  const heightBefore = useRef(0);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId, typing, openId]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (heightBefore.current && el.scrollHeight > heightBefore.current) el.scrollTop += el.scrollHeight - heightBefore.current;
    heightBefore.current = 0;
  }, [firstId]);
  const loadOlder = () => {
    heightBefore.current = scroller.current?.scrollHeight ?? 0;
    void m.loadOlder();
  };
  if (!c) return null;

  const fit = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  };
  const submit = () => {
    const sending = file;
    void m.send(undefined, sending ?? undefined).then((ok) => { if (!ok && sending) setFile((f) => f ?? sending); });
    setFile(null);
    setFileProblem("");
    setPicking(false);
    if (box.current) box.current.style.height = "auto";
    box.current?.focus();
  };
  const pick = (f: File | undefined) => {
    if (!f) return;
    const problem = checkAttachment(f);
    setFileProblem(problem ?? "");
    setFile(problem ? null : f);
  };
  const add = (emoji: string) => {
    m.setDraft(`${m.draft}${emoji}`);
    box.current?.focus();
  };
  const ready = m.canSend && c.canMessage !== false;
  const anyLocked = m.messages.some((x) => x.locked);
  const lockedNote = m.keyState === "restore" ? "Enter your Pin Code to read this" : "Can't be read on this device";
  // Person-to-person messages wait on the server until this device enters its Pin Code.
  const held = m.withPerson && (!!c.pinLocked || m.pinLocked);
  const isRequest = c.container === "requests";
  const act = (fn: () => Promise<void>) => { setMenu(false); void fn(); };
  const typed = m.draft.trim().length > 0 || !!file;
  const sendBtn = "grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary text-on-primary shadow-[0_6px_14px_-6px_rgba(74,140,40,.55)] outline-none transition-colors hover:bg-primary-600 focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-40";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className={`flex items-center gap-2 border-b border-line ${compact ? "px-2 py-2" : "px-4 py-3 sm:px-5"}`}>
        {onBack && <button aria-label="Back to conversations" onClick={onBack} className={`${iconBtn} ${compact ? "" : "lg:hidden"}`}><LuArrowLeft size={18} /></button>}
        <Avatar name={c.title} size={compact ? 34 : 48} src={mediaUrl(c.avatarUrl)} />
        <span className="min-w-0 flex-1 pl-1">
          <b className={`block truncate ${compact ? "" : "text-lg font-extrabold"}`}>{c.title}</b>
          <span className="flex items-center gap-1 truncate text-xs text-muted">
            {c.deactivated ? "Account unavailable" : m.peerTyping ? "Typing…" : m.canSend ? <><LuLock size={11} className="shrink-0" />End-to-end encrypted</> : m.busy ? "Opening…" : "Waiting for their key"}
          </span>
        </span>
        {m.withPerson && c.targetUserId && <button aria-label="Compare keys" title="Compare keys" onClick={() => setComparing(true)} className={iconBtn}><LuShieldCheck size={18} /></button>}
        {m.withPerson && c.targetUserId && c.canViewProfile !== false && <Link href={`/users/${c.targetUserId}`} aria-label="View profile" title="View profile" className={iconBtn}><LuUser size={19} /></Link>}
        <div className="relative">
          <button aria-label="Conversation options" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)} className={iconBtn}><LuEllipsis size={18} /></button>
          {menu && (
            <>
              <div className="fixed inset-0 z-20" onClick={() => setMenu(false)} />
              <div role="menu" className="absolute right-0 top-10 z-30 w-60 rounded-xl border border-line bg-surface p-1.5 text-[14px] shadow-xl">
                {isRequest && <MenuItem icon={LuCheck} label="Accept request" onClick={() => act(() => m.accept(c))} />}
                {c.container === "archived"
                  ? <MenuItem icon={LuArchiveRestore} label="Move to inbox" onClick={() => act(() => m.moveTo(c, "inbox"))} />
                  : !isRequest && <MenuItem icon={LuArchive} label="Archive" hint="Hide it from your inbox, without notifications" onClick={() => act(() => m.moveTo(c, "archived"))} />}
                {c.container === "spam"
                  ? <MenuItem icon={LuInbox} label="Not spam" hint="Move it back to your inbox" onClick={() => act(() => m.moveTo(c, "inbox"))} />
                  : <MenuItem icon={LuShieldAlert} label="Mark as spam" onClick={() => act(() => m.moveTo(c, "spam"))} />}
                {m.withPerson && c.targetUserId && (c.messageBlockedByMe
                  ? <MenuItem icon={LuMessageCircle} label="Unblock messages" onClick={() => act(() => m.setMessageBlock(c, false))} />
                  : <MenuItem icon={LuMessageSquareOff} label="Block messages" hint="Stop getting their messages" onClick={() => act(() => m.setMessageBlock(c, true))} />)}
                <div className="my-1 h-px bg-line" />
                <MenuItem icon={LuTrash2} label="Delete conversation" danger onClick={() => { setMenu(false); setDeleting(true); }} />
              </div>
            </>
          )}
        </div>
        {fullHref && <Link href={fullHref} aria-label="Open in Messages" title="Open in Messages" className={iconBtn}><LuMaximize2 size={16} /></Link>}
        {onClose && <button aria-label="Close chat" onClick={onClose} className={iconBtn}><LuX size={18} /></button>}
      </header>

      {/* On the wide page the list beside the thread already shows this; the chat box and phones need it here. */}
      {anyLocked && m.keyState === "restore" && !held && <div className={`pt-2 ${compact ? "" : "lg:hidden"}`}><KeyBanner m={m} compact={compact} /></div>}
      {isRequest && (
        <div className="flex flex-wrap items-center gap-2 bg-primary-50 px-4 py-2.5 text-[13px] text-primary-ink">
          <LuInbox size={15} className="shrink-0" />
          <span className="min-w-0 flex-1">Message request — accept it to move this chat to your Inbox and get notified.</span>
          <button onClick={() => void m.accept(c)} className="rounded-full bg-primary px-3 py-1 font-semibold text-on-primary">Accept</button>
          <button onClick={() => void m.moveTo(c, "spam")} className="font-semibold underline">Spam</button>
        </div>
      )}
      {c.messageBlockedByMe && (
        <div className="flex items-center gap-2 bg-background px-4 py-2.5 text-[13px] text-muted">
          <LuMessageSquareOff size={15} className="shrink-0" />
          <span className="flex-1">You&apos;ve blocked messages from them. They can still write, but nothing reaches you.</span>
          <button onClick={() => void m.setMessageBlock(c, false)} className="shrink-0 font-semibold text-primary-ink underline">Unblock</button>
        </div>
      )}
      {!m.canSend && !m.busy && c.canMessage !== false && !held && (
        <div className="flex items-start gap-2 bg-warn-bg px-4 py-2.5 text-[13px] text-warn">
          <span className="flex-1">{m.noKeyNote}</span>
          <button onClick={() => void m.refresh()} className="inline-flex shrink-0 items-center gap-1 font-semibold underline"><LuRefreshCw size={13} />Refresh</button>
        </div>
      )}

      <div ref={scroller} role="log" aria-label={`Messages with ${c.title}`} className={`min-h-0 flex-1 overflow-y-auto ${compact ? "px-2.5" : "px-4 sm:px-6"} pb-3`}
        onScroll={(e) => { if (m.hasOlder && !m.loadingOlder && e.currentTarget.scrollTop < 40) loadOlder(); }}>
        {m.hasOlder && (
          <div className="flex justify-center pt-3">
            <button onClick={loadOlder} disabled={m.loadingOlder} className="rounded-full bg-background px-3 py-1 text-xs font-semibold text-muted hover:text-foreground disabled:opacity-60">
              {m.loadingOlder ? "Loading…" : "Load earlier messages"}
            </button>
          </div>
        )}
        {held && m.messages.length === 0 && !m.busy ? (
          <div className="grid place-items-center gap-2 py-12 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-warn-bg text-warn"><LuLock size={24} /></span>
            <b className="text-lg">Enter your Pin Code to see messages</b>
            <p className="max-w-xs text-muted">New messages wait until you enter it. You&apos;ll be asked again in {m.pinDays} days.</p>
            <button onClick={() => setPinMode(m.keyState === "setup" ? "setup" : "restore")} className="mt-1 rounded-full bg-primary px-4 py-2 font-semibold text-on-primary">Enter Pin Code</button>
          </div>
        ) : m.messages.length === 0 ? (
          m.busy ? (
            <div aria-hidden className="grid gap-2 py-6">
              {[40, 55, 30].map((w, i) => <span key={w} style={{ width: `${w}%` }} className={`h-9 animate-pulse rounded-[18px] bg-background ${i === 1 ? "ml-auto" : ""}`} />)}
            </div>
          ) : (
            <div className="grid place-items-center gap-2 py-12 text-center">
              <Avatar name={c.title} size={64} src={mediaUrl(c.avatarUrl)} />
              <b className="text-lg">{c.title}</b>
              <p className="text-muted">Say hello — this is the start of your conversation.</p>
            </div>
          )
        ) : <Bubbles messages={m.messages} title={c.title} avatar={mediaUrl(c.avatarUrl)} lockedNote={lockedNote} />}
        {m.peerTyping && (
          <div className="mt-2.5 flex items-end gap-2" aria-label={`${c.title} is typing`}>
            <Avatar name={c.title} size={28} src={mediaUrl(c.avatarUrl)} />
            <span className="flex gap-1 rounded-[18px] bg-background px-3.5 py-3">
              {[0, 150, 300].map((d) => <span key={d} style={{ animationDelay: `${d}ms` }} className="h-2 w-2 animate-bounce rounded-full bg-muted motion-reduce:animate-none" />)}
            </span>
          </div>
        )}
      </div>

      {c.canMessage === false ? (
        <div className={`border-t border-line text-center text-[14px] text-muted ${compact ? "p-3" : "px-4 py-4"}`}>
          {c.blockedByMe ? (
            <button onClick={() => void m.unblockPerson(c)} className="inline-flex items-center gap-1.5 font-semibold text-foreground hover:underline">
              <LuBan size={15} className="shrink-0" />{c.disabledReason || "You have blocked this person. Click here to unblock."}
            </button>
          ) : (
            c.disabledReason || "You can’t send messages to this user right now."
          )}
        </div>
      ) : (
      <div className={`relative ${compact ? "border-t border-line p-2" : "px-4 pb-4 pt-2 sm:px-6 sm:pb-5"}`}>
        {picking && (
          <div role="group" aria-label="Emoji" className="absolute bottom-full left-4 mb-1 grid grid-cols-8 gap-0.5 rounded-xl border border-line bg-surface p-1.5 shadow-xl">
            {EMOJI.map((e) => <button key={e} onClick={() => add(e)} className="grid h-8 w-8 place-items-center rounded-lg text-lg hover:bg-background">{e}</button>)}
          </div>
        )}
        {fileProblem && <p role="alert" className="mb-2 rounded-xl bg-bad-bg px-3 py-2 text-[13px] text-bad">{fileProblem}</p>}
        {file && <FileChip key={`${file.name}:${file.size}:${file.lastModified}`} file={file} onRemove={() => setFile(null)} />}
        <div className={`flex items-end gap-1 rounded-[26px] border border-line bg-surface p-1 shadow-[0_1px_2px_rgba(18,22,18,.05),0_6px_18px_-10px_rgba(18,22,18,.15)] focus-within:border-primary/60 ${compact ? "" : "pl-1.5"}`}>
          <button aria-label="Emoji" aria-expanded={picking} disabled={!ready} onClick={() => setPicking((v) => !v)} className={iconBtn}><LuSmile size={20} /></button>
          <span aria-hidden className="mb-2.5 h-5 w-px shrink-0 self-end bg-line" />
          <textarea ref={box} rows={1} aria-label="Message" disabled={!ready} value={m.draft}
            placeholder={!ready ? "Can't send yet" : file ? "Add a caption..." : "Write a message..."}
            onChange={(e) => { m.setDraft(e.target.value); m.emitTyping(); fit(e.target); }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
            className="max-h-[120px] min-w-0 flex-1 resize-none bg-transparent px-2 py-2 leading-snug outline-none placeholder:text-muted disabled:opacity-60" />
          <input ref={filePicker} type="file" accept={ATTACHMENT_ACCEPT} hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
          <button aria-label="Attach a file" title={`Attach a file (up to ${MAX_ATTACHMENT_LABEL})`} disabled={!ready} onClick={() => filePicker.current?.click()} className={iconBtn}><LuPaperclip size={19} /></button>
          {typed ? (
            <button aria-label="Send" disabled={!ready} onClick={submit} className={sendBtn}><LuSend size={18} /></button>
          ) : (
            <button aria-label="Send a thumbs up" disabled={!ready} onClick={() => void m.send("👍")} className={sendBtn}><LuThumbsUp size={18} /></button>
          )}
        </div>
      </div>
      )}
      {m.withPerson && <CompareKeys m={m} open={comparing} onClose={() => setComparing(false)} />}
      <PinCodeModal key={pinMode ?? "none"} m={m} mode={pinMode} onClose={() => setPinMode(null)} />
      <ConfirmModal open={deleting} title="Delete conversation?" confirmLabel="Delete"
        body={<p className="text-muted">Your copy of the conversation with <b className="text-foreground">{c.title}</b> and its history will be removed. They keep theirs, and a new message from them starts a fresh conversation. This can&apos;t be undone.</p>}
        onConfirm={() => { setDeleting(false); void m.remove(c); }} onClose={() => setDeleting(false)} />
    </div>
  );
}

/** The file waiting to go with the next message: a thumbnail for pictures, an icon for the rest. */
function FileChip({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [thumb, setThumb] = useState("");
  const image = /\.(png|jpe?g|webp)$/i.test(file.name);
  useEffect(() => {
    if (!image) return;
    let live = true;
    const r = new FileReader();
    r.onload = () => { if (live) setThumb(String(r.result)); };
    r.readAsDataURL(file);
    return () => { live = false; };
  }, [file, image]);
  const Icon = FILE_ICONS[kindOf({ name: file.name, mime: file.type, size: file.size, data: "" })];
  return (
    <div className="mb-2 flex items-center gap-3 rounded-2xl border border-line bg-surface p-2 pr-3">
      {thumb
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={thumb} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" />
        : <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-primary-50 text-primary-ink"><Icon size={20} /></span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold">{file.name}</span>
        <span className="flex items-center gap-1 text-xs text-muted">{formatSize(file.size)} · <LuLock size={11} className="shrink-0" />Sent end-to-end encrypted</span>
      </span>
      <button aria-label={`Remove ${file.name}`} onClick={onRemove} className={iconBtn}><LuX size={17} /></button>
    </div>
  );
}

function MenuItem({ icon: Icon, label, hint, danger = false, onClick }: { icon: React.ComponentType<{ size?: number; className?: string }>; label: string; hint?: string; danger?: boolean; onClick: () => void }) {
  return (
    <button role="menuitem" onClick={onClick} className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left ${danger ? "text-bad hover:bg-bad-bg" : "hover:bg-background"}`}>
      <Icon size={17} className={`mt-0.5 shrink-0 ${danger ? "" : "text-muted"}`} />
      <span className="min-w-0"><span className="block font-semibold">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
    </button>
  );
}
