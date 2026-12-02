"use client";

/**
 * Where a moment link lands: a profile's moments container, or one moment inside it.
 *
 *   /moments/{user_id}            /moments/{user_id}/{moment_id}
 *   /moments/gyms/{gym_id}        /moments/gyms/{gym_id}/{moment_id}
 *
 * The container is read with the opener's own account (`GET /moments/containers/…`), so a copied link shows
 * exactly what that person is allowed to see — never what the person who copied it could. The whole container
 * plays, starting from the linked moment, so the owner's other active moments follow on like in the tray.
 */
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { LuCircleDashed, LuLock, LuPlay } from "react-icons/lu";
import type { IconType } from "react-icons";
import { useAuth } from "@/components/AuthProvider";
import { MotionButton } from "@/components/ui/Motion";
import { EmptyState } from "@/components/ui/parts";
import { ApiError } from "@/lib/api/http";
import { momentByLink, momentContainer, type MomentRef, type Story, type StoryBucket } from "@/lib/api/stories";
import { PERSONAL_HOME } from "@/lib/nav";
import { btnGhost, btnPrimary, card } from "@/lib/ui";
import StoryViewer from "./StoryViewer";

type Problem = { icon: IconType; title: string; hint: string };

const problemOf = (e: unknown): Problem => {
  const status = e instanceof ApiError ? e.status : 0;
  if (status === 403) return { icon: LuLock, title: "You can't see this moment", hint: "Its owner shares it with a smaller audience." };
  if (status === 404) return { icon: LuCircleDashed, title: "This moment isn't available", hint: "It may have expired or been removed, or the link may be wrong." };
  return { icon: LuCircleDashed, title: "Couldn't open this moment", hint: e instanceof ApiError ? e.message : "Check your connection and try again." };
};

const refOf = (path: string[] | undefined): MomentRef | null => {
  const p = path ?? [];
  const gym = p[0] === "gyms";
  const [ownerId, momentId, extra] = gym ? p.slice(1) : p;
  if (!ownerId || extra) return null;
  return { ownerType: gym ? "gym" : "user", ownerId, momentId };
};

export default function MomentLinkPage() {
  const { path } = useParams<{ path: string[] }>();
  const router = useRouter();
  const { can, user, me } = useAuth();
  const ref = refOf(path);
  const key = ref ? `${ref.ownerType}:${ref.ownerId}:${ref.momentId ?? ""}` : "";
  const [loaded, setLoaded] = useState<{ key: string; stories: Story[]; problem: Problem | null } | null>(null);
  const [playing, setPlaying] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!ref) return;
    let live = true;
    (async () => {
      try {
        let stories = await momentContainer(ref);
        // A linked moment that isn't in the container: ask for it directly, so the reason (private, expired,
        // wrong owner) comes from the server rather than being guessed.
        if (ref.momentId && !stories.some((s) => s.id === ref.momentId)) stories = [await momentByLink(ref), ...stories];
        if (live) setLoaded({ key, stories, problem: null });
      } catch (e) {
        if (live) setLoaded({ key, stories: [], problem: problemOf(e) });
      }
    })();
    return () => { live = false; };
    // `key` stands for the parsed link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  const current = loaded?.key === key ? loaded : null;
  const stories = current?.stories ?? [];
  const patch = useCallback((fn: (s: Story) => Story | null) =>
    setLoaded((l) => (l ? { ...l, stories: l.stories.flatMap((s) => { const n = fn(s); return n ? [n] : []; }) } : l)), []);
  const onViewed = useCallback((id: string) => patch((s) => (s.id === id ? { ...s, viewed: true } : s)), [patch]);
  const onChanged = useCallback((next: Story) => patch((s) => (s.id === next.id ? (next.archived || next.expired ? null : next) : s)), [patch]);
  const onDeleted = useCallback((id: string) => patch((s) => (s.id === id ? null : s)), [patch]);
  const close = useCallback(() => setPlaying(false), []);
  const gymId = me?.gymId ?? null;
  const canManage = useCallback(
    (s: Story) => (s.ownerType === "gym" ? !!gymId && s.gymId === gymId && can("Edit studio information") : !!user && s.userId === user.id),
    [gymId, can, user],
  );

  const shell = (body: React.ReactNode) => <div className="mx-auto max-w-[560px]"><div className={`${card} p-10 text-center`}>{body}</div></div>;
  const home = <Link href={PERSONAL_HOME} className={btnGhost}>Back to the feed</Link>;

  if (!ref) return shell(<><EmptyState icon={LuCircleDashed} title="This link isn't a moment" hint="Check that the whole link was copied." /><div className="mt-4 flex justify-center">{home}</div></>);
  if (!current) return <div className={`${card} mx-auto h-[400px] max-w-[560px] animate-pulse`} />;
  if (current.problem) {
    return shell(<>
      <EmptyState icon={current.problem.icon} title={current.problem.title} hint={current.problem.hint} />
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {current.problem.icon !== LuLock && <MotionButton className={btnGhost} onClick={() => { setLoaded(null); setAttempt((n) => n + 1); }}>Try again</MotionButton>}
        {home}
      </div>
    </>);
  }
  if (stories.length === 0) return shell(<><EmptyState icon={LuCircleDashed} title="No moments right now" hint="Moments disappear when their time is up." /><div className="mt-4 flex justify-center">{home}</div></>);

  const first = stories[0];
  const gym = ref.ownerType === "gym";
  const bucket: StoryBucket = {
    ownerType: ref.ownerType,
    ownerId: ref.ownerId,
    ownerName: (gym ? first.gymName : first.userName) || (gym ? "A gym" : "Someone"),
    ownerAvatarUrl: gym ? first.gymAvatarUrl : first.userAvatarUrl,
    latestStoryAt: stories[stories.length - 1].publishedAt,
    hasUnviewed: stories.some((s) => !s.viewed),
    isSelf: gym ? gymId === ref.ownerId : user?.id === ref.ownerId,
    // The container lists newest first; moments play oldest first.
    stories: [...stories].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt)),
  };

  return (
    <>
      {shell(<>
        <EmptyState icon={LuCircleDashed} title={`${bucket.ownerName}'s moments`} hint={`${stories.length} active moment${stories.length === 1 ? "" : "s"}`} />
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <MotionButton className={btnPrimary} onClick={() => setPlaying(true)}><LuPlay size={17} />Play</MotionButton>
          <MotionButton className={btnGhost} onClick={() => router.push(gym ? `/gyms/${ref.ownerId}` : `/users/${ref.ownerId}`)}>Open {gym ? "gym page" : "profile"}</MotionButton>
        </div>
      </>)}
      {playing && <StoryViewer buckets={[bucket]} start={0} startAt={ref.momentId} canManage={canManage} onClose={close} onViewed={onViewed} onChanged={onChanged} onDeleted={onDeleted} />}
    </>
  );
}
