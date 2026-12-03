"use client";

/**
 * A checklist of the active profile's followers — your own, or the gym's while you are acting as a gym.
 * Used wherever an audience is a chosen set of followers: the Moments audience setting, and the
 * "Only some people" privacy on a post, a share or a moment. The server only accepts current followers.
 */
import { useEffect, useMemo, useState } from "react";
import { LuSearch, LuUsers } from "react-icons/lu";
import { useAuth } from "@/components/AuthProvider";
import { Avatar } from "@/components/ui/parts";
import { mediaUrl } from "@/lib/api/http";
import { followPeople, type FollowPerson } from "@/lib/api/social";
import { input } from "@/lib/ui";

export default function FollowerPicker({ title, value, onChange, disabled, compact }: {
  title: string;
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  /** A shorter list, for use inside a dialog. */
  compact?: boolean;
}) {
  const { user, me } = useAuth();
  const gymId = me?.gymId ?? "";
  const ownerId = gymId || user?.id || "";
  const ownerKind = gymId ? ("gym" as const) : ("user" as const);
  const [loaded, setLoaded] = useState<{ owner: string; rows: FollowPerson[] } | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!ownerId) return;
    let live = true;
    followPeople({ id: ownerId, kind: ownerKind }, "followers")
      .then((rows) => live && setLoaded({ owner: ownerId, rows }))
      .catch(() => live && setLoaded({ owner: ownerId, rows: [] }));
    return () => { live = false; };
  }, [ownerId, ownerKind]);

  const followers = loaded && loaded.owner === ownerId ? loaded.rows : null;
  const picked = useMemo(() => new Set(value), [value]);
  const toggle = (id: string) => onChange(picked.has(id) ? value.filter((x) => x !== id) : [...value, id]);
  const shown = (followers ?? []).filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div>
      <p className="flex items-center gap-2 font-semibold"><LuUsers size={16} />{title}<span className="font-normal text-muted">· {picked.size} selected</span></p>
      {followers === null ? <div className="mt-2 h-24 animate-pulse rounded-xl bg-background" />
        : followers.length === 0 ? <p className="mt-2 text-muted">You don&apos;t have any followers to choose from yet.</p>
          : (<>
            <label className="relative mt-2 block">
              <LuSearch size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input type="search" aria-label="Search your followers" placeholder="Search your followers" className={`${input} pl-10`} value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            <ul className={`mt-2 grid gap-1 overflow-y-auto ${compact ? "max-h-[176px]" : "max-h-[280px]"}`}>
              {shown.map((p) => (
                <li key={p.id}>
                  <label className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 hover:bg-background">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--color-primary)]" disabled={disabled} checked={picked.has(p.id)} onChange={() => toggle(p.id)} />
                    <Avatar name={p.name} size={34} src={mediaUrl(p.avatarUrl) || undefined} />
                    <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
                  </label>
                </li>
              ))}
              {shown.length === 0 && <li className="px-3 py-2 text-muted">No one matches “{q.trim()}”.</li>}
            </ul>
          </>)}
    </div>
  );
}
