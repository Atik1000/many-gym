"use client";

/**
 * A person's home when they aren't running a gym: moments across the top, the composer and the "For you" feed,
 * with their gyms in a narrow column beside it. The feed is everyone they follow, the gyms they belong to, and
 * public posts. No tabs or search box here: the top bar has Search, and the Studio
 * still offers the other feeds next to a gym's own wall.
 */
import { useState } from "react";
import { LuImage } from "react-icons/lu";
import CommunityFeed from "@/components/studio/CommunityFeed";
import { Composer, type PostDraft } from "@/components/studio/Feed";
import { ConfirmModal } from "@/components/ui/parts";
import MyGymsCard from "./MyGymsCard";
import { useToast } from "@/components/ui/Toast";
import { posts as postsApi } from "@/lib/api/adapters";
import { ApiError } from "@/lib/api/http";
import type { Post } from "@/lib/posts";
import Stories from "@/components/studio/Stories";
import { useAuth } from "@/components/AuthProvider";
import { btnGhost, card } from "@/lib/ui";

export default function PersonalFeed() {
  const { user } = useAuth();
  const toast = useToast();
  // Composer: `null` closed; `editing` null for a new post.
  const [composer, setComposer] = useState<{ key: number; editing: Post | null } | null>(null);
  // What this person published (or edited) here, shown at the top of the feed right away.
  const [mine, setMine] = useState<Post[]>([]);
  const [deleting, setDeleting] = useState<Post | null>(null);
  const open = (editing: Post | null = null) => setComposer({ key: Date.now(), editing });

  /** `POST /posts/` (or PATCH when editing) under the personal token — the server posts as this person. */
  const save = async (d: PostDraft) => {
    const editing = composer?.editing ?? null;
    const draft: Post = editing
      ? { ...editing, ...d }
      : { id: "", ...d, pinned: false, createdAt: new Date().toISOString(), likes: 0, likedBy: [], comments: [] };
    const saved = editing ? await postsApi.update(draft) : await postsApi.create(draft);
    setMine((l) => (editing ? l.map((p) => (p.id === saved.id ? saved : p)) : [saved, ...l]));
    setComposer(null);
    toast(editing ? "Post updated" : "Post published");
  };

  const remove = async () => {
    const gone = deleting;
    setDeleting(null);
    if (!gone) return;
    try {
      await postsApi.remove(gone.id);
      setMine((l) => l.filter((p) => p.id !== gone.id));
      toast("Post deleted");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't delete that post.");
    }
  };
  return (
    // The feed is the page's centre column; My Gyms sits in the space to its right (beside it on narrower screens).
    <div className="mx-auto grid max-w-[1240px] items-start gap-3 lg:grid-cols-[minmax(0,1fr)_260px] xl:grid-cols-[minmax(0,1fr)_minmax(0,680px)_minmax(0,1fr)]">
      <div className="grid min-w-0 gap-3 xl:col-start-2">
        <Stories />
        {user && (
          // The text box starts right at the card's left edge (no avatar gutter), per the design.
          <section className={`${card} flex items-center gap-2.5 p-3`} aria-label="Create a post">
            <button type="button" onClick={() => open()} className="min-w-0 flex-1 rounded-[10px] bg-background px-3.5 py-2.5 text-left text-muted hover:bg-line/60">
              Share anything..
            </button>
            <button type="button" className={`${btnGhost} shrink-0`} onClick={() => open()}><LuImage size={17} />Photo / Video</button>
          </section>
        )}

        <section>
          <CommunityFeed feedType="all" searchable={false} top={mine} onTopChange={(n) => setMine((l) => l.map((p) => (p.id === n.id ? n : p)))} onTopEdit={(p) => open(p)} onTopDelete={setDeleting} />
        </section>
      </div>
      <aside className="hidden w-full lg:sticky lg:top-[72px] lg:block xl:col-start-3 xl:max-w-[280px]">
        <MyGymsCard />
      </aside>

      {composer && <Composer key={composer.key} editing={composer.editing} onClose={() => setComposer(null)} onSave={save} />}
      <ConfirmModal open={!!deleting} title="Delete post?" onClose={() => setDeleting(null)} onConfirm={() => void remove()}
        body={<>This post, its reactions and comments will be removed for everyone.</>} />
    </div>
  );
}
