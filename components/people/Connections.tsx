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
 */
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { LuLock, LuSearch, LuUserMinus, LuUsers } from "react-icons/lu";
import { useAuth } from "@/components/AuthProvider";
import FollowGymButton from "@/components/gyms/FollowGymButton";
import FollowRequests from "@/components/settings/FollowRequests";
import { MotionButton } from "@/components/ui/Motion";
import { Avatar, ConfirmModal, EmptyState } from "@/components/ui/parts";
import { useToast } from "@/components/ui/Toast";
import FollowButton from "@/components/users/FollowButton";
import { useOutgoingFollows } from "@/components/users/useOutgoingFollows";
import { ApiError, mediaUrl } from "@/lib/api/http";
import * as social from "@/lib/api/social";
import { btnGhost, card, hint, input } from "@/lib/ui";

type Tab = "followers" | "following" | "requests";
const TABS: [Tab, string][] = [["followers", "Followers"], ["following", "Following"], ["requests", "Requests"]];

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
  const [received, setReceived] = useState(0);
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
    social.followRequests("received").then((l) => setReceived(l.length)).catch(() => undefined);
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

  const match = (name: string) => !q.trim() || name.toLowerCase().includes(q.trim().toLowerCase());
  const counts: Record<Tab, number | null> = {
    followers: followers && !followers.failed ? followers.rows.length : null,
    following: following && !following.failed ? following.rows.length + gyms.length : null,
    requests: received || null,
  };

  const person = (p: social.FollowPerson, extra?: React.ReactNode, followsMe = false) => {
    const state = mine.stateOf(p.id);
    return (
      <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-background px-3 py-2.5">
        <Link href={`/users/${p.id}`} className="flex min-w-0 flex-1 items-center gap-3" aria-label={`Open ${p.name}'s profile`}>
          <Avatar name={p.name} size={44} src={mediaUrl(p.avatarUrl) || undefined} />
          <span className="min-w-0">
            <b className="flex items-center gap-1.5 hover:underline"><span className="truncate">{p.name}</span>{p.isPrivate && <LuLock size={13} className="shrink-0 text-muted" aria-label="Private account" />}</b>
            {followsMe && state === "following" && <span className="block text-[13px] text-muted">You follow each other</span>}
          </span>
        </Link>
        <span className="flex flex-wrap items-center gap-2">
          {/* Wait for my own lists, so Follow Back never shows over a follow that already exists. */}
          {p.id !== meId && mine.ready && <FollowButton key={`${p.id}:${state}`} userId={p.id} name={p.name} initial={state} requestId={mine.requestIdOf(p.id)} followsMe={followsMe} />}
          {extra}
        </span>
      </li>
    );
  };

  const list = <T,>(data: Loaded<T>, shown: T[], render: (row: T) => React.ReactNode, empty: React.ReactNode, retry?: () => void) =>
    data === null ? <div className="mt-4 grid gap-2">{[0, 1, 2].map((i) => <div key={i} className="h-[64px] animate-pulse rounded-xl bg-background" />)}</div>
      : data.failed ? <p className="mt-4 text-muted">Couldn&apos;t load this list.{retry && <> <button className="font-semibold text-primary-ink" onClick={retry}>Try again</button></>}</p>
        : data.rows.length === 0 ? (empty ? <div className="py-8">{empty}</div> : null)
          : shown.length === 0 ? <p className="mt-4 text-muted">No one matches “{q.trim()}”.</p>
            : <ul className="mt-4 grid gap-2">{shown.map(render)}</ul>;

  const followerRows = (followers?.rows ?? []).filter((p) => match(p.name));
  const followingRows = (following?.rows ?? []).filter((p) => match(p.name));
  const gymRows = gyms.filter((g) => match(g.name));
  const followerIds = new Set((followers?.rows ?? []).map((p) => p.id));

  return (
    <div className="mx-auto grid max-w-[920px] gap-5">
      <section className={`${card} p-4 sm:p-5`}>
        <div className="flex flex-wrap items-center gap-3">
          <div role="tablist" aria-label="Your connections" className="flex flex-1 gap-1 overflow-x-auto rounded-xl bg-background p-1">
            {TABS.map(([k, text]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => tab !== k && goTab(k)}
                className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 font-semibold ${tab === k ? "bg-surface text-primary-ink shadow-sm" : "text-muted hover:text-foreground"}`}>
                {text}
                {counts[k] !== null && <span className={`rounded-full px-1.5 text-xs tabular-nums ${k === "requests" ? "bg-primary text-on-primary" : tab === k ? "bg-primary-50" : "bg-surface"}`}>{counts[k]}</span>}
              </button>
            ))}
          </div>
          <Link href="/search?tab=people" className={btnGhost}><LuSearch size={17} />Find people</Link>
        </div>

        {tab !== "requests" && (
          <label className="relative mt-4 block">
            <LuSearch size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input type="search" aria-label={`Search your ${tab === "followers" ? "followers" : "following list"}`} placeholder="Search by name" className={`${input} pl-10`} value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        )}

        {tab === "followers" && (<>
          <p className={`${hint} mt-3`}>People who follow you. Removing someone stops them following you — Manygym won&apos;t tell them.</p>
          {list(followers, followerRows, (p) => person(p, (
            <MotionButton className={btnGhost} disabled={busy === p.id} onClick={() => setRemoving(p)}><LuUserMinus size={16} />Remove</MotionButton>
          ), true), <EmptyState icon={LuUsers} title="No followers yet" hint="When someone follows you, they'll show up here." />, readFollowers)}
        </>)}

        {tab === "following" && (<>
          <p className={`${hint} mt-3`}>People and gyms you follow. Unfollowing someone doesn&apos;t stop them following you — to do that, remove them under Followers.</p>
          {list(following, followingRows, (p) => person(p, undefined, followerIds.has(p.id)), gyms.length ? null : <EmptyState icon={LuUsers} title="You aren't following anyone yet" hint="Find people and gyms to follow from search." />)}
          {gymRows.length > 0 && (<>
            <h3 className="mt-5 font-bold">Gyms</h3>
            <ul className="mt-2 grid gap-2">
              {gymRows.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-background px-3 py-2.5">
                  <Link href={`/gyms/${g.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                    <Avatar name={g.name} size={44} src={mediaUrl(g.avatarUrl) || undefined} />
                    <span className="min-w-0"><b className="block truncate hover:underline">{g.name}</b>{g.sub && <span className="block truncate text-[13px] capitalize text-muted">{g.sub}</span>}</span>
                  </Link>
                  <FollowGymButton gymId={g.id} name={g.name} following={!unfollowedGyms.has(g.id)}
                    onChange={(now) => setUnfollowedGyms((s) => { const next = new Set(s); if (now) next.delete(g.id); else next.add(g.id); return next; })} />
                </li>
              ))}
            </ul>
          </>)}
        </>)}

        {tab === "requests" && (
          <div className="mt-5">
            <FollowRequests />
            {sent.length > 0 && (<>
              <h3 className="mt-6 font-bold">Sent</h3>
              <p className={hint}>Requests of yours waiting for an answer. Press Requested to withdraw one.</p>
              <ul className="mt-3 grid gap-2">
                {sent.map((r) => person({ id: r.target.id, name: r.target.name, sub: r.target.email, avatarUrl: r.target.avatarUrl, isPrivate: false }, undefined, followerIds.has(r.target.id)))}
              </ul>
            </>)}
          </div>
        )}
      </section>

      <ConfirmModal open={!!removing} title={removing ? `Remove ${removing.name}?` : "Remove follower?"} confirmLabel="Remove" onClose={() => setRemoving(null)}
        body={<>They&apos;ll stop following you, and Manygym won&apos;t tell them they were removed.{removing && mine.stateOf(removing.id) === "following" ? " You'll still follow them." : ""}</>}
        onConfirm={async () => { const p = removing; setRemoving(null); if (p) await remove(p); }} />
    </div>
  );
}
