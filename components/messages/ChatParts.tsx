"use client";

/**
 * The two halves of a chat — the list of conversations and the open thread — shared by the Messages page and
 * the floating chat box. All state lives in `useMessaging`; these only draw it.
 */
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LuCircleDashed,
  LuArchive, LuArchiveRestore, LuArrowLeft, LuBan, LuBuilding2, LuCheck, LuEllipsis, LuInbox, LuLock, LuMaximize2, LuMessageCircle, LuMessageSquareOff, LuRefreshCw, LuSearch, LuSend,
  LuShieldAlert, LuShieldCheck, LuSmile, LuSquarePen, LuThumbsUp, LuUser, LuX,
} from "react-icons/lu";
import { Avatar } from "@/components/ui/parts";
import { mediaUrl } from "@/lib/api/http";
import { findMomentLink } from "@/lib/api/stories";
import { followPeople, onAudienceChange, type FollowPerson } from "@/lib/api/social";
import MomentPreview from "./MomentPreview";
import CompareKeys from "./CompareKeys";
import NewMessage from "./NewMessage";
import PinCodeModal, { type PinMode } from "./PinCode";
import { CONTAINERS } from "@/lib/api/messaging-inbox";
import type { Conversation, Message, Messaging, MomentReply, SearchResult } from "./useMessaging";
import { wordsOf } from "@/lib/api/message-search";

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
const VIEWS: [View, string][] = [["chats", "Chats"], ["followers", "Followers"], ["following", "Following"]];

/**
 * Chats, plus the two lists of people a chat can be started with: who follows this inbox's owner (the gym, or
 * the person) and who they follow. Picking someone opens the conversation with them, creating it if needed.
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
        <label className="flex items-center gap-2 rounded-full bg-background px-3.5 py-2 text-muted focus-within:ring-2 focus-within:ring-primary/30">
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
        {view === "chats" && (
          <div role="group" aria-label="Folder" className="mt-2 flex gap-1.5 overflow-x-auto">
            {CONTAINERS.map((k) => (
              <button key={k.id} aria-pressed={m.container === k.id} onClick={() => m.setContainer(k.id)}
                className={`shrink-0 rounded-full px-3 py-1 text-[13px] font-semibold ${m.container === k.id ? "bg-primary-50 text-primary-ink" : "bg-background text-muted hover:text-foreground"}`}>
                {k.label}
              </button>
            ))}
          </div>
        )}
        <div role="tablist" aria-label="Show" className="mt-2 flex border-b border-line">
          {VIEWS.map(([v, text]) => (
            <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}
              className={`-mb-px flex-1 border-b-2 px-1 py-2 text-[13px] font-semibold ${view === v ? "border-primary text-primary-ink" : "border-transparent text-muted hover:text-foreground"}`}>
              {text}{v === "chats" && m.unread > 0 && <span className="ml-1.5 rounded-full bg-bad px-1.5 py-0.5 text-[10px] font-bold text-white">{m.unread}</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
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

function ChatRow({ m, c, size, onPick, children }: { m: Messaging; c: Conversation; size: number; onPick?: (c: Conversation) => void; children?: React.ReactNode }) {
  const on = m.active?.id === c.id;
  return (
    <li>
      <button onClick={() => { void m.openConversation(c); onPick?.(c); }} aria-current={on}
        className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${on ? "bg-primary-50" : "hover:bg-background"}`}>
        <Avatar name={c.title} size={size} src={mediaUrl(c.avatarUrl)} />
        <span className="min-w-0 flex-1">
          <span className={`block truncate ${c.unread ? "font-bold" : "font-semibold"}`}>{c.title}</span>
          {children ?? (
            <span className={`block truncate text-[13px] ${c.unread ? "font-semibold text-foreground" : "text-muted"}`}>
              {c.unread ? `${c.unread} new message${c.unread === 1 ? "" : "s"}` : c.sub || (c.lastAt ? <><LuLock size={11} className="mr-1 inline" />{stamp(time(c.lastAt))}</> : "No messages yet")}
            </span>
          )}
        </span>
        {!children && c.unread > 0 && <span aria-hidden className="h-3 w-3 shrink-0 rounded-full bg-primary" />}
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
const STAMP_GAP = 15 * 60_000; // a quiet spell longer than this gets a time line

const EMOJI = ["😀", "😂", "😍", "🥰", "😎", "🤔", "😢", "👍", "🙏", "💪", "🔥", "🎉", "❤️", "💯", "👏", "🏋️"];

/** What a moment reply was about: the moment's picture and caption, above the reply's own text. */
function MomentReplyCard({ moment, mine }: { moment: MomentReply; mine: boolean }) {
  const still = mediaUrl(moment.thumbnailUrl || moment.mediaUrl);
  const video = /\.(mp4|mov|webm)(\?|$)/i.test(still);
  return (
    <span className={`mb-1.5 flex items-center gap-2.5 rounded-xl border px-2 py-1.5 text-left ${mine ? "border-on-primary/20 bg-on-primary/10" : "border-line bg-surface"}`}>
      {still && (video
        ? <video src={still} muted playsInline preload="metadata" className="h-14 w-10 shrink-0 rounded-md bg-black object-cover" />
        // eslint-disable-next-line @next/next/no-img-element
        : <img src={still} alt="" loading="lazy" className="h-14 w-10 shrink-0 rounded-md bg-black object-cover" />)}
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 text-[12px] font-semibold opacity-80"><LuCircleDashed size={13} />{mine ? "You replied to their moment" : "Replied to your moment"}</span>
        {moment.caption && <span className="block truncate text-[13px] opacity-80">{moment.caption}</span>}
      </span>
    </span>
  );
}

function Bubbles({ messages, title, avatar, lockedNote }: { messages: Message[]; title: string; avatar: string; lockedNote: string }) {
  let lastMine = -1;
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].mine) { lastMine = i; break; }

  return (
    <>
      {messages.map((msg, i) => {
        const prev = messages[i - 1];
        const next = messages[i + 1];
        const at = time(msg.at);
        const quiet = !prev || (at && time(prev.at) && at - time(prev.at) > STAMP_GAP);
        const joinsPrev = !!prev && !quiet && prev.mine === msg.mine && at - time(prev.at) < GROUP_GAP;
        const nextQuiet = !!next && time(next.at) - at > STAMP_GAP;
        const joinsNext = !!next && !nextQuiet && next.mine === msg.mine && time(next.at) - at < GROUP_GAP;
        // A run of bubbles shares one squared-off edge on the sender's side, like a single block.
        const shape = msg.mine
          ? `${joinsPrev ? "rounded-tr-md" : ""} ${joinsNext ? "rounded-br-md" : ""}`
          : `${joinsPrev ? "rounded-tl-md" : ""} ${joinsNext ? "rounded-bl-md" : ""}`;
        const note = msg.mine && (msg.pending ? "Sending…" : i === lastMine ? (msg.read ? "Seen" : "Sent") : "");
        return (
          <div key={msg.id}>
            {quiet && at > 0 && <p className="py-3 text-center text-xs font-medium text-muted">{stamp(at)}</p>}
            <div className={`flex items-end gap-2 ${joinsPrev ? "mt-0.5" : "mt-2.5"} ${msg.mine ? "justify-end" : ""}`}>
              {!msg.mine && (joinsNext ? <span className="w-7 shrink-0" /> : <Avatar name={title} size={28} src={avatar} />)}
              <div title={at ? stamp(at) : undefined}
                className={`max-w-[75%] whitespace-pre-wrap break-words rounded-[18px] px-3.5 py-2 leading-snug ${shape} ${msg.mine ? "bg-primary text-on-primary" : "bg-background text-foreground"} ${msg.pending ? "opacity-70" : ""}`}>
                {msg.locked ? (
                  <span className={`flex items-center gap-1.5 ${msg.mine ? "text-on-primary/70" : "text-muted"}`}><LuLock size={14} className="shrink-0" />{lockedNote}</span>
                ) : (<>
                  {msg.moment && <MomentReplyCard moment={msg.moment} mine={msg.mine} />}
                  {msg.text}
                </>)}
                {!msg.locked && !msg.moment && msg.text && (() => { const link = findMomentLink(msg.text); return link ? <MomentPreview link={link} mine={msg.mine} /> : null; })()}
              </div>
            </div>
            {note && <p className="mt-0.5 pr-1 text-right text-[11px] text-muted">{note}</p>}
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
  const [pinMode, setPinMode] = useState<PinMode | null>(null);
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
    void m.send();
    setPicking(false);
    if (box.current) box.current.style.height = "auto";
    box.current?.focus();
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
  const typed = m.draft.trim().length > 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className={`flex items-center gap-2 border-b border-line ${compact ? "px-2 py-2" : "px-3 py-2.5 sm:px-4"}`}>
        {onBack && <button aria-label="Back to conversations" onClick={onBack} className={`${iconBtn} ${compact ? "" : "lg:hidden"}`}><LuArrowLeft size={18} /></button>}
        <Avatar name={c.title} size={compact ? 34 : 40} src={mediaUrl(c.avatarUrl)} />
        <span className="min-w-0 flex-1">
          <b className={`block truncate ${compact ? "" : "text-[17px]"}`}>{c.title}</b>
          <span className="flex items-center gap-1 truncate text-xs text-muted">
            {c.deactivated ? "Account unavailable" : m.peerTyping ? "Typing…" : m.canSend ? <><LuLock size={11} className="shrink-0" />End-to-end encrypted</> : m.busy ? "Opening…" : "Waiting for their key"}
          </span>
        </span>
        {m.withPerson && c.targetUserId && <button aria-label="Compare keys" title="Compare keys" onClick={() => setComparing(true)} className={iconBtn}><LuShieldCheck size={18} /></button>}
        {m.withPerson && c.targetUserId && c.canViewProfile !== false && <Link href={`/users/${c.targetUserId}`} aria-label="View profile" title="View profile" className={iconBtn}><LuUser size={18} /></Link>}
        <div className="relative">
          <button aria-label="Conversation options" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)} className={iconBtn}><LuEllipsis size={18} /></button>
          {menu && (
            <>
              <div className="fixed inset-0 z-20" onClick={() => setMenu(false)} />
              <div role="menu" className="absolute right-0 top-10 z-30 w-60 rounded-xl border border-line bg-surface p-1.5 text-[14px] shadow-xl">
                {isRequest && <MenuItem icon={LuCheck} label="Accept request" onClick={() => act(() => m.accept(c))} />}
                {c.container === "archived" || c.container === "spam"
                  ? <MenuItem icon={LuArchiveRestore} label="Move to Inbox" onClick={() => act(() => m.moveTo(c, "inbox"))} />
                  : !isRequest && <MenuItem icon={LuArchive} label="Archive" onClick={() => act(() => m.moveTo(c, "archived"))} />}
                {c.container !== "spam" && <MenuItem icon={LuShieldAlert} label="Move to Spam" onClick={() => act(() => m.moveTo(c, "spam"))} />}
                {m.withPerson && c.targetUserId && (c.messageBlockedByMe
                  ? <MenuItem icon={LuMessageCircle} label="Unblock messages" onClick={() => act(() => m.setMessageBlock(c, false))} />
                  : <MenuItem icon={LuMessageSquareOff} label="Block messages" hint="Stop getting their messages" onClick={() => act(() => m.setMessageBlock(c, true))} />)}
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

      <div ref={scroller} role="log" aria-label={`Messages with ${c.title}`} className={`min-h-0 flex-1 overflow-y-auto ${compact ? "px-2.5" : "px-3 sm:px-5"} pb-3`}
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
      <div className={`relative border-t border-line ${compact ? "p-2" : "p-2.5 sm:px-4"}`}>
        {picking && (
          <div role="group" aria-label="Emoji" className="absolute bottom-full left-2 mb-1 grid grid-cols-8 gap-0.5 rounded-xl border border-line bg-surface p-1.5 shadow-xl">
            {EMOJI.map((e) => <button key={e} onClick={() => add(e)} className="grid h-8 w-8 place-items-center rounded-lg text-lg hover:bg-background">{e}</button>)}
          </div>
        )}
        <div className="flex items-end gap-1.5">
          <button aria-label="Emoji" aria-expanded={picking} disabled={!ready} onClick={() => setPicking((v) => !v)} className={`${iconBtn} text-primary-ink hover:text-primary-ink`}><LuSmile size={20} /></button>
          <textarea ref={box} rows={1} aria-label="Message" disabled={!ready} value={m.draft}
            placeholder={ready ? "Aa" : "Can't send yet"}
            onChange={(e) => { m.setDraft(e.target.value); m.emitTyping(); fit(e.target); }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
            className="max-h-[120px] min-w-0 flex-1 resize-none rounded-[20px] bg-background px-4 py-2 leading-snug outline-none placeholder:text-muted focus:ring-2 focus:ring-primary/30 disabled:opacity-60" />
          {typed ? (
            <button aria-label="Send" disabled={!ready} onClick={submit} className={`${iconBtn} text-primary-ink hover:text-primary-ink`}><LuSend size={20} /></button>
          ) : (
            <button aria-label="Send a thumbs up" disabled={!ready} onClick={() => void m.send("👍")} className={`${iconBtn} text-primary-ink hover:text-primary-ink`}><LuThumbsUp size={20} /></button>
          )}
        </div>
      </div>
      )}
      {m.withPerson && <CompareKeys m={m} open={comparing} onClose={() => setComparing(false)} />}
      <PinCodeModal key={pinMode ?? "none"} m={m} mode={pinMode} onClose={() => setPinMode(null)} />
    </div>
  );
}

function MenuItem({ icon: Icon, label, hint, onClick }: { icon: React.ComponentType<{ size?: number; className?: string }>; label: string; hint?: string; onClick: () => void }) {
  return (
    <button role="menuitem" onClick={onClick} className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-background">
      <Icon size={17} className="mt-0.5 shrink-0 text-muted" />
      <span className="min-w-0"><span className="block font-semibold">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
    </button>
  );
}
