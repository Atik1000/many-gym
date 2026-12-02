"use client";

/**
 * The follow-requests inbox — people waiting for this account to confirm them as a follower.
 *
 * Only relevant while "Follow requests" is on (or the profile is private), but requests made while it was on
 * stay pending after it is switched off, so the list is shown whenever there is something in it.
 *
 * Confirming lets that person follow you and nothing more. Following them is a separate step, so a confirmed
 * row stays on screen with a Follow Back button — unless you already follow them or have asked to, in which
 * case it shows that instead. Follow Back is the ordinary follow, so it becomes a request if their account
 * asks for one.
 *
 * `GET /users/follow-requests/?type=received&status=pending`, then `POST …/{id}/accept/` or `…/reject/`.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { LuCheck, LuUserPlus, LuX } from "react-icons/lu";
import { MotionButton } from "@/components/ui/Motion";
import { Avatar } from "@/components/ui/parts";
import { useToast } from "@/components/ui/Toast";
import FollowButton from "@/components/users/FollowButton";
import { useOutgoingFollows } from "@/components/users/useOutgoingFollows";
import { ApiError, mediaUrl } from "@/lib/api/http";
import { timeAgo } from "@/lib/posts";
import * as social from "@/lib/api/social";
import { btnGhost, btnPrimary, hint } from "@/lib/ui";

export default function FollowRequests() {
  const toast = useToast();
  const mine = useOutgoingFollows();
  const [requests, setRequests] = useState<social.FollowRequest[] | null>(null);
  /** Confirmed in this visit: kept on screen so Follow Back can be offered. */
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const pending = await social.followRequests("received");
      // Keep the rows confirmed in this visit; the server no longer lists them as pending.
      setRequests((prev) => [...(prev ?? []).filter((r) => r.status === "accepted" && !pending.some((p) => p.id === r.id)), ...pending]);
      setFailed(false);
    } catch {
      setRequests((prev) => prev ?? []);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const answer = async (r: social.FollowRequest, accept: boolean) => {
    setBusy(r.id);
    try {
      await (accept ? social.acceptFollowRequest(r.id) : social.rejectFollowRequest(r.id));
      if (accept) {
        setAccepted((s) => new Set(s).add(r.id));
        setRequests((list) => (list ?? []).map((x) => (x.id === r.id ? { ...x, status: "accepted" } : x)));
      } else {
        setRequests((list) => (list ?? []).filter((x) => x.id !== r.id));
      }
      toast(accept ? `${r.requester.name} now follows you` : "Request deleted");
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // Withdrawn by the requester, or already answered from another device.
        toast("Request no longer available.");
        setRequests((list) => (list ?? []).filter((x) => x.id !== r.id));
        await load();
      } else {
        toast(e instanceof ApiError ? e.message : "Couldn’t answer that request.");
      }
    } finally {
      setBusy(null);
      social.followRequestsChanged();
    }
  };

  const waiting = (requests ?? []).filter((r) => !accepted.has(r.id)).length;

  return (
    <div id="follow-requests">
      <h3 className="flex items-center gap-2 font-bold">
        <LuUserPlus size={17} />Follow requests
        {waiting > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-on-primary">{waiting}</span>}
      </h3>
      <p className={hint}>People who asked to follow you. Confirming lets them follow you — to follow them too, press Follow Back.</p>

      {requests === null ? (
        <div className="mt-3 h-16 animate-pulse rounded-xl bg-background" />
      ) : failed && requests.length === 0 ? (
        <p className="mt-3 text-muted">Couldn&apos;t load follow requests. <button className="font-semibold text-primary-ink" onClick={() => void load()}>Try again</button></p>
      ) : requests.length === 0 ? (
        <p className="mt-3 text-muted">No pending requests.</p>
      ) : (
        <ul className="mt-3 grid gap-2">
          <AnimatePresence initial={false}>
            {requests.map((r) => {
              const done = accepted.has(r.id);
              const state = mine.stateOf(r.requester.id);
              return (
                <motion.li key={r.id} layout exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.18 }} className="flex flex-wrap items-center gap-3 rounded-xl bg-background px-3 py-2.5">
                  <Avatar name={r.requester.name} size={40} src={mediaUrl(r.requester.avatarUrl) || undefined} />
                  <span className="min-w-0 flex-1">
                    <b className="block truncate">{r.requester.id ? <Link href={`/users/${r.requester.id}`} className="hover:underline">{r.requester.name}</Link> : r.requester.name}</b>
                    <span className="block truncate text-[13px] text-muted">{done ? "Follows you now" : <>{r.requester.email}{r.createdAt && ` · ${timeAgo(r.createdAt)}`}</>}</span>
                  </span>
                  {done ? (
                    // Wait for my own lists before offering Follow Back, so it never shows over an existing follow.
                    r.requester.id && mine.ready && (
                      <FollowButton key={`${r.requester.id}:${state}`} userId={r.requester.id} name={r.requester.name} initial={state} requestId={mine.requestIdOf(r.requester.id)} followsMe />
                    )
                  ) : (
                    <span className="flex gap-2">
                      <MotionButton className={btnPrimary} disabled={busy === r.id} onClick={() => void answer(r, true)}><LuCheck size={16} />Confirm</MotionButton>
                      <MotionButton className={btnGhost} disabled={busy === r.id} onClick={() => void answer(r, false)}><LuX size={16} />Delete</MotionButton>
                    </span>
                  )}
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
    </div>
  );
}
