"use client";

/**
 * Editing a picked photo or video before it is posted. Photos are cropped and rotated in the browser and
 * re-encoded on a canvas, so the edited file is what gets uploaded. Videos only get a trim range: cutting a
 * video means re-encoding it, which the browser can't do reliably without a heavy encoder, so the range is
 * kept on the draft and played back in the preview, but the whole file is still uploaded.
 */
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { motion } from "framer-motion";
import { LuLoaderCircle as Loader2, LuRotateCw, LuX as X } from "react-icons/lu";
import { IMAGE_TYPES, validateFiles, type MediaItem } from "@/lib/media";
import { btnGhost, btnPrimary, errorText, hint } from "@/lib/ui";

export type Trim = { start: number; end: number };

/** A dialog opened over another one (the composer). Escape closes this one only. */
export function SubDialog({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    // Capture phase, so the dialog underneath never sees this Escape.
    e.stopPropagation();
    onClose();
  });
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const h = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", h, true);
    return () => { window.removeEventListener("keydown", h, true); prev?.focus?.(); };
  }, []);

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}
      className="fixed inset-0 z-50 grid place-items-center bg-[rgba(73,84,114,.5)] p-5"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <motion.div role="dialog" aria-modal aria-label={title}
        initial={{ opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 420, damping: 32 }}
        className="flex max-h-[92vh] w-[600px] max-w-full flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5 text-[17px] font-bold">
          {title}
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-muted hover:bg-background"><X size={20} /></button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2.5 border-t border-line px-5 py-3">{footer}</div>}
      </motion.div>
    </motion.div>
  );
}

// ------------------------------------------------------------------ photos

type Rect = { x: number; y: number; w: number; h: number };
type Corner = "nw" | "ne" | "sw" | "se";
const ASPECTS = [{ label: "Free", value: 0 }, { label: "1:1", value: 1 }, { label: "4:5", value: 4 / 5 }, { label: "16:9", value: 16 / 9 }];
const MIN = 0.06;
const PREVIEW = 1200;
const MAX_SIDE = 4096;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The largest centred crop of aspect `a` (width / height, 0 for free) in a rw×rh image, as fractions of it. */
function fit(a: number, rw: number, rh: number): Rect {
  if (!a) return { x: 0, y: 0, w: 1, h: 1 };
  let w = 1;
  let h = rw / a / rh;
  if (h > 1) { h = 1; w = (rh * a) / rw; }
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** Drag one corner; the opposite corner stays put. `k` is height / width in fractions when an aspect is locked. */
function resize(s: Rect, c: Corner, dx: number, dy: number, k: number): Rect {
  const west = c[1] === "w";
  const north = c[0] === "n";
  const ax = west ? s.x + s.w : s.x;
  const ay = north ? s.y + s.h : s.y;
  const roomX = west ? ax : 1 - ax;
  const roomY = north ? ay : 1 - ay;
  let w = clamp(s.w + (west ? -dx : dx), MIN, roomX);
  let h = clamp(s.h + (north ? -dy : dy), MIN, roomY);
  if (k) {
    h = w * k;
    if (h > roomY) { h = roomY; w = h / k; }
  }
  return { x: west ? ax - w : ax, y: north ? ay - h : ay, w, h };
}

/** Draws the whole image turned by `rotation` degrees into a rw×rh space (rw/rh already swapped for 90/270). */
function paint(ctx: CanvasRenderingContext2D, img: HTMLImageElement, rotation: number, rw: number, rh: number) {
  ctx.translate(rw / 2, rh / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
}

const toBlob = (c: HTMLCanvasElement, type: string) => new Promise<Blob | null>((resolve) => c.toBlob(resolve, type, 0.92));

function ImageEditor({ file, url, onCancel, onDone }: { file: File; url: string; onCancel: () => void; onDone: (item: MediaItem) => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [aspect, setAspect] = useState(0);
  const [crop, setCrop] = useState<Rect>({ x: 0, y: 0, w: 1, h: 1 });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: "move" | Corner; x: number; y: number; start: Rect; bw: number; bh: number } | null>(null);

  useEffect(() => {
    let live = true;
    const el = new Image();
    el.src = url;
    el.decode().then(() => live && setImg(el)).catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [url]);

  const turned = rotation % 180 !== 0;
  const rw = img ? (turned ? img.naturalHeight : img.naturalWidth) : 1;
  const rh = img ? (turned ? img.naturalWidth : img.naturalHeight) : 1;

  useEffect(() => {
    const c = canvasRef.current;
    if (!img || !c) return;
    const s = Math.min(1, PREVIEW / Math.max(rw, rh));
    c.width = Math.round(rw * s);
    c.height = Math.round(rh * s);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.scale(s, s);
    paint(ctx, img, rotation, rw, rh);
  }, [img, rotation, rw, rh]);

  const rotate = () => { setRotation((r) => (r + 90) % 360); setCrop(fit(aspect, rh, rw)); };
  const pickAspect = (a: number) => { setAspect(a); setCrop(fit(a, rw, rh)); };

  // The pressed handle says what the drag does: `data-drag` is a corner, or "move" for the frame itself.
  const begin = (e: React.PointerEvent<HTMLElement>) => {
    const frame = frameRef.current;
    if (!frame) return;
    e.preventDefault();
    e.stopPropagation();
    const mode = e.currentTarget.dataset.drag as "move" | Corner;
    const box = frame.getBoundingClientRect();
    drag.current = { mode, x: e.clientX, y: e.clientY, start: crop, bw: box.width, bh: box.height };
    frame.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x) / d.bw;
    const dy = (e.clientY - d.y) / d.bh;
    setCrop(d.mode === "move"
      ? { ...d.start, x: clamp(d.start.x + dx, 0, 1 - d.start.w), y: clamp(d.start.y + dy, 0, 1 - d.start.h) }
      : resize(d.start, d.mode, dx, dy, aspect ? rw / (aspect * rh) : 0));
  };
  const end = () => { drag.current = null; };

  const apply = async () => {
    if (!img) return;
    setSaving(true); setError("");
    const cw = crop.w * rw;
    const ch = crop.h * rh;
    const s = Math.min(1, MAX_SIDE / Math.max(cw, ch));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(cw * s));
    c.height = Math.max(1, Math.round(ch * s));
    const ctx = c.getContext("2d");
    if (!ctx) { setError("Your browser couldn't edit this photo."); setSaving(false); return; }
    ctx.scale(s, s);
    ctx.translate(-crop.x * rw, -crop.y * rh);
    paint(ctx, img, rotation, rw, rh);
    let blob = await toBlob(c, IMAGE_TYPES.includes(file.type) ? file.type : "image/jpeg");
    // Safari can't encode WebP and hands back a PNG; anything else the uploader doesn't take becomes a JPEG.
    if (!blob || !IMAGE_TYPES.includes(blob.type)) blob = await toBlob(c, "image/jpeg");
    if (!blob) { setError("Your browser couldn't edit this photo."); setSaving(false); return; }
    const edited = new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "photo"}.${EXT[blob.type] ?? "jpg"}`, { type: blob.type, lastModified: Date.now() });
    const r = validateFiles([edited]);
    if (!r.ok.length) { setError(r.errors.join(" · ")); setSaving(false); return; }
    onDone(r.ok[0]);
  };

  const corners: Corner[] = ["nw", "ne", "sw", "se"];
  return (
    <SubDialog title="Edit photo" onClose={onCancel}
      footer={<><button className={btnGhost} onClick={onCancel} disabled={saving}>Cancel</button>
        <button className={btnPrimary} onClick={apply} disabled={!img || saving}>{saving ? <><Loader2 size={16} className="animate-spin" />Saving…</> : "Done"}</button></>}>
      <div className="grid min-h-[240px] place-items-center rounded-xl bg-neutral-900 p-3">
        {failed ? <p className="text-sm text-white/80">This photo can&apos;t be opened for editing.</p>
          : !img ? <Loader2 size={22} className="animate-spin text-white/70" />
            : (
              <div ref={frameRef} onPointerMove={move} onPointerUp={end} onPointerCancel={end} className="relative touch-none select-none overflow-hidden">
                <canvas ref={canvasRef} className="block h-auto max-h-[52vh] w-auto max-w-full" />
                <div data-drag="move" onPointerDown={begin}
                  style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}
                  className="absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,.55)]">
                  <span className="pointer-events-none absolute inset-y-0 left-1/3 right-1/3 border-x border-white/40" />
                  <span className="pointer-events-none absolute inset-x-0 top-1/3 bottom-1/3 border-y border-white/40" />
                  {corners.map((c) => (
                    <span key={c} data-drag={c} onPointerDown={begin}
                      className={`absolute h-4 w-4 rounded-sm border-2 border-white bg-primary ${c[0] === "n" ? "-top-2" : "-bottom-2"} ${c[1] === "w" ? "-left-2" : "-right-2"} ${c === "nw" || c === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"}`} />
                  ))}
                </div>
              </div>
            )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Crop shape" className="flex flex-wrap gap-1.5">
          {ASPECTS.map((a) => (
            <button key={a.label} aria-pressed={aspect === a.value} disabled={!img} onClick={() => pickAspect(a.value)}
              className={`rounded-full px-3.5 py-1.5 text-[14px] font-semibold ${aspect === a.value ? "bg-primary text-on-primary" : "bg-background text-foreground hover:bg-line"}`}>{a.label}</button>
          ))}
        </div>
        <button className={btnGhost} onClick={rotate} disabled={!img}><LuRotateCw size={16} />Rotate</button>
      </div>
      <p className={`${hint} -mt-1`}>Drag the frame to move it, or its corners to resize.</p>
      {error && <p className={errorText}>{error}</p>}
    </SubDialog>
  );
}

// ------------------------------------------------------------------ videos

const MIN_CLIP = 1;
const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
export const trimLabel = (t: Trim) => `${clock(t.start)} – ${clock(t.end)}`;

/** Keeps a playing video inside its trim range, so the preview shows what was chosen. */
const keepInRange = (trim?: Trim) => (e: React.SyntheticEvent<HTMLVideoElement>) => {
  const v = e.currentTarget;
  if (trim && (v.currentTime < trim.start - 0.05 || v.currentTime >= trim.end)) v.currentTime = trim.start;
};

/** The composer's preview of a video: muted, looping, within its trim range. */
export function VideoPreview({ url, trim, className }: { url: string; trim?: Trim; className?: string }) {
  const keep = keepInRange(trim);
  return <video src={url} muted autoPlay loop playsInline onLoadedMetadata={keep} onTimeUpdate={keep} className={className} />;
}

function VideoTrimmer({ url, trim, onCancel, onDone }: { url: string; trim?: Trim; onCancel: () => void; onDone: (t: Trim | undefined) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [range, setRange] = useState<Trim | undefined>(trim);
  const start = range?.start ?? 0;
  const stop = Math.min(range?.end ?? duration, duration || Infinity);
  const gap = Math.min(MIN_CLIP, duration);
  const seek = (t: number) => { if (ref.current) ref.current.currentTime = t; };
  const keep = keepInRange(duration ? { start, end: stop } : undefined);

  return (
    <SubDialog title="Trim video" onClose={onCancel}
      footer={<><button className={btnGhost} onClick={onCancel}>Cancel</button>
        <button className={btnPrimary} disabled={!duration}
          onClick={() => onDone(start <= 0.05 && stop >= duration - 0.05 ? undefined : { start, end: stop })}>Done</button></>}>
      <video ref={ref} src={url} controls playsInline className="max-h-[48vh] w-full rounded-xl bg-neutral-900"
        onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d) && d > 0) setDuration(d); }} onTimeUpdate={keep} />
      {!duration ? <p className="text-sm text-muted">Reading the video…</p> : (<>
        <div className="relative h-2 rounded-full bg-background">
          <span className="absolute inset-y-0 rounded-full bg-primary" style={{ left: `${(start / duration) * 100}%`, right: `${100 - (stop / duration) * 100}%` }} />
        </div>
        <label className="grid grid-cols-[48px_1fr_64px] items-center gap-3 text-sm">
          <span className="font-semibold">Start</span>
          <input type="range" min={0} max={duration} step={0.1} value={start} className="accent-[var(--color-primary)]"
            onChange={(e) => { const s = Math.min(Number(e.target.value), stop - gap); setRange({ start: Math.max(0, s), end: stop }); seek(Math.max(0, s)); }} />
          <span className="text-right tabular-nums text-muted">{clock(start)}</span>
        </label>
        <label className="grid grid-cols-[48px_1fr_64px] items-center gap-3 text-sm">
          <span className="font-semibold">End</span>
          <input type="range" min={0} max={duration} step={0.1} value={stop} className="accent-[var(--color-primary)]"
            onChange={(e) => { const t = Math.max(Number(e.target.value), start + gap); setRange({ start, end: Math.min(duration, t) }); seek(Math.max(start, Math.min(duration, t) - 1)); }} />
          <span className="text-right tabular-nums text-muted">{clock(stop)}</span>
        </label>
        <p className={`${hint} -mt-1`}>Clip length {clock(stop - start)}. The preview plays only the chosen part.</p>
      </>)}
    </SubDialog>
  );
}

/** Opens the photo editor or the video trimmer for a newly picked file. */
export default function MediaEditor({ item, onCancel, onImage, onTrim }: {
  item: { kind: "image" | "video"; url: string; file: File; trim?: Trim };
  onCancel: () => void;
  onImage: (edited: MediaItem) => void;
  onTrim: (trim: Trim | undefined) => void;
}) {
  return item.kind === "image"
    ? <ImageEditor file={item.file} url={item.url} onCancel={onCancel} onDone={onImage} />
    : <VideoTrimmer url={item.url} trim={item.trim} onCancel={onCancel} onDone={onTrim} />;
}
