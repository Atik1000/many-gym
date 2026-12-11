"use client";

/**
 * Create a moment: `POST /stories/`, or `POST /posts/{id}/repost/` (`target: "story"`) when sharing a post.
 *
 * A full-screen editor: the moment in a 9:16 frame, with a tool panel beside it (Add text, Add time, Crop,
 * Rotate, Replace media) and a zoom slider under it. A photo's edits are baked in on a canvas when it is
 * shared, and the frame preview is drawn by the same code, so what you see is what gets posted. A photo with
 * no edits is uploaded untouched. Video can't be edited in the browser without re-encoding, so for a video
 * only Replace media is on offer.
 *
 * A moment carries exactly one picture or video. Whose moment it is comes from the token: under a gym-context
 * token it is the gym's, under a personal one it is the user's. That also decides the audiences on offer
 * ("Gym members only" exists for gym moments only).
 *
 * Mounted only while open: the caller renders it conditionally, so state starts fresh each time.
 */
import FollowerPicker from "@/components/people/FollowerPicker";
import { useCallback, useEffect, useRef, useState } from "react";
import type { IconType } from "react-icons";
import { LuArrowLeft, LuCrop, LuDumbbell, LuImage, LuLoaderCircle, LuMinus, LuPlus, LuRotateCw, LuSettings2, LuTrash2, LuType, LuClock3, LuPencil, LuX } from "react-icons/lu";
import { useAuth } from "@/components/AuthProvider";
import { Avatar } from "@/components/ui/parts";
import { useToast } from "@/components/ui/Toast";
import { useGym } from "@/lib/api";
import { ApiError, currentGymId, mediaUrl } from "@/lib/api/http";
import { DEFAULT_LIFETIME, LIFETIMES, PRIVACY_LABEL, createStory, privacyChoices, sharePostToStory, type StoryLifetime, type StoryPrivacy } from "@/lib/api/stories";
import { ACCEPT, validateFiles } from "@/lib/media";
import { errorText, hint, input, label } from "@/lib/ui";

type SourcePost = { id: string; text: string; previewUrl?: string; kind?: "image" | "video" };
type Picked = { file: File; url: string; kind: "image" | "video" };
/** A sticker on the frame. Position is the sticker's centre as a fraction of the frame. */
type Sticker = { id: string; kind: "text" | "time"; text: string; x: number; y: number; color: string };

const CAPTION_MAX = 500;
const OUT_W = 1080;
const OUT_H = 1920;
const TEXT_COLORS = ["#ffffff", "#121612", "#9fe870", "#facc15", "#f472b6", "#60a5fa"];
/** Text size as a fraction of the frame width (time stickers are a little smaller). */
const TEXT_SIZE = 0.068;
const TIME_SIZE = 0.052;

/** The API names the upload field several ways; any of them means "the media". */
const FILE_KEYS = ["file", "files", "media", "media_file", "media_url", "source_post_id"];

/** The moment's backdrop: deep navy with violet and teal glows. */
const BACKDROP = [
  "radial-gradient(ellipse 40% 50% at 18% 30%, rgba(150,60,140,.45), transparent 70%)",
  "radial-gradient(ellipse 35% 45% at 85% 55%, rgba(130,60,150,.40), transparent 70%)",
  "radial-gradient(ellipse 35% 40% at 35% 80%, rgba(40,110,140,.35), transparent 70%)",
  "linear-gradient(#141432, #1c1640)",
].join(",");

/**
 * Draws the photo into a W×H frame: background, then the image fitted (contain), zoomed, moved and rotated.
 * `ox`/`oy` move the image by a fraction of the frame. Shared by the preview and the export.
 */
function drawPhoto(ctx: CanvasRenderingContext2D, img: HTMLImageElement, W: number, H: number, t: { zoom: number; ox: number; oy: number; rot: number; bg: string }) {
  ctx.fillStyle = t.bg;
  ctx.fillRect(0, 0, W, H);
  const iw = img.naturalWidth, ih = img.naturalHeight;
  if (!iw || !ih) return;
  const sideways = t.rot % 180 !== 0;
  const fit = Math.min(W / (sideways ? ih : iw), H / (sideways ? iw : ih));
  ctx.save();
  ctx.translate(W / 2 + t.ox * W, H / 2 + t.oy * H);
  ctx.rotate((t.rot * Math.PI) / 180);
  ctx.scale(fit * t.zoom, fit * t.zoom);
  ctx.drawImage(img, -iw / 2, -ih / 2);
  ctx.restore();
}

function drawStickers(ctx: CanvasRenderingContext2D, W: number, H: number, stickers: Sticker[]) {
  for (const s of stickers) {
    const size = (s.kind === "time" ? TIME_SIZE : TEXT_SIZE) * W;
    ctx.font = `700 ${size}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const x = s.x * W, y = s.y * H;
    if (s.kind === "time") {
      // A white pill with dark text, matching the on-screen sticker.
      const w = ctx.measureText(s.text).width + size * 1.1, h = size * 1.7;
      ctx.fillStyle = "rgba(255,255,255,.92)";
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
      ctx.fill();
      ctx.fillStyle = "#121612";
      ctx.fillText(s.text, x, y);
    } else {
      ctx.shadowColor = "rgba(0,0,0,.45)";
      ctx.shadowBlur = size * 0.15;
      ctx.fillStyle = s.color;
      s.text.split("\n").forEach((line, n, all) => ctx.fillText(line, x, y + (n - (all.length - 1) / 2) * size * 1.2));
      ctx.shadowBlur = 0;
    }
  }
}

const stamp = () => new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const sid = () => Math.random().toString(36).slice(2, 9);

export default function StoryComposer({ sourcePost = null, onClose, onCreated }: {
  sourcePost?: SourcePost | null;
  onClose: () => void;
  onCreated?: () => void;
}) {
  const toast = useToast();
  const { user, me } = useAuth();
  const [gym] = useGym();
  const owner = currentGymId() ? "gym" : "user";
  const [picked, setPicked] = useState<Picked | null>(null);
  const [duration, setDuration] = useState<number | undefined>(undefined);
  const [lifetime, setLifetime] = useState<StoryLifetime>(DEFAULT_LIFETIME);
  const [privacy, setPrivacy] = useState<StoryPrivacy>("public");
  const [followerIds, setFollowerIds] = useState<string[]>([]);
  const [caption, setCaption] = useState("");
  const [useColor, setUseColor] = useState(false);
  const [color, setColor] = useState("#111827");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState(false);
  // Photo edits.
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [rot, setRot] = useState(0);
  const [cropping, setCropping] = useState(false);
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  // The frame's width in CSS pixels: sticker text is sized from it, like it is on export.
  const [frameW, setFrameW] = useState(300);
  // Set when the server says the shared post has nothing to inherit, whatever the caller told us.
  const [serverWantsFile, setServerWantsFile] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<string | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: string | "photo"; x: number; y: number; startX: number; startY: number } | null>(null);

  // Release the preview's object URL when the composer goes away.
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const inherits = !!sourcePost?.previewUrl && !serverWantsFile; // the post's own media will be used
  const needsFile = !inherits;
  const nobody = privacy === "only_followers" && followerIds.length === 0;
  const canSubmit = !busy && (inherits || !!picked) && caption.length <= CAPTION_MAX && !nobody;
  const photo = picked?.kind === "image" && !!img;
  const bg = useColor ? color : "#111827";
  const edited = photo && (zoom !== 1 || offset.x !== 0 || offset.y !== 0 || rot !== 0 || stickers.some((s) => s.text.trim()));

  // Decode the picked photo once, for the canvas.
  useEffect(() => {
    if (picked?.kind !== "image") return;
    const el = new Image();
    let live = true;
    el.onload = () => { if (live) setImg(el); };
    el.src = picked.url;
    return () => { live = false; };
  }, [picked]);

  // Paint the preview whenever the photo, its edits or the frame size change.
  const paint = useCallback(() => {
    const c = canvasRef.current, f = frameRef.current;
    if (!c || !f || !img) return;
    const dpr = window.devicePixelRatio || 1;
    const W = f.clientWidth, H = f.clientHeight;
    if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawPhoto(ctx, img, W, H, { zoom, ox: offset.x, oy: offset.y, rot, bg });
  }, [img, zoom, offset, rot, bg]);
  useEffect(() => {
    paint();
    const f = frameRef.current;
    if (!f) return;
    const ro = new ResizeObserver(() => { paint(); setFrameW(f.clientWidth); });
    ro.observe(f);
    return () => ro.disconnect();
  }, [paint]);

  const close = useCallback(() => { if (!busy) onClose(); }, [busy, onClose]);
  /** Leaving a text sticker empty removes it. */
  const stopEditing = useCallback(() => { setEditing(null); setStickers((l) => l.filter((s) => s.kind !== "text" || s.text.trim())); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (editing) stopEditing();
      else if (settings) setSettings(false);
      else close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, settings, close, stopEditing]);

  const resetEdits = () => { setZoom(1); setOffset({ x: 0, y: 0 }); setRot(0); setStickers([]); setCropping(false); setEditing(null); };

  const clearFile = () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setPicked(null); setDuration(undefined); setImg(null);
    resetEdits();
  };

  const pick = (files: File[]) => {
    if (!files.length) return;
    if (files.length > 1) return setErrors((e) => ({ ...e, file: "A moment takes one photo or video — choose a single file." }));
    const r = validateFiles(files);
    if (!r.ok.length) return setErrors((e) => ({ ...e, file: r.errors[0] ?? "That file can't be used." }));
    clearFile();
    const { file, url, kind } = r.ok[0];
    urlRef.current = url;
    setPicked({ file, url, kind });
    setErrors((e) => ({ ...e, file: "", form: "" }));
  };

  /** The edited photo at full moment size, as a JPEG. */
  const render = (): Promise<File> => new Promise((resolve, reject) => {
    if (!img) return reject(new Error("no image"));
    const c = document.createElement("canvas");
    c.width = OUT_W; c.height = OUT_H;
    const ctx = c.getContext("2d");
    if (!ctx) return reject(new Error("no canvas"));
    drawPhoto(ctx, img, OUT_W, OUT_H, { zoom, ox: offset.x, oy: offset.y, rot, bg });
    drawStickers(ctx, OUT_W, OUT_H, stickers.filter((s) => s.text.trim()));
    c.toBlob((b) => (b ? resolve(new File([b], "moment.jpg", { type: "image/jpeg" })) : reject(new Error("export failed"))), "image/jpeg", 0.92);
  });

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true); setErrors({}); setEditing(null); setSettings(false);
    try {
      const file = edited ? await render() : picked?.file;
      const draft = {
        file,
        durationSeconds: picked?.kind === "video" ? duration : undefined,
        lifetimeHours: lifetime,
        privacy,
        followerIds,
        caption,
        backgroundColor: useColor ? color : undefined,
      };
      if (sourcePost) await sharePostToStory(sourcePost.id, draft);
      else await createStory(draft);
      toast(sourcePost ? "Shared to your moments" : "Moment published");
      onCreated?.();
      onClose();
    } catch (e) {
      const api = e instanceof ApiError ? e : null;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(api?.fieldErrors() ?? {})) {
        if (FILE_KEYS.includes(k)) out.file = v;
        else if (k === "lifetime" || k === "lifetime_hours") out.lifetime = v;
        else if (k === "background_color") out.color = v;
        else if (k === "privacy" || k === "caption" || k === "follower_ids") out[k] = v;
        else out.form = v;
      }
      if (!Object.keys(out).length) out.form = api?.message ?? "Couldn't publish that moment.";
      // Sharing a text-only post: the server has nothing to inherit (400 with no field details).
      if (sourcePost && !picked && api?.status === 400 && !out.privacy && !out.caption && !out.lifetime && !out.color) {
        setServerWantsFile(true);
        out.file = out.file || out.form;
        out.form = "";
      }
      // Settings errors live in the settings panel: open it so they're seen.
      if (out.lifetime || out.color || out.privacy || out.caption || out.follower_ids) setSettings(true);
      setErrors(out);
      setBusy(false);
    }
  };

  // Dragging: a sticker moves itself; in Crop mode the photo moves.
  const onDown = (e: React.PointerEvent, id: string | "photo") => {
    if (busy) return;
    const s = id === "photo" ? null : stickers.find((x) => x.id === id);
    if (id === "photo" ? !cropping : !s) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { id, x: e.clientX, y: e.clientY, startX: s ? s.x : offset.x, startY: s ? s.y : offset.y };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current, f = frameRef.current;
    if (!d || !f) return;
    const dx = (e.clientX - d.x) / f.clientWidth, dy = (e.clientY - d.y) / f.clientHeight;
    if (d.id === "photo") setOffset({ x: d.startX + dx, y: d.startY + dy });
    else {
      const clamp = (v: number) => Math.min(0.95, Math.max(0.05, v));
      setStickers((l) => l.map((s) => (s.id === d.id ? { ...s, x: clamp(d.startX + dx), y: clamp(d.startY + dy) } : s)));
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    // A sticker tapped without moving opens for editing.
    if (d && d.id !== "photo" && Math.abs(e.clientX - d.x) < 4 && Math.abs(e.clientY - d.y) < 4) {
      if (stickers.find((s) => s.id === d.id)?.kind === "text") setEditing(d.id);
    }
  };

  const addText = () => {
    const id = sid();
    setStickers((l) => [...l, { id, kind: "text", text: "", x: 0.5, y: 0.4, color: "#ffffff" }]);
    setEditing(id); setCropping(false);
  };
  /** Adds the time, or takes it off again when it is already there. */
  const addTime = () => {
    setStickers((l) => (l.some((s) => s.kind === "time") ? l.filter((s) => s.kind !== "time") : [...l, { id: sid(), kind: "time", text: stamp(), x: 0.5, y: 0.14, color: "#121612" }]));
    setCropping(false);
  };
  const removeSticker = (id: string) => {
    setStickers((l) => l.filter((x) => x.id !== id));
    setEditing((e) => (e === id ? null : e));
  };
  const editingSticker = stickers.find((s) => s.id === editing);
  const chooseFile = () => fileRef.current?.click();

  type ToolId = "text" | "time" | "crop" | "rotate" | "replace" | "settings";
  const tools: { id: ToolId; label: string; icon: IconType; on?: boolean; photoOnly?: boolean }[] = [
    { id: "text", label: "Add text", icon: LuType, photoOnly: true },
    { id: "time", label: stickers.some((s) => s.kind === "time") ? "Remove time" : "Add time", icon: LuClock3, photoOnly: true, on: stickers.some((s) => s.kind === "time") },
    { id: "crop", label: "Crop", icon: LuCrop, photoOnly: true, on: cropping },
    { id: "rotate", label: "Rotate", icon: LuRotateCw, photoOnly: true },
    { id: "replace", label: "Replace media", icon: LuImage },
    { id: "settings", label: "Settings", icon: LuSettings2, on: settings },
  ];
  const runTool = (id: ToolId) => {
    if (id === "text") addText();
    else if (id === "time") addTime();
    else if (id === "crop") { setCropping((v) => !v); stopEditing(); }
    else if (id === "rotate") setRot((r) => (r + 90) % 360);
    else if (id === "replace") chooseFile();
    else setSettings((v) => !v);
  };
  const canTool = (t: (typeof tools)[number]) => !busy && (t.id === "settings" || (needsFile && (t.photoOnly ? photo : true)));

  const myName = user?.name || "You";
  const gymName = owner === "gym" ? gym?.overview.name : "";

  return (
    <div role="dialog" aria-modal aria-label={sourcePost ? "Share to Moments" : "Create Moments"} className="fixed inset-0 z-50 flex flex-col text-white" style={{ background: BACKDROP }}>
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/10 px-4 sm:px-6">
        <button type="button" aria-label="Back" onClick={close} className="grid h-9 w-9 place-items-center rounded-full hover:bg-white/10"><LuArrowLeft size={20} /></button>
        <span aria-hidden className="h-6 w-px bg-white/20" />
        <h2 className="flex-1 text-[17px] font-semibold">{sourcePost ? "Share to Moments" : "Create Moments"}</h2>
        <span title={myName}><Avatar name={myName} size={34} src={mediaUrl(me?.avatarUrl)} /></span>
      </header>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 overflow-y-auto px-4 py-5 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:content-center lg:gap-10">
        <div className="flex flex-col items-center gap-3 lg:col-start-2">
          {/* the 9:16 frame */}
          <div ref={frameRef} className="relative aspect-[9/16] h-[min(62vh,620px)] touch-none select-none overflow-hidden rounded-2xl shadow-2xl ring-1 ring-white/25"
            style={{ background: bg }} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; }}>
            {inherits && sourcePost?.previewUrl ? (
              sourcePost.kind === "video"
                ? <video src={sourcePost.previewUrl} muted playsInline preload="metadata" className="h-full w-full object-contain" />
                // eslint-disable-next-line @next/next/no-img-element
                : <img src={sourcePost.previewUrl} alt="" className="h-full w-full object-contain" />
            ) : picked?.kind === "video" ? (
              <video src={picked.url} muted playsInline controls preload="metadata" className="h-full w-full object-contain"
                onLoadedMetadata={(e) => { const d = e.currentTarget.duration; setDuration(Number.isFinite(d) ? d : undefined); }} />
            ) : picked ? (
              <canvas ref={canvasRef} aria-label="Moment preview" className={`h-full w-full ${cropping ? "cursor-move" : ""}`} onPointerDown={(e) => onDown(e, "photo")} />
            ) : (
              <button type="button" onClick={chooseFile} disabled={busy}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick([...e.dataTransfer.files]); }}
                className="flex h-full w-full flex-col items-center justify-center gap-2 px-6 text-center text-white/80 hover:bg-white/5">
                <span className="grid h-14 w-14 place-items-center rounded-full bg-white/10"><LuImage size={26} /></span>
                <b className="text-white">Choose a photo or video</b>
                <span className="text-[13px]">or drag &amp; drop it here</span>
                <small className="text-[11px] text-white/60">JPG, PNG, WebP up to 10 MB · MP4, MOV up to 200 MB</small>
              </button>
            )}

            {/* crop guide */}
            {cropping && photo && (
              <div aria-hidden className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }, (_, n) => <span key={n} className="border border-white/35" />)}
              </div>
            )}

            {/* stickers */}
            {photo && stickers.map((s) => {
              const size = (s.kind === "time" ? TIME_SIZE : TEXT_SIZE) * frameW;
              const style = { left: `${s.x * 100}%`, top: `${s.y * 100}%`, fontSize: size, color: s.color };
              if (s.id === editing) {
                return (
                  <textarea key={s.id} autoFocus rows={1} value={s.text} aria-label="Moment text" placeholder="Type something"
                    onChange={(e) => setStickers((l) => l.map((x) => (x.id === s.id ? { ...x, text: e.target.value } : x)))}
                    style={{ ...style, lineHeight: 1.2 }}
                    className="absolute z-10 w-[85%] -translate-x-1/2 -translate-y-1/2 resize-none bg-transparent text-center font-bold outline-none placeholder:text-white/60 [field-sizing:content] [text-shadow:0_1px_4px_rgba(0,0,0,.45)]" />
                );
              }
              const badge = "grid h-6 w-6 place-items-center rounded-full bg-black/70 text-white shadow ring-1 ring-white/30 hover:bg-black/90";
              return (
                <div key={s.id} style={{ left: style.left, top: style.top }} className="absolute z-10 -translate-x-1/2 -translate-y-1/2">
                  <button type="button" aria-label={s.kind === "time" ? `Time ${s.text}, drag to move` : `Text: ${s.text}. Drag to move, tap to edit`}
                    onPointerDown={(e) => onDown(e, s.id)} style={{ fontSize: style.fontSize, color: style.color }}
                    className={`block cursor-grab whitespace-pre text-center font-bold leading-[1.2] active:cursor-grabbing ${s.kind === "time" ? "rounded-full bg-white/90 px-[.55em] py-[.35em] !text-[#121612]" : "[text-shadow:0_1px_4px_rgba(0,0,0,.45)]"}`}>
                    {s.text}
                  </button>
                  {!busy && (
                    <span className="absolute -right-3 -top-3 flex gap-1">
                      {s.kind === "text" && <button type="button" aria-label="Edit text" title="Edit text" onClick={() => { setEditing(s.id); setCropping(false); }} className={badge}><LuPencil size={12} /></button>}
                      <button type="button" aria-label={s.kind === "time" ? "Remove time" : "Delete text"} title={s.kind === "time" ? "Remove time" : "Delete text"} onClick={() => removeSticker(s.id)} className={badge}><LuX size={13} /></button>
                    </span>
                  )}
                </div>
              );
            })}
            {picked && !busy && <button type="button" onClick={clearFile} aria-label="Remove media" className="absolute right-2 top-2 z-20 grid h-8 w-8 place-items-center rounded-full bg-black/55 hover:bg-black/70"><LuTrash2 size={15} /></button>}
          </div>

          {/* text style while a text sticker is being edited, else the zoom slider */}
          {editingSticker ? (
            <div className="flex items-center gap-2" role="group" aria-label="Text colour">
              {TEXT_COLORS.map((c) => (
                <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={editingSticker.color === c} onClick={() => setStickers((l) => l.map((x) => (x.id === editingSticker.id ? { ...x, color: c } : x)))}
                  className={`h-6 w-6 rounded-full ring-offset-2 ring-offset-[#1c1640] ${editingSticker.color === c ? "ring-2 ring-white" : "ring-1 ring-white/30"}`} style={{ background: c }} />
              ))}
              <button type="button" onClick={() => removeSticker(editingSticker.id)} className="ml-2 rounded-full px-2.5 py-1 text-[13px] text-white/80 hover:bg-white/10">Delete</button>
              <button type="button" onClick={stopEditing} className="rounded-full bg-white px-3 py-1 text-[13px] font-semibold text-[#121612]">Done</button>
            </div>
          ) : (
            <div className={`flex w-[min(260px,80vw)] items-center gap-2.5 ${photo ? "" : "invisible"}`}>
              <button type="button" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(1, +(z - 0.1).toFixed(2)))} className="grid h-7 w-7 place-items-center rounded-full hover:bg-white/10"><LuMinus size={16} /></button>
              <input type="range" min={1} max={3} step={0.01} value={zoom} aria-label="Zoom" onChange={(e) => setZoom(Number(e.target.value))} className="h-1 flex-1 cursor-pointer accent-primary" />
              <button type="button" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(3, +(z + 0.1).toFixed(2)))} className="grid h-7 w-7 place-items-center rounded-full hover:bg-white/10"><LuPlus size={16} /></button>
            </div>
          )}
          {errors.file && <p role="alert" className="max-w-[340px] text-center text-[13px] text-[#ffb4b4]">{errors.file}</p>}
          {sourcePost && needsFile && <p className="max-w-[340px] text-center text-[13px] text-[#fde68a]">A moment needs a photo or video, and this post doesn&apos;t have one. Add one to share it.</p>}
        </div>

        {/* tools, and the settings panel under them */}
        <div className="flex w-full max-w-[340px] flex-col gap-3 lg:col-start-3 lg:w-[230px] lg:justify-self-start">
          <div role="toolbar" aria-label="Edit moment" className="grid grid-cols-3 gap-1 rounded-2xl border border-white/15 bg-white/[.07] p-2 backdrop-blur-md lg:grid-cols-1">
            {tools.map((t) => {
              const Icon = t.icon;
              return (
                <button key={t.id} type="button" onClick={() => runTool(t.id)} disabled={!canTool(t)} aria-pressed={t.on}
                  title={t.photoOnly && picked?.kind === "video" ? "Photos only" : undefined}
                  className={`flex flex-col items-center gap-1 rounded-xl px-2 py-2 text-[12px] transition-colors disabled:opacity-35 lg:flex-row lg:gap-3 lg:px-3 lg:text-[14px] ${t.on ? "bg-white/15" : "hover:bg-white/10"}`}>
                  <Icon size={19} className="shrink-0" />{t.label}
                </button>
              );
            })}
          </div>
          {sourcePost && (
            <div className="rounded-2xl border border-white/15 bg-white/[.07] px-3.5 py-3 text-[13px]">
              <span className="text-xs font-semibold text-white/60">From a post</span>
              <p className="line-clamp-3 whitespace-pre-wrap">{sourcePost.text || <span className="text-white/60">No text</span>}</p>
            </div>
          )}
          {settings && (
            <div className="flex flex-col gap-3 rounded-2xl bg-surface p-3.5 text-foreground shadow-2xl">
              <div>
                <label htmlFor="story-life" className={label}>Lifetime</label>
                <select id="story-life" className={input} value={lifetime} disabled={busy} onChange={(e) => setLifetime(Number(e.target.value) as StoryLifetime)}>
                  {LIFETIMES.map((h) => <option key={h} value={h}>{h} hours{h === DEFAULT_LIFETIME ? " (default)" : ""}</option>)}
                </select>
                {errors.lifetime && <p className={errorText}>{errors.lifetime}</p>}
              </div>
              <div>
                <label htmlFor="story-caption" className={label}>Caption <span className="font-normal text-muted">(optional)</span></label>
                <textarea id="story-caption" rows={2} className={`${input} resize-y`} value={caption} disabled={busy} onChange={(e) => setCaption(e.target.value)} placeholder="Say something about it…" />
                <p className={caption.length > CAPTION_MAX || errors.caption ? errorText : hint}>{errors.caption || `${caption.length}/${CAPTION_MAX}`}</p>
              </div>
              <div>
                <label className="flex items-center gap-2.5 text-[13px]">
                  <input type="checkbox" checked={useColor} disabled={busy} onChange={(e) => setUseColor(e.target.checked)} />
                  <span className="font-semibold">Background colour</span>
                  {useColor && <input type="color" aria-label="Background colour" value={color} disabled={busy} onChange={(e) => setColor(e.target.value)} className="h-7 w-10 cursor-pointer rounded border border-line bg-surface p-0.5" />}
                </label>
                {errors.color && <p className={errorText}>{errors.color}</p>}
              </div>
              {privacy === "only_followers" && (
                <div>
                  <FollowerPicker compact title="Who will see it" value={followerIds} onChange={setFollowerIds} disabled={busy} />
                  {errors.follower_ids ? <p className={errorText}>{errors.follower_ids}</p> : nobody && <p className={hint}>Pick at least one follower.</p>}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* bottom bar: where it goes, discard, share */}
      <footer className="flex shrink-0 flex-col items-center gap-2 px-4 pb-5">
        {errors.form && <p role="alert" className="text-[13px] text-[#ffb4b4]">{errors.form}</p>}
        {errors.privacy && <p role="alert" className="text-[13px] text-[#ffb4b4]">{errors.privacy}</p>}
        {nobody && !settings && <p className="text-[13px] text-[#fde68a]">Pick at least one follower in Settings.</p>}
        <div className="flex flex-wrap items-center justify-center gap-2.5 rounded-2xl border border-white/15 bg-white/[.07] p-2 backdrop-blur-md">
          {gymName && <span className="inline-flex max-w-[180px] items-center gap-2 truncate rounded-xl border border-white/20 px-3 py-2 text-[13px]"><LuDumbbell size={15} className="shrink-0 text-primary" /><span className="truncate">{gymName}</span></span>}
          <select aria-label="Who can see this?" value={privacy} disabled={busy}
            onChange={(e) => { const v = e.target.value as StoryPrivacy; setPrivacy(v); if (v === "only_followers") setSettings(true); }}
            className="rounded-xl border border-white/20 bg-transparent px-3 py-2 text-[13px] outline-none focus:border-white [&>option]:text-foreground">
            {privacyChoices(owner).map((p) => <option key={p} value={p}>{PRIVACY_LABEL[p]}</option>)}
          </select>
          <button type="button" onClick={close} disabled={busy} className="rounded-xl bg-white/12 px-4 py-2 text-[13px] font-semibold hover:bg-white/20 disabled:opacity-50">Discard</button>
          <button type="button" onClick={() => void submit()} disabled={!canSubmit}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2 text-[13px] font-semibold text-on-primary hover:bg-primary-600 disabled:cursor-not-allowed disabled:opacity-45">
            {busy ? <><LuLoaderCircle size={15} className="animate-spin" />{picked ? "Uploading…" : "Sharing…"}</> : "Share to Moments"}
          </button>
        </div>
      </footer>

      <input ref={fileRef} type="file" hidden accept={ACCEPT} onChange={(e) => { pick([...(e.target.files ?? [])]); e.target.value = ""; }} />
    </div>
  );
}
