"use client";

/**
 * Notification preferences — `GET/PATCH /notifications/preferences/`.
 *
 * One switch per kind of activity and channel (in the app, push, email). They belong to the person, so they
 * are the same whichever gym is open. Each switch saves on change.
 */
import { useEffect, useState } from "react";
import { LuBell } from "react-icons/lu";
import { useToast } from "@/components/ui/Toast";
import { ApiError } from "@/lib/api/http";
import { PREF_CATEGORIES, PREF_CHANNELS, notificationPreferences, prefDefault, setNotificationPreference, type NotificationPreference, type PrefCategory, type PrefChannel } from "@/lib/api/notifications";
import { card, hint } from "@/lib/ui";

const CATEGORY: Record<PrefCategory, { title: string; hint: string }> = {
  post_activity: { title: "Posts", hint: "Likes, reactions, comments and replies on what you post." },
  follows: { title: "Follows", hint: "New followers and follow requests." },
  mentions: { title: "Mentions", hint: "When someone asks to mention you in a post." },
  assignments: { title: "Workouts and diet plans", hint: "When a gym gives you a routine or a diet plan." },
  gym_activity: { title: "Gyms", hint: "Invitations, and requests to join and their answers." },
  system: { title: "Manygym", hint: "Announcements and account notices." },
};
const CHANNEL: Record<PrefChannel, string> = { in_app: "In app", push: "Push", email: "Email" };
const keyOf = (c: PrefCategory, ch: PrefChannel) => `${c}:${ch}`;

export default function NotificationSettings() {
  const toast = useToast();
  const [prefs, setPrefs] = useState<Record<string, boolean> | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState("");

  useEffect(() => {
    let live = true;
    notificationPreferences()
      .then((rows) => { if (live) setPrefs(Object.fromEntries(rows.map((p) => [keyOf(p.category, p.channel), p.enabled]))); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  if (failed) {
    return (
      <section className={`${card} p-6`}>
        <h2 className="text-lg font-bold">Notifications</h2>
        <p className="mt-1 text-muted">Couldn&apos;t load your notification settings.</p>
      </section>
    );
  }
  if (!prefs) return <section className={`${card} h-[420px] animate-pulse`} />;

  const isOn = (c: PrefCategory, ch: PrefChannel) => prefs[keyOf(c, ch)] ?? prefDefault(ch);
  const toggle = async (category: PrefCategory, channel: PrefChannel) => {
    const k = keyOf(category, channel);
    const next: NotificationPreference = { category, channel, enabled: !isOn(category, channel) };
    setSaving(k);
    setPrefs((p) => ({ ...p, [k]: next.enabled })); // show it straight away
    try {
      const saved = await setNotificationPreference(next);
      setPrefs((p) => ({ ...p, [k]: saved.enabled }));
    } catch (e) {
      setPrefs((p) => ({ ...p, [k]: !next.enabled }));
      toast(e instanceof ApiError && e.status !== 0 ? e.message : "Couldn't save that setting.");
    } finally {
      setSaving("");
    }
  };

  return (
    <section className={`${card} p-6`}>
      <h2 className="flex items-center gap-2 text-lg font-bold"><LuBell size={18} />Notifications</h2>
      <p className={hint}>Choose what you hear about and where. Changes save as you make them.</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[420px] border-collapse">
          <thead>
            <tr className="text-xs font-semibold text-muted">
              <th scope="col" className="py-2 text-left font-semibold">Activity</th>
              {PREF_CHANNELS.map((ch) => <th key={ch} scope="col" className="w-[72px] py-2 text-center font-semibold">{CHANNEL[ch]}</th>)}
            </tr>
          </thead>
          <tbody>
            {PREF_CATEGORIES.map((c) => (
              <tr key={c} className="border-t border-line">
                <th scope="row" className="py-3 pr-3 text-left font-normal">
                  <span className="block font-semibold">{CATEGORY[c].title}</span>
                  <span className="block text-xs text-muted">{CATEGORY[c].hint}</span>
                </th>
                {PREF_CHANNELS.map((ch) => {
                  const on = isOn(c, ch);
                  return (
                    <td key={ch} className="py-3 text-center">
                      <button
                        id={`notify-${c}-${ch}`} type="button" role="switch" aria-checked={on} aria-label={`${CATEGORY[c].title}: ${CHANNEL[ch]}`}
                        disabled={saving === keyOf(c, ch)} onClick={() => void toggle(c, ch)}
                        className={`relative inline-block h-6 w-11 rounded-full align-middle transition-colors disabled:opacity-50 ${on ? "bg-primary" : "bg-line"}`}
                      >
                        <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-[#fff] shadow transition-transform ${on ? "translate-x-5" : ""}`} />
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted">Push also needs to be turned on for this browser, from the bell at the top of the page.</p>
    </section>
  );
}
