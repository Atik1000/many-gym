"use client";

/**
 * The photos and videos on a person's profile, from `GET /users/{id}/media/`, a page at a time. Videos come
 * with their length (`duration_seconds`), so a tile shows it without loading the file.
 */
import { useCallback, useEffect, useState } from "react";
import { LuArrowRight, LuImage, LuPlay, LuVideo } from "react-icons/lu";
import type { IconType } from "react-icons";
import Modal from "@/components/ui/Modal";
import { ApiError, mediaUrl } from "@/lib/api/http";
import { userMedia, type UserMediaItem } from "@/lib/api/profile";
import type { PostMedia } from "@/lib/posts";
import { card } from "@/lib/ui";

export type MediaKind = PostMedia["kind"];

const toMedia = (m: UserMediaItem): PostMedia => ({
  id: m.id, url: mediaUrl(m.url), thumbnailUrl: mediaUrl(m.thumbnailUrl) || undefined, kind: m.kind, durationSeconds: m.durationSeconds ?? undefined,
});

export type UserMediaList = { items: PostMedia[] | null; error: string; hasMore: boolean; loadingMore: boolean; more: () => void };

/** A person's media of one kind (or both), `pageSize` at a time; `more` reads the next page. */
export function useUserMedia(userId: string, kind: MediaKind | null, pageSize = 24): UserMediaList {
  const key = `${userId}|${kind ?? ""}|${pageSize}`;
  const [state, setState] = useState<{ key: string; items: PostMedia[]; page: number; hasMore: boolean; error: string; loadingMore: boolean } | null>(null);
  const load = useCallback((page: number, signal?: AbortSignal) => {
    userMedia(userId, { kind: kind ?? undefined, page, pageSize }, signal)
      .then((r) => setState((s) => ({ key, items: [...(page > 1 && s?.key === key ? s.items : []), ...r.items.map(toMedia)], page, hasMore: r.hasMore, error: "", loadingMore: false })))
      .catch((e) => {
        if ((e as Error)?.name === "AbortError") return;
        const msg = e instanceof ApiError && e.status === 403 ? "This profile is private." : e instanceof ApiError ? e.message : "Couldn't load photos and videos.";
        setState((s) => ({ key, items: s?.key === key ? s.items : [], page: s?.key === key ? s.page : 0, hasMore: false, error: msg, loadingMore: false }));
      });
  }, [userId, kind, pageSize, key]);
  useEffect(() => {
    if (!userId) return;
    const ctl = new AbortController();
    load(1, ctl.signal);
    return () => ctl.abort();
  }, [userId, load]);
  const mine = state?.key === key ? state : null;
  return {
    items: mine ? mine.items : null,
    error: mine?.error ?? "",
    hasMore: !!mine?.hasMore,
    loadingMore: !!mine?.loadingMore,
    more: () => {
      if (!mine || mine.loadingMore || !mine.hasMore) return;
      setState({ ...mine, loadingMore: true });
      load(mine.page + 1);
    },
  };
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** One square of a grid. A video shows its poster (or first frame), a play mark and its length once known. */
function Tile({ m, onOpen }: { m: PostMedia; onOpen: () => void }) {
  const [probed, setProbed] = useState<number | null>(null);
  const length = m.durationSeconds ?? probed;
  return (
    <button type="button" onClick={onOpen} aria-label={m.kind === "video" ? "Play video" : "View photo"}
      className="group relative aspect-[4/3] overflow-hidden rounded-xl bg-background outline-none focus-visible:ring-4 focus-visible:ring-primary/25">
      {m.kind === "image"
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={m.thumbnailUrl || m.url} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
        : (
          <>
            <video src={m.url} poster={m.thumbnailUrl} muted playsInline preload="metadata" tabIndex={-1} className="h-full w-full object-cover"
              onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (m.durationSeconds === undefined && Number.isFinite(d)) setProbed(d); }} />
            <span className="absolute inset-0 grid place-items-center">
              <span className="grid h-10 w-10 place-items-center rounded-full bg-black/45 text-white"><LuPlay size={18} className="ml-0.5" fill="currentColor" /></span>
            </span>
            {length !== null && <span className="absolute bottom-2 right-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[12px] font-semibold tabular-nums text-white">{clock(length)}</span>}
          </>
        )}
    </button>
  );
}

/** A grid of tiles, with the file opened full size in a dialog. */
export function MediaGrid({ items, className = "grid-cols-2" }: { items: PostMedia[]; className?: string }) {
  const [open, setOpen] = useState<PostMedia | null>(null);
  return (
    <>
      <div className={`grid gap-2.5 ${className}`}>
        {items.map((m) => <Tile key={m.id || m.url} m={m} onOpen={() => setOpen(m)} />)}
      </div>
      <Modal open={!!open} title={open?.kind === "video" ? "Video" : "Photo"} onClose={() => setOpen(null)}>
        {open?.kind === "video"
          ? <video src={open.url} poster={open.thumbnailUrl} controls autoPlay playsInline className="max-h-[70vh] w-full rounded-xl bg-black" />
          // eslint-disable-next-line @next/next/no-img-element
          : open && <img src={open.url} alt="" className="max-h-[70vh] w-full rounded-xl object-contain" />}
      </Modal>
    </>
  );
}

/** The Highlights card for one kind: the first four, and "View all" to the full grid. */
export function MediaCard({ kind, userId, onViewAll }: { kind: MediaKind; userId: string; onViewAll: () => void }) {
  const { items, error } = useUserMedia(userId, kind, 4);
  const title = kind === "image" ? "Photos" : "Videos";
  const Icon: IconType = kind === "image" ? LuImage : LuVideo;
  return (
    <section className={`${card} p-4`} aria-label={title}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-lg font-bold">{title}</h3>
        {!!items?.length && (
          <button type="button" onClick={onViewAll} className="inline-flex items-center gap-1 font-semibold text-primary-ink hover:underline">
            View all<LuArrowRight size={16} /><span className="sr-only"> {title.toLowerCase()}</span>
          </button>
        )}
      </div>
      {items === null
        ? <div className="grid grid-cols-2 gap-2.5">{[0, 1, 2, 3].map((i) => <div key={i} className="aspect-[4/3] animate-pulse rounded-xl bg-background" />)}</div>
        : items.length
          ? <MediaGrid items={items.slice(0, 4)} />
          : <p className="flex items-center gap-2 py-6 text-muted"><Icon size={17} />{error || `No ${title.toLowerCase()} yet.`}</p>}
    </section>
  );
}
