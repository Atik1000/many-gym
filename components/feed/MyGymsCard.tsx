"use client";

/**
 * "My Gyms" beside the personal feed: every gym this account is connected to, with its cover, logo and role.
 * "Open gym" switches into that gym's panel, the same as choosing it from the account menu.
 * Covers and logos come from each gym's public page; /auth/me/ only lists ids, names and roles.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { Avatar } from "@/components/ui/parts";
import { useToast } from "@/components/ui/Toast";
import { publicGym } from "@/lib/api/discover";
import { mediaUrl } from "@/lib/api/http";
import { switchAccount } from "@/lib/auth";
import { HOME } from "@/lib/nav";
import { card } from "@/lib/ui";

export type GymArt = { cover: string | null; logo: string | null };
type Art = GymArt;
const artCache = new Map<string, Promise<Art>>();
/** A gym's cover and logo from its public page, fetched once per gym per visit. */
export const artOf = (id: string) => {
  let p = artCache.get(id);
  if (!p) {
    p = publicGym(id).then((g) => ({ cover: mediaUrl(g.cover_photo_url) || null, logo: mediaUrl(g.profile_picture_url) || null }), () => ({ cover: null, logo: null }));
    artCache.set(id, p);
  }
  return p;
};

export default function MyGymsCard() {
  const { me } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const gyms = me?.accessibleGyms ?? [];
  const [art, setArt] = useState<Record<string, Art>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const key = gyms.map((g) => g.id).join(",");

  useEffect(() => {
    let live = true;
    for (const id of key ? key.split(",") : []) void artOf(id).then((a) => { if (live) setArt((m) => ({ ...m, [id]: a })); });
    return () => { live = false; };
  }, [key]);

  if (gyms.length === 0) return null;

  const open = async (id: string) => {
    setBusy(id);
    const ok = await switchAccount(id);
    setBusy(null);
    if (ok) router.replace(HOME); else toast("Couldn't open that gym");
  };

  return (
    <section aria-label="My Gyms" className={`${card} p-3`}>
      <h3 className="mb-2.5 text-[15px] font-bold">My Gyms</h3>
      <ul className="flex flex-col gap-4">
        {gyms.map((g) => {
          const a = art[g.id];
          return (
            <li key={g.id}>
              <div className="aspect-[16/9] overflow-hidden rounded-lg bg-[#2b2f2b]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {a?.cover && <img src={a.cover} alt="" className="h-full w-full object-cover" />}
              </div>
              <div className="mt-2 flex items-center gap-2">
                <Avatar name={g.name} size={30} src={a?.logo ?? ""} />
                <span className="min-w-0 flex-1 leading-tight">
                  <b className="block truncate text-[13px]">{g.name}</b>
                  <span className="block truncate text-[11px] text-muted">{g.isOwner ? "Owner" : g.role || "Member"}</span>
                </span>
                <button type="button" disabled={busy !== null} onClick={() => void open(g.id)}
                  className="shrink-0 rounded-md bg-primary px-2.5 py-1 text-[12px] font-semibold text-on-primary hover:bg-primary-600 disabled:opacity-60">
                  {busy === g.id ? "Opening…" : "Open gym"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
