"use client";

import FollowerPicker from "@/components/people/FollowerPicker";
import { LuNewspaper } from "react-icons/lu";

import { Reveal } from "@/components/ui/Motion";
import { MotionButton } from "@/components/ui/Motion";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { LuArrowLeft, LuCheck, LuChevronDown, LuChevronRight, LuDumbbell, LuImage as ImageIcon, LuImagePlus, LuLoaderCircle as Loader2, LuSlidersHorizontal, LuUserPlus, LuUsers, LuX as X, LuPlus, LuX } from "react-icons/lu";
import { useAuth } from "@/components/AuthProvider";
import { Avatar, EmptyState } from "@/components/ui/parts";
import Modal from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { uploadFile, useResource } from "@/lib/api";
import { uid } from "@/lib/id";
import { ACCEPT, validateFiles } from "@/lib/media";
import { PRIVACY_HINT, PRIVACY_LABEL, privacyChoices, privacyOf, type Post, type PostMedia, type PostPrivacy, type TaggedPerson } from "@/lib/posts";
import { FEED_TABS, type FeedType } from "@/lib/api/feed";
import { currentGymId, mediaUrl } from "@/lib/api/http";
import type { FollowPerson } from "@/lib/api/social";
import CommunityFeed from "./CommunityFeed";
import MyPostsList from "./MyPostsList";
import MediaEditor, { VideoPreview, trimLabel, type Trim } from "./MediaEditor";
import TagPeople from "./TagPeople";
import { posts as postsApi } from "@/lib/api/adapters";
import { ApiError } from "@/lib/api/http";
import { refreshResource } from "@/lib/api";
import { Logo, PostCard } from "./PostCard";
import { btnGhost, btnPrimary, card, errorText, hint } from "@/lib/ui";

// a media item in the composer: already-uploaded (no `file`) or newly picked (uploaded when you publish).
// `trim` is the chosen part of a picked video, sent as `trim_start_seconds` / `trim_end_seconds`.
type DraftMedia = PostMedia & { file?: File; trim?: Trim };

// PostPages and older call sites import the card from here.
export { PostCard };

export type PostDraft = {
  text: string; media: PostMedia[]; members: boolean; privacy: PostPrivacy; followerIds: string[];
  /** The gym a personal post is for (`tagged_gym_id`, required on a new personal post). Absent on a gym's own post. */
  taggedGym?: Post["taggedGym"];
  /** People tagged with "Add people" (`tagged_user_ids`), all of them people the author follows. */
  taggedUsers?: TaggedPerson[];
};

const roundOnMedia = "grid h-9 w-9 place-items-center rounded-full bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/70";
const roundOnThumb = "grid h-6 w-6 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80";

/** A chip that opens a short list of choices under it. */
function ChipMenu<T extends string>({ label, icon, tone, open, onToggle, options, value, onPick }: {
  label: string; icon: React.ReactNode; tone: string; open: boolean; onToggle: (open: boolean) => void;
  options: { value: T; label: string; hint?: string }[]; value: T | ""; onPick: (v: T) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onToggle(false); };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open, onToggle]);
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => onToggle(!open)}
        className={`flex h-9 max-w-[220px] items-center gap-1.5 rounded-[10px] px-3 text-[14px] font-semibold ${tone}`}>
        {icon}<span className="truncate">{label}</span><LuChevronDown size={15} className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul role="listbox" aria-label={label} className="absolute left-0 top-full z-10 mt-1.5 max-h-60 w-64 overflow-auto rounded-xl border border-line bg-surface p-1 shadow-xl">
          {options.map((o) => (
            <li key={o.value} role="option" aria-selected={o.value === value}>
              <button type="button" onClick={() => { onPick(o.value); onToggle(false); }}
                className="flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left hover:bg-background">
                <span className="min-w-0 flex-1"><b className="block truncate font-semibold">{o.label}</b>{o.hint && <small className="block text-muted">{o.hint}</small>}</span>
                {o.value === value && <LuCheck size={16} className="mt-0.5 shrink-0 text-primary-ink" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Screen = "compose" | "tag" | "edit" | "gym";
/** The composer's screens slide sideways: forward to the right, back to the left. */
const SLIDE = {
  enter: (dir: number) => ({ x: dir * 48, opacity: 0 }),
  center: { x: 0, opacity: 1, transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] as const } },
  exit: (dir: number) => ({ x: dir * -48, opacity: 0, transition: { duration: 0.14 } }),
};

/**
 * The post composer — used on a gym's wall and on a person's own home feed. Under a personal token the server
 * posts as the person, and only public / followers / private apply (no "members only").
 * `onSave` may return a promise: the dialog then stays open, busy, until it settles, and shows its error.
 */
export function Composer({ editing, onClose, onSave }: { editing: Post | null; onClose: () => void; onSave: (d: PostDraft) => void | Promise<void> }) {
  const { me } = useAuth();
  // the parent remounts this (via `key`) for each open, so initial state is always fresh
  const [text, setText] = useState(editing?.text ?? "");
  const [media, setMedia] = useState<DraftMedia[]>(editing?.media ?? []);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [privacy, setPrivacy] = useState<PostPrivacy>(editing ? privacyOf(editing) : "public");
  const [followerIds, setFollowerIds] = useState<string[]>(editing?.followerIds ?? []);
  // "Only some people" with nobody picked would be a post no follower can see.
  const nobody = privacy === "only_followers" && followerIds.length === 0;
  // A gym may limit a post to its members; a personal profile can't (the API rejects it).
  const tokenGym = currentGymId();
  const asGym = !!tokenGym;
  const choices = privacyChoices(asGym);
  // Every new post is for one of the account's gyms: under a gym token that gym, otherwise the person picks.
  const gyms = me?.accessibleGyms ?? [];
  // With only one gym there is nothing to choose, so it starts chosen.
  const [gymId, setGymId] = useState(tokenGym ?? editing?.taggedGym?.id ?? (gyms.length === 1 ? gyms[0].id : ""));
  const gymName = gyms.find((g) => g.id === gymId)?.name ?? (asGym ? me?.gymName : editing?.taggedGym?.name) ?? "";
  // A personal original post needs its gym; a share and a gym's own post do not.
  const needsGym = !asGym && !editing?.isRepost && !gymId;
  const [tagged, setTagged] = useState<FollowPerson[]>(
    (editing?.taggedUsers ?? []).map((u) => ({ id: u.id, name: u.name, avatarUrl: u.avatarUrl, sub: "", isPrivate: false })));
  const [menu, setMenu] = useState<"privacy" | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // The window's screens: the post itself, then tagging / photo editing slide in over it, and a personal post
  // ends on choosing its gym, where the Post button is. `dir` says which way the slide goes.
  const [screen, setScreen] = useState<{ name: Screen; dir: 1 | -1 }>({ name: "compose", dir: 1 });
  const go = (name: Screen) => setScreen({ name, dir: name === "compose" ? -1 : 1 });
  // A personal original post (new or edited) is for one of the person's gyms, chosen on the last screen.
  const gymStep = !asGym && !editing?.isRepost;
  const [errors, setErrors] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const dragFrom = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const captionRef = useRef<HTMLTextAreaElement>(null);
  const active = media.find((m) => m.id === activeId) ?? media[0];
  const editItem = media.find((m) => m.id === editingId);

  const cleanup = () => media.forEach((m) => m.file && URL.revokeObjectURL(m.url));
  const close = () => { if (busy) return; cleanup(); onClose(); };
  const add = (files: File[]) => {
    const r = validateFiles(files);
    setMedia((m) => [...m, ...r.ok.map(({ id, url, kind, file }) => ({ id, url, kind, file }))]);
    if (r.ok.length) setActiveId(r.ok[0].id);
    setErrors(r.errors);
  };
  const remove = (m: DraftMedia) => { if (m.file) URL.revokeObjectURL(m.url); setMedia((x) => x.filter((y) => y.id !== m.id)); };
  const drop = (to: number) => {
    const from = dragFrom.current; dragFrom.current = null;
    if (from === null || from === to) return;
    setMedia((m) => { const n = [...m]; n.splice(to, 0, n.splice(from, 1)[0]); return n; });
  };
  const edited = (m: DraftMedia, next: Partial<DraftMedia>) => {
    if (next.url && m.file) URL.revokeObjectURL(m.url);
    setMedia((x) => x.map((y) => (y.id === m.id ? { ...y, ...next } : y)));
    go("compose");
  };
  const editMedia = (id: string) => { setEditingId(id); go("edit"); };
  // A post may be text-only or media-only (like Facebook) — never empty.
  // …except a share, whose content is the original post: its commentary may be left blank.
  const hasContent = text.trim().length > 0 || media.length > 0 || !!editing?.isRepost;
  const canNext = hasContent && !busy && !nobody;
  const canPublish = canNext && !needsGym;

  // Tagging and photo editing take their own Escape (see SubDialog); here it steps back from the gym screen.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    if (menu) setMenu(null);
    else if (screen.name === "gym") { if (!busy) go("compose"); }
    else close();
  });
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const h = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", h);
    return () => { window.removeEventListener("keydown", h); prev?.focus?.(); };
  }, []);
  // The caption grows with its text instead of scrolling. A ref callback, so it is sized again when the
  // compose screen comes back from tagging or editing (it remounts).
  const sizeCaption = (el: HTMLTextAreaElement | null) => {
    captionRef.current = el;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };

  const publish = async () => {
    setBusy(true); setErrors([]);
    try {
      // Keep the File on each item: the post is created as multipart and the server stores the binary.
      // Previously only the local preview URL survived, so nothing was ever uploaded.
      const final: PostMedia[] = [];
      for (const m of media) {
        if (m.file) {
          const up = await uploadFile(m.file);
          final.push({ id: m.id, kind: m.kind, url: up.url, file: up.file, trim: m.trim });
        } else {
          final.push({ id: m.id, kind: m.kind, url: m.url });
        }
      }
      await onSave({
        text: text.trim(), media: final, members: privacy === "members_only", privacy, followerIds: privacy === "only_followers" ? followerIds : [],
        ...(asGym ? {} : { taggedGym: gymId ? { id: gymId, name: gymName, avatarUrl: mediaUrl(gyms.find((g) => g.id === gymId)?.avatarUrl) } : editing?.taggedGym }),
        // On an edit the list replaces the old one, so an emptied list is sent too.
        ...(tagged.length || editing?.taggedUsers?.length ? { taggedUsers: tagged.map((p) => ({ id: p.id, name: p.name, avatarUrl: p.avatarUrl })) } : {}),
      });
      // Only now: if saving failed, the previews are still needed for another try.
      cleanup();
    } catch (e) { setErrors([e instanceof ApiError ? e.message : (e as Error).message || "Couldn't publish that post."]); setBusy(false); }
  };

  const title = editing ? (editing.isRepost ? "Edit share" : "Edit post") : "Create post";
  const name = asGym ? gymName || "Your gym" : me?.name || "You";
  const pickFiles = () => fileRef.current?.click();
  const dropFiles = { onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(true); }, onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(false); add([...e.dataTransfer.files]); } };

  const postButton = (
    <MotionButton className={`${btnPrimary} min-w-[100px]`} disabled={!canPublish} onClick={publish}>
      {busy ? <><Loader2 size={16} className="animate-spin" />{editing ? "Saving…" : "Posting…"}</> : editing ? "Save" : "Post"}
    </MotionButton>
  );
  const errorLine = errors.length > 0 && <p className={errorText}>{errors.join(" · ")}</p>;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }}
      className="fixed inset-0 z-40 grid place-items-center bg-[rgba(73,84,114,.5)] p-5"
      onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <motion.div role="dialog" aria-modal aria-label={title}
        initial={{ opacity: 0, y: 24, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 420, damping: 32 }}
        className="flex max-h-[92vh] w-[560px] max-w-full flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl">
        <AnimatePresence mode="wait" initial={false} custom={screen.dir}>
          <motion.div key={screen.name === "edit" ? `edit-${editingId}` : screen.name} custom={screen.dir} variants={SLIDE} initial="enter" animate="center" exit="exit"
            className="flex min-h-0 flex-1 flex-col">
            {screen.name === "tag" ? (
              <TagPeople value={tagged} onChange={setTagged} onClose={() => go("compose")} />
            ) : screen.name === "edit" && editItem?.file ? (
              <MediaEditor item={{ kind: editItem.kind, url: editItem.url, file: editItem.file, trim: editItem.trim }} onCancel={() => go("compose")}
                onImage={({ url, file }) => edited(editItem, { url, file })} onTrim={(trim) => edited(editItem, { trim })} />
            ) : screen.name === "gym" ? (<>
              <div className="flex items-center gap-2 border-b border-line px-3 py-3">
                <button onClick={() => go("compose")} disabled={busy} aria-label="Back" title="Back" className="grid h-9 w-9 place-items-center rounded-full text-foreground hover:bg-background disabled:opacity-45"><LuArrowLeft size={20} /></button>
                <h2 className="flex-1 text-[19px] font-bold">Choose gym</h2>
                <button onClick={close} disabled={busy} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full text-foreground hover:bg-background disabled:opacity-45"><X size={22} /></button>
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 pb-4 pt-3.5">
                {gyms.length === 0 ? (
                  <div className="rounded-xl bg-background px-4 py-6 text-center">
                    <LuDumbbell size={22} className="mx-auto mb-1.5 text-muted" />
                    <p className="text-muted">Posts are shared with a gym, and you aren&apos;t part of one yet.</p>
                    <Link href="/gyms" className="mt-2 inline-block font-semibold text-primary-ink underline">Join a gym to post</Link>
                  </div>
                ) : (<>
                  <p className="text-muted">Which gym is this post for?</p>
                  <ul role="radiogroup" aria-label="Gym" className="grid gap-1.5">
                    {gyms.map((g) => {
                      const on = g.id === gymId;
                      return (
                        <li key={g.id}>
                          <button type="button" role="radio" aria-checked={on} disabled={busy} onClick={() => setGymId(g.id)}
                            className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-60 ${on ? "border-primary bg-primary-50" : "border-line hover:bg-background"}`}>
                            <Avatar name={g.name} size={40} src={mediaUrl(g.avatarUrl) || undefined} />
                            <span className="min-w-0 flex-1">
                              <b className="block truncate">{g.name}</b>
                              <span className="block truncate text-[13px] text-muted">{g.isOwner ? "Owner" : g.role || "Member"}</span>
                            </span>
                            <span aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 ${on ? "border-primary-600 bg-primary text-on-primary" : "border-line"}`}>
                              {on && <LuCheck size={12} strokeWidth={3} />}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>)}
                {errorLine}
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3">
                <button onClick={() => go("compose")} disabled={busy} className={btnGhost}><LuArrowLeft size={17} />Back</button>
                {postButton}
              </div>
            </>) : (<>
              <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
                <h2 className="text-[19px] font-bold">{title}</h2>
                <button onClick={close} disabled={busy} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full text-foreground hover:bg-background disabled:opacity-45"><X size={22} /></button>
              </div>

              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 pb-4 pt-3.5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="mr-1 flex min-w-0 items-center gap-2.5">
                    {asGym ? <Logo size={40} /> : <Avatar name={name} size={40} src={mediaUrl(me?.avatarUrl) || undefined} />}
                    <b className="truncate text-[16px]">{name}</b>
                  </div>
                  <ChipMenu label={PRIVACY_LABEL[privacy]} icon={<LuUsers size={16} />} tone="bg-background text-foreground hover:bg-line"
                    open={menu === "privacy"} onToggle={(o) => setMenu(o ? "privacy" : null)} value={privacy} onPick={setPrivacy}
                    options={(choices.includes(privacy) ? choices : [...choices, privacy]).map((p) => ({ value: p, label: PRIVACY_LABEL[p], hint: PRIVACY_HINT[p] }))} />
                  {asGym && (
                    <span className="flex h-9 max-w-[220px] items-center gap-1.5 rounded-[10px] bg-primary-50 px-3 text-[14px] font-semibold text-primary-ink">
                      <LuDumbbell size={16} className="shrink-0" /><span className="truncate">{gymName || "This gym"}</span>
                    </span>
                  )}
                </div>

                <textarea ref={sizeCaption} autoFocus={screen.dir === 1} rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a caption…" aria-label="Caption"
                  className="max-h-[40vh] w-full resize-none bg-transparent px-1 text-[16px] outline-none placeholder:text-muted" />

                {!editing?.isRepost && <input ref={fileRef} type="file" multiple hidden accept={ACCEPT} onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ""; }} />}
                {!editing?.isRepost && (active ? (
                  <div {...dropFiles} className={`relative overflow-hidden rounded-2xl bg-neutral-900 ${over ? "ring-3 ring-primary" : ""}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {active.kind === "image" ? <img src={active.url} alt="" className="max-h-[420px] min-h-[200px] w-full object-cover" />
                      : <VideoPreview url={active.url} trim={active.trim} className="max-h-[420px] min-h-[200px] w-full object-cover" />}
                    {active.trim && <span className="absolute left-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-[12px] font-semibold text-white">Trimmed {trimLabel(active.trim)}</span>}
                    <button aria-label="Remove" onClick={() => remove(active)} className={`${roundOnMedia} absolute right-3 top-3`}><X size={18} /></button>
                    <div className="absolute bottom-3 left-3 flex gap-2">
                      {active.file && <button aria-label={active.kind === "image" ? "Edit photo" : "Trim video"} title={active.kind === "image" ? "Edit photo" : "Trim video"} onClick={() => editMedia(active.id)} className={roundOnMedia}><LuSlidersHorizontal size={18} /></button>}
                      <button aria-label="Add photos or videos" title="Add photos or videos" onClick={pickFiles} className={roundOnMedia}><LuImagePlus size={18} /></button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={pickFiles} {...dropFiles}
                    className={`rounded-2xl border-[1.5px] border-dashed p-[18px] text-center text-muted ${over ? "border-primary bg-primary-50" : "border-[#c6c9dc] bg-background"}`}>
                    <LuImagePlus size={22} className="mx-auto mb-1" />
                    <b className="text-primary-ink">Add photos / videos</b> or drag &amp; drop
                    <small className="mt-1 block">JPG, JPEG, PNG, WebP up to 10 MB · MP4, MOV up to 200 MB</small>
                  </button>
                ))}
                {media.length > 1 && (
                  <div>
                    <ul aria-label="Photos and videos" className="flex gap-2 overflow-x-auto pb-1">
                      {media.map((m, i) => (
                        <li key={m.id} draggable onDragStart={() => (dragFrom.current = i)} onDragOver={(e) => e.preventDefault()} onDrop={() => drop(i)}
                          className={`relative h-[76px] w-[76px] shrink-0 cursor-grab overflow-hidden rounded-xl bg-neutral-800 ${m.id === active?.id ? "ring-3 ring-primary ring-offset-1" : ""}`}>
                          <button aria-label={`Show item ${i + 1}`} onClick={() => setActiveId(m.id)} className="block h-full w-full">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            {m.kind === "image" ? <img src={m.url} alt="" className="h-full w-full object-cover" /> : <video src={m.url} muted preload="metadata" className="h-full w-full object-cover" />}
                          </button>
                          <span className="pointer-events-none absolute left-1 top-1 rounded-full bg-black/65 px-1.5 text-[11px] font-bold text-white">{i + 1}</span>
                          <button aria-label={`Remove item ${i + 1}`} onClick={() => remove(m)} className={`${roundOnThumb} absolute right-1 top-1`}><X size={12} /></button>
                          {m.file && <button aria-label={m.kind === "image" ? `Edit photo ${i + 1}` : `Trim video ${i + 1}`} onClick={() => editMedia(m.id)} className={`${roundOnThumb} absolute bottom-1 left-1`}><LuSlidersHorizontal size={12} /></button>}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-xs text-muted">Drag to reorder — this is the order people will see. Each file gets its own link.</p>
                  </div>
                )}

                {privacy === "only_followers" && (
                  <div className="rounded-xl bg-background p-3">
                    <FollowerPicker compact title="Who will see it" value={followerIds} onChange={setFollowerIds} disabled={busy} />
                    {nobody && <p className={hint}>Pick at least one follower.</p>}
                  </div>
                )}

                {tagged.length > 0 && (
                  <ul aria-label="Tagged people" className="flex flex-wrap items-center gap-1.5">
                    <li className="text-[13px] text-muted">With</li>
                    {tagged.map((p) => (
                      <li key={p.id} className="flex items-center gap-1.5 rounded-full bg-background py-1 pl-1 pr-2 text-[13px] font-semibold">
                        <Avatar name={p.name} size={22} src={mediaUrl(p.avatarUrl) || undefined} />
                        {p.name}
                        <button aria-label={`Remove ${p.name}`} onClick={() => setTagged((l) => l.filter((x) => x.id !== p.id))} className="rounded-full p-0.5 text-muted hover:bg-line hover:text-foreground"><X size={13} /></button>
                      </li>
                    ))}
                  </ul>
                )}
                {errorLine}
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3">
                <button onClick={() => go("tag")} disabled={busy} aria-label="Add people" title="Add people"
                  className="relative grid h-10 w-10 place-items-center rounded-full bg-background text-foreground hover:bg-line disabled:opacity-45">
                  <LuUserPlus size={19} />
                  {tagged.length > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] font-bold text-on-primary">{tagged.length}</span>}
                </button>
                {gymStep
                  ? <MotionButton className={`${btnPrimary} min-w-[100px]`} disabled={!canNext} onClick={() => go("gym")}>Next<LuChevronRight size={17} /></MotionButton>
                  : postButton}
              </div>
            </>)}
          </motion.div>
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}

/** Our gym's own wall first, then the wider feed: everyone followed, the gyms we belong to, and public posts. */
type Tab = "wall" | FeedType;
const TABS: { key: Tab; label: string }[] = [{ key: "wall", label: "Our gym" }, ...FEED_TABS.map(({ key, label }) => ({ key, label }))];

export default function Feed() {
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>("wall");
  const [posts, setPosts, ready] = useResource<Post>("posts");
  const [composer, setComposer] = useState<{ key: number; editing: Post | null } | null>(null);
  const [deleting, setDeleting] = useState<Post | null>(null);
  const toast = useToast();
  const canPost = can("Edit studio information");
  // pinned first, then newest first
  const sorted = [...posts].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt));
  const openComposer = (editing: Post | null = null) => setComposer({ key: Date.now(), editing });
  // infinite scroll: reveal 5 more posts whenever the sentinel below the feed scrolls into view
  const [shown, setShown] = useState(5);
  const sentinel = useRef<HTMLDivElement>(null);
  const hasMore = shown < sorted.length;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore) return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) setShown((n) => n + 5); }, { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, shown]);
  const change = (p: Post) => setPosts((l) => l.map((x) => (x.id === p.id ? p : x)));

  // Filters on our own wall. The default (everything, any audience) is the cached wall above; anything else
  // is asked of `GET /posts/my/`, which filters server-side and also returns followers-only and private posts.
  const [kind, setKind] = useState<"all" | "posts" | "shares">("all");
  const [audience, setAudience] = useState<PostPrivacy | "any">("any");
  const [version, setVersion] = useState(0);
  const filtered = kind !== "all" || audience !== "any";
  /** A filtered row may not be in the cached wall at all, so its edit/delete go straight to the API. */
  const direct = async (work: () => Promise<unknown>, done: string, failed: string) => {
    try {
      await work();
      toast(done);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : failed);
    }
    setVersion((v) => v + 1);
    void refreshResource("posts");
  };

  return (
    <section>
      <div role="tablist" aria-label="Feed" className={`${card} mb-4 flex gap-1 overflow-x-auto p-1.5`}>
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
            className={`whitespace-nowrap rounded-lg px-3.5 py-2 font-semibold ${tab === t.key ? "bg-primary-50 text-primary-ink" : "text-muted hover:bg-background hover:text-foreground"}`}>{t.label}</button>
        ))}
      </div>

      {tab !== "wall" ? <CommunityFeed key={tab} feedType={tab} /> : (<>
      {canPost && (
        <div className={`${card} grid grid-cols-[44px_minmax(0,1fr)] gap-3 p-4`}>
          <Logo />
          <div className="flex flex-col gap-2.5">
            <button onClick={() => openComposer()} className="w-full rounded-[10px] border border-line bg-background px-3.5 py-3 text-left text-muted">Share an update from your gym…</button>
            <div className="flex flex-wrap justify-between gap-2.5">
              <MotionButton className={btnGhost} onClick={() => openComposer()}><ImageIcon size={17} />Photo / Video</MotionButton>
              <MotionButton className={btnPrimary} onClick={() => openComposer()}><LuPlus size={17} />Create Post</MotionButton>
            </div>
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
          {([["all", "All"], ["posts", "Posts"], ["shares", "Shares"]] as const).map(([k, text]) => (
            <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}
              className={`rounded-full px-3.5 py-1.5 text-[14px] font-semibold ${kind === k ? "bg-primary text-on-primary" : "bg-surface text-muted ring-1 ring-line hover:text-foreground"}`}>{text}</button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-[14px] text-muted">
          <span>Audience</span>
          <select aria-label="Filter by audience" value={audience} onChange={(e) => setAudience(e.target.value as PostPrivacy | "any")} className="rounded-[10px] border border-line bg-surface px-2.5 py-1.5 text-foreground">
            <option value="any">Any</option>
            {privacyChoices(!!currentGymId()).map((v) => <option key={v} value={v}>{PRIVACY_LABEL[v]}</option>)}
          </select>
        </label>
      </div>

      {filtered ? (
        <MyPostsList kind={kind} privacy={audience} version={version}
          onEdit={canPost ? (p) => openComposer(p) : undefined} onDelete={canPost ? (p) => setDeleting(p) : undefined} />
      ) : (<>
      {!ready && <div className={`${card} mt-4 h-40 animate-pulse`} />}
      {ready && sorted.length === 0 && <div className={`${card} mt-4 p-10 text-center text-muted`}><EmptyState icon={LuNewspaper} title="No posts yet" hint="Share your first update." /></div>}
      {sorted.slice(0, shown).map((p, i) => <Reveal key={p.id} index={i % 5}><PostCard post={p} onChange={change} onEdit={() => openComposer(p)} onDelete={() => setDeleting(p)} /></Reveal>)}
      {hasMore && <div ref={sentinel} className="mt-4 h-16 animate-pulse rounded-xl border border-line bg-surface" aria-label="Loading more posts" />}
      {ready && sorted.length > 5 && !hasMore && <p className="mt-6 text-center text-sm text-muted">You&apos;re all caught up</p>}
      </>)}
      </>)}

      {composer && (
        <Composer key={composer.key} editing={composer.editing} onClose={() => setComposer(null)}
          onSave={(d) => {
            const editing = composer.editing;
            if (editing && filtered) void direct(() => postsApi.update({ ...editing, ...d }), "Post updated", "Couldn't save that post.");
            else if (editing) setPosts((l) => l.map((x) => (x.id === editing.id ? { ...x, ...d } : x)));
            else setPosts((l) => [{ id: uid(), ...d, pinned: false, createdAt: new Date().toISOString(), likes: 0, likedBy: [], comments: [] }, ...l]);
            setComposer(null);
            if (!(editing && filtered)) toast(editing ? "Post updated" : "Post published");
            if (!editing && filtered) setVersion((v) => v + 1);
          }} />
      )}

      <Modal open={!!deleting} title="Delete post?" onClose={() => setDeleting(null)}
        footer={<><MotionButton className={btnGhost} onClick={() => setDeleting(null)}><LuX size={17} />Cancel</MotionButton>
          <button className="rounded-[10px] bg-bad px-4 py-2 font-semibold text-white" onClick={() => {
            const gone = deleting;
            setDeleting(null);
            if (!gone) return;
            if (filtered) return void direct(() => postsApi.remove(gone.id), "Post deleted", "Couldn't delete that post.");
            setPosts((l) => l.filter((x) => x.id !== gone.id)); toast("Post deleted");
          }}>Delete</button></>}>
        <p>This post, its likes and comments will be removed.</p>
      </Modal>
    </section>
  );
}
