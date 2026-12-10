"use client";

/**
 * Full-screen moment playback.
 *
 * Plays one owner's moments oldest → newest, then moves on to the next owner. Pictures hold for five seconds;
 * videos run to their end. Tap the left or right side (or ← / →) to move, hold to pause, Esc to close.
 * Each moment is reported as viewed once per session (`POST /moments/{id}/view/`) when it is actually shown.
 *
 * Someone else's moment has a "Send message" box (`POST /moments/{id}/reply/`), which pauses playback while
 * it has focus. A moment takes one reply per person: once it is sent, the box is replaced by what was sent, and
 * stays that way on every later visit (`has_replied` / `my_reply`). Your own moment shows how many replies came
 * in and opens them.
 *
 * A video adds its own controls — play/pause and sound on/off; the sound choice carries over to the next video.
 * Every moment has a link (`momentLink`) anyone can copy; whoever opens it sees only what they are allowed to.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LuCheck, LuChevronLeft, LuChevronRight, LuEllipsis, LuEye, LuGlobe, LuLink2, LuLock, LuMessageCircle, LuNewspaper, LuPause, LuPencil, LuPlay, LuPlus, LuRepeat2, LuSend, LuTrash2, LuUserPlus, LuUsers, LuVolume2, LuVolumeX, LuX } from "react-icons/lu";
import { Avatar, ConfirmModal } from "@/components/ui/parts";
import { useToast } from "@/components/ui/Toast";
import { ApiError } from "@/lib/api/http";
import { PRIVACY_LABEL, REPLY_MAX, deleteStory, momentLink, recordStoryView, replyToStory, shareStoryToMoments, timeLeft, type Story, type StoryBucket } from "@/lib/api/stories";
import { timeAgo } from "@/lib/posts";
import Reactions from "./Reactions";
import { StoryCollabModal, StoryEditModal, StoryRepliesModal, StoryViewersModal } from "./StoryManage";

const IMAGE_MS = 5000;
/** A press shorter than this is a tap (navigate); longer is a hold (pause only). */
const TAP_MS = 250;

/** Moments already reported as viewed in this session, so moving back and forth doesn't re-post. */
const reported = new Set<string>();

const firstUnviewed = (b: StoryBucket | undefined) => Math.max(0, b ? b.stories.findIndex((s) => !s.viewed) : 0);

/** What a tile or thumbnail shows for an owner: the moment that plays first (the first one not yet seen). */
export function bucketCover(b: StoryBucket) {
  const s = b.stories.find((x) => !x.viewed) ?? b.stories[0];
  return { story: s, still: s?.kind === "video" ? s.thumbnailUrl : s?.mediaUrl };
}

/** The viewer's backdrop: near-black with soft teal, rose and violet glows. */
const BACKDROP = [
  "radial-gradient(ellipse 38% 55% at 8% 30%, rgba(38,128,128,.55), transparent 70%)",
  "radial-gradient(ellipse 30% 40% at 96% 14%, rgba(236,140,120,.55), transparent 70%)",
  "radial-gradient(ellipse 40% 55% at 88% 55%, rgba(120,52,110,.5), transparent 72%)",
  "radial-gradient(ellipse 45% 50% at 30% 95%, rgba(30,70,80,.45), transparent 70%)",
  "linear-gradient(#0c1416, #120f17)",
].join(",");

/** A neighbouring owner's moment beside the main card: a dimmed preview with who and when underneath. */
function Peek({ bucket, label, onClick }: { bucket: StoryBucket; label: string; onClick: () => void }) {
  const { story, still } = bucketCover(bucket);
  return (
    <button type="button" onClick={onClick} aria-label={label} className="group hidden w-[min(15vw,190px)] shrink-0 flex-col gap-2.5 text-left text-white lg:flex">
      <span className="relative block aspect-[9/14] w-full overflow-hidden rounded-2xl ring-1 ring-white/10" style={{ background: story?.backgroundColor || "#1f2937" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {still && <img src={still} alt="" className="h-full w-full object-cover opacity-80 transition-opacity group-hover:opacity-100" draggable={false} />}
      </span>
      <span className="flex items-center gap-2">
        <Avatar name={bucket.ownerName} size={30} src={bucket.ownerAvatarUrl} />
        <span className="min-w-0 leading-tight">
          <b className="block truncate text-[13px] font-semibold">{bucket.ownerName}</b>
          {story && <small className="block truncate text-[11px] text-white/60">{timeAgo(story.publishedAt)}</small>}
        </span>
      </span>
    </button>
  );
}

export default function StoryViewer({ buckets, start, startAt, canManage, onClose, onViewed, onChanged, onDeleted, onCreate }: {
  buckets: StoryBucket[];
  start: number;
  /** Open on this moment (a moment link) rather than the first unviewed one. */
  startAt?: string;
  canManage: (s: Story) => boolean;
  onClose: () => void;
  onViewed: (id: string) => void;
  onChanged: (s: Story) => void;
  onDeleted: (id: string) => void;
  /** Shown as "Create Moments" in the header when the viewer may add one. */
  onCreate?: () => void;
}) {
  const toast = useToast();
  const [menu, setMenu] = useState(false);
  const [pos, setPos] = useState(() => {
    const at = startAt ? (buckets[start]?.stories.findIndex((s) => s.id === startAt) ?? -1) : -1;
    return { b: start, i: at >= 0 ? at : firstUnviewed(buckets[start]) };
  });
  const [held, setHeld] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [sub, setSub] = useState<null | "edit" | "viewers" | "replies" | "delete" | "collab" | "share">(null);
  // Video controls. Pausing belongs to one moment; the sound choice carries on to the next video.
  const [pausedId, setPausedId] = useState("");
  const [muted, setMuted] = useState(false);
  // The reply box: typing holds the moment, like the reaction picker does.
  const [reply, setReply] = useState("");
  const [replying, setReplying] = useState(false);
  const [sending, setSending] = useState(false);

  const bucket = buckets[pos.b];
  const story = bucket?.stories[Math.min(pos.i, (bucket?.stories.length ?? 1) - 1)];
  const index = bucket && story ? bucket.stories.indexOf(story) : 0;
  // The reaction picker or the who-reacted list is open: hold the story, and leave the keyboard to it.
  const [reacting, setReacting] = useState(false);
  const paused = !!story && pausedId === story.id;
  const running = !held && !hidden && !sub && !reacting && !replying && !reply && !paused && !menu;

  const videoRef = useRef<HTMLVideoElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const elapsed = useRef(0);
  const timedId = useRef("");
  const videoFailed = useRef(false);
  const pressedAt = useRef(0);

  const next = () => {
    if (!bucket) return onClose();
    if (index < bucket.stories.length - 1) setPos({ b: pos.b, i: index + 1 });
    else if (pos.b < buckets.length - 1) setPos({ b: pos.b + 1, i: firstUnviewed(buckets[pos.b + 1]) });
    else onClose();
  };
  const prev = () => {
    if (index > 0) return setPos({ b: pos.b, i: index - 1 });
    if (pos.b > 0) return setPos({ b: pos.b - 1, i: Math.max(0, buckets[pos.b - 1].stories.length - 1) });
    // Already at the very first story: start it again.
    elapsed.current = 0;
    if (videoRef.current) videoRef.current.currentTime = 0;
  };

  const jump = (b: number) => setPos({ b, i: firstUnviewed(buckets[b]) });

  // The timer and key handlers outlive a render, so they call through refs to the latest closures.
  const nextRef = useRef(next);
  const prevRef = useRef(prev);
  useEffect(() => { nextRef.current = next; prevRef.current = prev; });

  // Nothing left to show (the last story was removed underneath us).
  useEffect(() => {
    if (!story) void Promise.resolve().then(onClose);
  }, [story, onClose]);

  // Report the view once, when the story is on screen.
  const storyId = story?.id ?? "";
  const alreadyViewed = story?.viewed ?? true;
  useEffect(() => {
    if (!storyId) return;
    if (!reported.has(storyId)) {
      reported.add(storyId);
      void recordStoryView(storyId).catch(() => { /* a missed view isn't worth interrupting playback for */ });
    }
    if (!alreadyViewed) void Promise.resolve().then(() => onViewed(storyId));
  }, [storyId, alreadyViewed, onViewed]);

  // Pause when the tab is in the background.
  useEffect(() => {
    const onVis = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // ← / → / Esc. While an edit/viewers/delete dialog is open, it owns the keyboard.
  useEffect(() => {
    if (sub || reacting) return;
    const onKey = (e: KeyboardEvent) => {
      // Arrow keys move the caret while typing a reply, not the moment.
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA") && e.key !== "Escape") return;
      if (e.key === "Escape") { if (menu) setMenu(false); else onClose(); }
      else if (e.key === "ArrowRight") nextRef.current();
      else if (e.key === "ArrowLeft") prevRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sub, reacting, menu, onClose]);

  // Progress. Pictures run on a clock; a video's own playhead is the progress and its `ended` advances.
  const kind = story?.kind;
  useEffect(() => {
    if (!storyId) return;
    if (timedId.current !== storyId) {
      timedId.current = storyId;
      elapsed.current = 0;
      videoFailed.current = false;
    }
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const paint = (frac: number) => {
      // With reduced motion the active segment is simply shown as current rather than animated.
      if (barRef.current) barRef.current.style.width = reduced ? "100%" : `${Math.min(100, Math.max(0, frac * 100))}%`;
    };
    const v = videoRef.current;
    if (kind === "video" && v) {
      v.muted = muted;
      // A browser may refuse to start a video with sound before the person has touched the page: play it silent.
      if (running) v.play().catch(() => { v.muted = true; setMuted(true); v.play().catch(() => { videoFailed.current = true; }); });
      else v.pause();
    }
    if (!running) {
      paint(kind === "video" && v && v.duration > 0 && !videoFailed.current ? v.currentTime / v.duration : elapsed.current / IMAGE_MS);
      return;
    }
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      const vid = videoRef.current;
      if (kind === "video" && !videoFailed.current) {
        // Until metadata arrives there is no duration; the bar waits at the start.
        paint(vid && Number.isFinite(vid.duration) && vid.duration > 0 ? vid.currentTime / vid.duration : 0);
      } else {
        elapsed.current += dt;
        paint(elapsed.current / IMAGE_MS);
        if (elapsed.current >= IMAGE_MS) return nextRef.current();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [storyId, kind, running, muted]);

  if (!bucket || !story) return null;

  const manage = canManage(story);
  const press = () => { pressedAt.current = performance.now(); setHeld(true); };
  const release = (go?: () => void) => {
    const quick = performance.now() - pressedAt.current < TAP_MS;
    setHeld(false);
    if (go && quick) go();
  };
  const zone = "absolute inset-y-0 z-10 cursor-pointer select-none outline-none [-webkit-tap-highlight-color:transparent]";
  const round = "grid h-8 w-8 place-items-center rounded-full text-white hover:bg-white/15";
  const chip = "inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur";

  /** Only a public moment that is still running can be shared on. */
  const canShare = !manage && story.privacy === "public" && !story.expired && !story.archived;
  const share = async () => {
    setSub(null);
    try {
      await shareStoryToMoments(story.id);
      toast("Shared to your Moments");
    } catch (e) {
      toast(e instanceof ApiError && e.status === 404 ? "That moment is no longer available." : e instanceof ApiError && e.status !== 0 ? e.message : "Couldn't share that moment.");
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(momentLink(story));
      toast("Moment link copied");
    } catch {
      toast("Couldn't copy the link.");
    }
  };

  const remove = async () => {
    setSub(null);
    try {
      await deleteStory(story.id);
      toast("Moment deleted");
      onDeleted(story.id);
      onClose();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't delete that moment.");
    }
  };

  const sendReply = async () => {
    const text = reply.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      const sent = await replyToStory(story.id, text);
      setReply("");
      toast(`Message sent to ${bucket.ownerName}`);
      onChanged({ ...story, replies: story.replies + 1, replied: true, myReply: sent.message || text });
    } catch (e) {
      // Already replied (from another device, say): show it as replied rather than offering the box again.
      if (e instanceof ApiError && e.status === 400 && /already/i.test(e.message)) { setReply(""); onChanged({ ...story, replied: true }); }
      toast(e instanceof ApiError ? e.message : "Couldn't send that message.");
    } finally {
      setSending(false);
    }
  };

  const prevBucket = buckets[pos.b - 1];
  const nextBucket = buckets[pos.b + 1];
  const arrow = "hidden h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10 text-white backdrop-blur hover:bg-white/20 disabled:invisible sm:grid";
  const menuItem = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[14px] hover:bg-white/10";

  return (
    <>
      <div role="dialog" aria-modal aria-label={`Moments from ${bucket.ownerName}`} className="fixed inset-0 z-40 flex flex-col text-white" style={{ background: BACKDROP }}>
        {/* header: brand + "Moments", then create and close */}
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/10 px-4 sm:px-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/manygym-mark.svg" alt="manygym" width={30} height={30} className="h-[30px] w-[30px] rounded-[9px]" />
          <h2 className="flex-1 text-[17px] font-semibold">Moments</h2>
          {onCreate && (
            <button type="button" onClick={onCreate} className="inline-flex items-center gap-1.5 rounded-full border border-white/25 px-3.5 py-1.5 text-[13px] font-semibold hover:bg-white/10">
              <LuPlus size={15} />Create Moments
            </button>
          )}
          <button type="button" aria-label="Close moments" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full hover:bg-white/10"><LuX size={20} /></button>
        </header>

        <div className="flex min-h-0 flex-1 items-center justify-center gap-4 px-0 sm:gap-6 sm:px-6 sm:py-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          {prevBucket ? <Peek bucket={prevBucket} label={`Previous: ${prevBucket.ownerName}`} onClick={() => jump(pos.b - 1)} /> : <span className="hidden w-[min(15vw,190px)] shrink-0 lg:block" />}
          <button type="button" aria-label="Previous" className={arrow} onClick={prev} disabled={pos.b === 0 && index === 0}><LuChevronLeft size={20} /></button>

        <div className="relative h-full max-h-full w-full overflow-hidden bg-[#111827] sm:aspect-[9/16] sm:h-full sm:max-h-[min(78vh,760px)] sm:w-auto sm:rounded-2xl sm:shadow-2xl sm:ring-1 sm:ring-white/10" style={{ background: story.backgroundColor || "#111827" }}>
          {/* media, letterboxed over the moment's background colour */}
          {story.kind === "video" ? (
            <video key={story.id} ref={videoRef} src={story.mediaUrl} poster={story.thumbnailUrl || undefined} playsInline preload="auto"
              className="h-full w-full object-contain" onEnded={() => nextRef.current()} onError={() => { videoFailed.current = true; }} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={story.id} src={story.mediaUrl} alt={story.caption || `Moment from ${bucket.ownerName}`} className="h-full w-full object-contain" draggable={false} />
          )}

          {/* tap zones: left third goes back, the rest goes forward; holding either pauses */}
          <button type="button" aria-label="Previous moment" className={`${zone} left-0 w-1/3`} onPointerDown={press} onPointerUp={() => release(prev)} onPointerLeave={() => setHeld(false)} onPointerCancel={() => setHeld(false)} onContextMenu={(e) => e.preventDefault()} />
          <button type="button" aria-label="Next moment" className={`${zone} right-0 w-2/3`} onPointerDown={press} onPointerUp={() => release(next)} onPointerLeave={() => setHeld(false)} onPointerCancel={() => setHeld(false)} onContextMenu={(e) => e.preventDefault()} />

          {/* top: progress, owner, controls */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/65 to-transparent px-3 pb-8 pt-3 text-white">
            <div className="flex gap-1" aria-hidden>
              {bucket.stories.map((s, n) => (
                <span key={s.id} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/35">
                  <span key={n < index ? "done" : n === index ? "now" : "todo"} ref={n === index ? barRef : undefined} className="block h-full bg-white" style={{ width: n < index ? "100%" : "0%" }} />
                </span>
              ))}
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <Avatar name={bucket.ownerName} size={32} src={bucket.ownerAvatarUrl} />
              <div className="min-w-0 flex-1 truncate text-[13px] leading-tight">
                <b className="font-semibold">{bucket.ownerName}</b>
                <span className="text-white/70"> · {story.ownerType === "gym" && story.userName ? `${story.userName} · ` : ""}{timeAgo(story.publishedAt)}</span>
              </div>
              <div className="pointer-events-auto flex items-center gap-0.5">
                {story.kind === "video" && (<>
                  <button type="button" className={round} aria-label={paused ? "Play video" : "Pause video"} title={paused ? "Play" : "Pause"} onClick={() => setPausedId(paused ? "" : story.id)}>{paused ? <LuPlay size={16} /> : <LuPause size={16} />}</button>
                  <button type="button" className={round} aria-label={muted ? "Turn sound on" : "Turn sound off"} title={muted ? "Sound off" : "Sound on"} aria-pressed={!muted} onClick={() => setMuted((v) => !v)}>{muted ? <LuVolumeX size={16} /> : <LuVolume2 size={16} />}</button>
                </>)}
                <div className="relative">
                  <button type="button" className={round} aria-label="More options" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)}><LuEllipsis size={18} /></button>
                  {menu && (<>
                    <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                    <div role="menu" className="absolute right-0 top-10 z-20 w-56 rounded-xl border border-white/10 bg-[#1b1d22]/95 p-1.5 shadow-2xl backdrop-blur">
                      <p className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-white/65">
                        {story.privacy === "public" ? <LuGlobe size={15} /> : story.privacy === "followers" || story.privacy === "only_followers" ? <LuUsers size={15} /> : <LuLock size={15} />}
                        {PRIVACY_LABEL[story.privacy]}{story.expiresAt ? ` · ${timeLeft(story.expiresAt)}` : ""}
                      </p>
                      {canShare && <button type="button" role="menuitem" className={menuItem} onClick={() => { setMenu(false); setSub("share"); }}><LuRepeat2 size={16} />Share to your Moments</button>}
                      <button type="button" role="menuitem" className={menuItem} onClick={() => { setMenu(false); void copyLink(); }}><LuLink2 size={16} />Copy link</button>
                      {manage && <button type="button" role="menuitem" className={menuItem} onClick={() => { setMenu(false); setSub("edit"); }}><LuPencil size={16} />Edit</button>}
                      {manage && <button type="button" role="menuitem" className={`${menuItem} text-[#ff8a8a]`} onClick={() => { setMenu(false); setSub("delete"); }}><LuTrash2 size={16} />Delete</button>}
                    </div>
                  </>)}
                </div>
                <button type="button" aria-label="Close moments" onClick={onClose} className={`${round} sm:hidden`}><LuX size={18} /></button>
              </div>
            </div>
            <span className="sr-only" aria-live="polite">Moment {index + 1} of {bucket.stories.length}{held ? ", paused" : ""}</span>
          </div>

          {/* bottom: source post, caption, reactions, owner tools, reply */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 bg-gradient-to-t from-black/75 to-transparent px-3 pb-3 pt-10 text-white">
            {story.sourcePost && (
              <div className="rounded-xl bg-white/15 px-3 py-2 backdrop-blur">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-white/85"><LuNewspaper size={12} />From a post{story.sourcePost.gymName ? ` · ${story.sourcePost.gymName}` : ""}</span>
                {story.sourcePost.text && <p className="line-clamp-2 text-[13px]">{story.sourcePost.text}</p>}
              </div>
            )}
            {story.caption && <p className="whitespace-pre-wrap text-[15px] [text-shadow:0_1px_2px_rgba(0,0,0,.6)]">{story.caption}</p>}
            {manage && (
              <div className="pointer-events-auto flex flex-wrap items-center gap-2">
                <button type="button" className={chip} onClick={() => setSub("viewers")}><LuEye size={13} />{story.views} view{story.views === 1 ? "" : "s"}</button>
                <button type="button" className={chip} onClick={() => setSub("replies")}><LuMessageCircle size={13} />{story.replies} repl{story.replies === 1 ? "y" : "ies"}</button>
                {!story.expired && !story.archived && <button type="button" className={chip} onClick={() => setSub("collab")}><LuUserPlus size={13} />Collaborate</button>}
                {story.archived && <span className={chip}>Archived</span>}
                <span className="pointer-events-auto ml-auto rounded-full bg-white/15 px-3 py-1 text-[13px] backdrop-blur">
                  <Reactions key={story.id} target={{ kind: "story", id: story.id }} count={story.reactions} tone="dark" onOpenChange={setReacting} />
                </span>
              </div>
            )}
            {!manage && story.replied && (
              <p className="rounded-2xl border border-white/25 bg-black/30 px-4 py-2.5 text-[15px] backdrop-blur" aria-label="Your reply">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-white/75"><LuCheck size={13} />You replied</span>
                {story.myReply && <span className="mt-0.5 block whitespace-pre-wrap break-words">{story.myReply}</span>}
                {/* The server puts the reply in the chat with the owner itself — nothing more is sent from here. */}
                {story.ownerType === "user" && <Link href={`/messages?user=${encodeURIComponent(story.userId)}`} className="pointer-events-auto mt-1 inline-block text-xs font-semibold underline">Open in Messages</Link>}
              </p>
            )}
            {!manage && (
              <div className="pointer-events-auto flex items-center gap-2.5">
                {!story.replied && !story.expired ? (
                  <form className="flex min-w-0 flex-1" onSubmit={(e) => { e.preventDefault(); void sendReply(); }}>
                    <input value={reply} maxLength={REPLY_MAX} disabled={sending} aria-label={`Reply to ${bucket.ownerName}`}
                      placeholder={`Reply to ${bucket.ownerName.split(" ")[0]}…`}
                      onChange={(e) => setReply(e.target.value)} onFocus={() => setReplying(true)} onBlur={() => setReplying(false)}
                      className="min-w-0 flex-1 rounded-full border border-white/30 bg-black/25 px-4 py-2 text-[14px] text-white outline-none backdrop-blur placeholder:text-white/70 focus:border-white disabled:opacity-60" />
                    <button type="submit" aria-label="Send reply" disabled={sending || !reply.trim()} className="ml-1 grid h-9 w-9 shrink-0 place-items-center rounded-full text-white hover:bg-white/15 disabled:opacity-50"><LuSend size={19} /></button>
                  </form>
                ) : <span className="flex-1" />}
                <span className="text-[13px]"><Reactions key={story.id} target={{ kind: "story", id: story.id }} count={story.reactions} tone="dark" onOpenChange={setReacting} /></span>
              </div>
            )}
          </div>
        </div>

          <button type="button" aria-label="Next" className={arrow} onClick={next}><LuChevronRight size={20} /></button>
          {nextBucket ? <Peek bucket={nextBucket} label={`Next: ${nextBucket.ownerName}`} onClick={() => jump(pos.b + 1)} /> : <span className="hidden w-[min(15vw,190px)] shrink-0 lg:block" />}
        </div>

        {/* every owner in the tray, the current one ringed */}
        {buckets.length > 1 && (
          <nav aria-label="Everyone's moments" className="hidden shrink-0 justify-center gap-3 overflow-x-auto px-4 pb-4 pt-1 sm:flex">
            {buckets.map((b, n) => {
              const { story: c, still } = bucketCover(b);
              const on = n === pos.b;
              return (
                <button key={`${b.ownerType}-${b.ownerId}`} type="button" onClick={() => jump(n)} aria-current={on ? "true" : undefined} aria-label={b.ownerName}
                  className="flex w-[64px] shrink-0 flex-col items-center gap-1.5">
                  <span className={`block h-[52px] w-[60px] overflow-hidden rounded-lg ${on ? "ring-2 ring-primary ring-offset-2 ring-offset-black/60" : "opacity-75 hover:opacity-100"}`} style={{ background: c?.backgroundColor || "#1f2937" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {still ? <img src={still} alt="" className="h-full w-full object-cover" draggable={false} /> : <span className="grid h-full place-items-center"><Avatar name={b.ownerName} size={30} src={b.ownerAvatarUrl} /></span>}
                  </span>
                  <span className={`w-full truncate text-center text-[11px] ${on ? "font-semibold" : "text-white/75"}`}>{b.isSelf ? "You" : b.ownerName.split(" ")[0]}</span>
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {sub === "edit" && <StoryEditModal story={story} onClose={() => setSub(null)} onSaved={onChanged} />}
      {sub === "collab" && <StoryCollabModal story={story} onClose={() => setSub(null)} />}
      {sub === "viewers" && <StoryViewersModal story={story} onClose={() => setSub(null)} />}
      {sub === "replies" && <StoryRepliesModal story={story} onClose={() => setSub(null)} onCount={(n) => onChanged({ ...story, replies: n })} />}
      <ConfirmModal open={sub === "share"} title="Share to your Moments?" confirmLabel="Share" danger={false} onClose={() => setSub(null)} onConfirm={() => void share()}
        body={<>This moment will appear in your Moments for anyone to see, until the original runs out. {story.ownerType === "gym" ? story.gymName : story.userName} will be told you shared it.</>} />
      <ConfirmModal open={sub === "delete"} title="Delete moment?" onClose={() => setSub(null)} onConfirm={() => void remove()}
        body={<>This moment and its views will be removed for everyone. This can&apos;t be undone.</>} />
    </>
  );
}
