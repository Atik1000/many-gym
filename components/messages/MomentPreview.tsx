"use client";

/**
 * The preview shown under a chat message that contains a moment link.
 *
 * Personal chats are end-to-end encrypted, so the server never sees the link and can't attach a preview; the
 * link is found in the decrypted text and the moment is fetched here with the reader's own account
 * (`GET /moments/containers/…`). That is also what makes the preview honest: each side sees it only if the
 * moment's audience includes them, and it turns into "not available" once the moment expires.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { LuCircleDashed, LuPlay } from "react-icons/lu";
import { momentByLink, momentContainer, momentPath, timeLeft, type MomentRef, type Story } from "@/lib/api/stories";

/** One lookup per link per session, shared by every bubble (and both chat surfaces) showing it. */
const cache = new Map<string, Promise<Story | null>>();
const lookup = (ref: MomentRef) => {
  const key = `${ref.ownerType}:${ref.ownerId}:${ref.momentId ?? ""}`;
  let hit = cache.get(key);
  if (!hit) {
    // A container link previews its newest moment.
    hit = (ref.momentId ? momentByLink(ref) : momentContainer(ref).then((l) => l[0] ?? null)).catch(() => null);
    cache.set(key, hit);
  }
  return hit;
};

export default function MomentPreview({ link, mine }: { link: MomentRef; mine: boolean }) {
  const key = `${link.ownerType}:${link.ownerId}:${link.momentId ?? ""}`;
  const [found, setFound] = useState<{ key: string; story: Story | null } | null>(null);
  useEffect(() => {
    let live = true;
    void lookup(link).then((story) => live && setFound({ key, story }));
    return () => { live = false; };
    // `key` stands for the link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const story = found?.key === key ? found.story : undefined;
  const frame = `mt-2 block w-[220px] max-w-full overflow-hidden rounded-xl border text-left ${mine ? "border-on-primary/20 bg-on-primary/10" : "border-line bg-surface"}`;
  if (story === undefined) return <span className={`${frame} h-[120px] animate-pulse`} aria-label="Loading moment preview" />;
  if (!story) {
    return (
      <span className={`${frame} flex items-center gap-2 px-3 py-2.5 text-[13px]`}>
        <LuCircleDashed size={16} className="shrink-0" />This moment isn&apos;t available. It may have expired, or it isn&apos;t shared with you.
      </span>
    );
  }
  const owner = (story.ownerType === "gym" ? story.gymName : story.userName) || "Moment";
  const still = story.kind === "video" ? story.thumbnailUrl : story.mediaUrl;
  return (
    <Link href={momentPath(link)} className={`${frame} hover:opacity-90`} aria-label={`Open ${owner}'s moment`}>
      <span className="relative block aspect-[4/5] w-full" style={{ background: story.backgroundColor || "#111827" }}>
        {still
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={still} alt="" loading="lazy" className="h-full w-full object-cover" />
          : <video src={story.mediaUrl} muted playsInline preload="metadata" className="h-full w-full object-cover" />}
        {story.kind === "video" && <span className="absolute inset-0 grid place-items-center"><span className="grid h-10 w-10 place-items-center rounded-full bg-black/55 text-white"><LuPlay size={18} /></span></span>}
      </span>
      <span className="block px-3 py-2">
        <b className="block truncate text-[14px]">{owner}</b>
        {story.caption && <span className="block truncate text-[13px] opacity-80">{story.caption}</span>}
        <span className="block text-[12px] opacity-70">Moment{story.expiresAt ? ` · ${timeLeft(story.expiresAt)}` : ""}</span>
      </span>
    </Link>
  );
}
