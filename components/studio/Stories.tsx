"use client";

/**
 * The Moments tray at the top of the feed — `GET /moments/tray/`.
 *
 * One tile per owner, previewing the moment that plays first (a gym or a person), in the order the server returns them. The server pins the signed-in
 * owner's own active moments first (`is_self`), so there is no separate "My Moments" list: your ring is the
 * first one after the green "Add moment" tile. Opening a ring plays that owner's moments and carries on into the next
 * owner's. Editing, viewers, replies and deleting all live in the viewer on your own ring.
 *
 * Who may add a moment: the API gates gym moments on `stories:manage` / `posts:manage`, neither of which is in
 * the scope vocabulary this app's tokens carry, so the tray uses the same gate as the post composer
 * ("Edit studio information" → `studio:manage`). That mapping is an assumption; the server has the final say.
 */
import { useCallback, useEffect, useState } from "react";
import { LuPlus } from "react-icons/lu";
import { useAuth } from "@/components/AuthProvider";
import { Avatar } from "@/components/ui/parts";
import { onMuteChange } from "@/lib/api/mute";
import { MOMENTS_EVENT, storyTray, type Story, type StoryBucket } from "@/lib/api/stories";
import StoryComposer from "./StoryComposer";
import StoryViewer, { bucketCover } from "./StoryViewer";

/** Applies a change to every moment in the tray; returning null drops it, and an emptied owner goes too. */
const mapStories = (list: StoryBucket[] | null, fn: (s: Story) => Story | null): StoryBucket[] =>
  (list ?? [])
    .map((b) => {
      const stories = b.stories.map(fn).filter((s): s is Story => !!s);
      return { ...b, stories, hasUnviewed: stories.some((s) => !s.viewed) };
    })
    .filter((b) => b.stories.length > 0);

export default function Stories() {
  const { can, user, me } = useAuth();
  // Read context from AuthProvider rather than directly from the token store: this rerenders and reloads the
  // tray immediately when the account menu swaps between the personal profile and a gym.
  const gymId = me?.gymId ?? null;
  const canPost = gymId ? can("Edit studio information") : !!user;
  const [buckets, setBuckets] = useState<StoryBucket[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [composing, setComposing] = useState(false);
  const [playing, setPlaying] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setBuckets(await storyTray());
      setFailed(false);
    } catch {
      // The tray is an extra on this page — fail quietly with a retry rather than a toast on every visit.
      setBuckets((b) => b ?? []);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [gymId, load]);

  // A mute changes whose moments belong in the tray (posts too: a moment can share a muted post).
  useEffect(() => onMuteChange(() => void load()), [load]);
  // Sharing someone's moment from the viewer adds one to my own.
  useEffect(() => {
    const on = () => void load();
    window.addEventListener(MOMENTS_EVENT, on);
    return () => window.removeEventListener(MOMENTS_EVENT, on);
  }, [load]);

  /** A gym's moments are managed by its staff; a person's by that person. */
  const canManage = useCallback(
    (s: Story) => (s.ownerType === "gym" ? !!gymId && s.gymId === gymId && can("Edit studio information") : !!user && s.userId === user.id),
    [gymId, can, user],
  );

  const onViewed = useCallback((id: string) => setBuckets((l) => mapStories(l, (s) => (s.id === id ? { ...s, viewed: true } : s))), []);
  // An archived or expired moment leaves the tray; anything else is updated in place.
  const onChanged = useCallback((next: Story) => setBuckets((l) => mapStories(l, (s) => (s.id === next.id ? (next.archived || next.expired ? null : next) : s))), []);
  const onDeleted = useCallback((id: string) => setBuckets((l) => mapStories(l, (s) => (s.id === id ? null : s))), []);
  const closeViewer = useCallback(() => setPlaying(null), []);

  if (buckets === null) {
    return (
      <div className="flex gap-1.5 overflow-hidden" aria-label="Loading moments">
        {[0, 1, 2, 3, 4].map((n) => <span key={n} className={`${n ? "w-[180px]" : "w-[120px]"} h-[120px] shrink-0 animate-pulse rounded-xl bg-surface`} />)}
      </div>
    );
  }
  if (!canPost && buckets.length === 0 && !failed) return null;

  const ownIndex = buckets.findIndex((b) => b.isSelf);
  const tile = "relative h-[120px] shrink-0 overflow-hidden rounded-xl text-left outline-none focus-visible:ring-4 focus-visible:ring-primary/30";

  return (
    <section aria-label="Moments" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
      {/* A big green "Add moment" tile always leads the row; your own moments follow it like anyone else's. */}
      {canPost && (
        <button type="button" onClick={() => setComposing(true)} className={`${tile} flex w-[120px] flex-col items-center justify-center gap-1.5 bg-primary text-on-primary hover:bg-primary-600`}>
          <LuPlus size={30} strokeWidth={2} />
          <span className="text-[13px] font-semibold">Add moment</span>
        </button>
      )}
      {buckets.map((b, n) => {
        const own = n === ownIndex;
        const fresh = b.hasUnviewed && !own;
        const { story: cover, still } = bucketCover(b);
        return (
          <button key={`${b.ownerType}-${b.ownerId}`} type="button" onClick={() => setPlaying(n)}
            aria-label={`${own ? "Your moments" : b.ownerName}: ${b.stories.length} moment${b.stories.length === 1 ? "" : "s"}${fresh ? ", new" : ""}`}
            className={`${tile} w-[180px] ${fresh ? "ring-[3px] ring-inset ring-primary" : ""}`} style={{ background: cover?.backgroundColor || "#2b2f2b" }}>
            {still ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={still} alt="" className="absolute inset-0 h-full w-full object-cover" draggable={false} />
            ) : cover?.kind === "video" ? (
              <video src={cover.mediaUrl} muted playsInline preload="metadata" className="absolute inset-0 h-full w-full object-cover" />
            ) : null}
            <span className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/70 to-transparent" />
            {!still && cover?.kind !== "video" && <span className="absolute left-2.5 top-2.5"><Avatar name={b.ownerName} size={34} src={b.ownerAvatarUrl} /></span>}
            <span className="absolute inset-x-2.5 bottom-2 truncate text-[13px] font-semibold text-white">{own ? "Your moment" : b.ownerName.split(" ")[0]}</span>
          </button>
        );
      })}
      {failed && <p className="self-center px-2 text-[13px] text-muted">Couldn&apos;t load moments. <button type="button" className="font-semibold text-primary-ink" onClick={() => void load()}>Retry</button></p>}

      {composing && <StoryComposer onClose={() => setComposing(false)} onCreated={() => void load()} />}
      {playing !== null && buckets[playing] && (
        <StoryViewer buckets={buckets} start={playing} canManage={canManage} onClose={closeViewer} onViewed={onViewed} onChanged={onChanged} onDeleted={onDeleted}
          onCreate={canPost ? () => { setPlaying(null); setComposing(true); } : undefined} />
      )}
    </section>
  );
}
