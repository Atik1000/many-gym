"use client";

/**
 * "Add people" on a post, like tagging friends on Facebook: only people the signed-in person follows can be picked.
 */
import { useEffect, useState } from "react";
import { LuSearch, LuX as X } from "react-icons/lu";
import { useAuth } from "@/components/AuthProvider";
import { Avatar } from "@/components/ui/parts";
import { mediaUrl } from "@/lib/api/http";
import { followPeople, type FollowPerson } from "@/lib/api/social";
import { btnPrimary, input } from "@/lib/ui";
import { SubDialog } from "./MediaEditor";

export default function TagPeople({ value, onChange, onClose }: { value: FollowPerson[]; onChange: (people: FollowPerson[]) => void; onClose: () => void }) {
  const { me } = useAuth();
  const meId = me?.userId ?? "";
  const [loaded, setLoaded] = useState<FollowPerson[] | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!meId) return;
    let live = true;
    followPeople({ id: meId, kind: "user" }, "following")
      .then((rows) => live && setLoaded(rows))
      .catch(() => live && setLoaded([]));
    return () => { live = false; };
  }, [meId]);

  const following = meId ? loaded : [];
  const picked = new Set(value.map((p) => p.id));
  const toggle = (p: FollowPerson) => onChange(picked.has(p.id) ? value.filter((x) => x.id !== p.id) : [...value, p]);
  const shown = (following ?? []).filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <SubDialog title="Tag people" onClose={onClose} footer={<button className={btnPrimary} onClick={onClose}>Done</button>}>
      {value.length > 0 && (
        <ul aria-label="Tagged" className="flex flex-wrap gap-1.5">
          {value.map((p) => (
            <li key={p.id} className="flex items-center gap-1.5 rounded-full bg-primary-50 py-1 pl-1 pr-2 text-[13px] font-semibold text-primary-ink">
              <Avatar name={p.name} size={22} src={mediaUrl(p.avatarUrl) || undefined} />
              {p.name}
              <button aria-label={`Remove ${p.name}`} onClick={() => toggle(p)} className="rounded-full p-0.5 hover:bg-primary/20"><X size={13} /></button>
            </li>
          ))}
        </ul>
      )}
      {following === null ? <div className="h-40 animate-pulse rounded-xl bg-background" />
        : following.length === 0 ? <p className="text-muted">You aren&apos;t following anyone yet. Only people you follow can be tagged.</p>
          : (<>
            <label className="relative block">
              <LuSearch size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input type="search" autoFocus aria-label="Search people you follow" placeholder="Search people you follow" className={`${input} pl-10`} value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            <ul className="grid max-h-[300px] gap-1 overflow-y-auto">
              {shown.map((p) => (
                <li key={p.id}>
                  <label className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 hover:bg-background">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--color-primary)]" checked={picked.has(p.id)} onChange={() => toggle(p)} />
                    <Avatar name={p.name} size={34} src={mediaUrl(p.avatarUrl) || undefined} />
                    <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
                  </label>
                </li>
              ))}
              {shown.length === 0 && <li className="px-3 py-2 text-muted">No one matches “{q.trim()}”.</li>}
            </ul>
          </>)}
    </SubDialog>
  );
}
