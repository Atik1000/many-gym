"use client";

import { useCallback, useEffect, useState } from "react";
import { LuCalendarX, LuUserCheck, LuUtensils, LuX } from "react-icons/lu";
import { MotionButton } from "@/components/ui/Motion";
import Modal from "@/components/ui/Modal";
import { Pill, Select } from "@/components/ui/parts";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/components/AuthProvider";
import * as diet from "@/lib/api/diet-plans";
import { fmtDate, today } from "@/lib/dates";
import { btnGhost, btnPrimary, card, errorText, hint, input, label } from "@/lib/ui";
import DietWeek from "./DietWeek";
import { problemsOf } from "./problems";

/** Where an assignment stands today. The server's `is_active` decides "Current"; the rest is from the dates. */
export function assignmentState(a: diet.Assignment): { label: string; tone: "green" | "blue" | "gray" } {
  if (a.is_active) return { label: "Current", tone: "green" };
  if (!a.ended_at && a.starts_on > today()) return { label: `Starts ${fmtDate(a.starts_on)}`, tone: "blue" };
  return { label: "Ended", tone: "gray" };
}

const period = (a: diet.Assignment) => `${fmtDate(a.starts_on)} – ${a.ends_on ? fmtDate(a.ends_on) : "ongoing"}`;

/** A member's diet plan at this gym: the one they follow now, anything scheduled, and the history. */
export default function MemberDiet({ memberId, firstName }: { memberId: string; firstName: string }) {
  const toast = useToast();
  const { can } = useAuth();
  const canAssign = can("Assign diet plans");
  const canSeePlans = can("View diet plans");
  const [rows, setRows] = useState<diet.Assignment[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [plans, setPlans] = useState<diet.DietPlan[]>([]);
  const [modal, setModal] = useState<"assign" | "end" | null>(null);
  const [form, setForm] = useState({ planId: "", starts: today(), ends: "", notes: "" });
  const [endOn, setEndOn] = useState(today());
  const [formErr, setFormErr] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let live = true;
    diet.memberAssignments(memberId).then(
      (r) => { if (live) { setRows(r); setErr(null); } },
      (e) => { if (live) setErr(problemsOf(e, "Couldn't load diet plans.")[0]); },
    );
    return () => { live = false; };
  }, [memberId, version]);

  const current = rows?.find((a) => a.is_active) ?? null;
  const upcoming = rows?.filter((a) => !a.is_active && !a.ended_at && a.starts_on > today()) ?? [];
  const past = rows?.filter((a) => a !== current && !upcoming.includes(a)) ?? [];
  const shown = rows?.find((a) => a.id === openId) ?? null;

  const openAssign = async () => {
    setFormErr([]);
    setForm({ planId: "", starts: today(), ends: "", notes: "" });
    setModal("assign");
    try {
      const { plans } = await diet.listPlans({ status: "published" });
      setPlans(plans);
      setForm((f) => ({ ...f, planId: f.planId || plans[0]?.id || "" }));
    } catch (e) { setFormErr(problemsOf(e, "Couldn't load the published plans.")); }
  };

  const assign = async () => {
    if (!form.planId) return setFormErr(["Choose a plan."]);
    if (form.ends && form.ends < form.starts) return setFormErr(["The end date is before the start date."]);
    setBusy(true); setFormErr([]);
    try {
      await diet.assignPlan(memberId, { diet_plan_id: form.planId, starts_on: form.starts, ends_on: form.ends || null, notes: form.notes });
      setModal(null); toast("Diet plan assigned"); load();
    } catch (e) {
      setFormErr(problemsOf(e, "Couldn't assign that plan.", { 409: `${firstName} already has a plan scheduled that overlaps these dates. End or change it first.` }));
    } finally { setBusy(false); }
  };

  const end = async () => {
    if (!current) return;
    setBusy(true); setFormErr([]);
    try {
      await diet.endAssignment(memberId, current.id, endOn);
      setModal(null); toast("Diet plan ended"); load();
    } catch (e) {
      setFormErr(problemsOf(e, "Couldn't end that plan.", { 409: "That plan has already ended." }));
    } finally { setBusy(false); }
  };

  const assignButton = canAssign && <MotionButton className={btnPrimary} onClick={() => void openAssign()}><LuUserCheck size={17} />{current ? "Assign New Plan" : "Assign Diet Plan"}</MotionButton>;

  return (
    <div className="grid gap-5">
      <section className={`${card} p-6`}>
        {err ? <p className="py-6 text-center text-bad">{err}</p> : !rows ? <p className="py-8 text-center text-muted">Loading…</p> : !current ? (
          <div className="py-8 text-center">
            <LuUtensils size={28} className="mx-auto mb-2 text-muted" />
            <p className="text-lg font-semibold">No diet plan right now</p>
            <p className="mb-4 text-muted">{upcoming.length ? `${firstName}'s next plan starts ${fmtDate(upcoming[0].starts_on)}.` : `Assign one of the gym's published plans to ${firstName}.`}</p>
            {canAssign ? assignButton : <p className="text-muted">Your role can&apos;t assign diet plans.</p>}
          </div>
        ) : (
          <>
            <div className="mb-5 flex flex-wrap items-start gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-3"><h3 className="text-2xl font-bold">{current.diet_plan_name}</h3><Pill tone="green">Current</Pill></div>
                <p className="text-muted">{period(current)}{current.assigned_by_user_name ? ` · assigned by ${current.assigned_by_user_name}` : ""}</p>
              </div>
              {canAssign && (
                <div className="ml-auto flex flex-wrap gap-3">
                  <MotionButton className={btnGhost} onClick={() => { setFormErr([]); setEndOn(today() < current.starts_on ? current.starts_on : today()); setModal("end"); }}><LuCalendarX size={17} />End Plan</MotionButton>
                  {assignButton}
                </div>
              )}
            </div>
            {current.diet_plan_description && <p className="mb-3 text-muted">{current.diet_plan_description}</p>}
            {current.notes && <p className="mb-4 rounded-xl bg-background px-4 py-2.5 text-[13px]"><b>Note for {firstName}:</b> {current.notes}</p>}
            <DietWeek key={current.id} days={current.days} />
          </>
        )}
      </section>

      {(upcoming.length > 0 || past.length > 0) && (
        <section className={`${card} p-6`}>
          <h3 className="mb-3 border-b border-line pb-3 text-xl font-bold">Plan history</h3>
          <ul className="divide-y divide-line">
            {[...upcoming, ...past].map((a) => {
              const s = assignmentState(a);
              return (
                <li key={a.id} className="py-3">
                  <button className="flex w-full flex-wrap items-center gap-3 text-left" onClick={() => setOpenId(openId === a.id ? null : a.id)} aria-expanded={openId === a.id}>
                    <b className="min-w-0 flex-1 truncate">{a.diet_plan_name}</b>
                    <span className="text-[13px] text-muted">{period(a)}</span>
                    <Pill tone={s.tone}>{s.label}</Pill>
                  </button>
                  {shown?.id === a.id && <div className="mt-4">{a.notes && <p className="mb-3 text-[13px] text-muted">{a.notes}</p>}<DietWeek days={a.days} /></div>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <Modal open={modal === "assign"} title="Assign Diet Plan" onClose={() => setModal(null)} footer={<>
        <MotionButton className={btnGhost} onClick={() => setModal(null)}><LuX size={17} />Cancel</MotionButton>
        <MotionButton className={btnPrimary} disabled={busy || !form.planId} onClick={() => void assign()}><LuUserCheck size={17} />{busy ? "Assigning…" : "Assign"}</MotionButton></>}>
        {plans.length === 0 && !formErr.length ? (
          <p className="text-muted">No published diet plans yet{canSeePlans ? " — create and publish one in Diet Plans." : "."}</p>
        ) : (
          <>
            <div><label htmlFor="dp" className={label}>Plan</label>
              <Select id="dp" value={form.planId} onChange={(e) => setForm({ ...form, planId: e.target.value })}>
                {plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.days_count} day{p.days_count === 1 ? "" : "s"}</option>)}
              </Select>
              <p className={hint}>Only published plans can be assigned.</p></div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div><label htmlFor="ds" className={label}>Starts on</label><input id="ds" type="date" className={input} value={form.starts} onChange={(e) => setForm({ ...form, starts: e.target.value })} /></div>
              <div><label htmlFor="de" className={label}>Ends on <span className="font-normal text-muted">(optional)</span></label><input id="de" type="date" min={form.starts} className={input} value={form.ends} onChange={(e) => setForm({ ...form, ends: e.target.value })} /></div>
            </div>
            <div><label htmlFor="dnotes" className={label}>Note for {firstName} <span className="font-normal text-muted">(optional)</span></label>
              <textarea id="dnotes" rows={2} className={`${input} resize-y`} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="e.g. Follow for 8 weeks." /></div>
            {current && <p className="text-[13px] text-warn">{firstName} can follow one plan at a time here: “{current.diet_plan_name}” ends the day before this one starts.</p>}
          </>
        )}
        {formErr.map((e) => <p key={e} className={errorText}>{e}</p>)}
      </Modal>

      <Modal open={modal === "end"} title="End Diet Plan" onClose={() => setModal(null)} footer={<>
        <MotionButton className={btnGhost} onClick={() => setModal(null)}><LuX size={17} />Cancel</MotionButton>
        <MotionButton className={btnPrimary} disabled={busy} onClick={() => void end()}><LuCalendarX size={17} />{busy ? "Ending…" : "End Plan"}</MotionButton></>}>
        <p>“{current?.diet_plan_name}” stops for {firstName} on this date. It stays in their history.</p>
        <div><label htmlFor="eo" className={label}>Last day</label><input id="eo" type="date" min={current?.starts_on} className={input} value={endOn} onChange={(e) => setEndOn(e.target.value)} /></div>
        {formErr.map((e) => <p key={e} className={errorText}>{e}</p>)}
      </Modal>
    </div>
  );
}
