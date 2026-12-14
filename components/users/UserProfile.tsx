"use client";

/**
 * A person's public profile — `GET /users/{user_id}/profile/about/` plus the posts on their own profile
 * (`GET /posts/?user_id=…&owner_type=user`).
 *
 * The server decides what a visitor gets: a private profile answers 403 unless the viewer follows them, a
 * deactivated account 400, and a deleted one 404 — as does a profile whose owner has blocked the viewer, which
 * is shown as a broken link. Sections arrive empty when there is nothing to show, so each is rendered only
 * when it has content.
 *
 * People have no cover photo (only gyms do). The page is a profile card on the left and tabs on the right;
 * the open tab lives in the URL (`?tab=gym`).
 */
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { LuArrowLeft, LuBan, LuCake, LuCamera, LuCheck, LuChevronDown, LuDumbbell, LuEllipsisVertical, LuImage, LuExternalLink, LuGraduationCap, LuHouse, LuLock, LuMail, LuMapPin, LuMessageSquare, LuPencil, LuPhone, LuQuote, LuUser, LuUserMinus, LuUsers, LuUserX, LuVolumeX } from "react-icons/lu";
import type { IconType } from "react-icons";
import { useAuth } from "@/components/AuthProvider";
import { Composer, type PostDraft } from "@/components/studio/Feed";
import { PostCard } from "@/components/studio/PostCard";
import { MotionButton } from "@/components/ui/Motion";
import { Avatar, ConfirmModal, EmptyState, Pill } from "@/components/ui/parts";
import { useToast } from "@/components/ui/Toast";
import { posts as postsApi } from "@/lib/api/adapters";
import { ApiError, mediaUrl } from "@/lib/api/http";
import * as profile from "@/lib/api/profile";
import * as social from "@/lib/api/social";
import { blockFollower, blockUser } from "@/lib/api/user-settings";
import { fmtDate } from "@/lib/dates";
import type { Post } from "@/lib/posts";
import { FOLLOWING, btnGhost, btnPrimary, card } from "@/lib/ui";
import { GymConnectionCard, useGymConnections } from "./ConnectedGyms";
import Dropdown, { MenuItem } from "./Dropdown";
import FollowButton from "./FollowButton";
import MuteSheet from "./MuteSheet";
import PhotoControl from "./PhotoControl";
import { MediaCard, MediaGrid, useUserMedia, type MediaKind } from "./ProfileMedia";

const TABS = [["highlights", "Highlights"], ["gym", "Gym"], ["about", "About"], ["media", "Photos/Videos"]] as const;
type Tab = (typeof TABS)[number][0];

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

type Problem = { icon: IconType; title: string; hint: string };

const problemOf = (e: unknown): Problem => {
  const status = e instanceof ApiError ? e.status : 0;
  if (status === 403) return { icon: LuLock, title: "This profile is private", hint: "Only people they've accepted as followers can see it." };
  // Also what someone who blocked the viewer answers with: deliberately the same as a page that doesn't exist.
  if (status === 404) return { icon: LuUserX, title: "This page isn't available", hint: "The link may be broken, or the page may have been removed." };
  if (status === 400) return { icon: LuUserX, title: "This profile isn't available", hint: e instanceof ApiError && !e.message.startsWith("Request failed") ? e.message : "The account may have been deactivated." };
  return { icon: LuUser, title: "Couldn't load this profile", hint: e instanceof ApiError ? e.message : "Check your connection and try again." };
};

const Row = ({ icon: Icon, label, children }: { icon: IconType; label: string; children: React.ReactNode }) => (
  <div className="flex items-start gap-3">
    <Icon size={17} className="mt-0.5 shrink-0 text-muted" />
    <div className="min-w-0"><dt className="text-[13px] text-muted">{label}</dt><dd className="break-words font-semibold">{children}</dd></div>
  </div>
);

/** A follower / following count; on your own profile it opens the list. */
const Count = ({ mine, href, children }: { mine: boolean; href: string; children: React.ReactNode }) =>
  mine ? <Link href={href} className="hover:underline">{children}</Link> : <span>{children}</span>;

export default function UserProfile() {
  const { id } = useParams<{ id: string }>();
  const { user, me, refresh } = useAuth();
  const toast = useToast();
  const [deletingPost, setDeletingPost] = useState<Post | null>(null);
  const [about, setAbout] = useState<profile.About | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [followState, setFollowState] = useState<social.FollowState>("none");
  const [requestId, setRequestId] = useState<string | undefined>(undefined);
  const [muting, setMuting] = useState(false);
  const [followsMe, setFollowsMe] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const mine = !!user && user.id === id;
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const tab: Tab = TABS.some(([k]) => k === sp.get("tab")) ? (sp.get("tab") as Tab) : "highlights";
  const goTab = (t: Tab) => router.replace(t === "highlights" ? pathname : `${pathname}?tab=${t}`, { scroll: false });
  const [mediaKind, setMediaKind] = useState<MediaKind | null>(null);
  const { gyms, hidden: gymsHidden, error: gymsError } = useGymConnections(id);
  const mediaList = useUserMedia(id, mediaKind);
  // A post goes wherever the token points: in a gym's context it would land on the gym's wall, not here.
  const canPost = mine && !me?.gymId;
  const [composing, setComposing] = useState<number | null>(null);
  const meId = user?.id ?? "";

  // Followers / following, kept current: re-read when a follow is made here or someone follows this account.
  const [counts, setCounts] = useState<{ followers: number | null; following: number | null } | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => social.followCounts({ id, kind: "user" }).then((c) => { if (live) setCounts(c); }).catch(() => undefined);
    void read();
    const stop = social.onAudienceChange(() => void read());
    return () => { live = false; stop(); };
  }, [id]);

  const load = useCallback(async () => {
    setProblem(null);
    try {
      setAbout(await profile.userAbout(id));
    } catch (e) {
      setAbout(null);
      setProblem(problemOf(e));
      return;
    }
    // The posts are a separate request; a profile is still worth showing if they don't load.
    try {
      const first = await profile.userPosts(id);
      setPosts(first.posts);
      setHasMore(first.hasMore);
      setPage(1);
      // The About payload doesn't say whether the viewer follows this person; their posts do.
      if (first.posts.some((p) => p.followingAuthor)) setFollowState("following");
    } catch {
      setPosts([]);
    }
  }, [id]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  // The About payload has no `is_following`, and someone with no visible posts gives no hint either — so
  // check my own following list, and the requests I've sent that are still waiting for an answer.
  useEffect(() => {
    if (mine || !meId) return;
    let live = true;
    social.followingOf({ id: meId, kind: "user" })
      .then((raw) => {
        const rows = Array.isArray(raw) ? raw : ((raw as { results?: unknown[] } | null)?.results ?? []);
        const follows = rows.some((r) => { const o = (r ?? {}) as Record<string, unknown>; return o.user_id === id || o.id === id; });
        if (live && follows) setFollowState("following");
      })
      .catch(() => undefined);
    social.followRequests("sent")
      .then((list) => {
        const mineToThem = list.find((r) => r.target.id === id);
        if (!live || !mineToThem) return;
        setRequestId(mineToThem.id);
        setFollowState((s) => (s === "none" ? "pending" : s));
      })
      .catch(() => undefined);
    // Whether they follow me, which turns "Follow" into "Follow back".
    social.followPeople({ id: meId, kind: "user" }, "followers")
      .then((rows) => live && setFollowsMe(rows.some((r) => r.id === id)))
      .catch(() => undefined);
    return () => { live = false; };
  }, [id, mine, meId]);

  // The Following menu unfollows without a FollowButton on screen, so follow this person here too.
  useEffect(() => social.onFollowChange((c) => {
    if (c.target.kind !== "user" || c.target.id !== id) return;
    setFollowState(c.state);
    setRequestId(c.requestId);
  }), [id]);

  const more = async () => {
    setLoadingMore(true);
    try {
      const next = await profile.userPosts(id, page + 1);
      setPosts((prev) => {
        const seen = new Set((prev ?? []).map((p) => p.id));
        return [...(prev ?? []), ...next.posts.filter((p) => !seen.has(p.id))];
      });
      setPage(page + 1);
      setHasMore(next.hasMore);
    } catch {
      setHasMore(false);
    } finally {
      setLoadingMore(false);
    }
  };

  const PHOTO_NAME: Record<profile.PhotoKind, string> = { avatar: "Profile picture", cover_photo: "Cover photo" };
  /** Uploads or removes one photo, then shows both as the server now has them. */
  const photo = (kind: profile.PhotoKind, job: () => Promise<profile.ProfileMedia>, done: string) => async () => {
    try {
      const m = await job();
      setAbout((a) => (a ? { ...a, ...m } : a));
      if (kind === "avatar") refresh(); // the topbar and composer read the picture from the signed-in profile
      toast(`${PHOTO_NAME[kind]} ${done}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : `Couldn't update your ${PHOTO_NAME[kind].toLowerCase()}.`);
    }
  };
  const upload = (kind: profile.PhotoKind) => (f: File) => photo(kind, () => profile.uploadPhoto(kind, f), "updated")();
  const remove = (kind: profile.PhotoKind) => photo(kind, () => profile.removePhoto(kind), "removed");
  /** `POST /posts/` under the personal token, so it is posted as this person; shown at the top straight away. */
  const publish = async (d: PostDraft) => {
    const draft: Post = { id: "", ...d, pinned: false, createdAt: new Date().toISOString(), likes: 0, likedBy: [], comments: [] };
    const saved = await postsApi.create(draft);
    setPosts((l) => [saved, ...(l ?? [])]);
    setComposing(null);
    toast("Post published");
  };

  const unfollow = async (who: string) => {
    try {
      await social.unfollow({ id: about?.user_id || id, kind: "user" });
      toast(`Unfollowed ${who}`);
    } catch (e) {
      toast(social.followProblem(e));
    }
  };
  /** Someone who follows me is blocked through the follower route, which also takes them off my followers. */
  const block = async (who: string) => {
    setBlocking(false);
    const uid = about?.user_id || id;
    try {
      if (followsMe) await blockFollower(uid);
      else await blockUser(uid);
      setFollowState("none");
      setFollowsMe(false);
      toast(followsMe ? `${who} blocked and removed from your followers` : `${who} blocked`);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : `Couldn't block ${who}`);
    }
  };

  if (problem) {
    return (
      <div className="mx-auto max-w-[760px]">
        <div className={`${card} p-10 text-center`}>
          <EmptyState icon={problem.icon} title={problem.title} hint={problem.hint} />
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {problem.icon === LuLock && !mine && <FollowButton userId={id} name="this account" initial={followState} followsMe={followsMe} onState={(s) => { setFollowState(s); if (s === "following") void load(); }} />}
            {problem.icon === LuUser && <MotionButton className={btnGhost} onClick={() => void load()}>Try again</MotionButton>}
            <Link href="/search?tab=people" className={btnGhost}><LuArrowLeft size={17} />Find people</Link>
          </div>
        </div>
      </div>
    );
  }
  if (!about) return <div className={`${card} mx-auto h-[400px] max-w-[1120px] animate-pulse`} />;

  const name = `${about.first_name} ${about.last_name}`.trim() || "manygym member";
  const uid = about.user_id || id;
  const p = about.personal_details;
  const d = about.details_about_you;
  const c = about.contact_info;
  const place = p.current_address || p.home_town;
  const hasPersonal = !!(p.current_address || p.home_town || p.date_of_birth || p.gender);
  const hasContact = !!(c.email || c.phone_number);
  const links = c.social_links.map((l) => ({ ...l, href: profile.safeLink(l.link) })).filter((l) => l.href);
  const education = [...about.education_list].sort((a, b) => b.from_year.localeCompare(a.from_year));
  const gender = profile.GENDERS.find(([v]) => v === p.gender)?.[1];
  const nothing = !hasPersonal && !hasContact && !d.about_you && !d.favourite_quote && !about.hobbies.length && !education.length && !links.length;
  const media = mediaList.items;
  const viewAll = (k: MediaKind) => { setMediaKind(k); goTab("media"); };
  const showMore = hasMore && <div className="mt-4 text-center"><MotionButton className={btnGhost} disabled={loadingMore} onClick={() => void more()}>{loadingMore ? "Loading…" : "Show more posts"}</MotionButton></div>;

  return (
    <div className="mx-auto grid max-w-[1120px] items-start gap-3 lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className={`${card} p-4`} aria-label="Profile summary">
        {/* The picture fills the card's width in a 4:3 box. */}
        <div className="relative">
          <span className="block aspect-[4/3] w-full overflow-hidden rounded-2xl *:!h-full *:!w-full *:!rounded-none"><Avatar name={name} size={240} src={mediaUrl(about.avatar_url)} /></span>
          {mine && (
            <span className="absolute bottom-2 right-2">
              <PhotoControl what="profile picture" has={!!about.avatar_url} onFile={upload("avatar")} onRemove={remove("avatar")}
                className="grid h-8 w-8 place-items-center rounded-full border border-line bg-surface text-muted shadow hover:text-primary-ink disabled:opacity-70">
                <LuCamera size={15} />
              </PhotoControl>
            </span>
          )}
        </div>
        <h1 className="mt-3 flex flex-wrap items-center gap-2 text-2xl font-bold leading-tight"><span className="break-words">{name}</span>{about.is_private && <Pill tone="gray"><LuLock size={12} className="mr-1 inline" />Private</Pill>}</h1>
        {about.username && <p className="mt-0.5 break-all text-muted">@{about.username}</p>}
        {place && <p className="mt-2 flex items-start gap-1.5 text-muted"><LuMapPin size={16} className="mt-0.5 shrink-0" /><span className="break-words">{place}</span></p>}
        {counts && (counts.followers !== null || counts.following !== null) && (
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px] text-muted" aria-live="polite">
            {counts.following !== null && <Count mine={mine} href="/connections?tab=following"><b className="tabular-nums text-foreground" title={String(counts.following)}>{compact.format(counts.following)}</b> Follows</Count>}
            {counts.following !== null && counts.followers !== null && <span aria-hidden className="h-4 w-px bg-line" />}
            {counts.followers !== null && <Count mine={mine} href="/connections"><b className="tabular-nums text-foreground" title={String(counts.followers)}>{compact.format(counts.followers)}</b> Follower{counts.followers === 1 ? "" : "s"}</Count>}
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2 *:flex-1">
          {mine
            ? <Link href="/settings?tab=profile" className={btnGhost}><LuPencil size={17} />Edit profile</Link>
            : (
              <>
                {followState === "following"
                  ? (
                    <Dropdown label={`Following ${name}`} title="Following: unfollow or block" className={`${btnGhost} ${FOLLOWING} w-full`}
                      button={<><LuCheck size={17} />Following<LuChevronDown size={15} /></>}>
                      {(close) => (
                        <>
                          <MenuItem onClick={() => { close(); void unfollow(name); }}><LuUserMinus size={16} />Unfollow</MenuItem>
                          <MenuItem danger onClick={() => { close(); setBlocking(true); }}><LuBan size={16} />Block</MenuItem>
                        </>
                      )}
                    </Dropdown>
                  )
                  : <FollowButton key={followState} userId={uid} name={name} initial={followState} requestId={requestId} followsMe={followsMe} onState={setFollowState} />}
                <Link href={`/messages?user=${encodeURIComponent(uid)}`} className={btnGhost}><LuMessageSquare size={17} />Message</Link>
              </>
            )}
        </div>
        {gyms.length > 0 && (
          <div className="mt-4 border-t border-line pt-3">
            <h2 className="mb-2.5 font-bold">Connected with</h2>
            <div className="grid gap-2.5">{gyms.slice(0, 2).map((g) => <GymConnectionCard key={g.id} g={g} />)}</div>
            {gyms.length > 2 && <button type="button" onClick={() => goTab("gym")} className="mt-2 font-semibold text-primary-ink hover:underline">See all {gyms.length} gyms</button>}
          </div>
        )}
      </aside>

      <div className="min-w-0">
        {/* No page title: the tabs lead, with the options menu at the end of their row. */}
        <div className="flex items-center gap-2 border-b border-line">
          <div role="tablist" aria-label="Profile sections" className="-mb-px flex min-w-0 flex-1 gap-0 overflow-x-auto sm:gap-1 overflow-y-hidden [scrollbar-width:none]"
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
              const at = TABS.findIndex(([k]) => k === tab);
              const next = TABS[(at + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length][0];
              goTab(next);
              document.getElementById(`profile-tab-${next}`)?.focus();
            }}>
            {TABS.map(([k, label]) => (
              <button key={k} id={`profile-tab-${k}`} type="button" role="tab" aria-selected={tab === k} aria-controls="profile-panel" tabIndex={tab === k ? 0 : -1}
                onClick={() => tab !== k && goTab(k)}
                className={`relative whitespace-nowrap px-2.5 py-2.5 font-semibold outline-none sm:px-4 focus-visible:rounded-lg focus-visible:ring-4 focus-visible:ring-primary/25 ${tab === k ? "text-foreground" : "text-muted hover:text-foreground"}`}>
                {label}
                {tab === k && <span aria-hidden className="absolute inset-x-2 bottom-0 h-[3px] rounded-full bg-primary" />}
              </button>
            ))}
          </div>
          <Dropdown label="Profile options" className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-background hover:text-foreground focus-visible:ring-4 focus-visible:ring-primary/25 outline-none"
            button={<LuEllipsisVertical size={20} />}>
            {(close) => mine
              ? (
                <>
                  <MenuItem onClick={() => { close(); router.push("/settings?tab=profile"); }}><LuPencil size={16} />Edit profile</MenuItem>
                  <MenuItem onClick={() => { close(); router.push("/connections"); }}><LuUsers size={16} />Followers &amp; following</MenuItem>
                </>
              )
              : (
                <>
                  <MenuItem onClick={() => { close(); setMuting(true); }}><LuVolumeX size={16} />Mute</MenuItem>
                  <MenuItem danger onClick={() => { close(); setBlocking(true); }}><LuBan size={16} />Block</MenuItem>
                </>
              )}
          </Dropdown>
        </div>

        <div id="profile-panel" role="tabpanel" aria-labelledby={`profile-tab-${tab}`} className="mt-3 grid gap-3">
          {tab === "highlights" && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <MediaCard kind="image" userId={uid} onViewAll={() => viewAll("image")} />
                <MediaCard kind="video" userId={uid} onViewAll={() => viewAll("video")} />
              </div>
              <section aria-label="Posts">
                {canPost && (
                  <div className={`${card} mb-3 grid grid-cols-[44px_minmax(0,1fr)] gap-3 p-4`} aria-label="Create a post">
                    <Avatar name={name} size={44} src={mediaUrl(about.avatar_url)} />
                    <div className="flex flex-col gap-2.5">
                      <button type="button" onClick={() => setComposing(Date.now())} className="w-full rounded-[10px] border border-line bg-background px-3.5 py-3 text-left text-muted hover:border-primary/40">
                        What&apos;s on your mind, {about.first_name || "there"}?
                      </button>
                      <div className="flex justify-between gap-2.5">
                        <button type="button" className={btnGhost} onClick={() => setComposing(Date.now())}><LuImage size={17} />Photo / Video</button>
                        <button type="button" className={btnPrimary} onClick={() => setComposing(Date.now())}>Create post</button>
                      </div>
                    </div>
                  </div>
                )}
                {mine && !canPost && <p className={`${card} mb-4 p-4 text-muted`}>You&apos;re signed in as a gym right now. Switch to your own profile from the account menu to post here.</p>}
                {posts === null && <div className={`${card} h-40 animate-pulse`} />}
                {posts?.length === 0 && <div className={`${card} p-8 text-center text-muted`}>No posts to show.</div>}
                {posts?.map((post) => <PostCard key={post.id} post={post} onChange={(next) => setPosts((list) => (list ?? []).map((x) => (x.id === next.id ? next : x)))}
                  onDelete={mine && canPost ? () => setDeletingPost(post) : undefined} />)}
                {showMore}
              </section>
            </>
          )}

          {tab === "gym" && (
            gyms.length
              ? <div className="grid gap-4 sm:grid-cols-2">{gyms.map((g) => <GymConnectionCard key={g.id} g={g} wide />)}</div>
              : (
                <section className={`${card} p-10 text-center`}>
                  <EmptyState icon={LuDumbbell} title={mine ? "You're not connected with a gym yet" : "No gym connections to show"}
                    hint={gymsError || (mine ? "Gyms you join or work at show here." : gymsHidden ? `${name}'s profile is private. Follow them to see their gyms.` : `${name} isn't connected with a gym yet.`)} />
                  {mine && <Link href="/gyms" className={`${btnPrimary} mt-4`}><LuMapPin size={17} />Find a gym</Link>}
                </section>
              )
          )}

          {tab === "about" && (
            <>
              {d.about_you && (
                <section className={`${card} p-6`}>
                  <h3 className="text-lg font-bold">Bio</h3>
                  <p className="mt-2 whitespace-pre-wrap">{d.about_you}</p>
                </section>
              )}

              {d.favourite_quote && (
                <section className={`${card} flex gap-3 p-6`}>
                  <LuQuote size={20} className="shrink-0 text-primary-ink" />
                  <blockquote className="whitespace-pre-wrap text-[17px] italic">{d.favourite_quote}</blockquote>
                </section>
              )}

              {(hasPersonal || hasContact) && (
                <section className={`${card} p-6`}>
                  <h3 className="text-lg font-bold">About</h3>
                  <dl className="mt-4 grid gap-4 sm:grid-cols-2">
                    {p.current_address && <Row icon={LuMapPin} label="Lives at">{p.current_address}</Row>}
                    {p.home_town && <Row icon={LuHouse} label="Home town">{p.home_town}</Row>}
                    {p.date_of_birth && <Row icon={LuCake} label="Date of birth">{fmtDate(p.date_of_birth)}</Row>}
                    {gender && <Row icon={LuUser} label="Gender">{gender}</Row>}
                    {c.email && <Row icon={LuMail} label="Email"><a href={`mailto:${c.email}`} className="text-primary-ink hover:underline">{c.email}</a></Row>}
                    {c.phone_number && <Row icon={LuPhone} label="Phone"><a href={`tel:${c.phone_number.replace(/[^\d+]/g, "")}`} className="text-primary-ink hover:underline">{c.phone_number}</a></Row>}
                  </dl>
                </section>
              )}

              {about.hobbies.length > 0 && (
                <section className={`${card} p-6`}>
                  <h3 className="text-lg font-bold">Hobbies</h3>
                  <ul className="mt-3 flex flex-wrap gap-2">{about.hobbies.map((h) => <li key={h} className="rounded-full bg-background px-3 py-1 text-[14px]">{h}</li>)}</ul>
                </section>
              )}

              {education.length > 0 && (
                <section className={`${card} p-6`}>
                  <h3 className="flex items-center gap-2 text-lg font-bold"><LuGraduationCap size={19} />Education</h3>
                  <ul className="mt-3 grid gap-3">
                    {education.map((ed) => (
                      <li key={ed.id} className="rounded-xl bg-background px-4 py-3">
                        <b className="block">{ed.university_name}</b>
                        <span className="block text-muted">{ed.subject}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-2 text-[13px] text-muted">
                          {fmtDate(ed.from_year)} – {ed.till_year ? fmtDate(ed.till_year) : "Present"}{ed.graduated && <Pill tone="green">Graduated</Pill>}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {links.length > 0 && (
                <section className={`${card} p-6`}>
                  <h3 className="text-lg font-bold">Links</h3>
                  <ul className="mt-3 flex flex-wrap gap-2">
                    {links.map((l) => (
                      <li key={l.id}>
                        <a href={l.href!} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 font-semibold hover:border-primary hover:text-primary-ink">
                          {profile.platformLabel(l.platform)}<LuExternalLink size={14} /><span className="sr-only"> (opens in a new tab)</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {nothing && <section className={`${card} p-8 text-center text-muted`}>{mine ? "Your profile is empty. Add some details so people know who you are." : `${name} hasn't added any details yet.`}</section>}
            </>
          )}

          {tab === "media" && (
            <section className={`${card} p-4`} aria-label="Photos and videos">
              <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Show">
                {([[null, "All"], ["image", "Photos"], ["video", "Videos"]] as const).map(([k, label]) => (
                  <button key={label} type="button" aria-pressed={mediaKind === k} onClick={() => setMediaKind(k)}
                    className={`rounded-full border px-3.5 py-1.5 text-[14px] font-semibold ${mediaKind === k ? "border-primary-600 bg-primary text-on-primary" : "border-line text-muted hover:text-foreground"}`}>
                    {label}
                  </button>
                ))}
              </div>
              {media === null
                ? <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="aspect-[4/3] animate-pulse rounded-xl bg-background" />)}</div>
                : media.length
                  ? <MediaGrid items={media} className="grid-cols-2 sm:grid-cols-3" />
                  : <EmptyState icon={LuImage} title={mediaKind === "video" ? "No videos yet" : mediaKind === "image" ? "No photos yet" : "No photos or videos yet"} hint={mediaList.error || undefined} />}
              {mediaList.hasMore && (
                <div className="mt-4 text-center">
                  <MotionButton className={btnGhost} disabled={mediaList.loadingMore} onClick={mediaList.more}>{mediaList.loadingMore ? "Loading…" : "Show more"}</MotionButton>
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {!mine && <MuteSheet userId={uid} name={name} open={muting} onClose={() => setMuting(false)} />}
      <ConfirmModal open={blocking} title={`Block ${name}?`} confirmLabel="Block" onClose={() => setBlocking(false)} onConfirm={() => void block(name)}
        body={<>{followsMe ? "They'll be removed from your followers and won't be able to follow or message you." : "They won't be able to follow or message you."} You can unblock them in Settings.</>} />
      <ConfirmModal open={!!deletingPost} title="Delete post?" body="This post, its likes and comments will be removed." onClose={() => setDeletingPost(null)}
        onConfirm={async () => {
          const gone = deletingPost;
          setDeletingPost(null);
          if (!gone) return;
          try {
            await postsApi.remove(gone.id);
            setPosts((list) => (list ?? []).filter((x) => x.id !== gone.id));
            toast("Post deleted");
          } catch (e) {
            toast(e instanceof ApiError && e.status !== 0 ? e.message : "Couldn't delete that post.");
          }
        }} />
      {composing !== null && <Composer key={composing} editing={null} onClose={() => setComposing(null)} onSave={publish} />}
    </div>
  );
}
