"use client";

import { useCallback, useEffect, useState } from "react";
import { LuChevronRight, LuCopy, LuPencil, LuPlus, LuSave, LuSearch, LuSend, LuTrash2, LuX } from "react-icons/lu";
import { MotionButton } from "@/components/ui/Motion";
import { useToast } from "@/components/ui/Toast";
import { ConfirmModal, Pill, Select } from "@/components/ui/parts";
import { useAuth } from "@/components/AuthProvider";
import * as diet from "@/lib/api/diet-plans";
import { fmtDate } from "@/lib/dates";
import { btnGhost, btnPrimary, card, errorText, input, label } from "@/lib/ui";
import DietEditor from "./DietEditor";
import DietWeek from "./DietWeek";
import { problemsOf } from "./problems";

type Open = { plan: diet.DietPlan | null; draft: diet.PlanInput | null };

export default function DietPlansPage() {
  const toast = useToast();
  const { can } = useAuth();
  const canManage = can("Manage diet plans");
  const [plans, setPlans] = useState<diet.DietPlan[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<diet.PlanStatus>("all");
  const [open, setOpen] = useState<Open | null>(null); // plan = saved plan being viewed; draft = editor contents
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"delete" | "publish" | null>(null);

  const load = useCallback(async () => {
    try {
      setPlans((await diet.listPlans({ status, search: q })).plans);
      setLoadErr(null);
    } catch (e) {
      setLoadErr(problemsOf(e, "Couldn't load diet plans.")[0]);
    }
  }, [status, q]);
  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const view = async (p: diet.DietPlan) => {
    setErrors([]);
    setOpen({ plan: p, draft: null });
    try { setOpen({ plan: await diet.getPlan(p.id), draft: null }); } catch (e) { setErrors(problemsOf(e, "Couldn't open that plan.")); }
  };
  const create = () => { setErrors([]); setOpen({ plan: null, draft: diet.blankPlan() }); };
  const edit = () => open?.plan && (setErrors([]), setOpen({ plan: open.plan, draft: diet.inputOf(open.plan) }));
  const cancel = () => { setErrors([]); setOpen(open?.plan ? { plan: open.plan, draft: null } : null); };

  /** The list row for a plan the server just returned, without waiting for a reload. */
  const upsert = (p: diet.DietPlan) => setPlans((l) => [p, ...(l ?? []).filter((x) => x.id !== p.id)]);

  const save = async (publish = false) => {
    if (!open?.draft) return;
    const errs = diet.validatePlan(open.draft);
    setErrors(errs);
    if (errs.length) return;
    setBusy(true);
    try {
      const before = open.plan;
      let saved = before ? await diet.updatePlan(before.id, open.draft) : await diet.createPlan(open.draft, publish);
      if (before && publish && !saved.is_published) saved = await diet.publishPlan(saved.id);
      upsert(saved);
      setOpen({ plan: saved, draft: null });
      if (before?.is_published && saved.id !== before.id) {
        toast(publish ? "Published as a new version" : "Saved as a new draft version");
      } else toast(publish ? "Plan published" : before ? "Plan saved" : "Draft saved");
      void load();
    } catch (e) {
      setErrors(problemsOf(e, "Couldn't save that plan."));
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    if (!open?.plan) return;
    setConfirm(null); setBusy(true);
    try {
      const p = await diet.publishPlan(open.plan.id);
      upsert(p); setOpen({ plan: p, draft: null }); toast("Plan published");
    } catch (e) { setErrors(problemsOf(e, "Couldn't publish that plan.")); } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!open?.plan) return;
    setConfirm(null); setBusy(true);
    try {
      await diet.deletePlan(open.plan.id);
      setPlans((l) => (l ?? []).filter((x) => x.id !== open.plan!.id));
      setOpen(null); toast("Plan deleted");
    } catch (e) {
      setErrors(problemsOf(e, "Couldn't delete that plan.", { 409: "Members have been given this plan, so it is kept for their records. It can't be deleted." }));
    } finally { setBusy(false); }
  };

  const p = open?.plan ?? null;
  const editing = !!open?.draft;
  const sourceName = p?.source_plan_id ? plans?.find((x) => x.id === p.source_plan_id)?.name : null;

  return (
    <>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
        <aside className={`${card} p-4`}>
          <label className="relative block">
            <LuSearch size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input className={`${input} pl-10`} placeholder="Search diet plans…" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          {canManage && <MotionButton className={`${btnPrimary} mt-3 w-full`} onClick={create}><LuPlus size={18} />Create Diet Plan</MotionButton>}
          <label className="mt-4 block"><span className={label}>Status</span>
            <Select value={status} onChange={(e) => setStatus(e.target.value as diet.PlanStatus)}>
              <option value="all">All plans</option><option value="published">Published</option><option value="draft">Drafts</option>
            </Select>
          </label>
          <ul className="-mx-4 mt-4 border-t border-line">
            {loadErr && <li className="px-4 py-6 text-center text-bad">{loadErr}</li>}
            {!loadErr && !plans && <li className="px-4 py-8 text-center text-muted">Loading…</li>}
            {plans?.length === 0 && <li className="px-4 py-8 text-center text-muted">{q || status !== "all" ? "No plans match." : "No diet plans yet."}</li>}
            {plans?.map((x) => (
              <li key={x.id}>
                <button onClick={() => void view(x)} className={`flex w-full items-center gap-3 border-b border-l-4 border-b-line px-4 py-4 text-left ${p?.id === x.id ? "border-l-primary bg-primary-50" : "border-l-transparent hover:bg-background"}`}>
                  <span className="min-w-0 flex-1">
                    <b className="mb-1.5 block truncate text-[15px]">{x.name}</b>
                    <span className="flex flex-wrap items-center gap-2">
                      <Pill tone={x.is_published ? "green" : "amber"}>{x.is_published ? "Published" : "Draft"}</Pill>
                      <span className="text-xs text-muted">{x.days_count} day{x.days_count === 1 ? "" : "s"} · {x.meals_count} meal{x.meals_count === 1 ? "" : "s"}</span>
                      {x.active_assignments_count > 0 && <span className="text-xs text-muted">· {x.active_assignments_count} member{x.active_assignments_count === 1 ? "" : "s"}</span>}
                    </span>
                  </span>
                  <LuChevronRight className="text-muted" size={18} />
                </button>
              </li>
            ))}
          </ul>
        </aside>

        {!open ? (
          <section className={`${card} grid min-h-[320px] place-items-center p-10 text-center text-muted`}>
            <div><p className="text-base font-semibold text-foreground">Select a diet plan</p><p>or create one, publish it, then assign it to members from their profile.</p></div>
          </section>
        ) : (
          <section className={`${card} p-6`}>
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-2xl font-bold">{editing ? (p ? (p.is_published ? "Revise Plan" : "Edit Plan") : "New Diet Plan") : p?.name}</h3>
                {p && !editing && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-muted">
                    <Pill tone={p.is_published ? "green" : "amber"}>{p.is_published ? "Published" : "Draft"}</Pill>
                    {p.published_at && <span>Published {fmtDate(p.published_at.slice(0, 10))}</span>}
                    {p.created_by_user_name && <span>· by {p.created_by_user_name}</span>}
                    <span>· {p.active_assignments_count} member{p.active_assignments_count === 1 ? "" : "s"} on it</span>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                {!editing && p && canManage && (
                  <>
                    {!p.is_published && <MotionButton className={btnPrimary} disabled={busy} onClick={() => setConfirm("publish")}><LuSend size={16} />Publish</MotionButton>}
                    <MotionButton className={btnGhost} onClick={edit}>{p.is_published ? <><LuCopy size={16} />Revise</> : <><LuPencil size={16} />Edit</>}</MotionButton>
                  </>
                )}
                <button aria-label="Close" onClick={() => setOpen(null)} className="text-muted"><LuX size={22} /></button>
              </div>
            </div>

            {p?.source_plan_id && (
              <p className="mb-4 rounded-xl bg-primary-50 px-4 py-2.5 text-[13px] text-primary-ink">
                A revised version of {sourceName ? <b>“{sourceName}”</b> : "an earlier published plan"}. Members on the earlier version keep it until you assign this one to them.
              </p>
            )}

            {!editing && p && (
              <>
                {p.description && <p className="mb-5 text-muted">{p.description}</p>}
                {p.days ? <DietWeek key={p.id} days={p.days} /> : <p className="py-8 text-center text-muted">Loading…</p>}
                {canManage && (
                  <div className="mt-6 border-t border-line pt-4">
                    <button className="inline-flex items-center gap-1.5 font-semibold text-bad disabled:opacity-50" disabled={busy} onClick={() => setConfirm("delete")}><LuTrash2 size={16} />Delete plan</button>
                  </div>
                )}
              </>
            )}

            {editing && open.draft && (
              <>
                {p?.is_published && (
                  <p className="mb-4 rounded-xl bg-warn-bg px-4 py-2.5 text-[13px] text-warn">
                    This plan is published. Saving keeps it as it is for the members already on it and creates a new draft version. Publish that, then assign it to the members who should get it.
                  </p>
                )}
                <div className="grid grid-cols-1 gap-4">
                  <div><label htmlFor="dn" className={label}>Plan name <span className="text-bad">*</span></label>
                    <input id="dn" maxLength={255} className={input} value={open.draft.name} onChange={(e) => setOpen({ ...open, draft: { ...open.draft!, name: e.target.value } })} placeholder="e.g. High-protein weekly plan" /></div>
                  <div><label htmlFor="dd" className={label}>Description <span className="font-normal text-muted">(optional)</span></label>
                    <textarea id="dd" rows={2} className={`${input} resize-y`} value={open.draft.description ?? ""} onChange={(e) => setOpen({ ...open, draft: { ...open.draft!, description: e.target.value } })} /></div>
                </div>
                <hr className="my-5 border-line" />
                <DietEditor key={p?.id ?? "new"} plan={open.draft} onChange={(draft) => setOpen({ ...open, draft })} />
              </>
            )}

            {errors.length > 0 && <ul className="mt-4 rounded-xl bg-bad-bg px-4 py-3">{errors.map((e) => <li key={e} className={`${errorText} !mt-0 text-[13px]`}>• {e}</li>)}</ul>}

            {editing && (
              <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
                <MotionButton className={btnGhost} onClick={cancel}><LuX size={17} />Cancel</MotionButton>
                <MotionButton className={btnGhost} disabled={busy} onClick={() => void save(false)}><LuSave size={17} />{busy ? "Saving…" : p?.is_published ? "Save as new draft" : "Save draft"}</MotionButton>
                <MotionButton className={btnPrimary} disabled={busy} onClick={() => void save(true)}><LuSend size={17} />{p?.is_published ? "Save & publish new version" : "Save & publish"}</MotionButton>
              </div>
            )}
          </section>
        )}
      </div>

      <ConfirmModal open={confirm === "publish"} title="Publish this plan?" confirmLabel="Publish" danger={false} onClose={() => setConfirm(null)}
        body="Once published it can be assigned to members. Later changes are saved as a new version, so members keep what they were given." onConfirm={() => void publish()} />
      <ConfirmModal open={confirm === "delete"} title="Delete diet plan?" onClose={() => setConfirm(null)}
        body={<>“{p?.name}” will be removed. A plan that has been assigned to anyone can&apos;t be deleted.</>} onConfirm={() => void remove()} />
    </>
  );
}
