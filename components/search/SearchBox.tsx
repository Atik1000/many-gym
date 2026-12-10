"use client";

/**
 * The search box used by the navbar's Search panel and the results page. Shows recent searches while empty
 * and, as you type, live matches among the people you follow and your followers. Enter searches everything
 * (`/search?q=…`) and remembers the term.
 *
 * `panel`: always shows its list (the navbar window). `inline`: the list drops down while the box is focused.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LuArrowUpRight, LuClock, LuSearch, LuX } from "react-icons/lu";
import { useAuth } from "@/components/AuthProvider";
import { Avatar } from "@/components/ui/parts";
import { mediaUrl } from "@/lib/api/http";
import { SEARCH_MAX_LENGTH } from "@/lib/api/search";
import { followPeople, type FollowPerson } from "@/lib/api/social";
import { addSearch, clearSearches, removeSearch, useSearchHistory } from "./history";

type Connection = FollowPerson & { relation: "Following" | "Follows you" | "Friends" };

// Following and followers, read once per person per page load and shared by every box.
const circles = new Map<string, Promise<Connection[]>>();
function loadCircle(userId: string): Promise<Connection[]> {
  let p = circles.get(userId);
  if (!p) {
    const me = { id: userId, kind: "user" as const };
    p = Promise.all([followPeople(me, "following").catch(() => []), followPeople(me, "followers").catch(() => [])]).then(([following, followers]) => {
      const out = new Map<string, Connection>();
      for (const f of following) out.set(f.id, { ...f, relation: "Following" });
      for (const f of followers) out.set(f.id, out.has(f.id) ? { ...out.get(f.id)!, relation: "Friends" } : { ...f, relation: "Follows you" });
      return [...out.values()];
    });
    p.catch(() => circles.delete(userId));
    circles.set(userId, p);
  }
  return p;
}

const LIVE_MAX = 6;

export default function SearchBox({ variant, initial = "", autoFocus, onDone, onSearch, className = "" }: {
  variant: "panel" | "inline";
  initial?: string;
  autoFocus?: boolean;
  /** Called after a search or a pick, so the navbar can close its panel. */
  onDone?: () => void;
  /** Runs the search; by default it goes to `/search?q=…`. */
  onSearch?: (q: string) => void;
  className?: string;
}) {
  const { user } = useAuth();
  const userId = user?.id ?? "";
  const router = useRouter();
  const history = useSearchHistory(userId);
  const [q, setQ] = useState(initial);
  const [focused, setFocused] = useState(false);
  const [circle, setCircle] = useState<Connection[] | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const term = q.trim().toLowerCase();
  const open = variant === "panel" || focused;

  // The circle is read the first time the list is open.
  useEffect(() => {
    if (!open || !userId) return;
    let live = true;
    loadCircle(userId).then((c) => live && setCircle(c), () => live && setCircle([]));
    return () => { live = false; };
  }, [open, userId]);

  // An inline box's list closes when focus or a click goes elsewhere.
  useEffect(() => {
    if (variant !== "inline" || !focused) return;
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setFocused(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [variant, focused]);

  const matches = term && circle ? circle.filter((p) => p.name.toLowerCase().includes(term)).slice(0, LIVE_MAX) : [];

  const run = (raw: string) => {
    const t = raw.trim().slice(0, SEARCH_MAX_LENGTH);
    if (!t) return;
    addSearch(userId, t);
    setQ(t);
    setFocused(false);
    box.current?.blur();
    if (onSearch) onSearch(t);
    else router.push(`/search?q=${encodeURIComponent(t)}`);
    onDone?.();
  };
  const picked = () => { if (q.trim()) addSearch(userId, q); setFocused(false); onDone?.(); };

  const row = "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-background focus-visible:bg-background outline-none";
  const list = (
    <div className={variant === "panel" ? "mt-3" : "absolute inset-x-0 top-full z-30 mt-1.5 max-h-[70vh] overflow-auto rounded-xl border border-line bg-surface p-2 shadow-xl"}>
      {!term ? (
        history.length ? (
          <section aria-label="Recent searches">
            <div className="flex items-center justify-between px-2.5 pb-1">
              <h3 className="text-[15px] font-bold">Recent</h3>
              <button type="button" onClick={() => clearSearches(userId)} className="text-[13px] font-semibold text-primary-ink hover:underline">Clear all</button>
            </div>
            <ul>
              {history.map((h) => (
                <li key={h} className="group flex items-center">
                  <button type="button" onClick={() => run(h)} className={`${row} min-w-0 flex-1`}>
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-background text-muted"><LuClock size={17} /></span>
                    <span className="truncate">{h}</span>
                  </button>
                  <button type="button" aria-label={`Remove “${h}” from recent searches`} onClick={() => removeSearch(userId, h)}
                    className="ml-1 grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted hover:bg-background hover:text-foreground"><LuX size={16} /></button>
                </li>
              ))}
            </ul>
          </section>
        ) : <p className="px-2.5 py-3 text-[14px] text-muted">No recent searches. Search for people and gyms by name.</p>
      ) : (
        <>
          {matches.length > 0 && (
            <section aria-label="People you know">
              <h3 className="px-2.5 pb-1 text-[13px] font-semibold text-muted">Following &amp; followers</h3>
              <ul>
                {matches.map((p) => (
                  <li key={p.id}>
                    <Link href={`/users/${p.id}`} onClick={picked} className={row}>
                      <Avatar name={p.name} size={36} src={mediaUrl(p.avatarUrl)} />
                      <span className="min-w-0 flex-1"><b className="block truncate font-semibold">{p.name}</b><span className="block truncate text-[12px] text-muted">{p.relation}</span></span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {circle === null && <p className="px-2.5 py-2 text-[13px] text-muted">Looking through the people you know…</p>}
          <button type="button" onClick={() => run(q)} className={`${row} mt-0.5`}>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary-50 text-primary-ink"><LuSearch size={17} /></span>
            <span className="min-w-0 flex-1 truncate">Search for <b>“{q.trim()}”</b></span>
            <LuArrowUpRight size={16} className="shrink-0 text-muted" />
          </button>
        </>
      )}
    </div>
  );

  return (
    <div ref={wrap} className={`relative ${className}`}>
      <form role="search" onSubmit={(e) => { e.preventDefault(); run(q); }} className="relative">
        <LuSearch size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
        <input ref={box} type="search" aria-label="Search manygym" autoComplete="off" autoFocus={autoFocus} maxLength={SEARCH_MAX_LENGTH}
          placeholder="Search people and gyms" value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setFocused(true)}
          onKeyDown={(e) => { if (e.key === "Escape" && variant === "inline") { setFocused(false); box.current?.blur(); } }}
          className="h-11 w-full rounded-full border border-line bg-background pl-10 pr-4 outline-none focus:border-primary focus:bg-surface focus:ring-3 focus:ring-primary-50 [&::-webkit-search-cancel-button]:cursor-pointer" />
      </form>
      {open && list}
    </div>
  );
}
