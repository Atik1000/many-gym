"use client";

import { useRef, useState } from "react";
import { LuLoaderCircle, LuTrash2, LuUpload } from "react-icons/lu";
import * as profile from "@/lib/api/profile";

/**
 * The camera button on the profile picture or cover. With no photo it opens the file picker straight away;
 * with one it offers "Upload a new photo" and "Remove photo".
 */
export default function PhotoControl({ what, has, className, onFile, onRemove, children }: {
  what: string; has: boolean; className: string; onFile: (f: File) => Promise<void>; onRemove: () => Promise<void>; children: React.ReactNode;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const run = async (job: () => Promise<void>) => { setOpen(false); setBusy(true); try { await job(); } finally { setBusy(false); } };
  const change = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) void run(() => onFile(f));
  };
  const label = has ? `Change ${what}` : `Add ${what}`;
  return (
    <span className="relative">
      <button type="button" aria-label={label} title={label} disabled={busy} aria-haspopup={has ? "menu" : undefined} aria-expanded={has ? open : undefined}
        onClick={() => (has ? setOpen((v) => !v) : ref.current?.click())} className={className}>
        {busy ? <LuLoaderCircle size={15} className="animate-spin" /> : children}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div role="menu" className="absolute right-0 top-full z-20 mt-1.5 w-52 rounded-xl border border-line bg-surface p-1.5 text-[14px] text-foreground shadow-xl">
            <button type="button" role="menuitem" onClick={() => { setOpen(false); ref.current?.click(); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-semibold hover:bg-background"><LuUpload size={16} />Upload a new photo</button>
            <button type="button" role="menuitem" onClick={() => void run(onRemove)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-semibold text-bad hover:bg-bad-bg"><LuTrash2 size={16} />Remove photo</button>
          </div>
        </>
      )}
      <input ref={ref} type="file" hidden accept={profile.PHOTO_ACCEPT} onChange={change} />
    </span>
  );
}
