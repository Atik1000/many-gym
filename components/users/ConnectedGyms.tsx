"use client";

/**
 * The gyms a person is connected with, from `GET /users/{id}/gyms/`: name, logo, cover, their role there and
 * when they joined. Shown on anyone's profile; a private profile you don't follow answers 403.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { LuDumbbell } from "react-icons/lu";
import { ApiError, mediaUrl } from "@/lib/api/http";
import { userGyms, type UserGym } from "@/lib/api/profile";

export type GymConnection = UserGym;
export type GymConnections = { gyms: GymConnection[]; loading: boolean; hidden: boolean; error: string };

/** The person's gyms. `hidden` when their profile is private to the viewer. */
export function useGymConnections(userId: string): GymConnections {
  const [got, setGot] = useState<{ id: string; gyms: GymConnection[]; hidden: boolean; error: string } | null>(null);
  useEffect(() => {
    if (!userId) return;
    const ctl = new AbortController();
    userGyms(userId, ctl.signal)
      .then((gyms) => setGot({ id: userId, gyms, hidden: false, error: "" }))
      .catch((e) => {
        if ((e as Error)?.name === "AbortError") return;
        const hidden = e instanceof ApiError && e.status === 403;
        setGot({ id: userId, gyms: [], hidden, error: hidden ? "" : e instanceof ApiError ? e.message : "Couldn't load gyms." });
      });
    return () => ctl.abort();
  }, [userId]);
  const mine = got?.id === userId ? got : null;
  return { gyms: mine?.gyms ?? [], loading: !!userId && !mine, hidden: mine?.hidden ?? false, error: mine?.error ?? "" };
}

const roleOf = (g: GymConnection) => (g.role ? g.role.charAt(0).toUpperCase() + g.role.slice(1).replace(/_/g, " ") : "");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Member since Sep 2025". */
const since = (d: string | null) => {
  const m = d?.match(/^(\d{4})-(\d{2})/);
  return m ? `Member since ${MONTHS[Number(m[2]) - 1] ?? ""} ${m[1]}` : "";
};

/** A gym's cover with its logo on the corner, then its name, the person's role and when they joined. */
export function GymConnectionCard({ g, wide }: { g: GymConnection; wide?: boolean }) {
  const cover = mediaUrl(g.coverUrl);
  const logo = mediaUrl(g.avatarUrl);
  const line = [roleOf(g), wide ? since(g.memberSince) : ""].filter(Boolean).join(" · ");
  return (
    <Link href={`/gyms/${encodeURIComponent(g.id)}`} className="group block overflow-hidden rounded-xl border border-line bg-surface outline-none hover:border-foreground/25 focus-visible:ring-4 focus-visible:ring-primary/25">
      <div className={`relative bg-gradient-to-br from-primary-50 to-background ${wide ? "h-32" : "h-20"}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {cover && <img src={cover} alt="" loading="lazy" className="h-full w-full object-cover" />}
      </div>
      {/* The logo sits exactly half over the cover's bottom edge (-mt is half its 48px height); the text starts below the cover. */}
      <div className="flex items-start gap-3 px-3 pb-3">
        <span className="relative z-[1] -mt-6 grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl border-2 border-surface bg-primary-50 text-primary-ink shadow-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo ? <img src={logo} alt="" className="h-full w-full object-cover" /> : <LuDumbbell size={20} />}
        </span>
        <span className="min-w-0 pt-1.5">
          <b className="block truncate group-hover:underline">{g.name}</b>
          {line && <span className="block truncate text-[13px] text-muted">{line}</span>}
        </span>
      </div>
    </Link>
  );
}
