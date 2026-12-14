"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { MotionButton } from "@/components/ui/Motion";
import { LuX } from "react-icons/lu";
import { CollapseSidebarIcon } from "@/components/icons/SidebarIcons";
import { HOME, NAV, PERSONAL_NAV, EXTRA_TITLES, type NavItem } from "@/lib/nav";
import { useToast } from "@/components/ui/Toast";
import { publicGym } from "@/lib/api/discover";
import { mediaUrl } from "@/lib/api/http";
import { switchAccount } from "@/lib/auth";
import { useAuth } from "@/components/AuthProvider";

// collapsed state is remembered per browser; a tiny external store keeps SSR markup stable
const COLLAPSE_KEY = "manygym.sidebar.collapsed";
const COLLAPSE_EVENT = "manygym:collapse";
const subscribeCollapsed = (cb: () => void) => { window.addEventListener(COLLAPSE_EVENT, cb); return () => window.removeEventListener(COLLAPSE_EVENT, cb); };
const readCollapsed = () => { try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; } };
const setCollapsed = (v: boolean) => { try { localStorage.setItem(COLLAPSE_KEY, v ? "1" : "0"); } catch {} window.dispatchEvent(new Event(COLLAPSE_EVENT)); };

function Item({ item, active, group, collapsed }: { item: NavItem; active: boolean; group: string; collapsed?: boolean }) {
  const Icon = item.icon;
  const cls = `relative flex items-center gap-4 rounded-xl px-3 py-3 text-[17px] ${collapsed ? "justify-center" : ""} transition-colors ${
    active ? "font-semibold text-foreground" : "font-medium text-foreground hover:bg-background"
  } ${item.ready ? "" : "cursor-not-allowed opacity-50"}`;
  const inner = (
    <>
      {active && <motion.span layoutId={`nav-active-${group}`} className="absolute inset-0 rounded-xl bg-primary-50" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
      <motion.span className="relative flex items-center gap-4" whileHover={item.ready ? { x: 2 } : undefined} transition={{ type: "spring", stiffness: 500, damping: 30 }}>
        <Icon size={24} strokeWidth={1.75} className="shrink-0" />
        {!collapsed && <span className="truncate">{item.label}</span>}
      </motion.span>
    </>
  );
  return item.ready ? (
    <Link href={item.href} title={collapsed ? item.label : undefined} aria-label={item.label} className={cls} aria-current={active ? "page" : undefined}>{inner}</Link>
  ) : (
    <span className={cls} title={`${item.label} · coming soon`} aria-disabled>{inner}</span>
  );
}

// Gym logos come from each gym's public page; /auth/me/ only lists ids, names and roles. Cached for the session.
const logoCache = new Map<string, Promise<string | null>>();
const logoOf = (id: string) => {
  let p = logoCache.get(id);
  if (!p) { p = publicGym(id).then((g) => mediaUrl(g.profile_picture_url) || null, () => null); logoCache.set(id, p); }
  return p;
};
function useGymLogos(ids: string[]) {
  const [logos, setLogos] = useState<Record<string, string | null>>({});
  const key = ids.join(",");
  useEffect(() => {
    let live = true;
    for (const id of key ? key.split(",") : []) void logoOf(id).then((url) => { if (live) setLogos((m) => (m[id] === url ? m : { ...m, [id]: url })); });
    return () => { live = false; };
  }, [key]);
  return logos;
}

function GymLogo({ name, url, size }: { name: string; url?: string | null; size: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  if (url) return <img src={url} alt="" style={{ width: size, height: size }} className="shrink-0 rounded-xl object-cover ring-1 ring-black/5" />;
  const initials = name.replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean)[0]?.slice(0, 3).toUpperCase() || "GYM";
  return <span style={{ width: size, height: size }} className="grid shrink-0 place-items-center rounded-xl bg-[#2b2f2b] text-[12px] font-bold text-white">{initials}</span>;
}

/** "My Gyms": every gym this account is connected to. Choosing one opens the gym panel for it. */
function MyGyms({ collapsed }: { collapsed?: boolean }) {
  const { me, personal } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const gyms = me?.accessibleGyms ?? [];
  const logos = useGymLogos(gyms.map((g) => g.id));
  const [busy, setBusy] = useState<string | null>(null);
  if (gyms.length === 0) return null;
  const open = async (id: string) => {
    if (!personal && id === me?.gymId) { router.push(HOME); return; }
    setBusy(id);
    const ok = await switchAccount(id);
    setBusy(null);
    if (ok) router.replace(HOME); else toast("Couldn't open that gym");
  };
  return (
    <section aria-label="My Gyms" className="flex flex-col gap-1">
      {!collapsed && <h3 className="px-3 text-[17px] font-semibold text-foreground/40">My Gyms</h3>}
      {gyms.map((g) => {
        const current = !personal && g.id === me?.gymId;
        const role = g.isOwner ? "Owner" : g.role || "Member";
        return (
          <button key={g.id} type="button" onClick={() => void open(g.id)} disabled={busy !== null} title={collapsed ? `${g.name} · ${role}` : undefined} aria-current={current ? "true" : undefined}
            className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors disabled:opacity-60 ${collapsed ? "justify-center" : ""} ${current ? "bg-primary-50" : "hover:bg-background"}`}>
            <GymLogo name={g.name} url={logos[g.id]} size={collapsed ? 40 : 44} />
            {!collapsed && (
              <span className="min-w-0">
                <span className="block truncate text-[16px] font-medium">{g.name}</span>
                <span className="block truncate text-[14px] text-muted">{busy === g.id ? "Opening…" : role}</span>
              </span>
            )}
          </button>
        );
      })}
    </section>
  );
}

/** Whether a menu link is the current page. A link with a query (People is `/search?tab=people`) must match it too. */
function isCurrent(href: string, pathname: string, params: URLSearchParams) {
  const [path, query] = href.split("?");
  // Finding new people is part of People too.
  if (href === "/connections" && pathname === "/find-people") return true;
  if (!(pathname === path || pathname.startsWith(path + "/"))) return false;
  return !query || [...new URLSearchParams(query)].every(([k, v]) => params.get(k) === v);
}

function NavContent({ group, onNavigate, collapsed, onToggle }: { group: string; onNavigate?: () => void; collapsed?: boolean; onToggle?: () => void }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const { ready, can, personal, user } = useAuth();
  // A person without a gym gets the personal menu. Otherwise hide sections the role can't view (show
  // everything until the role has loaded to avoid a flash).
  const visible = (personal ? PERSONAL_NAV : NAV.filter((n) => !ready || !n.perm || can(n.perm)))
    .map((n) => (n.href === "/users/me" ? { ...n, href: user ? `/users/${user.id}` : "/settings" } : n));
  const title = [...visible, ...NAV].find((n) => isCurrent(n.href, pathname, params))?.label ?? EXTRA_TITLES[Object.keys(EXTRA_TITLES).find((k) => pathname.startsWith(k)) ?? ""] ?? "";
  return (
    <>
      <div className={`flex items-center ${collapsed ? "justify-center" : "justify-between gap-2 pl-3"}`}>
        {!collapsed && <h2 className="truncate text-[26px] font-extrabold leading-tight">{title}</h2>}
        {onToggle && (
          <MotionButton aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={onToggle}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-background text-foreground hover:bg-line">
            <CollapseSidebarIcon size={20} className={collapsed ? "-scale-x-100" : undefined} />
          </MotionButton>
        )}
      </div>
      <div className="-mx-1 flex flex-1 flex-col gap-6 overflow-y-auto px-1" onClick={(e) => { if ((e.target as HTMLElement).closest("a")) onNavigate?.(); }}>
        <nav aria-label="Sections" className="flex flex-col gap-1.5">
          {visible.map((item) => (
            <Item key={item.label} group={group} collapsed={collapsed} item={item} active={item.ready && isCurrent(item.href, pathname, params)} />
          ))}
        </nav>
        <MyGyms collapsed={collapsed} />
      </div>
    </>
  );
}

/**
 * The personal (user) section's rail: icon above label, both centred, each label on one line (the rail is 104px
 * wide for that); no title or collapse button — the logo lives in the navbar.
 * Messages has no sidebar at all; the menu button still opens the drawer there on small screens.
 */
function Rail() {
  const pathname = usePathname();
  const params = useSearchParams();
  const { user } = useAuth();
  const items = PERSONAL_NAV.map((n) => (n.href === "/users/me" ? { ...n, href: user ? `/users/${user.id}` : "/settings" } : n));
  return (
    <aside data-rail aria-label="Menu" className="fixed left-0 top-[60px] z-30 hidden h-[calc(100vh-60px)] w-[104px] flex-col items-center gap-2 border-r border-line bg-surface px-2 pt-4 lg:flex">
      <nav aria-label="Sections" className="flex w-full flex-col gap-2">
        {items.map((item) => {
          const Icon = item.icon;
          const on = item.ready && isCurrent(item.href, pathname, params);
          const cls = `flex w-full flex-col items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-1 py-2.5 text-center text-[13px] leading-none transition-colors ${on ? "bg-primary-50 font-semibold" : "font-medium hover:bg-background"} ${item.ready ? "" : "cursor-not-allowed opacity-50"}`;
          const inner = <><Icon size={22} strokeWidth={on ? 2 : 1.75} className="shrink-0" /><span className="block">{item.label}</span></>;
          return item.ready
            ? <Link key={item.label} href={item.href} aria-current={on ? "page" : undefined} className={cls}>{inner}</Link>
            : <span key={item.label} aria-disabled title={`${item.label} · coming soon`} className={cls}>{inner}</span>;
        })}
      </nav>
    </aside>
  );
}

export const NAV_EVENT = "manygym:nav";

export default function Sidebar() {
  const [open, setOpen] = useState(false);
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);
  const { personal } = useAuth();
  const pathname = usePathname();
  const bare = pathname === "/messages" || pathname.startsWith("/messages/");
  // the top bar's menu button (phones/tablets) asks for the drawer through a window event
  useEffect(() => {
    const toggle = () => setOpen((v) => !v);
    window.addEventListener(NAV_EVENT, toggle);
    return () => window.removeEventListener(NAV_EVENT, toggle);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <>
      {bare ? null : personal ? <Rail /> : <motion.aside initial={false} animate={{ width: collapsed ? 84 : 280 }} transition={{ type: "spring", stiffness: 380, damping: 38 }}
        className="fixed left-0 top-[60px] z-30 hidden h-[calc(100vh-60px)] flex-col gap-6 overflow-hidden bg-surface px-4 pb-4 pt-6 lg:flex">
        <NavContent group="desktop" collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} />
      </motion.aside>}
      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <motion.div className="absolute inset-0 bg-foreground/50 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen(false)} />
            <motion.aside role="dialog" aria-modal aria-label="Menu" className="absolute inset-y-0 left-0 flex w-[290px] max-w-[85vw] flex-col gap-6 bg-surface px-4 pb-4 pt-6 shadow-2xl"
              initial={{ x: "-100%" }} animate={{ x: 0 }} exit={{ x: "-100%" }} transition={{ type: "spring", stiffness: 420, damping: 38 }}>
              <MotionButton aria-label="Close menu" onClick={() => setOpen(false)} className="absolute right-3 top-7 rounded-lg p-1.5 text-muted hover:bg-background"><LuX size={20} /></MotionButton>
              <NavContent group="mobile" onNavigate={() => setOpen(false)} />
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
