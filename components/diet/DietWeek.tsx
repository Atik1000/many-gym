"use client";

import { useState } from "react";
import { LuClock } from "react-icons/lu";
import { WEEKDAYS, fmtNum, type PlanDay } from "@/lib/api/diet-plans";

const todayDow = () => ((new Date().getDay() + 6) % 7) + 1; // JS Sunday = 0 → 7

const Macro = ({ k, v, unit }: { k: string; v: string | null | undefined; unit: string }) =>
  fmtNum(v) == null ? null : <span className="rounded-full bg-background px-2.5 py-1 text-xs"><b>{fmtNum(v)}</b>{unit} <span className="text-muted">{k}</span></span>;

/**
 * A plan's week, one weekday at a time. Days without an entry show as "No meals"; it opens on today when
 * today has meals, otherwise on the first day that does.
 */
export default function DietWeek({ days }: { days: PlanDay[] }) {
  const byDow = new Map(days.map((d) => [d.day_of_week, d]));
  const first = byDow.has(todayDow()) ? todayDow() : days[0]?.day_of_week ?? 1;
  const [dow, setDow] = useState(first);
  const day = byDow.get(dow);
  const now = todayDow();

  if (!days.length) return <p className="rounded-xl bg-background px-4 py-8 text-center text-muted">No meals added yet.</p>;

  return (
    <div>
      <div className="mb-5 grid grid-cols-7 gap-1.5">
        {WEEKDAYS.map((w, i) => {
          const d = i + 1;
          const has = byDow.get(d);
          const on = d === dow;
          return (
            <button key={w} onClick={() => setDow(d)} aria-pressed={on}
              className={`rounded-xl border px-1 py-2.5 text-center ${on ? "border-primary bg-primary text-on-primary" : "border-line bg-surface hover:bg-background"} ${has ? "" : "opacity-60"}`}>
              <b className="block">{w.slice(0, 3)}</b>
              <span className={`text-xs ${on ? "text-on-primary/70" : "text-muted"}`}>{has ? `${has.meals.length} meal${has.meals.length === 1 ? "" : "s"}` : "—"}{d === now ? " · today" : ""}</span>
            </button>
          );
        })}
      </div>

      {!day ? (
        <p className="rounded-xl bg-background px-4 py-8 text-center text-muted">No meals on {WEEKDAYS[dow - 1]}.</p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h4 className="mr-2 text-xl font-bold">{day.day_name || WEEKDAYS[dow - 1]}</h4>
            <Macro k="kcal" v={day.total_calories_kcal} unit="" />
            <Macro k="protein" v={day.total_protein_g} unit="g" />
            <Macro k="carbs" v={day.total_carbs_g} unit="g" />
            <Macro k="fat" v={day.total_fat_g} unit="g" />
          </div>
          <div className="grid gap-3">
            {day.meals.map((m, mi) => (
              <section key={m.id ?? mi} className="rounded-xl border border-line">
                <div className="flex flex-wrap items-center gap-3 border-b border-line bg-background px-4 py-2.5">
                  <b>{m.name}</b>
                  {m.suggested_time && <span className="inline-flex items-center gap-1 text-[13px] text-muted"><LuClock size={14} />{m.suggested_time.slice(0, 5)}</span>}
                </div>
                {m.items.length === 0 ? <p className="px-4 py-3 text-muted">No foods listed.</p> : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left">
                      <thead className="text-[13px] text-muted"><tr>{["Food", "Portion", "kcal", "Protein", "Carbs", "Fat"].map((h) => <th key={h} className="px-4 py-2 font-semibold">{h}</th>)}</tr></thead>
                      <tbody>
                        {m.items.map((i, ii) => (
                          <tr key={i.id ?? ii} className="border-t border-line align-top">
                            <td className="px-4 py-2">{i.food_name}{i.notes && <span className="block text-xs text-muted">{i.notes}</span>}</td>
                            <td className="px-4 py-2">{fmtNum(i.serving_quantity)} {i.serving_unit}</td>
                            <td className="px-4 py-2">{fmtNum(i.calories_kcal) ?? "—"}</td>
                            <td className="px-4 py-2">{fmtNum(i.protein_g) != null ? `${fmtNum(i.protein_g)} g` : "—"}</td>
                            <td className="px-4 py-2">{fmtNum(i.carbs_g) != null ? `${fmtNum(i.carbs_g)} g` : "—"}</td>
                            <td className="px-4 py-2">{fmtNum(i.fat_g) != null ? `${fmtNum(i.fat_g)} g` : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {m.notes && <p className="border-t border-line px-4 py-2.5 text-[13px] text-muted">{m.notes}</p>}
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
