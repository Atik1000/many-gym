"use client";

/**
 * "My Routine": the workout plan and diet plan a person's gym has given them, one gym at a time, one weekday
 * at a time. No page title (per the design); the tabs lead.
 *
 * Diet comes from `GET /me/diet-plans/`. Workout has no endpoint for the signed-in person yet: routines are
 * only readable gym-side (`/members/{member_id}/routines/`), so that tab says so honestly instead of guessing.
 */
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { LuCheck, LuChevronDown, LuDumbbell, LuUtensils } from "react-icons/lu";
import type { IconType } from "react-icons";
import { useAuth } from "@/components/AuthProvider";
import { problemsOf } from "@/components/diet/problems";
import { Avatar, EmptyState } from "@/components/ui/parts";
import * as diet from "@/lib/api/diet-plans";
import { card } from "@/lib/ui";

type Tab = "workout" | "diet";
const TABS: { key: Tab; label: string; icon: IconType }[] = [
  { key: "workout", label: "Workout Plan", icon: LuDumbbell },
  { key: "diet", label: "Diet Plan", icon: LuUtensils },
];
const todayDow = () => ((new Date().getDay() + 6) % 7) + 1; // 1 = Monday … 7 = Sunday

type GymOption = { id: string; name: string };

/** The gym picker on the right: the person's gyms, with a check on the chosen one. */
function GymPicker({ gyms, value, onPick }: { gyms: GymOption[]; value: string; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", esc); };
  }, [open]);
  const current = gyms.find((g) => g.id === value);
  return (
    <div ref={ref} className="relative">
      <span className="mb-1 block text-[12px] font-semibold text-muted">Gym</span>
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)} disabled={!gyms.length}
        className="flex h-10 w-60 max-w-full items-center gap-2 rounded-[10px] border border-line bg-surface px-3 text-left text-[14px] font-semibold hover:border-foreground/25 disabled:opacity-60">
        <LuDumbbell size={16} className="shrink-0 text-primary-ink" />
        <span className="min-w-0 flex-1 truncate">{current?.name ?? "No gym"}</span>
        <LuChevronDown size={16} className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul role="listbox" aria-label="Gym" className="absolute right-0 top-full z-20 mt-1.5 w-64 rounded-xl border border-line bg-surface p-1 shadow-xl">
          {gyms.map((g) => (
            <li key={g.id} role="option" aria-selected={g.id === value}>
              <button type="button" onClick={() => { onPick(g.id); setOpen(false); }}
                className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[14px] hover:bg-background ${g.id === value ? "bg-primary-50 font-semibold" : ""}`}>
                <span className="min-w-0 flex-1 truncate">{g.name}</span>
                {g.id === value && <LuCheck size={16} className="shrink-0 text-primary-ink" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Mon … Sun; the chosen day is green. Days with nothing planned are dimmed. */
function DayStrip({ value, onPick, has }: { value: number; onPick: (d: number) => void; has?: (d: number) => boolean }) {
  return (
    <div role="group" aria-label="Day" className="grid grid-cols-7 gap-1.5">
      {diet.WEEKDAYS.map((w, i) => {
        const d = i + 1;
        const on = d === value;
        return (
          <button key={w} type="button" aria-pressed={on} onClick={() => onPick(d)}
            className={`rounded-[10px] border py-2 text-[14px] font-semibold ${on ? "border-primary bg-primary text-on-primary" : "border-line bg-surface hover:bg-background"} ${has && !has(d) && !on ? "text-muted" : ""}`}>
            {w.slice(0, 3)}{d === todayDow() && <span className="sr-only"> (today)</span>}
          </button>
        );
      })}
    </div>
  );
}

function AssignedBy({ name }: { name: string | null }) {
  if (!name) return null;
  return (
    <aside className={`${card} flex items-center gap-3 p-4`}>
      <Avatar name={name} size={44} />
      <span className="min-w-0">
        <span className="block text-[12px] text-muted">Assigned by</span>
        <b className="block truncate">{name}</b>
      </span>
    </aside>
  );
}

const portion = (i: diet.MealItem) => [diet.fmtNum(i.serving_quantity), i.serving_unit].filter(Boolean).join(" ");

/** The diet tab: the chosen gym's current plan, one weekday as a table of meals. */
function DietTab({ gymId, rows, error }: { gymId: string; rows: diet.Assignment[] | null; error: string }) {
  const [dow, setDow] = useState(todayDow());
  if (error) return <p className={`${card} p-6 text-center text-bad`}>{error}</p>;
  if (!rows) return <div className={`${card} h-72 animate-pulse`} />;
  const plan = rows.find((a) => a.gym_id === gymId && a.is_active) ?? rows.find((a) => a.gym_id === gymId);
  if (!plan) {
    return (
      <section className={`${card} p-8`}>
        <EmptyState icon={LuUtensils} title="No diet plan from this gym yet" hint="When your coach assigns you a diet plan, it shows up here." />
      </section>
    );
  }
  const byDow = new Map(plan.days.map((d) => [d.day_of_week, d]));
  const day = byDow.get(dow);
  const meals = day?.meals ?? [];
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_240px]">
      <section className={`${card} p-4`}>
        <DayStrip value={dow} onPick={setDow} has={(d) => !!byDow.get(d)?.meals.length} />
        <div className="mt-4 flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-[22px] font-bold leading-tight">{diet.dayName(dow)} Meal Plan</h2>
            <p className="text-muted">{meals.length} meal{meals.length === 1 ? "" : "s"} · {plan.diet_plan_name}</p>
          </div>
          <span aria-hidden className="grid h-20 w-32 shrink-0 place-items-center rounded-xl bg-primary-50 text-primary-ink"><LuUtensils size={30} /></span>
        </div>
        {plan.notes && <p className="mt-3 rounded-xl bg-background px-4 py-2.5 text-[13px]"><b>Coach&apos;s note:</b> {plan.notes}</p>}
        {meals.length === 0 ? (
          <p className="mt-4 rounded-xl bg-background px-4 py-8 text-center text-muted">No meals on {diet.dayName(dow)}.</p>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[520px] text-left text-[14px]">
              <thead className="bg-background text-[13px] text-muted">
                <tr>{["Meal", "Time", "Food", "Portion"].map((h) => <th key={h} className="px-4 py-2 font-semibold">{h}</th>)}</tr>
              </thead>
              <tbody>
                {meals.map((m, i) => (
                  <tr key={m.id ?? i} className="border-t border-line align-top">
                    <td className="px-4 py-2.5 font-semibold">{m.name}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">{m.suggested_time ? m.suggested_time.slice(0, 5) : "—"}</td>
                    <td className="px-4 py-2.5">{m.items.map((x) => x.food_name).join(", ") || "—"}</td>
                    <td className="px-4 py-2.5">{m.items.map(portion).filter(Boolean).join(", ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <AssignedBy name={plan.assigned_by_user_name} />
    </div>
  );
}

/** The workout tab. There is no endpoint yet for a person to read their own routine. */
function WorkoutTab() {
  const [dow, setDow] = useState(todayDow());
  return (
    <section className={`${card} p-4`}>
      <DayStrip value={dow} onPick={setDow} />
      <div className="py-8">
        <EmptyState icon={LuDumbbell} title="No workout plan to show yet" hint="Your gym hasn't shared a workout plan here yet. When your coach assigns you one, it shows up on this tab." />
      </div>
    </section>
  );
}

export default function MyRoutine() {
  const { me } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const tab: Tab = sp.get("tab") === "diet" ? "diet" : "workout";
  const [rows, setRows] = useState<diet.Assignment[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    diet.myPlans(false).then(
      (r) => { if (live) setRows(r); },
      (e) => { if (live) setError(problemsOf(e, "Couldn't load your diet plans.")[0]); },
    );
    return () => { live = false; };
  }, []);

  // The person's gyms, plus any gym a plan came from that the account list doesn't carry.
  const gyms: GymOption[] = (me?.accessibleGyms ?? []).map((g) => ({ id: g.id, name: g.name }));
  for (const a of rows ?? []) if (!gyms.some((g) => g.id === a.gym_id)) gyms.push({ id: a.gym_id, name: a.gym_name });
  const wanted = sp.get("gym") ?? "";
  const gymId = gyms.some((g) => g.id === wanted) ? wanted : gyms[0]?.id ?? "";

  const go = (next: { tab?: Tab; gym?: string }) => {
    const q = new URLSearchParams(sp.toString());
    if (next.tab) { if (next.tab === "workout") q.delete("tab"); else q.set("tab", next.tab); }
    if (next.gym) q.set("gym", next.gym);
    const s = q.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  return (
    <div className="mx-auto max-w-[1120px]">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div role="tablist" aria-label="Routine" className="flex gap-6 border-b border-line">
          {TABS.map(({ key, label, icon: Icon }) => {
            const on = key === tab;
            return (
              <button key={key} role="tab" aria-selected={on} type="button" onClick={() => go({ tab: key })}
                className={`relative flex items-center gap-2 pb-2.5 text-[15px] font-semibold ${on ? "text-foreground" : "text-muted hover:text-foreground"}`}>
                <Icon size={17} />{label}
                {on && <span className="absolute inset-x-0 -bottom-px h-[3px] rounded-full bg-primary" />}
              </button>
            );
          })}
        </div>
        <GymPicker gyms={gyms} value={gymId} onPick={(id) => go({ gym: id })} />
      </div>

      {!gymId && rows !== null ? (
        <section className={`${card} p-8`}>
          <EmptyState icon={LuDumbbell} title="You're not part of a gym yet" hint="Join a gym and your coach's workout and diet plans show up here." />
        </section>
      ) : tab === "diet" ? (
        <DietTab key={gymId} gymId={gymId} rows={rows} error={error} />
      ) : (
        <WorkoutTab key={gymId} />
      )}
    </div>
  );
}
