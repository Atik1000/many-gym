"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import * as social from "@/lib/api/social";

/**
 * Who the signed-in person follows, and who they have asked to follow — what turns a row's button into
 * Following, Requested or Follow Back. Read once, then kept current from `FOLLOW_EVENT`, so a follow made on
 * any button shows on every row at once.
 *
 * `stateOf` answers "none" until the lists have loaded; `ready` says when that answer can be trusted.
 */
export function useOutgoingFollows() {
  const { user } = useAuth();
  const meId = user?.id ?? "";
  const [following, setFollowing] = useState<Set<string> | null>(null);
  const [pending, setPending] = useState<Map<string, string | undefined>>(new Map());

  useEffect(() => {
    if (!meId) return;
    let live = true;
    social.followPeople({ id: meId, kind: "user" }, "following")
      .then((rows) => live && setFollowing(new Set(rows.map((r) => r.id))))
      .catch(() => live && setFollowing(new Set()));
    social.followRequests("sent")
      // A deployment that ignores `type` answers with received requests, whose target is this account.
      .then((list) => live && setPending(new Map(list.filter((r) => r.target.id && r.target.id !== meId).map((r) => [r.target.id, r.id]))))
      .catch(() => undefined); // older deployments have no requests; every follow is immediate there
    return () => { live = false; };
  }, [meId]);

  useEffect(() => social.onFollowChange((c) => {
    if (c.target.kind !== "user") return;
    const id = c.target.id;
    setFollowing((prev) => {
      const next = new Set(prev ?? []);
      if (c.state === "following") next.add(id);
      else next.delete(id);
      return next;
    });
    setPending((prev) => {
      const next = new Map(prev);
      if (c.state === "pending") next.set(id, c.requestId);
      else next.delete(id);
      return next;
    });
  }), []);

  const stateOf = (userId: string): social.FollowState =>
    following?.has(userId) ? "following" : pending.has(userId) ? "pending" : "none";

  return { ready: following !== null, stateOf, requestIdOf: (userId: string) => pending.get(userId) };
}
