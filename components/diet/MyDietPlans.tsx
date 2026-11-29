"use client";

import { useEffect, useState } from "react";
import { LuUtensils } from "react-icons/lu";
import { EmptyState, Pill } from "@/components/ui/parts";
import * as diet from "@/lib/api/diet-plans";
import { fmtDate } from "@/lib/dates";
import { card } from "@/lib/ui";
import DietWeek from "./DietWeek";
import { assignmentState } from "./MemberDiet";
import { problemsOf } from "./problems";

/**
 * `GET /me/diet-plans/`: the plans the signed-in person's gyms have given them. Each gym membership has its
 * own plan, so someone in two gyms sees one card per gym.
 */
export default function MyDietPlans() {
  const [all, setAll] = useState(false);
  const [rows, setRows] = useState<diet.Assignment[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    diet.myPlans(!all).then(
      (r) => { if (live) { setRows(r); setErr(null); } },
      (e) => { if (live) setErr(problemsOf(e, "Couldn't load your diet plans.")[0]); },
    );
    return () => { live = false; };
  }, [all]);

  return (
    <div className="mx-auto grid max-w-4xl gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted">Meal plans your gyms have set for you.</p>
        <label className="inline-flex items-center gap-2 text-[13px] font-semibold">
          <input type="checkbox" checked={all} onChange={(e) => { setRows(null); setAll(e.target.checked); }} />Show past and upcoming plans
        </label>
      </div>

      {err && <p className={`${card} p-6 text-center text-bad`}>{err}</p>}
      {!err && !rows && <p className={`${card} p-8 text-center text-muted`}>Loading…</p>}
      {rows?.length === 0 && (
        <div className={`${card} p-6`}>
          <EmptyState icon={LuUtensils} title={all ? "No diet plans yet" : "No diet plan right now"} hint="When your gym's coach assigns you a diet plan, it shows up here." />
        </div>
      )}

      {rows?.map((a) => {
        const s = assignmentState(a);
        return (
          <section key={a.id} className={`${card} p-6`}>
            <div className="mb-4 flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-primary-ink">{a.gym_name}</p>
                <h3 className="text-2xl font-bold">{a.diet_plan_name}</h3>
                <p className="text-[13px] text-muted">{fmtDate(a.starts_on)} – {a.ends_on ? fmtDate(a.ends_on) : "ongoing"}{a.assigned_by_user_name ? ` · from ${a.assigned_by_user_name}` : ""}</p>
              </div>
              <Pill tone={s.tone}>{s.label}</Pill>
            </div>
            {a.diet_plan_description && <p className="mb-3 text-muted">{a.diet_plan_description}</p>}
            {a.notes && <p className="mb-4 rounded-xl bg-background px-4 py-2.5 text-[13px]"><b>Coach&apos;s note:</b> {a.notes}</p>}
            <DietWeek days={a.days} />
          </section>
        );
      })}
    </div>
  );
}
