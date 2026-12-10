"use client";

/**
 * People → Followers · Following · Requests, for the signed-in person.
 *
 * Follows run one way at a time, and each list shows one direction:
 *  - **Followers** — who follows you. Follow Back follows them in return (a request, if their account asks for
 *    one). Remove stops them following you; it leaves your own follow of them alone and they are not told.
 *  - **Following** — the people and gyms you follow. Unfollowing only ends your side: they still follow you.
 *  - **Requests** — people waiting for you to confirm them, and requests of yours still waiting for an answer.
 *
 * `GET /users/{me}/followers/`, `GET /users/{me}/following/`, `GET /gyms/followed/`,
 * `GET /users/follow-requests/`, `DELETE /users/followers/{user_id}/`, and the follow routes in
 * lib/api/social.ts. The tab lives in the URL (`/connections?tab=following`).
 *
 * Layout follows the design: Followed · Followers · Requests tabs with a search box on the same row, then a
 * two-column grid of cards. Each card's picture and name open the person's profile; a request shows when it
 * was sent.
 */
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { LuCheck, LuLock, LuMessageSquare, LuSearch, LuUserMinus, LuUserPlus, LuUsers, LuX } from "react-icons/lu";
import { useAuth } from "@/components/AuthProvider";
import FollowGymButton from "@/components/gyms/FollowGymButton";
import { MotionButton } from "@/components/ui/Motion";
import { Avatar, ConfirmModal, EmptyState } from "@/components/ui/parts";
import { useToast } from "@/components/ui/Toast";
import FollowButton from "@/components/users/FollowButton";
import { useOutgoingFollows } from "@/components/users/useOutgoingFollows";
import { ApiError, mediaUrl } from "@/lib/api/http";
import * as social from "@/lib/api/social";
import { timeAgo } from "@/lib/posts";
import { btnGhost, btnPrimary, card, hint } from "@/lib/ui";

type Tab = "followers" | "following" | "requests";
// Shown in the design's order; Followers stays the default (the profile's follower count links to /connections).
const TABS: [Tab, string][] = [["following", "Followed"], ["followers", "Followers"], ["requests", "Requests"]];
const small = "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold disabled:opacity-50";

type Loaded<T> = { rows: T[]; failed: boolean } | null;

export default function Connections() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const toast = useToast();
  const { user } = useAuth();
  const meId = user?.id ?? "";
  const tab: Tab = TABS.some(([k]) => k === sp.get("tab")) ? (sp.get("tab") as Tab) : "followers";
  const mine = useOutgoingFollows();

  const [followers, setFollowers] = useState<Loaded<social.FollowPerson>>(null);
  const [following, setFollowing] = useState<Loaded<social.FollowPerson>>(null);
  const [gyms, setGyms] = useState<social.FollowedGym[]>([]);
  /** Gyms unfollowed in this visit — the row stays so it can be followed again. */
  const [unfollowedGyms, setUnfollowedGyms] = useState<Set<string>>(new Set());
  const [sent, setSent] = useState<social.FollowRequest[]>([]);
  const [received, setReceived] = useState<social.FollowRequest[] | null>(null);
  /** Requests confirmed in this visit: kept on screen so Follow Back can be offered. */
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [removing, setRemoving] = useState<social.FollowPerson | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const readFollowers = useCallback(() => {
    if (!meId) return;
    social.followPeople({ id: meId, kind: "user" }, "followers")
      .then((rows) => setFollowers({ rows, failed: false }))
      .catch(() => setFollowers((prev) => prev ?? { rows: [], failed: true }));
  }, [meId]);

  const readRequests = useCallback(() => {
    social.followRequests("received")
      .then((pending) => setReceived((prev) => [...(prev ?? []).filter((r) => r.status === "accepted" && !pending.some((p) => p.id === r.id)), ...pending]))
      .catch(() => setReceived((prev) => prev ?? []));
  }, []);

  // Following is read once per visit: someone unfollowed here keeps their row (now offering Follow) until then.
  useEffect(() => {
    if (!meId) return;
    let live = true;
    social.followPeople({ id: meId, kind: "user" }, "following")
      .then((rows) => live && setFollowing({ rows, failed: false }))
      .catch(() => live && setFollowing({ rows: [], failed: true }));
    social.followedGymRows().then((rows) => live && setGyms(rows)).catch(() => undefined);
    social.followRequests("sent")
      .then((list) => live && setSent(list.filter((r) => r.target.id && r.target.id !== meId)))
      .catch(() => undefined);
    return () => { live = false; };
  }, [meId]);

  // Followers change from outside too — a request confirmed, someone new following — so they are kept current.
  useEffect(() => {
    void Promise.resolve().then(() => { readFollowers(); readRequests(); });
    return social.onAudienceChange(() => { readFollowers(); readRequests(); });
  }, [readFollowers, readRequests]);

  const goTab = (t: Tab) => {
    setQ("");
    router.replace(t === "followers" ? pathname : `${pathname}?tab=${t}`, { scroll: false });
  };

  const remove = async (p: social.FollowPerson) => {
    setBusy(p.id);
    try {
      await social.removeFollower(p.id);
      setFollowers((f) => (f ? { ...f, rows: f.rows.filter((r) => r.id !== p.id) } : f));
      toast(`${p.name} removed from your followers`);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't remove that follower. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const answer = async (r: social.FollowRequest, accept: boolean) => {
    setBusy(r.id);
    try {
      await (accept ? social.acceptFollowRequest(r.id) : social.rejectFollowRequest(r.id));
      if (accept) {
        setAccepted((s) => new Set(s).add(r.id));
        setReceived((l) => (l ?? []).map((x) => (x.id === r.id ? { ...x, status: "accepted" } : x)));
      } else {
        setReceived((l) => (l ?? []).filter((x) => x.id !== r.id));
      }
      toast(accept ? `${r.requester.name} now follows you` : "Request declined");
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // Withdrawn by the requester, or already answered from another device.
        toast("Request no longer available.");
        setReceived((l) => (l ?? []).filter((x) => x.id !== r.id));
      } else {
        toast(e instanceof ApiError ? e.message : "Couldn't answer that request.");
      }
    } finally {
      setBusy(null);
      social.followRequestsChanged();
    }
  };

  const match = (name: string) => !q.trim() || name.toLowerCase().includes(q.trim().toLowerCase());
  const counts: Record<Tab, number | null> = {
    followers: followers && !followers.failed ? followers.rows.length : null,
    following: following && !following.failed ? following.rows.length + gyms.length : null,
    requests: received ? received.filter((r) => !accepted.has(r.id)).length : null,
  };

  /** One card: a large picture and the name, both linking to the profile, a sub-line, a time and actions. */
  const tile = (o: { key: string; id: string; name: string; avatarUrl: string; sub?: React.ReactNode; isPrivate?: boolean; when?: string; href?: string; actions?: React.ReactNode }) => {
    const href = o.href ?? (o.id ? `/users/${o.id}` : "");
    const pic = <span className="block overflow-hidden rounded-2xl *:!rounded-2xl"><Avatar name={o.name} size={76} src={mediaUrl(o.avatarUrl) || undefined} /></span>;
    return (
      <motion.li key={o.key} layout exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.16 }} className={`${card} flex gap-3.5 p-3`}>
        {href ? <Link href={href} tabIndex={-1} aria-hidden className="shrink-0">{pic}</Link> : <span className="shrink-0">{pic}</span>}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-start gap-2">
            <b className="flex min-w-0 flex-1 items-center gap-1.5 text-[16px]">
              {href ? <Link href={href} className="truncate hover:underline">{o.name}</Link> : <span className="truncate">{o.name}</span>}
              {o.isPrivate && <LuLock size={13} className="shrink-0 text-muted" aria-label="Private account" />}
            </b>
            {o.when && <time dateTime={o.when} title={new Date(o.when).toLocaleString()} className="shrink-0 text-[13px] text-muted">{timeAgo(o.when)}</time>}
          </span>
          {o.sub && <span className="truncate text-[13px] text-muted">{o.sub}</span>}
          {o.actions && <span className="mt-auto flex flex-wrap items-center gap-2 pt-2.5">{o.actions}</span>}
        </span>
      </motion.li>
    );
  };

  const person = (p: social.FollowPerson, extra?: React.ReactNode, followsMe = false) => {
    const state = mine.stateOf(p.id);
    return tile({
      key: p.id, id: p.id, name: p.name, avatarUrl: p.avatarUrl, isPrivate: p.isPrivate,
      // Never the email the API includes: it is private to that person.
      sub: followsMe ? (state === "following" ? "You follow each other" : "Follows you") : undefined,
      actions: (<>
        {/* Wait for my own lists, so Follow Back never shows over a follow that already exists. */}
        {p.id !== meId && mine.ready && <FollowButton key={`${p.id}:${state}`} userId={p.id} name={p.name} initial={state} requestId={mine.requestIdOf(p.id)} followsMe={followsMe} />}
        {extra}
      </>),
    });
  };

  const skeleton = <div className="mt-4 grid gap-3 sm:grid-cols-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-[100px] animate-pulse rounded-xl bg-background" />)}</div>;
  const grid = (children: React.ReactNode) => <ul className="mt-4 grid gap-3 sm:grid-cols-2"><AnimatePresence initial={false}>{children}</AnimatePresence></ul>;
  const list = <T,>(data: Loaded<T>, shown: T[], render: (row: T) => React.ReactNode, empty: React.ReactNode, retry?: () => void) =>
    data === null ? skeleton
      : data.failed ? <p className="mt-4 text-muted">Couldn&apos;t load this list.{retry && <> <button className="font-semibold text-primary-ink" onClick={retry}>Try again</button></>}</p>
        : data.rows.length === 0 ? (empty ? <div className="py-8">{empty}</div> : null)
          : shown.length === 0 ? <p className="mt-4 text-muted">No one matches “{q.trim()}”.</p>
            : grid(shown.map(render));

  const followerRows = (followers?.rows ?? []).filter((p) => match(p.name));
  const followingRows = (following?.rows ?? []).filter((p) => match(p.name));
  const gymRows = gyms.filter((g) => match(g.name));
  const requestRows = (received ?? []).filter((r) => match(r.requester.name));
  const sentRows = sent.filter((r) => match(r.target.name));
  const followerIds = new Set((followers?.rows ?? []).map((p) => p.id));

  return (
    <div className="mx-auto grid max-w-[1000px] gap-5">
      <section className={`${card} p-4 sm:p-5`}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line">
          <div role="tablist" aria-label="Your connections" className="-mb-px flex flex-1 gap-6 overflow-x-auto">
            {TABS.map(([k, text]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => tab !== k && goTab(k)}
                className={`relative flex items-center gap-1.5 whitespace-nowrap pb-3 pt-1 text-[15px] ${tab === k ? "font-bold text-foreground" : "font-semibold text-muted hover:text-foreground"}`}>
                {text}
                {counts[k] !== null && (k === "requests" && counts[k]
                  ? <span className="rounded-md bg-primary px-1.5 text-xs font-bold tabular-nums text-on-primary">{counts[k]}</span>
                  : <span className="tabular-nums">({counts[k]})</span>)}
                {tab === k && <span aria-hidden className="absolute inset-x-0 bottom-0 h-[3px] rounded-full bg-primary" />}
              </button>
            ))}
          </div>
          <label className="relative mb-2.5 w-full sm:w-64">
            <LuSearch size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input type="search" placeholder="Search people..." value={q} onChange={(e) => setQ(e.target.value)}
              aria-label={`Search ${tab === "followers" ? "your followers" : tab === "following" ? "people you follow" : "requests"}`}
              className="h-9 w-full rounded-lg border border-line bg-background pl-9 pr-3 text-[14px] outline-none placeholder:text-muted focus:border-primary focus:bg-surface" />
          </label>
        </div>

        {tab === "followers" && (<>
          <p className={`${hint} mt-3`}>People who follow you. Removing someone stops them following you — Manygym won&apos;t tell them.</p>
          {list(followers, followerRows, (p) => person(p, (
            <MotionButton className={`${small} border border-line bg-surface hover:bg-background`} disabled={busy === p.id} onClick={() => setRemoving(p)}><LuUserMinus size={15} />Remove</MotionButton>
          ), true), <EmptyState icon={LuUsers} title="No followers yet" hint="When someone follows you, they'll show up here." />, readFollowers)}
        </>)}

        {tab === "following" && (<>
          <p className={`${hint} mt-3`}>People and gyms you follow. Unfollowing someone doesn&apos;t stop them following you — to do that, remove them under Followers.</p>
          {list(following, followingRows, (p) => person(p, (
            <Link href={`/messages?user=${encodeURIComponent(p.id)}`} className={`${small} border border-line bg-surface hover:bg-background`}><LuMessageSquare size={15} />Message</Link>
          ), followerIds.has(p.id)), gyms.length ? null : <EmptyState icon={LuUsers} title="You aren't following anyone yet" hint="Find people and gyms to follow from search." />)}
          {gymRows.length > 0 && (<>
            <h3 className="mt-6 font-bold">Gyms</h3>
            {grid(gymRows.map((g) => tile({
              key: `gym:${g.id}`, id: g.id, href: `/gyms/${g.id}`, name: g.name, avatarUrl: g.avatarUrl, sub: g.sub ? <span className="capitalize">{g.sub}</span> : undefined,
              actions: <FollowGymButton gymId={g.id} name={g.name} following={!unfollowedGyms.has(g.id)}
                onChange={(now) => setUnfollowedGyms((s) => { const next = new Set(s); if (now) next.delete(g.id); else next.add(g.id); return next; })} />,
            })))}
          </>)}
          {following && !following.failed && following.rows.length === 0 && gyms.length === 0 ? null : (
            <p className="mt-5 text-center"><Link href="/search?tab=people" className="font-semibold text-primary-ink hover:underline"><LuSearch size={15} className="mr-1 inline" />Find more people</Link></p>
          )}
        </>)}

        {tab === "requests" && (<>
          <p className={`${hint} mt-3`}>People who asked to follow you. Accepting lets them follow you — to follow them too, press Follow Back.</p>
          {received === null ? skeleton
            : received.length === 0 ? <div className="py-8"><EmptyState icon={LuUserPlus} title="No pending requests" hint="When someone asks to follow you, they'll show up here." /></div>
              : requestRows.length === 0 ? <p className="mt-4 text-muted">No one matches “{q.trim()}”.</p>
                : grid(requestRows.map((r) => {
                  const done = accepted.has(r.id);
                  const state = mine.stateOf(r.requester.id);
                  return tile({
                    key: r.id, id: r.requester.id, name: r.requester.name, avatarUrl: r.requester.avatarUrl,
                    sub: done ? "Follows you now" : "Wants to follow you", when: done ? undefined : r.createdAt || undefined,
                    actions: done
                      ? r.requester.id && mine.ready && <FollowButton key={`${r.requester.id}:${state}`} userId={r.requester.id} name={r.requester.name} initial={state} requestId={mine.requestIdOf(r.requester.id)} followsMe />
                      : (<>
                        <MotionButton className={`${btnPrimary} !h-8 !px-4 !text-[13px]`} disabled={busy === r.id} onClick={() => void answer(r, true)}><LuCheck size={15} />Accept</MotionButton>
                        <MotionButton className={`${btnGhost} !h-8 !px-4 !text-[13px]`} disabled={busy === r.id} onClick={() => void answer(r, false)}><LuX size={15} />Decline</MotionButton>
                      </>),
                  });
                }))}
          {sentRows.length > 0 && (<>
            <h3 className="mt-6 font-bold">Sent</h3>
            <p className={hint}>Requests of yours waiting for an answer. Press Requested to withdraw one.</p>
            {grid(sentRows.map((r) => person({ id: r.target.id, name: r.target.name, sub: "Request sent", avatarUrl: r.target.avatarUrl, isPrivate: false }, undefined, followerIds.has(r.target.id))))}
          </>)}
        </>)}
      </section>

      <ConfirmModal open={!!removing} title={removing ? `Remove ${removing.name}?` : "Remove follower?"} confirmLabel="Remove" onClose={() => setRemoving(null)}
        body={<>They&apos;ll stop following you, and Manygym won&apos;t tell them they were removed.{removing && mine.stateOf(removing.id) === "following" ? " You'll still follow them." : ""}</>}
        onConfirm={async () => { const p = removing; setRemoving(null); if (p) await remove(p); }} />
    </div>
  );
}
