"use client";

import { useEffect, useId, useRef, useState } from "react";

/**
 * A button that opens a small menu of actions. Escape or a press anywhere else closes it; arrow keys move
 * between the items. `children` gets `close` so an item can shut the menu before it does its work.
 */
export default function Dropdown({ label, button, className, title, children }: {
  /** The trigger's accessible name. */
  label: string;
  button: React.ReactNode;
  className: string;
  title?: string;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const items = () => Array.from(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []);

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const onDown = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setOpen(false); trigger.current?.focus(); }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const onMenuKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    list[(at + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length]?.focus();
  };

  return (
    <span ref={wrap} className="relative inline-flex">
      <button ref={trigger} type="button" aria-label={label} title={title} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)} className={className}>
        {button}
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label={label} onKeyDown={onMenuKey}
          className="absolute right-0 top-full z-20 mt-1.5 w-52 rounded-xl border border-line bg-surface p-1.5 text-[14px] text-foreground shadow-xl">
          {children(() => setOpen(false))}
        </div>
      )}
    </span>
  );
}

/** One row of a `Dropdown`. */
export const MenuItem = ({ onClick, danger, children }: { onClick: () => void; danger?: boolean; children: React.ReactNode }) => (
  <button type="button" role="menuitem" onClick={onClick}
    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-semibold outline-none focus-visible:bg-background ${danger ? "text-bad hover:bg-bad-bg focus-visible:bg-bad-bg" : "hover:bg-background"}`}>
    {children}
  </button>
);
