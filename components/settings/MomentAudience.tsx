"use client";

/**
 * "Who can see my Moments?" and the collaboration requests on moments.
 *
 * `GET` / `PUT /moments/audience/` — Everyone, Followers, followers except some, or only some followers. The
 * setting belongs to the **active profile**: your own, or the gym's while you are acting as a gym, and the
 * followers offered are that profile's. It applies to moments already published, on top of each moment's own
 * privacy. The two list modes are saved with their selection in one go, so nothing is sent until Save.
 *
 * `GET /moments/collaborations/` lists invitations sent and received; they are sent from a moment itself.
 */
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { LuCircleDashed, LuSave } from "react-icons/lu";
import { useAuth } from "@/components/AuthProvider";
import { MotionButton } from "@/components/ui/Motion";
import FollowerPicker from "@/components/people/FollowerPicker";
import { Select } from "@/components/ui/parts";
import { useToast } from "@/components/ui/Toast";
import { ApiError } from "@/lib/api/http";
import {
  AUDIENCE_MODES, collaborations, getMomentAudience, momentPath, picksFollowers, putMomentAudience,
  type Collaboration, type MomentAudience as Audience, type MomentAudienceMode,
} from "@/lib/api/stories";
import { timeAgo } from "@/lib/posts";
import { btnPrimary, card, hint, label } from "@/lib/ui";

const ABOUT: Record<MomentAudienceMode, string> = {
  everyone: "Anyone each moment's own privacy allows.",
  followers: "Only people who follow you.",
  except_followers: "Your followers, apart from the ones you pick below.",
  only_followers: "Only the followers you pick below.",
};

export default function MomentAudience() {
  const toast = useToast();
  const { user, me } = useAuth();
  const gymId = me?.gymId ?? "";
  const ownerId = gymId || user?.id || "";

  const [saved, setSaved] = useState<Audience | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<Audience>({ mode: "everyone", followerIds: [] });
  const [busy, setBusy] = useState(false);
  const [collabs, setCollabs] = useState<Collaboration[]>([]);

  useEffect(() => {
    let live = true;
    getMomentAudience()
      .then((a) => { if (live) { setSaved(a); setDraft(a); } })
      .catch(() => live && setFailed(true));
    collaborations().then((l) => live && setCollabs(l)).catch(() => undefined);
    return () => { live = false; };
  }, [ownerId]);

  const picking = picksFollowers(draft.mode);
  const picked = useMemo(() => new Set(draft.followerIds), [draft.followerIds]);
  const dirty = !!saved && (draft.mode !== saved.mode || (picking && [...picked].sort().join() !== [...saved.followerIds].sort().join()));
  // "Only these followers" with nobody picked would hide every moment from everyone.
  const empty = draft.mode === "only_followers" && picked.size === 0;

  const save = async () => {
    setBusy(true);
    try {
      const next = await putMomentAudience(draft);
      setSaved(next);
      setDraft(next);
      toast("Moments audience updated");
    } catch (e) {
      const f = e instanceof ApiError ? e.fieldErrors() : {};
      toast(f.follower_ids || f.mode || (e instanceof ApiError ? e.message : "Couldn't save that. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const whose = gymId ? `${me?.gymName || "the gym"}'s` : "my";

  return (
    <section className={`${card} p-6`}>
      <h2 className="flex items-center gap-2 text-lg font-bold"><LuCircleDashed size={18} />Moments</h2>
      {failed ? (
        <p className="mt-1 text-muted">Couldn&apos;t load your moments audience.</p>
      ) : !saved ? (
        <div className="mt-3 h-20 animate-pulse rounded-xl bg-background" />
      ) : (<>
        <label htmlFor="moment-audience" className={`${label} mt-4`}>Who can see {whose} Moments?</label>
        <Select id="moment-audience" className="sm:max-w-[320px]" value={draft.mode}
          onChange={(e) => setDraft((d) => ({ ...d, mode: e.target.value as MomentAudienceMode }))}>
          {AUDIENCE_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        <p className={hint}>{ABOUT[draft.mode]} Applies to moments you&apos;ve already shared too.</p>

        {picking && (
          <div className="mt-4">
            <FollowerPicker title={draft.mode === "except_followers" ? "Who won't see them" : "Who will see them"}
              value={draft.followerIds} onChange={(ids) => setDraft((d) => ({ ...d, followerIds: ids }))} />
          </div>
        )}

        {(dirty || picking) && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <MotionButton className={btnPrimary} disabled={busy || !dirty || empty} onClick={() => void save()}><LuSave size={17} />{busy ? "Saving…" : "Save"}</MotionButton>
            {empty && <span className="text-[13px] text-muted">Pick at least one follower, or nobody will see your moments.</span>}
          </div>
        )}
      </>)}

      {collabs.length > 0 && (
        <div className="mt-6 border-t border-line pt-4">
          <h3 className="font-bold">Collaboration requests</h3>
          <p className={hint}>Invitations to collaborate on a moment. Send one from your own moment with Collaborate.</p>
          <ul className="mt-3 grid gap-2">
            {collabs.slice(0, 20).map((c) => {
              const sentByMe = c.senderId === ownerId;
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-background px-3 py-2.5">
                  <span className="min-w-0 flex-1">
                    <b className="block">{sentByMe ? "You sent a collaboration request" : "You received a collaboration request"}</b>
                    <span className="block text-[13px] text-muted">
                      {sentByMe
                        ? <>To <Link className="font-semibold text-primary-ink hover:underline" href={c.recipientType === "gym" ? `/gyms/${c.recipientId}` : `/users/${c.recipientId}`}>this {c.recipientType === "gym" ? "gym" : "person"}</Link></>
                        : <>From <Link className="font-semibold text-primary-ink hover:underline" href={c.senderType === "gym" ? `/gyms/${c.senderId}` : `/users/${c.senderId}`}>this {c.senderType === "gym" ? "gym" : "person"}</Link></>}
                      {c.createdAt && ` · ${timeAgo(c.createdAt)}`}
                    </span>
                  </span>
                  <Link href={momentPath({ ownerType: c.senderType, ownerId: c.senderId, momentId: c.momentId })} className="font-semibold text-primary-ink hover:underline">View moment</Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
