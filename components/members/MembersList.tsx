"use client";

import { MotionLink } from "@/components/ui/Motion";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { LuEllipsis as MoreHorizontal, LuPlus as Plus, LuSearch as Search, LuEye } from "react-icons/lu";
import { useToast } from "@/components/ui/Toast";
import { Avatar, ConfirmModal, Dot, Pagination, Pill, Select } from "@/components/ui/parts";
import { currentMembership, fullName, isExpiringSoon, memberBalance, memberExpiry, memberPaymentStatus, memberPlanName, memberStatus, MEMBERS_KEY, type Member, type MemberStatus, type PaymentStatus , isAssignedTrainer} from "@/lib/members";
import { fmtDate, today } from "@/lib/dates";
import { PEOPLE_KEY, type Person, isTrainer } from "@/lib/people";
import { money, type Plan } from "@/lib/plans";
import { useResource } from "@/lib/api";
import { btnGhost, btnPrimary, card, input } from "@/lib/ui";
import { Can, useAuth } from "@/components/AuthProvider";
import { pendingMemberRequestCount } from "@/lib/api/member-requests";
import MemberRequests from "./MemberRequests";

const PAGE = 8;
const TABS = [["all", "All Members"], ["active", "Active"], ["expiring", "Expiring Soon"], ["expired", "Expired"], ["scheduled", "Scheduled"]] as const;
const STATUS_TONE: Record<MemberStatus, "green" | "blue" | "amber" | "gray" | "red"> = { active: "green", scheduled: "blue", paused: "amber", expired: "gray", cancelled: "red" };
const PAY_TONE: Record<PaymentStatus, "green" | "amber" | "red"> = { paid: "green", partial: "amber", unpaid: "red" };
const PAY_LABEL: Record<PaymentStatus, string> = { paid: "Fully paid", partial: "Partially paid", unpaid: "Unpaid" };
const label = (s: string) => s[0].toUpperCase() + s.slice(1);

export default function MembersList() {
  const toast = useToast();
  const router = useRouter();
  const params = useSearchParams();
  const { can, trainerOnly, user } = useAuth();
  const [members, setMembers, ready] = useResource<Member>(MEMBERS_KEY);
  const [people] = useResource<Person>(PEOPLE_KEY);
  const [plans] = useResource<Plan>("plans");
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("all");
  const [q, setQ] = useState(""); const [planF, setPlanF] = useState("all"); const [payF, setPayF] = useState("all");
  const [trainerF, setTrainerF] = useState(params.get("trainer") ?? "all");
  const [page, setPage] = useState(1);
  const [menu, setMenu] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Member | null>(null);
  // Joining requests from the gym's public page live beside the directory. Trainers only ever see their own
  // assigned members, so the whole-gym request queue isn't shown to them.
  const showRequests = !trainerOnly;
  const [requestsOpen, setRequestsOpen] = useState(params.get("view") === "requests");
  const [pending, setPending] = useState(0);
  useEffect(() => {
    if (!showRequests) return;
    let live = true;
    void pendingMemberRequestCount().then((n) => live && setPending(n));
    return () => { live = false; };
  }, [showRequests]);
  // changing any filter returns to page 1
  const f = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(1); };

  const trainers = people.filter(isTrainer);
  const trainerName = (id: string) => people.find((p) => p.id === id)?.name || "Unassigned";
  const now = today();
  // Directory rows carry a plan *name* only, so the plan filter matches by name when there is no loaded subscription.
  const planNameOf = (id: string) => plans.find((p) => p.id === id)?.name ?? "";

  const rows = members.filter((m) => {
    if (trainerOnly && !isAssignedTrainer(m, user?.id)) return false; // trainers only see their assigned members
    const st = memberStatus(m, now);
    if (tab === "active" && st !== "active") return false;
    if (tab === "expiring" && !isExpiringSoon(m, now)) return false;
    if (tab === "expired" && st !== "expired") return false;
    if (tab === "scheduled" && st !== "scheduled") return false;
    if (planF !== "all" && currentMembership(m)?.planId !== planF && memberPlanName(m) !== planNameOf(planF)) return false;
    if (payF !== "all" && memberPaymentStatus(m) !== payF) return false;
    if (trainerF === "none" ? m.trainerId : trainerF !== "all" && m.trainerId !== trainerF) return false;
    return `${fullName(m)} ${m.email} ${m.phone}`.toLowerCase().includes(q.trim().toLowerCase());
  });
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const view = rows.slice((Math.min(page, pages) - 1) * PAGE, Math.min(page, pages) * PAGE);
  const patch = (id: string, p: Partial<Member>) => setMembers((l) => l.map((m) => (m.id === id ? { ...m, ...p } : m)));
  const th = "px-5 py-3.5 font-semibold";

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className={`${card} inline-flex max-w-full gap-1 overflow-x-auto p-1.5`}>
        {TABS.map(([id, t]) => <button key={id} onClick={() => { f(setTab)(id); setRequestsOpen(false); }} className={`whitespace-nowrap rounded-[10px] px-5 py-2.5 font-medium ${!requestsOpen && tab === id ? "bg-primary-50 font-semibold text-primary-ink" : "text-foreground hover:bg-background"}`}>{t}</button>)}
        {showRequests && (
          <button onClick={() => setRequestsOpen(true)} aria-label={pending ? `Requests, ${pending} waiting` : "Requests"} className={`inline-flex items-center gap-2 whitespace-nowrap rounded-[10px] px-5 py-2.5 font-medium ${requestsOpen ? "bg-primary-50 font-semibold text-primary-ink" : "text-foreground hover:bg-background"}`}>
            Requests{pending > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-on-primary">{pending}</span>}
          </button>
        )}
      </div>
      <Can perm="Create members"><MotionLink href="/members/new" className={btnPrimary}><Plus size={18} />Add Member</MotionLink></Can>
      </div>

      {requestsOpen && showRequests ? <MemberRequests onCount={setPending} /> : (
      <div className={`${card} overflow-hidden`}>
        <div className="grid grid-cols-1 gap-3 border-b border-line p-4 md:grid-cols-[minmax(0,1fr)_190px_180px_180px]">
          <label className="relative"><Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input className={`${input} pl-10`} placeholder="Search name, email or phone…" value={q} onChange={(e) => f(setQ)(e.target.value)} /></label>
          <Select aria-label="Plan" value={planF} onChange={(e) => f(setPlanF)(e.target.value)}><option value="all">All Plans</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
          <Select aria-label="Payment status" value={payF} onChange={(e) => f(setPayF)(e.target.value)}><option value="all">Payment Status</option><option value="paid">Fully paid</option><option value="partial">Partially paid</option><option value="unpaid">Unpaid</option></Select>
          <Select aria-label="Trainer" value={trainerF} onChange={(e) => f(setTrainerF)(e.target.value)}><option value="all">All Trainers</option><option value="none">Unassigned</option>{trainers.map((t) => <option key={t.id} value={t.id}>{t.name || t.email}</option>)}</Select>
        </div>
        <div className="overflow-x-auto">
          <table className="rt w-full min-w-[640px] text-left">
            <thead className="bg-background text-[13px] text-muted"><tr>{["Member", "Membership Plan", "Status", "Payment", "Expiry / Sessions", "Trainer", "Actions"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {!ready && <tr><td colSpan={7} className="p-10 text-center text-muted">Loading members…</td></tr>}
              {ready && view.length === 0 && <tr><td colSpan={7} className="p-12 text-center text-muted">{members.length ? "No members match your filters." : "No members yet. Add your first member."}</td></tr>}
              {view.map((m) => {
                const ms = currentMembership(m); const st = memberStatus(m, now); const pay = memberPaymentStatus(m); const soon = isExpiringSoon(m, now);
                const owed = memberBalance(m); const expiry = memberExpiry(m);
                return (
                  <tr key={m.id} className="border-t border-line">
                    <td className="max-w-[340px] px-5 py-3.5">
                      {/* The API allows a 100-character name; left to wrap it pushes every other column off-screen. */}
                      <Link href={`/members/${m.id}`} className="flex items-center gap-3">
                        <span className="shrink-0"><Avatar name={fullName(m)} src={m.photo} size={44} /></span>
                        <span className="min-w-0">
                          <b className="block truncate" title={fullName(m)}>{fullName(m)}</b>
                          <span className="block truncate text-muted" title={m.email}>{m.email}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="px-5">{memberPlanName(m) || <span className="text-muted">No plan</span>}</td>
                    <td className="px-5"><Pill tone={STATUS_TONE[st]}><Dot tone={STATUS_TONE[st]} />{label(st)}</Pill>{m.joiningStatus === "sent_invitation" && <span className="mt-1 block text-xs text-muted">Invitation sent</span>}</td>
                    <td className="px-5"><Pill tone={PAY_TONE[pay]}><Dot tone={PAY_TONE[pay]} />{PAY_LABEL[pay]}</Pill>{pay !== "paid" && owed > 0 && <span className="mt-1 block text-[13px] text-muted">{money(owed)} due</span>}</td>
                    <td className="px-5">
                      {ms?.type === "session" ? <><b className="block font-medium">{ms.sessionsTotal - ms.sessionsUsed} of {ms.sessionsTotal} left</b><span className="text-[13px] text-muted">Expires {fmtDate(ms.end)}</span></>
                        : ms && st === "scheduled" ? <><span className="block">Starts {fmtDate(ms.start)}</span><span className="text-muted">Ends {fmtDate(ms.end)}</span></>
                        : expiry ? <><span className={`block ${soon ? "font-semibold text-warn" : ""}`}>{fmtDate(expiry)}</span>{soon && <span className="text-[13px] text-warn">Expiring soon</span>}</>
                        : <span className="text-muted">—</span>}
                    </td>
                    <td className="px-5">{trainerName(m.trainerId)}</td>
                    <td className="px-5">
                      <div className="flex items-center gap-2">
                        <MotionLink href={`/members/${m.id}`} title="View details" aria-label="View details" className={`${btnGhost} !px-3.5 !py-2 !text-primary-ink`}><LuEye size={17} /><span className="md:sr-only">View Details</span></MotionLink>
                        {(can("Edit members") || can("Manage member information") || can("Delete members")) && <div className="relative">
                          <button aria-label={`Actions for ${fullName(m)}`} onClick={() => setMenu(menu === m.id ? null : m.id)} className="rounded-lg p-2 text-muted hover:bg-background"><MoreHorizontal size={18} /></button>
                          {menu === m.id && (<>
                            <div className="fixed inset-0 z-10" onClick={() => setMenu(null)} />
                            <div className="absolute right-0 top-10 z-20 min-w-[180px] rounded-[10px] border border-line bg-surface p-1.5 shadow-xl" onClick={() => setMenu(null)}>
                              {can("Edit members") && <button className="block w-full rounded-lg px-3 py-2 text-left hover:bg-background" onClick={() => router.push(`/members/${m.id}/edit`)}>Edit member</button>}
                              {can("Manage member information") && (m.hold === "paused" ? <button className="block w-full rounded-lg px-3 py-2 text-left hover:bg-background" onClick={() => { patch(m.id, { hold: "" }); toast("Membership resumed"); }}>Resume membership</button>
                                : st === "active" && <button className="block w-full rounded-lg px-3 py-2 text-left hover:bg-background" onClick={() => { patch(m.id, { hold: "paused" }); toast("Membership paused"); }}>Pause membership</button>)}
                              {can("Manage member information") && m.hold !== "cancelled" && st !== "expired" && <button className="block w-full rounded-lg px-3 py-2 text-left hover:bg-background" onClick={() => { patch(m.id, { hold: "cancelled" }); toast("Membership cancelled"); }}>Cancel membership</button>}
                              {can("Delete members") && <button className="block w-full rounded-lg px-3 py-2 text-left text-bad hover:bg-background" onClick={() => setDeleting(m)}>Delete member</button>}
                            </div>
                          </>)}
                        </div>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Pagination page={Math.min(page, pages)} pages={pages} onPage={setPage} total={rows.length} size={PAGE} shown={view.length} />
      </div>
      )}

      <ConfirmModal open={!!deleting} title="Delete member?" onClose={() => setDeleting(null)}
        body={<><b>{deleting && fullName(deleting)}</b> and their payment history will be permanently removed. Cancel the membership instead to keep the records.</>}
        onConfirm={() => { if (deleting) { setMembers((l) => l.filter((m) => m.id !== deleting.id)); toast("Member deleted"); } setDeleting(null); }} />
    </>
  );
}
