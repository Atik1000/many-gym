"use client";

/**
 * The Mute sheet for one person: two independent switches, Posts and Moments.
 *
 * Feeds and the moments tray refresh when the sheet closes. Each switch saves on its own (`PATCH /users/{id}/mute/` with just that field) and both are then set from
 * the server's answer; a refused change goes back to where it was. Nothing is sent to the other person.
 */
import { useEffect, useRef, useState } from "react";
import Switch from "@/components/settings/Switch";
import Modal from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { ApiError } from "@/lib/api/http";
import { announceMute, getMute, setMute, type MuteSettings } from "@/lib/api/mute";
import { hint } from "@/lib/ui";

const ROWS: { key: keyof MuteSettings; title: string; about: string }[] = [
  { key: "posts", title: "Posts", about: "Their posts, shares of those posts, and moments that share them stay out of your feed." },
  { key: "moments", title: "Moments", about: "Their moments stay out of your moments tray." },
];

export default function MuteSheet({ userId, name, open, onClose }: { userId: string; name: string; open: boolean; onClose: () => void }) {
  const toast = useToast();
  /** Tagged with the person it belongs to, so one person's switches never show for another. */
  const [loaded, setLoaded] = useState<{ userId: string; settings: MuteSettings | null; failed: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState<keyof MuteSettings | null>(null);
  const current = loaded?.userId === userId ? loaded : null;

  useEffect(() => {
    if (!open) return;
    let live = true;
    getMute(userId)
      .then((settings) => live && setLoaded({ userId, settings, failed: false }))
      .catch(() => live && setLoaded({ userId, settings: null, failed: true }));
    return () => { live = false; };
  }, [open, userId, attempt]);

  // Feeds are refreshed once, when the sheet closes, with whatever was last saved.
  const dirty = useRef<MuteSettings | null>(null);
  const close = () => {
    if (dirty.current) announceMute({ userId, settings: dirty.current });
    dirty.current = null;
    onClose();
  };

  const change = async (key: keyof MuteSettings, value: boolean) => {
    const before = current?.settings;
    if (!before) return;
    setSaving(key);
    setLoaded({ userId, settings: { ...before, [key]: value }, failed: false });
    try {
      const saved = await setMute(userId, { [key]: value });
      setLoaded({ userId, settings: saved, failed: false });
      dirty.current = saved;
      toast(`${ROWS.find((r) => r.key === key)!.title} from ${name} ${saved[key] ? "muted" : "unmuted"}`);
    } catch (e) {
      setLoaded({ userId, settings: before, failed: false });
      toast(e instanceof ApiError && e.status === 404 ? "That account is no longer available." : e instanceof ApiError ? e.message : "Couldn't save that. Try again.");
    } finally {
      setSaving(null);
    }
  };

  return (
    <Modal open={open} title={`Mute ${name}`} onClose={close}>
      {!current ? (
        <div className="h-[120px] animate-pulse rounded-xl bg-background" />
      ) : !current.settings ? (
        <p className="text-muted">Couldn&apos;t load your mute settings. <button className="font-semibold text-primary-ink" onClick={() => { setLoaded(null); setAttempt((n) => n + 1); }}>Try again</button></p>
      ) : (
        <div className="divide-y divide-line">
          {ROWS.map((r) => (
            <Switch key={r.key} id={`mute-${r.key}`} title={r.title} hint={r.about} checked={current.settings![r.key]} disabled={saving !== null} onChange={(v) => void change(r.key, v)} />
          ))}
        </div>
      )}
      <p className={hint}>Manygym won&apos;t let them know you muted them. Muting doesn&apos;t unfollow them.</p>
    </Modal>
  );
}
