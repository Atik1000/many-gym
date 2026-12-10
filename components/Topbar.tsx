"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { HOME, PERSONAL_HOME } from "@/lib/nav";
import { useAuth } from "@/components/AuthProvider";
import { Avatar } from "@/components/ui/parts";
import { useToast } from "@/components/ui/Toast";
import { resetDemoData, useGym } from "@/lib/api";
import { enterPersonal, switchAccount } from "@/lib/auth";
import { mediaUrl } from "@/lib/api/http";
import { readUnreadConversations, subscribeUnreadConversations } from "@/lib/api/messaging-inbox";
import type { IconType } from "react-icons";
import { LuArrowLeft, LuBuilding2, LuCheck, LuChevronRight, LuDumbbell, LuHouse, LuLogOut, LuMessageCircle, LuSearch, LuMenu, LuRefreshCw, LuRotateCcw, LuSettings, LuUser, LuUserPlus, LuUsers } from "react-icons/lu";
import Notifications from "@/components/shell/Notifications";
import { MotionButton } from "@/components/ui/Motion";
import { NAV_EVENT } from "@/components/Sidebar";
import SearchBox from "@/components/search/SearchBox";

export default function Topbar() {
  const [gym] = useGym();
  const gymName = gym?.overview.name ?? "";
  const { user, role, me, ready, logout, personal } = useAuth();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"main" | "switch">("main");
  const toast = useToast();
  const router = useRouter();
  // A session belongs to one account; what it can switch between is the gyms that account can reach.
  const gyms = me?.accessibleGyms ?? [];
  const others = open ? gyms.filter((g) => g.id !== me?.gymId) : [];
  const pick = async (id: string) => {
    if (await switchAccount(id)) { setOpen(false); router.replace(HOME); }
    else toast("Couldn't open that gym");
  };
  // Out of the gym and into the person's own profile and feed — open to everyone, whoever made the account.
  const [switching, setSwitching] = useState(false);
  const goPersonal = async () => {
    setSwitching(true);
    const problem = await enterPersonal();
    setSwitching(false);
    if (problem) { toast(problem); return; }
    setOpen(false);
    router.replace(PERSONAL_HOME);
  };
  // In a gym's context the token carries that gym; a member with no staff role is shown the personal app
  // already, and has nothing to switch out of.
  const inGym = !personal && !!me?.gymId;
  const myPic = mediaUrl(me?.avatarUrl);
  const pathname = usePathname();
  const unread = useSyncExternalStore(subscribeUnreadConversations, readUnreadConversations, () => 0);
  useUnreadTitle(unread);
  const home = personal ? PERSONAL_HOME : HOME;
  // Search opens a window under the navbar instead of a page; it closes on Escape, a click away or a new page.
  const [searching, setSearching] = useState(false);
  const [searchedAt, setSearchedAt] = useState(pathname);
  if (searchedAt !== pathname) { setSearchedAt(pathname); setSearching(false); }
  const searchRef = useRef<HTMLDivElement>(null);
  const searchBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!searching) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setSearching(false); searchBtn.current?.focus(); } };
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!searchRef.current?.contains(t) && !searchBtn.current?.contains(t)) setSearching(false);
    };
    window.addEventListener("keydown", key);
    document.addEventListener("mousedown", away);
    return () => { window.removeEventListener("keydown", key); document.removeEventListener("mousedown", away); };
  }, [searching]);
  const tabs: { href: string; label: string; icon: IconType; match: string[] }[] = [
    { href: home, label: "Home", icon: LuHouse, match: [home] },
    { href: "/messages", label: "Messages", icon: LuMessageCircle, match: ["/messages"] },
    { href: "/search", label: "Search", icon: LuSearch, match: ["/search", "/find-people"] },
    { href: "/my-gyms", label: "My Gyms", icon: LuDumbbell, match: ["/my-gyms"] },
  ];
  const ownProfile = (size: number) => (
    <button role="menuitem" disabled={switching} onClick={() => void goPersonal()} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-background disabled:opacity-60">
      <span className="relative">
        <Avatar name={user?.name || "You"} size={size} src={myPic} />
        <span className="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full bg-surface text-muted"><LuUser size={11} /></span>
      </span>
      <span className="min-w-0"><b className="block truncate">{user?.name || "Your profile"}</b><span className="block truncate text-xs font-normal text-muted">{switching ? "Switching…" : "Switch to your own profile"}</span></span>
    </button>
  );
  return (
    <header className="sticky top-0 z-30 flex h-[60px] items-center gap-2 border-b border-line bg-surface px-3 sm:gap-4 sm:px-7">
      <div className="flex flex-1 items-center gap-1 sm:gap-3">
        <MotionButton aria-label="Open menu" onClick={() => window.dispatchEvent(new Event(NAV_EVENT))} className="rounded-lg p-2 text-foreground hover:bg-background lg:hidden"><LuMenu size={22} /></MotionButton>
        <Link href={home} aria-label="manygym home" className="flex shrink-0 items-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/manygym-mark.svg" alt="" width={38} height={38} className="h-[38px] w-[38px] rounded-[11px]" />
        </Link>
      </div>
      {/* The same four destinations in the gym panel and the personal app; only where Home lands differs. */}
      <nav aria-label="Main" className="flex items-center gap-1 sm:gap-3 lg:gap-10">
        {tabs.map(({ href, label, icon: Icon, match }) => {
          const isSearch = href === "/search";
          const here = match.some((p) => pathname === p || pathname.startsWith(`${p}/`));
          // While the search window is open, Search is the highlighted tab.
          const on = isSearch ? searching || here : !searching && here;
          const tabClass = `relative flex min-w-[44px] flex-col items-center gap-0.5 rounded-xl px-2.5 py-1.5 text-foreground transition-colors sm:min-w-[76px] sm:px-3 ${on ? "" : "hover:bg-background"}`;
          if (isSearch) {
            return (
              <button key={label} ref={searchBtn} type="button" aria-label={label} aria-expanded={searching} aria-controls="navbar-search" onClick={() => setSearching((v) => !v)} className={tabClass}>
                {on && <span aria-hidden className="absolute inset-x-2 -bottom-[7px] h-[3px] rounded-full bg-primary" />}
                <Icon size={22} strokeWidth={on ? 2.2 : 1.8} />
                <span className={`hidden text-[13px] leading-4 sm:block ${on ? "font-bold" : "font-semibold"}`}>{label}</span>
              </button>
            );
          }
          return (
            <Link key={label} href={href} aria-label={label} aria-current={on ? "page" : undefined} className={tabClass}>
              {on && <span aria-hidden className="absolute inset-x-2 -bottom-[7px] h-[3px] rounded-full bg-primary" />}
              <span className="relative">
                <Icon size={22} strokeWidth={on ? 2.2 : 1.8} />
                {href === "/messages" && unread > 0 && (
                  <span aria-label={`${unread} unread conversation${unread === 1 ? "" : "s"}`}
                    className="absolute -right-2.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-surface bg-bad px-1 text-[10px] font-bold leading-none text-white">
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </span>
              <span className={`hidden text-[13px] leading-4 sm:block ${on ? "font-bold" : "font-semibold"}`}>{label}</span>
            </Link>
          );
        })}
      </nav>
      {searching && (
        <div ref={searchRef} id="navbar-search" role="dialog" aria-label="Search"
          className="absolute inset-x-0 top-full z-40 border-b border-line bg-surface p-3 shadow-xl sm:inset-x-auto sm:left-1/2 sm:mt-2 sm:w-[460px] sm:-translate-x-1/2 sm:rounded-2xl sm:border">
          <SearchBox variant="panel" autoFocus onDone={() => setSearching(false)} />
        </div>
      )}
      <div className="flex flex-1 items-center justify-end gap-2 sm:gap-3">
      <Notifications />
      <div className="relative">
        <button onClick={() => { setView("main"); setOpen((v) => !v); }} aria-label="Account menu" aria-haspopup="menu" aria-expanded={open} className="rounded-full ring-2 ring-transparent transition-shadow hover:ring-line">
          {personal ? <Avatar name={user?.name || "You"} size={40} src={myPic} /> : <GymAvatar url={gym?.overview.profileUrl} name={gymName} size={40} />}
        </button>
        {open && (
          <>
            <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
            <div role="menu" className="absolute right-0 top-12 z-30 w-[360px] max-w-[calc(100vw-24px)] rounded-xl border border-line bg-surface p-2 shadow-xl">
              {view === "main" ? (
                <>
                  <div className="rounded-xl p-1 shadow-[0_1px_6px_rgba(0,0,0,.12)]">
                    {personal ? (
                      <Link href={user ? `/users/${user.id}` : "/settings"} role="menuitem" onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-background">
                        <Avatar name={user?.name || "You"} size={40} src={myPic} />
                        <span className="min-w-0"><b className="block truncate text-[15px]">{ready ? user?.name : "…"}</b><span className="block truncate text-xs text-muted">Personal account · View profile</span></span>
                      </Link>
                    ) : (
                      <Link href="/gym-profile" role="menuitem" onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-background">
                        <GymAvatar url={gym?.overview.profileUrl} name={gymName} size={40} />
                        <span className="min-w-0"><b className="block truncate text-[15px]">{gymName || "Your gym"}</b><span className="block truncate text-xs text-muted">{ready ? user?.name : "…"}{role ? ` · ${role.name}` : ""}</span></span>
                      </Link>
                    )}
                    <hr className="mx-2 my-1 border-line" />
                    {inGym && ownProfile(36)}
                    {others.slice(0, 2).map((p) => (
                      <button key={p.id} role="menuitem" onClick={() => pick(p.id)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left font-semibold hover:bg-background">
                        <span className="relative">
                          <Avatar name={p.name} size={36} />
                          <span className="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full bg-surface text-muted"><LuRefreshCw size={11} /></span>
                        </span>
                        <span className="min-w-0"><b className="block truncate">{p.name}</b><span className="block truncate text-xs font-normal text-muted">{p.isOwner ? "Owner" : p.role}</span></span>
                      </button>
                    ))}
                    <hr className="mx-2 my-1 border-line" />
                    {personal && gyms.length === 0 ? (
                      <Link href="/create-gym" role="menuitem" onClick={() => setOpen(false)} className="flex w-full items-center justify-center gap-2 rounded-lg bg-background px-3 py-2 font-semibold hover:bg-line">
                        <LuBuilding2 size={18} />Create a gym
                      </Link>
                    ) : (
                      <button role="menuitem" onClick={() => setView("switch")} className="flex w-full items-center justify-center gap-2 rounded-lg bg-background px-3 py-2 font-semibold hover:bg-line">
                        <LuUsers size={18} />See all gyms
                      </button>
                    )}
                  </div>
                  <Row icon={LuSettings} label="Settings & privacy" href="/settings" onGo={() => setOpen(false)} />
                  {me?.isOwner && (
                    <Row icon={LuRotateCcw} label="Reload from server" onClick={async () => { setOpen(false); try { await resetDemoData(); toast("Reloaded"); } catch { toast("Couldn't reload"); } }} />
                  )}
                  <Row icon={LuLogOut} label="Log out" onClick={() => logout()} />
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2 px-1 pb-1 pt-0.5">
                    <button aria-label="Back" onClick={() => setView("main")} className="grid h-9 w-9 place-items-center rounded-full hover:bg-background"><LuArrowLeft size={20} /></button>
                    <b className="text-[17px]">Switch gym</b>
                  </div>
                  <div className="max-h-[60vh] overflow-auto">
                    {!personal && (<>
                      <Link href="/gym-profile" role="menuitem" onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-background">
                        <GymAvatar url={gym?.overview.profileUrl} name={gymName} size={40} />
                        <span className="min-w-0 flex-1"><b className="block truncate">{gymName || "Your gym"}</b><span className="block text-xs font-normal text-muted">Gym page</span></span>
                      </Link>
                      {inGym && ownProfile(40)}
                      <hr className="mx-2 my-1 border-line" />
                    </>)}
                    {gyms.map((p) => {
                      const mine = p.id === me?.gymId;
                      return (
                        <button key={p.id} role="menuitemradio" aria-checked={mine} onClick={() => (mine ? setOpen(false) : pick(p.id))}
                          className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-background">
                          <Avatar name={p.name} size={40} />
                          <span className="min-w-0 flex-1"><b className="block truncate">{p.name}</b><span className="block truncate text-xs font-normal text-muted">{p.isOwner ? "Owner" : p.role}</span></span>
                          <span className={`grid h-5 w-5 place-items-center rounded-full border-2 ${mine ? "border-primary bg-primary text-on-primary" : "border-line"}`}>{mine && <LuCheck size={12} />}</span>
                        </button>
                      );
                    })}
                  </div>
                  <Link href="/login" role="menuitem" onClick={() => setOpen(false)} className="mt-1 flex items-center gap-3 rounded-lg px-2 py-2 font-semibold hover:bg-background">
                    <span className="grid h-10 w-10 place-items-center rounded-full bg-background"><LuUserPlus size={18} /></span>Add another account
                  </Link>
                </>
              )}
            </div>
          </>
        )}
      </div>
      </div>
    </header>
  );
}

/** One Facebook-style menu row: round icon badge, label, chevron. */
function Row({ icon: Icon, label, href, onGo, onClick, danger }: { icon: IconType; label: string; href?: string; onGo?: () => void; onClick?: () => void; danger?: boolean }) {
  const cls = `mt-1 flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left font-semibold hover:bg-background ${danger ? "text-bad" : ""}`;
  const inner = <><span className={`grid h-10 w-10 place-items-center rounded-full ${danger ? "bg-bad-bg" : "bg-background"}`}><Icon size={20} /></span><span className="flex-1">{label}</span><LuChevronRight size={18} className="text-muted" /></>;
  return href ? <Link href={href} role="menuitem" onClick={onGo} className={cls}>{inner}</Link> : <button role="menuitem" onClick={onClick} className={cls}>{inner}</button>;
}

/** The gym's round logo (initials when it has none) — the identity shown in the account menu. */
function GymAvatar({ url, name, size }: { url?: string; name: string; size: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  if (url) return <img src={url} alt="" style={{ width: size, height: size }} className="shrink-0 rounded-full object-cover ring-1 ring-black/5" />;
  return <Avatar name={name || "Gym"} size={size} src="" />;
}

const BADGE_TITLE = /^Manygym \(\d+\)$/;

/**
 * "Manygym (3)" in the browser tab while 3 inbox conversations have something new; the page's own title
 * otherwise. Next.js rewrites <title> on every navigation, so the badge is put back whenever it does.
 */
function useUnreadTitle(n: number) {
  useEffect(() => {
    let base = BADGE_TITLE.test(document.title) ? "" : document.title;
    const apply = () => {
      const t = document.title;
      if (!BADGE_TITLE.test(t)) base = t;
      const want = n > 0 ? `Manygym (${n})` : base || t;
      if (t !== want) document.title = want;
    };
    apply();
    const watch = new MutationObserver(apply);
    watch.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => {
      watch.disconnect();
      if (BADGE_TITLE.test(document.title) && base) document.title = base;
    };
  }, [n]);
}
