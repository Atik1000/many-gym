"use client";

/**
 * "My Gyms": every gym this account owns, works at or is a member of, as cards. The list and the join date
 * come from `/auth/me/` (`accessible_gyms[].joined_at`); covers come from each gym's public page.
 * The API has no membership-expiry date for the signed-in person, so "Expires on" shows only once it exists.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { LuArrowRight, LuDumbbell, LuMapPin } from "react-icons/lu";
import { useAuth } from "@/components/AuthProvider";
import { artOf, type GymArt } from "@/components/feed/MyGymsCard";
import { EmptyState } from "@/components/ui/parts";
import { mediaUrl } from "@/lib/api/http";
import { fmtDate } from "@/lib/dates";
import { btnPrimary, card } from "@/lib/ui";

type Gym = { id: string; name: string; role: string; isOwner: boolean; avatarUrl?: string; joinedAt?: string; expiresAt?: string };

const roleOf = (g: Gym) => (g.isOwner ? "Owner" : g.role ? g.role.charAt(0).toUpperCase() + g.role.slice(1).replace(/_/g, " ") : "Member");

function GymCard({ g, art }: { g: Gym; art?: GymArt }) {
  const logo = mediaUrl(g.avatarUrl) || art?.logo || "";
  const facts = [
    g.joinedAt ? { k: g.isOwner ? "Owner since" : "Member since", v: fmtDate(g.joinedAt) } : null,
    g.expiresAt ? { k: "Expires on", v: fmtDate(g.expiresAt) } : null,
  ].filter((f): f is { k: string; v: string } => !!f);
  return (
    <article className={`${card} overflow-hidden`}>
      <div className="relative aspect-[16/9] bg-[#2b2f2b]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {art?.cover && <img src={art.cover} alt="" className="h-full w-full object-cover" />}
        <span className="absolute -bottom-6 left-4 grid h-14 w-14 place-items-center overflow-hidden rounded-xl border-[3px] border-surface bg-foreground text-white shadow">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo ? <img src={logo} alt="" className="h-full w-full object-cover" /> : <LuDumbbell size={24} />}
        </span>
      </div>
      <div className="px-4 pb-4 pt-8">
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 flex-1 truncate text-[17px] font-bold">{g.name}</h2>
          <span className="shrink-0 rounded-full bg-primary-50 px-2.5 py-0.5 text-[12px] font-semibold text-primary-ink">{roleOf(g)}</span>
        </div>
        {facts.length > 0 && (
          <dl className={`mt-3 grid gap-3 border-t border-line pt-3 ${facts.length > 1 ? "grid-cols-2" : ""}`}>
            {facts.map((f) => (
              <div key={f.k}>
                <dt className="text-[12px] text-muted">{f.k}</dt>
                <dd className="font-bold">{f.v}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Link href={`/gyms/${encodeURIComponent(g.id)}`} className="inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-line px-3 py-2 text-[14px] font-semibold hover:bg-background">
            View profile<LuArrowRight size={16} />
          </Link>
          <Link href={`/my-routine?gym=${encodeURIComponent(g.id)}`} className="inline-flex items-center justify-center gap-1.5 rounded-[10px] bg-primary-50 px-3 py-2 text-[14px] font-semibold text-primary-ink hover:bg-primary/20">
            <LuDumbbell size={16} />View routine
          </Link>
        </div>
      </div>
    </article>
  );
}

export default function MyGyms() {
  const { me } = useAuth();
  const gyms: Gym[] = me?.accessibleGyms ?? [];
  const [art, setArt] = useState<Record<string, GymArt>>({});
  const key = gyms.map((g) => g.id).join(",");

  useEffect(() => {
    let live = true;
    for (const id of key ? key.split(",") : []) void artOf(id).then((a) => { if (live) setArt((m) => ({ ...m, [id]: a })); });
    return () => { live = false; };
  }, [key]);

  return (
    <div className="mx-auto max-w-[1120px]">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h1 className="text-[28px] font-bold leading-tight">My Gyms</h1>
        <Link href="/gyms" className={btnPrimary}><LuMapPin size={17} />Find Gym</Link>
      </div>
      {gyms.length === 0 ? (
        <section className={`${card} p-10 text-center`}>
          <EmptyState icon={LuDumbbell} title="You're not part of a gym yet" hint="Gyms you join, work at or own show here." />
          <Link href="/gyms" className={`${btnPrimary} mt-4`}><LuMapPin size={17} />Find Gym</Link>
        </section>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {gyms.map((g) => <GymCard key={g.id} g={g} art={art[g.id]} />)}
        </div>
      )}
    </div>
  );
}
