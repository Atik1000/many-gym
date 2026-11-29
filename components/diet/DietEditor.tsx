"use client";

import { useState } from "react";
import { LuCopy, LuPlus, LuTrash2, LuX } from "react-icons/lu";
import { WEEKDAYS, blankItem, blankMeal, type Meal, type MealItem, type PlanDay, type PlanInput } from "@/lib/api/diet-plans";
import { btnGhost, input, label } from "@/lib/ui";

const MEAL_NAMES = ["Breakfast", "Snack", "Lunch", "Pre-workout", "Post-workout", "Dinner"];
const cell = `${input} !px-2 !py-1.5 text-[13px]`;

/** Edits a plan's week in place: one tab per weekday, at most one entry per day (the API's rule). */
export default function DietEditor({ plan, onChange }: { plan: PlanInput; onChange: (p: PlanInput) => void }) {
  const [dow, setDow] = useState(plan.days[0]?.day_of_week ?? 1);
  const [copyTo, setCopyTo] = useState<number[] | null>(null);
  const day = plan.days.find((d) => d.day_of_week === dow);

  const setDays = (days: PlanDay[]) => onChange({ ...plan, days: days.sort((a, b) => a.day_of_week - b.day_of_week) });
  const setDay = (next: PlanDay) => setDays(plan.days.map((d) => (d.day_of_week === next.day_of_week ? next : d)));
  const setMeal = (mi: number, m: Meal) => day && setDay({ ...day, meals: day.meals.map((x, i) => (i === mi ? m : x)) });
  const setItem = (mi: number, ii: number, patch: Partial<MealItem>) => {
    const m = day!.meals[mi];
    setMeal(mi, { ...m, items: m.items.map((x, i) => (i === ii ? { ...x, ...patch } : x)) });
  };

  const addDay = () => setDays([...plan.days, { day_of_week: dow, meals: [blankMeal()] }]);
  const removeDay = () => setDays(plan.days.filter((d) => d.day_of_week !== dow));
  const addMeal = () => {
    if (!day) return;
    const used = new Set(day.meals.map((m) => m.name));
    setDay({ ...day, meals: [...day.meals, blankMeal(MEAL_NAMES.find((n) => !used.has(n)) ?? "Meal")] });
  };
  /** Copies this day over the chosen days, each as its own row (ids dropped so the server makes new ones). */
  const applyCopy = () => {
    if (!day || !copyTo?.length) return setCopyTo(null);
    const clone = (d: number): PlanDay => ({
      day_of_week: d,
      meals: day.meals.map((m) => ({ ...m, id: undefined, items: m.items.map((i) => ({ ...i, id: undefined })) })),
    });
    setDays([...plan.days.filter((d) => !copyTo.includes(d.day_of_week)), ...copyTo.map(clone)]);
    setCopyTo(null);
  };

  return (
    <div>
      <div className="mb-4 grid grid-cols-7 gap-1.5">
        {WEEKDAYS.map((w, i) => {
          const d = i + 1;
          const has = plan.days.find((x) => x.day_of_week === d);
          const on = d === dow;
          return (
            <button key={w} type="button" onClick={() => { setDow(d); setCopyTo(null); }} aria-pressed={on}
              className={`rounded-xl border px-1 py-2.5 text-center ${on ? "border-primary bg-primary text-on-primary" : "border-line bg-surface hover:bg-background"}`}>
              <b className="block">{w.slice(0, 3)}</b>
              <span className={`text-xs ${on ? "text-on-primary/70" : "text-muted"}`}>{has ? `${has.meals.length} meal${has.meals.length === 1 ? "" : "s"}` : "Off"}</span>
            </button>
          );
        })}
      </div>

      {!day ? (
        <div className="rounded-xl bg-background px-4 py-8 text-center">
          <p className="mb-3 text-muted">No meals on {WEEKDAYS[dow - 1]}.</p>
          <button type="button" className={btnGhost} onClick={addDay}><LuPlus size={17} />Add meals for {WEEKDAYS[dow - 1]}</button>
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h4 className="text-xl font-bold">{WEEKDAYS[dow - 1]}</h4>
            <button type="button" className="ml-auto inline-flex items-center gap-1.5 text-[13px] font-semibold text-primary-ink" onClick={() => setCopyTo(copyTo ? null : [])}><LuCopy size={15} />Copy to other days</button>
            <button type="button" className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-bad" onClick={removeDay}><LuTrash2 size={15} />Clear day</button>
          </div>

          {copyTo && (
            <div className="mb-4 rounded-xl border border-line bg-background p-3">
              <p className="mb-2 text-[13px] text-muted">Copy {WEEKDAYS[dow - 1]}&apos;s meals to these days (their own meals are replaced):</p>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((w, i) => i + 1 !== dow && (
                  <label key={w} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[13px]">
                    <input type="checkbox" checked={copyTo.includes(i + 1)} onChange={(e) => setCopyTo(e.target.checked ? [...copyTo, i + 1] : copyTo.filter((x) => x !== i + 1))} />{w}
                  </label>
                ))}
                <button type="button" className="ml-auto rounded-lg bg-primary px-3 py-1.5 text-[13px] font-semibold text-on-primary disabled:opacity-50" disabled={!copyTo.length} onClick={applyCopy}>Copy</button>
              </div>
            </div>
          )}

          <div className="grid gap-4">
            {day.meals.map((m, mi) => (
              <section key={mi} className="rounded-xl border border-line p-4">
                <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_140px_auto]">
                  <div><label className={label} htmlFor={`mn${mi}`}>Meal</label>
                    <input id={`mn${mi}`} list="diet-meal-names" className={input} value={m.name} onChange={(e) => setMeal(mi, { ...m, name: e.target.value })} placeholder="e.g. Breakfast" /></div>
                  <div><label className={label} htmlFor={`mt${mi}`}>Time <span className="font-normal text-muted">(optional)</span></label>
                    <input id={`mt${mi}`} type="time" className={input} value={m.suggested_time?.slice(0, 5) ?? ""} onChange={(e) => setMeal(mi, { ...m, suggested_time: e.target.value || null })} /></div>
                  <button type="button" aria-label={`Remove ${m.name || "meal"}`} className="self-end rounded-lg p-2.5 text-muted hover:bg-background hover:text-bad"
                    onClick={() => setDay({ ...day, meals: day.meals.filter((_, i) => i !== mi) })}><LuTrash2 size={17} /></button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-left">
                    <thead className="text-xs text-muted"><tr>{["Food", "Qty", "Unit", "kcal", "Protein g", "Carbs g", "Fat g", ""].map((h, i) => <th key={i} className="px-1 pb-1.5 font-semibold">{h}</th>)}</tr></thead>
                    <tbody>
                      {m.items.map((it, ii) => (
                        <tr key={ii}>
                          <td className="p-1"><input aria-label="Food" className={cell} value={it.food_name} placeholder="e.g. Boiled eggs" onChange={(e) => setItem(mi, ii, { food_name: e.target.value })} /></td>
                          <td className="w-20 p-1"><input aria-label="Quantity" inputMode="decimal" className={cell} value={it.serving_quantity} onChange={(e) => setItem(mi, ii, { serving_quantity: e.target.value })} /></td>
                          <td className="w-24 p-1"><input aria-label="Unit" list="diet-units" className={cell} value={it.serving_unit} onChange={(e) => setItem(mi, ii, { serving_unit: e.target.value })} /></td>
                          {(["calories_kcal", "protein_g", "carbs_g", "fat_g"] as const).map((k) => (
                            <td key={k} className="w-20 p-1"><input aria-label={k} inputMode="decimal" className={cell} value={it[k] ?? ""} onChange={(e) => setItem(mi, ii, { [k]: e.target.value || null })} /></td>
                          ))}
                          <td className="w-9 p-1"><button type="button" aria-label="Remove food" className="rounded p-1.5 text-muted hover:text-bad" onClick={() => setMeal(mi, { ...m, items: m.items.filter((_, i) => i !== ii) })}><LuX size={16} /></button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button type="button" className="mt-2 inline-flex items-center gap-1.5 text-[13px] font-semibold text-primary-ink" onClick={() => setMeal(mi, { ...m, items: [...m.items, blankItem()] })}><LuPlus size={15} />Add food</button>
                <textarea aria-label="Meal notes" rows={1} className={`${input} mt-3 resize-y text-[13px]`} placeholder="Notes for this meal (optional)" value={m.notes ?? ""} onChange={(e) => setMeal(mi, { ...m, notes: e.target.value || null })} />
              </section>
            ))}
          </div>
          <button type="button" className={`${btnGhost} mt-4`} onClick={addMeal}><LuPlus size={17} />Add meal</button>
        </>
      )}

      <datalist id="diet-meal-names">{MEAL_NAMES.map((n) => <option key={n} value={n} />)}</datalist>
      <datalist id="diet-units">{["g", "ml", "pieces", "cup", "tbsp", "tsp", "slice", "scoop"].map((n) => <option key={n} value={n} />)}</datalist>
    </div>
  );
}
